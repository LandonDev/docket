import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { Batches, masterEditRefusal, setBatches, SUB_MASTER_BATCH_RULES, type StoredBatch } from './batch'
import { cancelMirrors } from './mirror'
import { orchCheckAgent, orchListAgents, orchSendToAgent, orchWaitForAgent, setOrchestrationRegistry, isMasterSession, mechanicsFor, MASTER_MECHANICS, MASTER_TOOLS_DEFERRED, SUB_MASTER_MECHANICS, chatPinsItself } from './orchestration'
import { appStartThread, batchToolsFor } from './apptools'
import { writeFileSync } from 'node:fs'
import type { DriverCtx, DriverHandle, SendOpts } from './drivers/types'
import { wrapAsk, wrapSteer } from './notesPrompts'
import type { SessionMeta, AgentEvent } from '../../shared/events'

/**
 * The master thread on a real registry with a fake claude driver
 * (CLAUDE.md "Master threads", wave 3): a master with an open batch takes
 * watching for idle and idles when the batch closes; a person's message
 * reaches a watching master at once and a running one as a steer that a
 * wait_for_agent in flight returns on; Pause and Resume cascade to the
 * batch's roots.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
/** Host lines the registry put into a live turn (DriverHandle.whisper). */
const whispers = new Map<string, string[]>()
const interrupts: string[] = []
/** The session each spawn was handed: the harness boots eagerly at create, before the pin. */
const spawnedWith = new Map<string, SessionMeta>()
const spawns = new Map<string, number>()
/** What each send carried besides its text, and the knobs a steer test turns. */
const sendOpts = new Map<string, (SendOpts | undefined)[]>()
const marks = new Map<string, NonNullable<DriverCtx['mark']>>()
const knobs: { confirms: boolean; sendError: string | null; dead: Set<string>; bootGate: Promise<void> | null } = {
  confirms: true,
  sendError: null,
  dead: new Set(),
  bootGate: null
}

vi.mock('./drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        spawnedWith.set(id, ctx.session)
        spawns.set(id, (spawns.get(id) ?? 0) + 1)
        emits.set(id, ctx.emit)
        if (ctx.mark) marks.set(id, ctx.mark)
        if (knobs.bootGate && (spawns.get(id) ?? 0) > 1) await knobs.bootGate
        knobs.dead.delete(id)
        return {
          confirmsSteers: knobs.confirms,
          whisper: async (text: string) => {
            whispers.set(id, [...(whispers.get(id) ?? []), text])
            return true
          },
          send: async (text: string, _attachments?: unknown, opts?: SendOpts) => {
            if (knobs.sendError) throw new Error(knobs.sendError)
            sends.set(id, [...(sends.get(id) ?? []), text])
            sendOpts.set(id, [...(sendOpts.get(id) ?? []), opts])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => void interrupts.push(id),
          alive: () => !knobs.dead.has(id),
          dispose: async () => {}
        }
      }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let batches: Batches
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-master-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
  batches.attach()
  setBatches(batches)
  emits.clear()
  sends.clear()
  whispers.clear()
  spawns.clear()
  sendOpts.clear()
  marks.clear()
  Object.assign(knobs, { confirms: true, sendError: null, dead: new Set(), bootGate: null })
  interrupts.length = 0
})
afterEach(async () => {
  // A turn-complete arms the shared-context mirror's timer; it must not fire on a closed database.
  cancelMirrors()
  setBatches(null)
  batches.dispose()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const status = (id: string): string | undefined => store.getSession(id)?.status
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const idle = (id: string): void => emit(id, { type: 'status', status: 'idle' })
/** A child's turn ends the way the real driver ends it: turn-complete, then idle. */
const finish = (id: string): void => {
  emit(id, { type: 'turn-complete' } as AgentEvent)
  idle(id)
}

/** A project with a pinned master that has run one turn. */
async function pinnedMaster(): Promise<{ projectId: string; master: string }> {
  const ws = await registry.createWorkspace(root, 'ws')
  const project = await registry.createProject(ws.id, 'P', 'local')
  const master = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'chat', title: 'Master' })
  registry.setMaster(master.id, true)
  await registry.send(master.id, 'open the batch')
  await settle()
  return { projectId: project.id, master: master.id }
}
/** A batch child. No projectId: a turn-complete on a project thread arms the
 *  shared-context mirror's timer, which would fire after this test's database
 *  closed; the batch reads masterId alone. */
async function child(_projectId: string, masterId: string, title: string): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude', masterId, title })
  await registry.send(s.id, `work ${title}`)
  await settle()
  return s.id
}

describe('the watching master', () => {
  it('a master with no children idles as any thread; pinned while its harness booted, it hears the mechanics ahead of its first message', async () => {
    const { master } = await pinnedMaster()
    // The harness booted at create, before setMaster: the meta it holds has no pin, the live read has it, and the first send carried the words.
    expect(spawns.get(master)).toBe(1)
    expect(spawnedWith.get(master)?.isMaster).toBe(false)
    expect(isMasterSession(spawnedWith.get(master)!)).toBe(true)
    expect(sends.get(master)?.[0]).toContain('<master-pinned>')
    expect(sends.get(master)?.[0]?.endsWith('open the batch')).toBe(true)
    expect(status(master)).toBe('running')
    idle(master)
    await settle()
    expect(status(master)).toBe('idle')
  })

  it('with a child not done the master takes watching for idle; the batch closing idles it', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    expect(status(a)).toBe('running')
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    // The ledger keeps a watching master for the boot resume.
    expect(store.listResumeAfterBoot().some((r) => r.sessionId === master)).toBe(true)
    // The child settles: its report wakes the master; the engine runs with
    // nothing landed and reports done; the master's next turn end is idle.
    finish(a)
    await settle(80)
    expect(status(master)).toBe('running')
    expect(sends.get(master)?.some((t) => t.includes('<subagent-report>'))).toBe(true)
    idle(master)
    await settle(80)
    // The batch-done report wakes it once more, then it idles for good.
    const last = sends.get(master)?.at(-1) ?? ''
    if (status(master) === 'running') {
      expect(last).toContain('<batch-report>')
      idle(master)
      await settle()
    }
    expect(status(master)).toBe('idle')
    expect(batches.open(master)).toBe(false)
  })

  it('a watching master whose children are all deleted idles without a wake', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    await registry.delete(a)
    await settle(50)
    expect(status(master)).toBe('idle')
  })

  it("a person's message to a watching master starts a turn at once", async () => {
    const { projectId, master } = await pinnedMaster()
    await child(projectId, master, 'A')
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    await registry.send(master, 'how is it going?')
    await settle()
    expect(status(master)).toBe('running')
    expect(sends.get(master)?.at(-1)).toContain('how is it going?')
    expect(registry.queueList(master)).toEqual([])
  })
})

describe('the steer into a live master', () => {
  it('a queued message to a running master goes straight in as a user-steer, with its user row, and wakes a waiting wait_for_agent', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    expect(status(master)).toBe('running')
    const waiting = orchWaitForAgent(registry.get(master)!, { agentId: a })
    await settle()
    // The wait names the child on the master's meta while it holds.
    expect(registry.get(master)?.awaiting).toEqual([a])
    const added = registry.queueAdd(master, 'stop and report')
    expect(added.kind).toBe('steered')
    expect(registry.queueList(master)).toEqual([])
    expect(sends.get(master)?.at(-1)).toBe(wrapSteer('stop and report'))
    const rows = registry.eventsAfter(master, 0).filter((r) => r.event.type === 'user-text')
    expect((rows.at(-1)!.event as { text: string }).text).toBe('stop and report')
    const report = JSON.parse(await waiting) as { status: string; message: string }
    expect(report).toMatchObject({ status: 'steered', message: 'stop and report' })
    expect(registry.get(master)?.awaiting).toBeUndefined()
    // The child still runs; a later wait sees its settle.
    expect(status(a)).toBe('running')
  })

  it('a message with an attachment, and a plain queue to a non-master mid-turn, still queue', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const withFile = registry.queueAdd(master, 'see this', { attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] })
    expect(withFile.kind).toBe('queued')
    expect(registry.queueList(master)).toHaveLength(1)
    const plain = registry.queueAdd(a, 'later')
    expect(plain).toMatchObject({ kind: 'queued', item: { text: 'later' } })
    expect(registry.queueList(a)).toHaveLength(1)
    expect(sends.get(a)?.at(-1)).not.toContain('later')
  })

  it("a steer into a non-master mid-turn goes in with its user row and releases the parent's pending wait_for_agent", async () => {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    await registry.send(parent.id, 'go')
    await settle()
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    const waiting = orchWaitForAgent(registry.get(parent.id)!, { agentId: kid.id })
    await settle()
    expect(registry.get(parent.id)?.awaiting).toEqual([kid.id])
    const added = registry.queueAdd(parent.id, 'look at this first', { steer: true })
    expect(added.kind).toBe('steered')
    expect(registry.queueList(parent.id)).toEqual([])
    expect(sends.get(parent.id)?.at(-1)).toBe(wrapSteer('look at this first'))
    const rows = registry.eventsAfter(parent.id, 0).filter((r) => r.event.type === 'user-text')
    expect((rows.at(-1)!.event as { text: string }).text).toBe('look at this first')
    expect(JSON.parse(await waiting)).toMatchObject({ status: 'steered', message: 'look at this first' })
    expect(registry.get(parent.id)?.awaiting).toBeUndefined()
    expect(status(kid.id)).toBe('running')
  })

  it("a send into a running thread releases a pending wait too; a settle report carries the child's status", async () => {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    await registry.send(parent.id, 'go')
    await settle()
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    const waiting = orchWaitForAgent(registry.get(parent.id)!, { agentId: kid.id })
    await settle()
    await registry.send(parent.id, 'and this')
    expect(JSON.parse(await waiting)).toMatchObject({ status: 'steered', message: 'and this' })
    const again = orchWaitForAgent(registry.get(parent.id)!, { agentId: kid.id })
    await settle()
    finish(kid.id)
    expect(JSON.parse(await again)).toMatchObject({ agentId: kid.id, status: 'idle' })
  })
})

describe('a steer says where it stands', () => {
  const steerRows = (id: string) =>
    registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'steer' ? [{ state: r.event.state, how: r.event.how, reason: r.event.reason }] : []))
  const lastUser = (id: string) => registry.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text').at(-1)!.event as Extract<AgentEvent, { type: 'user-text' }>
  async function running(title = 'T'): Promise<string> {
    const s = await registry.create({ cwd: root, provider: 'claude', title })
    await registry.send(s.id, 'go')
    await settle()
    return s.id
  }

  it('the row carries the id, the harness reads the wrapped text with it, sent then received from the driver, once', async () => {
    const id = await running()
    expect(registry.queueAdd(id, 'use the other table', { steer: true }).kind).toBe('steered')
    await settle()
    const steerId = lastUser(id).steerId!
    expect(steerId).toMatch(/^[0-9a-f-]{36}$/)
    expect(sends.get(id)?.at(-1)).toBe(wrapSteer('use the other table'))
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId, notInTurn: expect.any(Function) })
    expect(steerRows(id)).toEqual([{ state: 'sent', how: undefined, reason: undefined }])
    emit(id, { type: 'steer', steerId, state: 'received', how: 'in-turn' })
    emit(id, { type: 'steer', steerId, state: 'received', how: 'in-turn' })
    expect(steerRows(id)).toEqual([
      { state: 'sent', how: undefined, reason: undefined },
      { state: 'received', how: 'in-turn', reason: undefined }
    ])
  })

  it("a master's steer carries its id too", async () => {
    const { master } = await pinnedMaster()
    registry.queueAdd(master, 'stop and report')
    await settle()
    expect(lastUser(master).steerId).toBeTruthy()
    expect(steerRows(master).map((r) => r.state)).toEqual(['sent'])
  })

  it('a harness gone mid-turn: a fresh harness takes the plain text with the same id, and its reply stamps next-turn', async () => {
    const id = await running()
    knobs.dead.add(id)
    registry.queueAdd(id, 'and this', { steer: true })
    await settle(60)
    const steerId = lastUser(id).steerId!
    expect(spawns.get(id)).toBe(2)
    expect(sends.get(id)?.at(-1)).toBe('and this')
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId, notInTurn: expect.any(Function) })
    expect(registry.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(2)
    emit(id, { type: 'steer', steerId, state: 'received', how: 'next-turn' })
    expect(steerRows(id).map((r) => `${r.state}${r.how ? ` ${r.how}` : ''}`)).toEqual(['sent', 'received next-turn'])
  })

  it('a harness that cannot take it mid-turn: queued with its id, then sent next turn and received at its first output', async () => {
    const id = await running()
    knobs.confirms = false
    knobs.sendError = 'cursor session is still running a turn'
    // The handle in place confirms; the refusal comes from its send.
    registry.queueAdd(id, 'later please', { steer: true })
    await settle()
    const steerId = lastUser(id).steerId!
    expect(steerRows(id).map((r) => r.state)).toEqual(['queued'])
    expect(registry.queueList(id)).toMatchObject([{ text: 'later please', steerId, stored: true }])
    knobs.sendError = null
    // The handle that takes the next turn does not confirm steers.
    await registry.disposeAll()
    finish(id)
    await settle(60)
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId, notInTurn: expect.any(Function) })
    expect(steerRows(id).map((r) => r.state)).toEqual(['queued', 'sent'])
    marks.get(id)!('first-content')
    expect(steerRows(id).map((r) => `${r.state}${r.how ? ` ${r.how}` : ''}`)).toEqual(['queued', 'sent', 'received next-turn'])
  })

  it('a steer still at sent when its turn settles is received at the next turn\'s first output', async () => {
    const id = await running()
    registry.queueAdd(id, 'note this', { steer: true })
    await settle()
    marks.get(id)!('first-content')
    expect(steerRows(id).map((r) => r.state)).toEqual(['sent'])
    finish(id)
    await registry.send(id, 'next')
    await settle()
    marks.get(id)!('first-content')
    expect(steerRows(id).map((r) => `${r.state}${r.how ? ` ${r.how}` : ''}`)).toEqual(['sent', 'received next-turn'])
  })

  it('a fresh harness stopped while it boots: not delivered, with the reason', async () => {
    const id = await running()
    let release!: () => void
    knobs.bootGate = new Promise((r) => (release = r))
    knobs.dead.add(id)
    registry.queueAdd(id, 'and this', { steer: true })
    await settle()
    await registry.interrupt(id)
    release()
    await settle(60)
    expect(steerRows(id).at(-1)).toMatchObject({ state: 'failed', reason: 'the thread was stopped before its harness started' })
  })

  it('Send now on a queued item with an attachment steers it: the row carries the id and the file, the harness reads it wrapped', async () => {
    const id = await running()
    const added = registry.queueAdd(id, 'see this', { attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] })
    expect(added.kind).toBe('queued')
    if (added.kind !== 'queued') return
    await registry.queueSteer(id, added.item.id)
    await settle()
    const row = lastUser(id)
    expect(row).toMatchObject({ text: 'see this', attachments: [{ path: '/x.png' }] })
    expect(row.steerId).toBeTruthy()
    expect(sends.get(id)?.at(-1)).toBe(wrapSteer('see this'))
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId: row.steerId, notInTurn: expect.any(Function) })
    expect(steerRows(id).map((r) => r.state)).toEqual(['sent'])
  })

  it('a steer into a turn waiting on his card is a steer too: queued by the host, sent on, stamped sent', async () => {
    const id = await running()
    emit(id, { type: 'status', status: 'waiting' })
    const added = registry.queueAdd(id, 'also check the log', { steer: true })
    expect(added.kind).toBe('queued')
    if (added.kind !== 'queued') return
    await registry.queueSteer(id, added.item.id)
    await settle()
    const row = lastUser(id)
    expect(row.steerId).toBeTruthy()
    expect(sends.get(id)?.at(-1)).toBe(wrapSteer('also check the log'))
    expect(steerRows(id).map((r) => r.state)).toEqual(['sent'])
  })

  it('a question to an idle thread: the row says so and the harness reads it wrapped as one', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, 'is it deployed?', { ask: true })
    await settle()
    expect(lastUser(s.id)).toMatchObject({ text: 'is it deployed?', ask: true })
    expect(sends.get(s.id)?.at(-1)).toContain(wrapAsk('is it deployed?'))
  })

  it('a question whose turn came back silent is sent again as a question', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, 'is it deployed?', { ask: true })
    await settle()
    ;(registry as unknown as { recoverSilence(id: string): void }).recoverSilence(s.id)
    const held = registry.queueList(s.id)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ text: 'is it deployed?', ask: true, stored: true })
  })

  it('a question into a master waiting on its threads ends the wait as a question, never as an order', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const waiting = orchWaitForAgent(registry.get(master)!, { agentId: a })
    await settle()
    expect(registry.queueAdd(master, 'which are left?', { ask: true }).kind).toBe('steered')
    expect(sends.get(master)?.at(-1)).toBe(wrapSteer('which are left?', true))
    const report = JSON.parse(await waiting)
    expect(report).toMatchObject({ status: 'steered', message: 'which are left?' })
    expect(report.note).toMatch(/asked a question into your turn; answer it, change nothing and start nothing/)
    expect(report.note).not.toMatch(/act on it/)
  })

  it('a turn a question opened arms no completed-turn pass and opens no new pass; an order after it does', async () => {
    const ws = await registry.createWorkspace(root, 'ws-pass')
    registry.setTurnPass(ws.id, { verify: true, build: false, commit: 'off' })
    const s = await registry.create({ cwd: root, provider: 'claude', workspaceId: ws.id, threadType: 'implementation', title: 'Build' })
    const pending = (registry as unknown as { passPending: Map<string, unknown> }).passPending
    await registry.send(s.id, 'is it deployed?', { ask: true, newPass: true })
    await settle()
    expect(lastUser(s.id)).toMatchObject({ ask: true, newPass: false })
    expect(sends.get(s.id)?.at(-1)).not.toContain('<new-pass>')
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    expect(pending.has(s.id)).toBe(false)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle()
    await registry.send(s.id, 'deploy it')
    await settle()
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    expect(pending.has(s.id)).toBe(true)
  })

  it('a typed command is never a question: it goes as typed, and its row carries no mark', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, '/compact', { ask: true })
    await settle()
    expect(lastUser(s.id).ask).toBeUndefined()
    expect(sends.get(s.id)?.at(-1)).not.toContain('<user-question>')
    expect(sends.get(s.id)?.at(-1)).toContain('/compact')
  })

  it('a question into a running turn is a steer that says it is a question, live or sent on from the queue', async () => {
    const id = await running()
    expect(registry.queueAdd(id, 'which are left?', { steer: true, ask: true }).kind).toBe('steered')
    await settle()
    expect(lastUser(id)).toMatchObject({ text: 'which are left?', ask: true })
    expect(sends.get(id)?.at(-1)).toBe(wrapSteer('which are left?', true))
    const added = registry.queueAdd(id, 'and this one?', { ask: true, attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] })
    if (added.kind !== 'queued') throw new Error('expected a queued item')
    expect(added.item.ask).toBe(true)
    await registry.queueSteer(id, added.item.id)
    await settle()
    expect(lastUser(id)).toMatchObject({ text: 'and this one?', ask: true })
    expect(sends.get(id)?.at(-1)).toBe(wrapSteer('and this one?', true))
  })

  it('a plain send carries no id and stamps nothing', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, 'hello')
    await settle()
    expect(lastUser(s.id).steerId).toBeUndefined()
    expect(sendOpts.get(s.id)?.at(-1)).toBeUndefined()
    expect(steerRows(s.id)).toEqual([])
  })
})

describe('pause and resume cascade', () => {
  it('pausing the master pauses every root of its batch; resuming resumes them; a subagent of a child follows its root', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const b = await child(projectId, master, 'B')
    const sub = await registry.create({ cwd: root, provider: 'claude', parentId: a })
    await registry.send(sub.id, 'sub work')
    await settle()
    const plain = await registry.create({ cwd: root, provider: 'claude', title: 'Plain' })
    await registry.send(plain.id, 'unrelated')
    await settle()
    await registry.pauseRun(master)
    expect([master, a, b, sub.id].map(status)).toEqual(['paused', 'paused', 'paused', 'paused'])
    expect(status(plain.id)).toBe('running')
    expect(interrupts).toEqual(expect.arrayContaining([master, a, b, sub.id]))
    await registry.resumePausedRun(master)
    await settle(50)
    expect([master, a, b].map(status).every((s) => s !== 'paused')).toBe(true)
  })

  it("pausing and resuming the master reach the batch's threads on other hosts through the engine's cascade", async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const acts: string[] = []
    const far = {
      children: () => [{ environmentId: 'env_m', sessionId: 'x', title: 'Far', kind: 'started' as const, status: 'running' as const, cwd: '/x', provider: 'codex', model: 'g', agentType: 'implementer', masterId: master, seenAt: 1 }],
      refresh: async () => ({ children: [], unreachable: [] }),
      act: async (_m: string, action: string) => (acts.push(action), { succeeded: ['env_m:x'], failed: [] }),
      adopt: async () => ({ adopted: [], refused: [] })
    }
    batches.dispose()
    batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master', remote: far })
    batches.attach()
    setBatches(batches)
    await registry.pauseRun(master)
    expect([master, a].map(status)).toEqual(['paused', 'paused'])
    await registry.resumePausedRun(master)
    await settle(50)
    expect(acts).toEqual(['pause', 'resume'])
    // A child alone never cascades.
    await registry.pauseRun(a)
    expect(acts).toEqual(['pause', 'resume'])
  })

  it('pausing a child alone never touches its master or its siblings', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const b = await child(projectId, master, 'B')
    await registry.pauseRun(a)
    expect([master, a, b].map(status)).toEqual(['running', 'paused', 'running'])
  })
})

describe('the batch follows the starter', () => {
  it("create from a master carries the master's id; from a batch root it inherits; from a plain thread nothing; an explicit masterId wins", async () => {
    const { master } = await pinnedMaster()
    const plan = await registry.create({ cwd: root, provider: 'claude', startedBy: master, title: 'Plan' })
    expect(plan).toMatchObject({ masterId: master, startedBy: master })
    const build = await registry.create({ cwd: root, provider: 'claude', startedBy: plan.id, title: 'Build' })
    expect(build).toMatchObject({ masterId: master, startedBy: plan.id })
    const chat = await registry.create({ cwd: root, provider: 'claude', title: 'Chat' })
    const loose = await registry.create({ cwd: root, provider: 'claude', startedBy: chat.id, title: 'Loose' })
    expect(loose).toMatchObject({ masterId: null, startedBy: chat.id })
    const other = await registry.create({ cwd: root, provider: 'claude', startedBy: plan.id, masterId: chat.id, title: 'Other' })
    expect(other.masterId).toBe(chat.id)
  })

  it('a Codex master reads the master block in its first message, and a pin after it in the conversation, whatever its harness did', async () => {
    const born = await registry.create({ cwd: root, provider: 'codex', title: 'Born', master: true })
    await registry.send(born.id, 'go')
    await settle()
    expect(sends.get(born.id)?.[0]).toContain('## You are a master thread')
    expect(sends.get(born.id)?.[0]).not.toContain('<master-pinned>')
    // Pinned once past its first message, idle with its harness up: a resumed Codex session never re-reads a prompt, so the pin rides ahead of the next message.
    const t = await registry.create({ cwd: root, provider: 'codex', title: 'T' })
    await registry.send(t.id, 'go')
    await settle()
    idle(t.id)
    await settle()
    registry.setMaster(t.id, true)
    await settle()
    await registry.send(t.id, 'again')
    await settle()
    expect(sends.get(t.id)?.at(-1)).toContain('<master-pinned>')
  })

  it('a thread pinned or unpinned mid-turn hears the change in the turn; pinned once booted and idle, its next send spawns a harness with the pin; a flip-flop leaves no stale line', async () => {
    const t = await registry.create({ cwd: root, provider: 'claude', title: 'T' })
    await registry.send(t.id, 'go')
    await settle()
    expect(status(t.id)).toBe('running')
    registry.setMaster(t.id, true)
    await settle()
    expect(spawns.get(t.id)).toBe(1)
    // Into the live turn as a host line, never a message of its own.
    expect(sends.get(t.id)).toEqual(['go'])
    expect(whispers.get(t.id)?.at(-1)).toContain('<master-pinned>')
    expect(whispers.get(t.id)?.at(-1)).toContain('## You are a master thread')
    registry.setMaster(t.id, false)
    await settle()
    expect(whispers.get(t.id)?.at(-1)).toContain('<master-unpinned>')
    // Idle with its harness up: the pin drops the handle, and the next send spawns one that knows the pin.
    idle(t.id)
    await settle()
    registry.setMaster(t.id, true)
    await settle()
    await registry.send(t.id, 'again')
    await settle()
    expect(spawns.get(t.id)).toBe(2)
    expect(spawnedWith.get(t.id)?.isMaster).toBe(true)
    expect(sends.get(t.id)?.at(-1)).toBe('again')
    // Unpinned while idle, then pinned again before any message: the held unpin line is withdrawn, the pin drops the handle.
    idle(t.id)
    await settle()
    registry.setMaster(t.id, false)
    registry.setMaster(t.id, true)
    await settle()
    expect(registry.heldNotices(t.id)).toEqual([])
    await registry.send(t.id, 'once more')
    await settle()
    expect(spawns.get(t.id)).toBe(3)
    expect(sends.get(t.id)?.at(-1)).toBe('once more')
  })

  it('unpinning once booted drops the handle too, idle or watching, so the next send spawns a plain harness with its editing tools back', async () => {
    const { master } = await pinnedMaster()
    const a = await child('p', master, 'A')
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    const spawned = spawns.get(master)!
    registry.setMaster(master, false)
    await settle()
    expect(status(master)).toBe('idle')
    expect(registry.liveIds().has(master)).toBe(false)
    expect(registry.heldNotices(master)).toEqual([])
    await registry.send(master, 'carry on as a thread')
    await settle()
    expect(spawns.get(master)).toBe(spawned + 1)
    expect(spawnedWith.get(master)?.isMaster).toBe(false)
    expect(sends.get(master)?.at(-1)).toBe('carry on as a thread')
    // Idle and pinned again, then unpinned while idle: the same drop.
    idle(master)
    await settle()
    registry.setMaster(master, true)
    await registry.send(master, 'as master')
    await settle()
    expect(spawnedWith.get(master)?.isMaster).toBe(true)
    idle(master)
    await settle()
    registry.setMaster(master, false)
    await settle()
    expect(registry.liveIds().has(master)).toBe(false)
    await registry.send(master, 'as a thread')
    await settle()
    expect(spawnedWith.get(master)?.isMaster).toBe(false)
    expect(sends.get(master)?.at(-1)).toBe('as a thread')
    void a
  })

  it('session.create with master pins the thread before its first spawn: the prompt carries the master block, no pin notice follows', async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    const meta = await registry.createSession({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'chat', master: true, firstMessage: 'run the batch' })
    expect(meta.isMaster).toBe(true)
    expect(store.getSession(meta.id)?.isMaster).toBe(true)
    await settle()
    expect(spawns.get(meta.id)).toBe(1)
    const spawned = spawnedWith.get(meta.id)!
    expect(spawned.isMaster).toBe(true)
    expect(mechanicsFor(spawned)).toContain(MASTER_MECHANICS)
    expect(sends.get(meta.id)?.join('\n')).not.toContain('<master-pinned>')
    expect(registry.isMaster(meta.id)).toBe(true)
    const plain = await registry.createSession({ cwd: root, provider: 'claude', threadType: 'chat', firstMessage: 'hello' })
    expect(plain.isMaster ?? false).toBe(false)
    await expect(registry.create({ cwd: root, provider: 'claude', parentId: meta.id, master: true })).rejects.toThrow(/root thread/)
  })

  it('setMaster pins and unpins a root, refuses a subagent, and pushes the meta', async () => {
    const t = await registry.create({ cwd: root, provider: 'claude', title: 'T' })
    const pushed: boolean[] = []
    const off = registry.onMeta((m) => {
      if (m.id === t.id) pushed.push(!!m.isMaster)
    })
    registry.setMaster(t.id, true)
    expect(registry.isMaster(t.id)).toBe(true)
    registry.setMaster(t.id, true)
    registry.setMaster(t.id, false)
    expect(registry.isMaster(t.id)).toBe(false)
    expect(pushed).toEqual([true, false])
    off()
    const sub = await registry.create({ cwd: root, provider: 'claude', parentId: t.id, title: 'Sub' })
    expect(() => registry.setMaster(sub.id, true)).toThrow(/subagent/)
    expect(() => registry.setMaster('nope', true)).toThrow(/unknown session/)
  })
})

/** A code chat in a project, one turn in and still running: where a chat calls app_start_thread from. */
async function chatMidTurn(provider: 'claude' | 'codex' = 'claude'): Promise<{ projectId: string; chat: string }> {
  const ws = await registry.createWorkspace(root, 'ws')
  const project = await registry.createProject(ws.id, 'P', 'local')
  const chat = await registry.create({ cwd: root, provider, projectId: project.id, threadType: 'chat', title: 'Chat' })
  await registry.send(chat.id, 'fix the two bugs, one thread each')
  await settle()
  return { projectId: project.id, chat: chat.id }
}
const startFrom = (id: string, over: Partial<Parameters<typeof appStartThread>[2]> = {}): ReturnType<typeof appStartThread> =>
  appStartThread(registry, registry.get(id)!, { threadType: 'implementation', provider: 'claude', model: 'claude-haiku-5-5', firstMessage: 'fix it', ...over })

describe('a chat pins itself (docs/master-threads.md)', () => {
  it("a code chat's first app_start_thread pins it: the thread carries its id, the turn hears <master-pinned> with where its batch tools are, and its next turn boots a master's harness", async () => {
    const { chat } = await chatMidTurn()
    expect(registry.isMaster(chat)).toBe(false)
    const started = await startFrom(chat)
    expect(typeof started).toBe('object')
    const child = registry.get((started as { threadId: string }).threadId)!
    expect(registry.isMaster(chat)).toBe(true)
    expect(child).toMatchObject({ masterId: chat, startedBy: chat })
    await settle()
    // Into the live turn, never a message of its own; the harness it runs on listed the batch tools deferred.
    expect(sends.get(chat)).toHaveLength(1)
    const heard = whispers.get(chat)?.at(-1) ?? ''
    expect(heard).toContain('<master-pinned>')
    expect(heard).toContain('This chat started a thread, so it is now a master thread')
    expect(heard).toContain(MASTER_MECHANICS)
    expect(heard).toContain(MASTER_TOOLS_DEFERRED)
    // A second start pins nothing again and says nothing more.
    const said = whispers.get(chat)!.length
    await startFrom(chat, { title: 'Second' })
    await settle()
    expect(whispers.get(chat)).toHaveLength(said)
    // The turn ends over a live batch: watching, on the harness that sat through the pin; the wake boots one spawned as a master.
    expect(spawnedWith.get(chat)?.isMaster ?? false).toBe(false)
    idle(chat)
    await settle()
    expect(status(chat)).toBe('watching')
    await registry.send(chat, 'how is it going?')
    await settle()
    expect(spawns.get(chat)).toBe(2)
    expect(spawnedWith.get(chat)?.isMaster).toBe(true)
    expect(mechanicsFor(spawnedWith.get(chat)!)).toContain(MASTER_MECHANICS)
  })

  it('Remove as master stays his: a chat he unpinned does not pin itself again, and his own pin clears that', async () => {
    const { chat } = await chatMidTurn()
    await startFrom(chat)
    expect(registry.isMaster(chat)).toBe(true)
    registry.setMaster(chat, false)
    const later = await startFrom(chat, { title: 'Later' })
    expect(registry.isMaster(chat)).toBe(false)
    expect(registry.get((later as { threadId: string }).threadId)?.masterId ?? null).toBe(null)
    registry.setMaster(chat, true)
    registry.setMaster(chat, false)
    expect(registry.selfPin(chat)).toBe(null)
    registry.setMaster(chat, true)
    expect(registry.isMaster(chat)).toBe(true)
    // The mark goes with the thread.
    registry.setMaster(chat, false)
    expect(store.getSetting(`master-declined:${chat}`)).toBe('1')
    await registry.delete(chat)
    expect(store.getSetting(`master-declined:${chat}`) ?? null).toBe(null)
  })

  it('a start that is refused leaves a chat a chat: no pin, no notice; the retry that goes through pins it', async () => {
    const { chat } = await chatMidTurn()
    const pushed: boolean[] = []
    const off = registry.onMeta((m) => {
      if (m.id === chat) pushed.push(!!m.isMaster)
    })
    const refuse = vi.spyOn(registry, 'startWith').mockRejectedValueOnce(new Error('the first message was refused'))
    await expect(startFrom(chat)).rejects.toThrow(/refused/)
    refuse.mockRestore()
    await settle()
    expect(registry.isMaster(chat)).toBe(false)
    expect(whispers.get(chat) ?? []).toEqual([])
    // Whatever push carried the pin while the start was under way, the last one takes it back.
    expect(pushed.at(-1) ?? false).toBe(false)
    expect(registry.batchChildren(chat)).toEqual([])
    const started = await startFrom(chat)
    await settle()
    expect(registry.isMaster(chat)).toBe(true)
    expect(registry.get((started as { threadId: string }).threadId)?.masterId).toBe(chat)
    expect(whispers.get(chat)?.at(-1)).toContain('<master-pinned>')
    expect(pushed).toContain(true)
    off()
  })

  it('a thread that was made and then failed its first turn is a batch thread all the same: the chat is its master', async () => {
    const { chat } = await chatMidTurn()
    knobs.sendError = 'the harness would not take it'
    await expect(startFrom(chat)).rejects.toThrow(/would not take it/)
    knobs.sendError = null
    await settle()
    expect(registry.batchChildren(chat)).toHaveLength(1)
    expect(registry.isMaster(chat)).toBe(true)
    expect(whispers.get(chat)?.at(-1)).toContain('<master-pinned>')
  })

  it('starts of one turn share the pin: one refused takes it from none that went through, in either order, and it is told once', async () => {
    const { chat } = await chatMidTurn()
    // The first start is still out (a far host thinking it over) while the second goes through, then the first is refused.
    const first = registry.selfPin(chat)!
    const second = await startFrom(chat, { title: 'Went through' })
    expect(registry.get((second as { threadId: string }).threadId)?.masterId).toBe(chat)
    first.refused()
    await settle()
    expect(registry.isMaster(chat)).toBe(true)
    expect((whispers.get(chat) ?? []).filter((t) => t.includes('<master-pinned>'))).toHaveLength(1)

    // The other order, both on far hosts (no thread of the batch on this one): the first is refused while the second is still out.
    const other = await registry.create({ cwd: root, provider: 'claude', projectId: registry.get(chat)!.projectId, threadType: 'chat', title: 'Other chat' })
    await registry.send(other.id, 'two threads on the Mac')
    await settle()
    const a = registry.selfPin(other.id)!
    const b = registry.selfPin(other.id)!
    a.refused()
    expect(registry.isMaster(other.id)).toBe(true)
    b.started()
    await settle()
    expect(registry.isMaster(other.id)).toBe(true)
    expect((whispers.get(other.id) ?? []).filter((t) => t.includes('<master-pinned>'))).toHaveLength(1)
    // And when every one of them is refused, the chat is a chat again.
    const third = await registry.create({ cwd: root, provider: 'claude', projectId: registry.get(chat)!.projectId, threadType: 'chat', title: 'Third chat' })
    const c = registry.selfPin(third.id)!
    const d = registry.selfPin(third.id)!
    c.refused()
    d.refused()
    expect(registry.isMaster(third.id)).toBe(false)
    expect(registry.selfPin(third.id)).not.toBe(null)
  })

  it("his own unpin while the start was under way stands: the start's end tells nothing and takes nothing back", async () => {
    const { chat } = await chatMidTurn()
    const pin = registry.selfPin(chat)!
    expect(registry.isMaster(chat)).toBe(true)
    registry.setMaster(chat, false)
    pin.started()
    await settle()
    expect(registry.isMaster(chat)).toBe(false)
    expect((whispers.get(chat) ?? []).some((t) => t.includes('This chat started a thread'))).toBe(false)
  })

  it("the pin never costs the chat its own background work: the harness that sat through it stays until that work is done", async () => {
    const { chat } = await chatMidTurn()
    await startFrom(chat)
    emit(chat, { type: 'background-tasks', tasks: ['bun run build'], items: [{ id: 't1', label: 'bun run build', kind: 'shell', startedAt: 1 }] } as AgentEvent)
    emit(chat, { type: 'status', status: 'watching' })
    await settle()
    await registry.send(chat, 'how is it going?')
    await settle()
    // Still the first harness: a fresh one would have taken the build with it.
    expect(spawns.get(chat)).toBe(1)
    // The task ends and the turn settles: the next turn boots a master's harness.
    emit(chat, { type: 'background-tasks', tasks: [], items: [] } as AgentEvent)
    emit(chat, { type: 'status', status: 'watching' })
    await settle()
    await registry.send(chat, 'and now?')
    await settle()
    expect(spawns.get(chat)).toBe(2)
    expect(spawnedWith.get(chat)?.isMaster).toBe(true)
  })

  it('a hand pin mid-turn on a harness that never listed the batch tools says nothing of tool search', async () => {
    const t = await registry.create({ cwd: root, provider: 'claude', threadType: 'implementation', title: 'Impl' })
    await registry.send(t.id, 'go')
    await settle()
    registry.setMaster(t.id, true)
    await settle()
    expect(whispers.get(t.id)?.at(-1)).toContain('<master-pinned>')
    expect(whispers.get(t.id)?.at(-1)).not.toContain(MASTER_TOOLS_DEFERRED)
  })

  it('who never pins itself: a Work chat, a marked code thread, a chat in a batch, a chat with no project, another type, a subagent', async () => {
    const chat = { threadType: 'chat', parentId: null, isMaster: false, masterId: null, projectId: 'p' } as const
    expect(chatPinsItself(chat)).toBe(true)
    expect(chatPinsItself({ ...chat, scope: 'work' })).toBe(false)
    expect(chatPinsItself({ ...chat, linkFrom: { by: 'thread' } as SessionMeta['linkFrom'] })).toBe(false)
    expect(chatPinsItself({ ...chat, masterId: 'm' })).toBe(false)
    expect(chatPinsItself({ ...chat, projectId: null })).toBe(false)
    expect(chatPinsItself({ ...chat, threadType: 'implementation' })).toBe(false)
    expect(chatPinsItself({ ...chat, parentId: 'x' })).toBe(false)
    expect(chatPinsItself({ ...chat, isMaster: true })).toBe(false)
    // On the registry: an implementation thread's start leaves it what it was, and a batch chat's start follows its batch.
    const { master } = await pinnedMaster()
    const impl = await registry.create({ cwd: root, provider: 'claude', projectId: registry.get(master)!.projectId, threadType: 'implementation', title: 'Impl' })
    await startFrom(impl.id)
    expect(registry.isMaster(impl.id)).toBe(false)
    const inBatch = await registry.create({ cwd: root, provider: 'claude', projectId: registry.get(master)!.projectId, threadType: 'chat', masterId: master, title: 'Batch chat' })
    const fromBatch = await startFrom(inBatch.id)
    expect(registry.isMaster(inBatch.id)).toBe(false)
    expect(registry.get((fromBatch as { threadId: string }).threadId)?.masterId).toBe(master)
  })

  it('asked to start a master, a chat stays a chat: the new thread is a top master with the default steps, in no batch', async () => {
    const { chat } = await chatMidTurn()
    const started = await startFrom(chat, { threadType: 'chat', master: true, title: 'Runs the batch' })
    const made = registry.get((started as { threadId: string }).threadId)!
    expect(registry.isMaster(chat)).toBe(false)
    expect(made).toMatchObject({ isMaster: true, masterId: null, startedBy: chat })
    expect(batches.get(made.id).steps.map((s) => s.kind)).toEqual(['land', 'gate', 'release'])
  })

  it('the batch tools a harness lists: a master\'s own, every one deferred for a chat that may pin itself, none for any other thread', () => {
    const all = ['batch_rules', 'batch_gate', 'deploy_watch', 'adopt_thread', 'archive_threads', 'needs_you']
    expect(batchToolsFor({ master: true, fenced: false, mayPin: false })).toEqual(all)
    // A master whose batch came from a job has no early gate and no deploy watch.
    expect(batchToolsFor({ master: true, fenced: true, mayPin: false })).toEqual(['batch_rules', 'adopt_thread', 'archive_threads', 'needs_you'])
    expect(batchToolsFor({ master: false, fenced: false, mayPin: true })).toEqual(all)
    expect(batchToolsFor({ master: false, fenced: false, mayPin: false })).toEqual([])
    // The notice names every one of them for tool search.
    for (const name of all) expect(MASTER_TOOLS_DEFERRED).toContain(`mcp__app__${name}`)
  })

  it('a Codex chat pins itself too and hears it with no word of tool search: its bridge lists every tool', async () => {
    const { chat } = await chatMidTurn('codex')
    await startFrom(chat)
    await settle()
    expect(registry.isMaster(chat)).toBe(true)
    const heard = whispers.get(chat)?.at(-1) ?? ''
    expect(heard).toContain('<master-pinned>')
    expect(heard).not.toContain(MASTER_TOOLS_DEFERRED)
  })
})

describe('the master edits until a thread is live', () => {
  it('no refusal for a thread that is no master, nor for a master with no thread or none live; a live, queued or paused thread refuses, and the tools come back when it is done', async () => {
    const { projectId, master } = await pinnedMaster()
    const plain = await registry.create({ cwd: root, provider: 'claude', title: 'Plain' })
    expect(masterEditRefusal(plain)).toBe(null)
    expect(masterEditRefusal(registry.get(master)!)).toBe(null)
    const a = await child(projectId, master, 'A')
    expect(status(a)).toBe('running')
    expect(masterEditRefusal(registry.get(master)!)).toMatch(/Batch thread "A" \(.+\) is live, and while one is the master does not edit/)
    expect(batches.liveChild(master)?.id).toBe(a)
    finish(a)
    await settle()
    expect(batches.liveChild(master)).toBe(null)
    expect(masterEditRefusal(registry.get(master)!)).toBe(null)
    // Read off the live row: a harness spawned before the pin is held to the rule the moment the thread is a master.
    const stale = { ...registry.get(master)!, isMaster: false }
    const b = await child(projectId, master, 'B')
    expect(masterEditRefusal(stale)).toContain('"B"')
    store.updateSession(b, { status: 'paused' })
    expect(masterEditRefusal(stale)).toContain('"B"')
    store.updateSession(b, { status: 'queued' })
    expect(masterEditRefusal(stale)).toContain('"B"')
    store.updateSession(b, { status: 'error' })
    expect(masterEditRefusal(stale)).toBe(null)
  })

  it('the master block says so, and the pin notice with it', () => {
    expect(MASTER_MECHANICS).toContain('While a batch thread is live you do not edit code')
    expect(MASTER_MECHANICS).toContain('with none live, a small fix is yours')
    expect(MASTER_MECHANICS).not.toContain('never edit code yourself')
  })
})

describe('sub-masters (docs/master-threads.md)', () => {
  /** A master started by the master, one turn in. */
  async function subMaster(master: string): Promise<string> {
    const started = await startFrom(master, { threadType: 'chat', master: true, title: 'Sub', firstMessage: 'run the side quest' })
    await settle()
    return (started as { threadId: string }).threadId
  }

  it("a master a master starts is a thread of its batch whose own steps are land alone; a top master's stay land, gate, release", async () => {
    const { master } = await pinnedMaster()
    const sub = await subMaster(master)
    expect(registry.get(sub)).toMatchObject({ isMaster: true, masterId: master, startedBy: master })
    expect(batches.get(sub).rules).toEqual(SUB_MASTER_BATCH_RULES)
    expect(batches.get(sub).steps.map((s) => s.kind)).toEqual(['land'])
    expect(batches.get(master).steps.map((s) => s.kind)).toEqual(['land', 'gate', 'release'])
    // It reads the sub-master's line with the master block; the top master does not.
    expect(mechanicsFor(registry.get(sub)!)).toContain(SUB_MASTER_MECHANICS)
    expect(mechanicsFor(registry.get(master)!)).not.toContain(SUB_MASTER_MECHANICS)
    // Its master may still say so: the rules are its to set when told.
    expect(batches.rulesTool(registry.get(sub)!, { steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'gate', name: 'Gate', kind: 'gate' }] })).toContain('Rules set')
  })

  it("its settles and its status reach the top master as a batch thread's do, and the batch above ends only when its own batch has", async () => {
    const { master } = await pinnedMaster()
    const sub = await subMaster(master)
    const leaf = await child('p', sub, 'Leaf')
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    // The sub-master's turn ends over its live thread: watching, and the top master hears that settle.
    finish(sub)
    await settle()
    expect(status(sub)).toBe('watching')
    const report = sends.get(master)?.at(-1) ?? ''
    expect(report).toContain('<subagent-report>')
    expect(report).toContain(`batch thread "Sub" (${sub}, chat) settled with status watching`)
    const rows = JSON.parse(await orchListAgents(registry.get(master)!)) as { agentId: string; kind: string; status: string }[]
    expect(rows.find((r) => r.agentId === sub)).toMatchObject({ kind: 'thread', status: 'watching' })
    idle(master)
    await settle()
    // He stops the sub-master: idle over an open batch. The batch above does not count it done.
    store.updateSession(sub, { status: 'idle' })
    expect(batches.open(sub)).toBe(true)
    expect(batches.get(master).done).not.toContain(sub)
    expect(batches.open(master)).toBe(true)
    void leaf
  })

  it("a landing in a sub-master's batch reopens the end of the batch above, and its subjects reach that batch's release notes", async () => {
    const { master } = await pinnedMaster()
    const sub = await subMaster(master)
    const leaf = await child('p', sub, 'Leaf')
    const own = await child('p', master, 'Own')
    const rowOf = (id: string): StoredBatch => (batches as unknown as { row(id: string): StoredBatch }).row(id)
    batches.landed({ session: registry.get(own)!, branch: 'own', target: 'master', sha: 'a'.repeat(40), subjects: ['Own work'] })
    // As after the top batch's end ran: nothing armed, the gate passed.
    const above = rowOf(master)
    above.armed = false
    above.steps.find((s) => s.kind === 'gate')!.status = 'passed'
    batches.landed({ session: registry.get(leaf)!, branch: 'leaf', target: 'master', sha: 'b'.repeat(40), subjects: ['Leaf work'] })
    expect(batches.get(sub).landed).toEqual([leaf])
    expect(batches.get(master).landed).toEqual([own])
    expect(rowOf(master).armed).toBe(true)
    expect(batches.get(master).steps.find((s) => s.kind === 'gate')?.status).toBe('pending')
    // The row above keeps the landing itself, so the notes outlast an archived sub-master and an early gate counts it.
    expect(rowOf(master).below).toEqual({ [leaf]: ['Leaf work'] })
    await registry.setArchived(sub, true)
    const notes = batches.notes(registry.get(master)!, rowOf(master))
    expect(notes).toContain('Own work')
    expect(notes).toContain('Leaf work')
  })

  it("a sub-master of another project keeps its landings to itself: the batch above gates its own checkout", async () => {
    const { master } = await pinnedMaster()
    const ws = registry.listWorkspaces()[0]!
    const other = await registry.createProject(ws.id, 'Q', 'local')
    const started = await startFrom(master, { threadType: 'chat', master: true, title: 'Elsewhere', projectId: other.id, firstMessage: 'run it there' })
    const sub = (started as { threadId: string }).threadId
    await settle()
    const leaf = await child('q', sub, 'Leaf')
    batches.landed({ session: registry.get(leaf)!, branch: 'leaf', target: 'master', sha: 'b'.repeat(40), subjects: ['Leaf work'] })
    const above = (batches as unknown as { row(id: string): StoredBatch }).row(master)
    expect(above.below).toEqual({})
    expect(batches.get(sub).landed).toEqual([leaf])
  })

  it("an early gate above counts a landing from below only once it is in this checkout: one pushed on another host does not admit it", async () => {
    const { master } = await pinnedMaster()
    const rowOf = (id: string): StoredBatch => (batches as unknown as { row(id: string): StoredBatch }).row(id)
    rowOf(master).below = { 'env_1gP-MhkVVRaMwHbVCysYow:farleaf': ['Far work'] }
    expect(await batches.gate(registry.get(master)!)).toMatch(/^refused: nothing has landed yet/)
    rowOf(master).below = { 'env_1gP-MhkVVRaMwHbVCysYow:farleaf': ['Far work'], 'near-leaf': ['Near work'] }
    expect(await batches.gate(registry.get(master)!)).not.toMatch(/nothing has landed/)
  })

  it("a red each-landing step of a sub-master's is a report, not a stop: its closed batch is done above", async () => {
    const { master } = await pinnedMaster()
    const sub = await subMaster(master)
    batches.setRules(sub, { steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'smoke', name: 'Smoke', kind: 'shell', run: 'false', when: 'each-landing' }] })
    const leaf = await child('p', sub, 'Leaf')
    finish(leaf)
    finish(sub)
    await settle(80)
    const row = (batches as unknown as { row(id: string): StoredBatch }).row(sub)
    row.steps.find((s) => s.id === 'smoke')!.status = 'failed'
    // Its thread's settle and its batch's done report each woke it: those turns end too.
    for (let i = 0; i < 4 && status(sub) === 'running'; i++) {
      finish(sub)
      await settle(60)
    }
    expect(status(sub)).toBe('idle')
    expect(batches.open(sub)).toBe(false)
    expect(batches.get(master).done).toContain(sub)
  })

  it("a sub-master stopped on a red step is not done above, and its master does not edit over it", async () => {
    const { master } = await pinnedMaster()
    const sub = await subMaster(master)
    const leaf = await child('p', sub, 'Leaf')
    finish(leaf)
    finish(sub)
    await settle(60)
    // As after its land step failed (a held merge that would not go in): the engine disarmed, every thread idle.
    const row = (batches as unknown as { row(id: string): StoredBatch }).row(sub)
    row.armed = false
    row.steps.find((s) => s.kind === 'land')!.status = 'failed'
    store.updateSession(sub, { status: 'idle' })
    expect(batches.open(sub)).toBe(false)
    expect(batches.get(master).done).not.toContain(sub)
    expect(batches.liveChild(master)?.id).toBe(sub)
    expect(masterEditRefusal(registry.get(master)!)).toContain('"Sub"')
  })
})

describe('a batch where nothing can land', () => {
  it('a chat that pinned itself by starting a research thread runs no gate and no release when it ends: the steps are skipped and the batch is done', async () => {
    let gates = 0
    batches.dispose()
    batches = new Batches({ registry, store, runGate: async () => (gates++, { ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
    batches.attach()
    setBatches(batches)
    const { chat } = await chatMidTurn()
    const started = await startFrom(chat, { threadType: 'research', firstMessage: 'look into it' })
    const research = (started as { threadId: string }).threadId
    await settle()
    idle(chat)
    await settle()
    expect(status(chat)).toBe('watching')
    finish(research)
    await settle(80)
    expect(gates).toBe(0)
    const state = batches.get(chat)
    expect(state.steps.map((s) => [s.kind, s.status])).toEqual([['land', 'passed'], ['gate', 'skipped'], ['release', 'skipped']])
    expect(state.steps.find((s) => s.kind === 'gate')?.detail).toBe('nothing landed')
    expect(state.finishedAt).not.toBe(null)
    expect(sends.get(chat)?.some((t) => t.includes('The batch is done: nothing landed.'))).toBe(true)
  })

  it('an implementation thread still counts, landed or not: the steps run', async () => {
    let gates = 0
    batches.dispose()
    // The gate judges the head it reads, or nothing (batch.ts): the stub project names one.
    batches = new Batches({ registry, store, runGate: async () => (gates++, { ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master', revParse: async () => 'a'.repeat(40) })
    batches.attach()
    setBatches(batches)
    const { chat } = await chatMidTurn()
    const started = await startFrom(chat)
    const impl = (started as { threadId: string }).threadId
    await settle()
    idle(chat)
    await settle()
    finish(impl)
    await settle(80)
    expect(gates).toBeGreaterThan(0)
  })
})

describe('archive a batch', () => {
  it("done archives the children idle after a turn; all stops the live ones first and archives every one; the master stays", async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const b = await child(projectId, master, 'B')
    finish(a)
    await settle(80)
    const done = await batches.archive(master, 'done')
    expect(done.succeeded).toEqual([a])
    expect(store.getSession(a)?.archived).toBe(true)
    expect(store.getSession(b)?.archived).toBe(false)
    expect(status(b)).toBe('running')
    const all = await batches.archive(master, 'all')
    expect(all.succeeded).toEqual([b])
    expect(interrupts).toContain(b)
    expect(store.getSession(b)?.archived).toBe(true)
    expect(store.getSession(master)?.archived).toBe(false)
  })
})

describe('what the master supervises (V1 M4: an adopted thread read as "not part of my batch")', () => {
  const PLAN = '# Ship the widget\n\n## Tasks\n- [ ] one\n'
  /** The master lists it as a batch thread and may check and steer it. */
  async function supervises(master: string, id: string): Promise<void> {
    const m = registry.get(master)!
    const rows = JSON.parse(await orchListAgents(m)) as { agentId: string; kind: string }[]
    expect(rows.find((r) => r.agentId === id)?.kind).toBe('thread')
    expect(JSON.parse(await orchCheckAgent(m, id)).agentId).toBe(id)
    expect(await orchSendToAgent(m, id, 'carry on')).toBe('sent')
  }

  it("an implementation root the person started and adopted from the board is the master's to list and steer, and its settle wakes the master", async () => {
    const { master } = await pinnedMaster()
    idle(master)
    await settle()
    const impl = await registry.create({ cwd: root, provider: 'claude', threadType: 'implementation', title: 'Impl' })
    await registry.send(impl.id, 'work')
    await settle()
    expect(impl.masterId).toBeNull()
    expect(batches.adopt(master, [impl.id])).toMatchObject({ adopted: [impl.id], refused: [] })
    expect(registry.get(impl.id)).toMatchObject({ masterId: master, startedBy: master })
    await supervises(master, impl.id)
    const before = (sends.get(master) ?? []).length
    finish(impl.id)
    await settle(150)
    const woke = sends.get(master)!.slice(before).find((t) => t.includes('<subagent-report>'))
    expect(woke).toContain('batch thread "Impl"')
  })

  it("a build started by hand from a plan the master started joins the batch and is the master's to supervise", async () => {
    const { master } = await pinnedMaster()
    const started = await appStartThread(registry, registry.get(master)!, {
      threadType: 'planning',
      provider: 'claude',
      model: 'claude-haiku-5-5',
      firstMessage: 'plan it'
    })
    expect(typeof started).toBe('object')
    const planId = (started as { threadId: string }).threadId
    const plan = registry.get(planId)!
    expect(plan).toMatchObject({ masterId: master, startedBy: master, threadType: 'planning' })
    writeFileSync(plan.planPath!, PLAN)
    const build = await registry.implementPlan(planId)
    expect(build).toMatchObject({ masterId: master, threadType: 'implementation', planThreadId: planId })
    await settle()
    await supervises(master, build.id)
  })

  it('a plan made before the master was pinned and adopted into the batch hands the batch to its hand-started build', async () => {
    const plan = await registry.create({ cwd: root, provider: 'claude', threadType: 'planning', title: 'Plan' })
    await registry.send(plan.id, 'plan it')
    await settle()
    const { master } = await pinnedMaster()
    expect(batches.adopt(master, [plan.id]).adopted).toEqual([plan.id])
    writeFileSync(registry.get(plan.id)!.planPath!, PLAN)
    const build = await registry.implementPlan(plan.id)
    expect(build).toMatchObject({ masterId: master, startedBy: master })
    await settle()
    await supervises(master, build.id)
  })
})

describe('a child the person stopped', () => {
  it("blocks the batch as interrupted ('was stopped'): the mark is set by the stopped row and cleared by the next message", async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    idle(master)
    await settle()
    const before = (sends.get(master) ?? []).length
    await registry.interrupt(a)
    expect(interrupts).toContain(a)
    emit(a, { type: 'error', message: 'turn ended: interrupted' })
    idle(a)
    await settle(120)
    expect(registry.lastEvents(a, 2)[0].event).toMatchObject({ type: 'error', stopped: true })
    expect(registry.lastTurnStopped(a)).toBe(true)
    expect(batches.get(master).blocked).toEqual({ sessionId: a, why: 'interrupted' })
    expect(sends.get(master)!.slice(before).filter((t) => t.includes('was stopped: send it a message or remove it'))).toHaveLength(1)
    // A new message clears the mark; the turn it completes ends the block.
    await registry.send(a, 'go on')
    await settle()
    expect(registry.lastTurnStopped(a)).toBe(false)
    finish(a)
    await settle(120)
    expect(batches.get(master).blocked).toBeNull()
  })
})
