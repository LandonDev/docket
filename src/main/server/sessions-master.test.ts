import { hostBoardDigests } from './boardDigest'
import { mastersBrief } from './mastersBrief'
import { MastersWatch } from './mastersWatch'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { PeerOfflineError } from './remote/peerCalls'
import { SessionRegistry } from './sessions'
import { FIRST_OUTPUT_SILENCE } from './drivers/silence'
import { Batches, masterEditRefusal, setBatches, SUB_MASTER_BATCH_RULES, type StoredBatch } from './batch'
import { cancelMirrors } from './mirror'
import { BootResumer } from './resumeAfterBoot'
import { orchCheckAgent, orchListAgents, orchSendToAgent, orchWaitForAgent, setOrchestrationRegistry, isMasterSession, mechanicsFor, MASTER_MECHANICS, masterToolsDeferred, SUB_MASTER_MECHANICS, chatPinsItself, setBatchOwnerLookup } from './orchestration'
import { appStartThread, batchToolsFor, bridgeMcpConfig, setAppBridge, setAppToolsRegistry } from './apptools'
import { writeFileSync } from 'node:fs'
import { SendStoodDown, SteerUncertain, type DriverCtx, type DriverHandle, type SendOpts } from './drivers/types'
import { wrapAsk, wrapSteer } from './notesPrompts'
import { ORDER_HELD_PAUSED, ORDER_HELD_UNSTARTED } from '../../shared/batchWords'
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
const knobs: { confirms: boolean; sendError: string | null; dead: Set<string>; bootGate: Promise<void> | null; closeGate: Promise<void> | null; pendingStart: number; uncertain: boolean; uncertainSilent: number; heldUncertain: (() => void) | null } = {
  confirms: true,
  sendError: null,
  dead: new Set(),
  bootGate: null,
  // A harness put down stays alive until this settles (Muse's serve, closing): its teardown is not over before then.
  closeGate: null,
  // The next sends this many make wait on a start reply that never comes: closing the harness rejects them (Muse's
  // turn/start, its connection closed).
  pendingStart: 0,
  // The next steer is taken (its user message echoed) and its connection closes before the reply.
  uncertain: false,
  // The next sends this many make end with no reply and no echo: the harness may have taken them.
  uncertainSilent: 0,
  // Set by a send that waits on a reply that comes back uncertain when called (a Stop may come first).
  heldUncertain: null
}

/** The next steer waits on a reply that comes back uncertain (knobs.heldUncertain). */
let heldNext = false
/** Set: every boot waits for it (a cold start the scheduler picked). */
let startGate: Promise<void> | null = null
/** Set: the next boot fails with these words once its gate opens. */
let bootFailNext: string | null = null
/** Set: the next send waits for it before its dispatch (Codex's first-turn checks), then asks its `still` as the real
 *  drivers do. */
let dispatchGate: Promise<void> | null = null
/** Set: the next steer passes its last check, is refused after it, and its turn of its own asks the check again
 *  (Codex's refused-steer fallback), once this settles. */
let steerRefused: Promise<void> | null = null
/** Set: the next steer passes its last check, then the harness refuses it outright once this settles, never asking the
 *  check again (Muse's refused turn/steer). */
let steerRefusedPlain: Promise<void> | null = null

vi.mock('./drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        spawnedWith.set(id, ctx.session)
        spawns.set(id, (spawns.get(id) ?? 0) + 1)
        if (startGate) await startGate
        if (bootFailNext) {
          const words = bootFailNext
          bootFailNext = null
          throw new Error(words)
        }
        // The first-output timer as the real drivers keep it: armed by the send that opens a turn, with that send's
        // record alone; the turn's first output or its settle ends it.
        let working = false
        let retry: unknown
        emits.set(id, (e: AgentEvent) => {
          if (e.type === 'assistant-text' || e.type === 'tool-call') retry = undefined
          if (e.type === 'status' && e.status !== 'running' && e.status !== 'starting') {
            working = false
            retry = undefined
          }
          ctx.emit(e)
        })
        if (ctx.mark) marks.set(id, ctx.mark)
        if (knobs.bootGate && (spawns.get(id) ?? 0) > 1) await knobs.bootGate
        knobs.dead.delete(id)
        // Put down (dispose called): a send to it fails as Muse's does, whatever its process is still doing.
        let closed = false
        let rejectStart: ((e: Error) => void) | undefined
        return {
          confirmsSteers: knobs.confirms,
          whisper: async (text: string) => {
            whispers.set(id, [...(whispers.get(id) ?? []), text])
            return true
          },
          watched: () => retry,
          send: async (text: string, _attachments?: unknown, opts?: SendOpts) => {
            if (knobs.sendError) throw new Error(knobs.sendError)
            if (steerRefusedPlain && opts?.steerId && opts.still) {
              const refused = steerRefusedPlain
              steerRefusedPlain = null
              if (!opts.still()) throw new SendStoodDown()
              await refused
              throw new Error('turn/steer refused: the turn was cancelled')
            }
            if (steerRefused && opts?.steerId && opts.still) {
              const refused = steerRefused
              steerRefused = null
              if (!opts.still()) throw new SendStoodDown()
              await refused
              if (!opts.still()) throw new SendStoodDown()
            }
            if (dispatchGate) {
              const gate = dispatchGate
              dispatchGate = null
              ctx.emit({ type: 'status', status: 'running' })
              await gate
              if (opts?.still && !opts.still()) throw new SendStoodDown()
            }
            // As the real driver does: a harness put down takes nothing.
            if (knobs.dead.has(id)) throw new Error('harness gone')
            if (closed) throw new Error('muse serve is gone')
            if (!working) {
              working = true
              retry = opts?.retry
            }
            sends.set(id, [...(sends.get(id) ?? []), text])
            sendOpts.set(id, [...(sendOpts.get(id) ?? []), opts])
            ctx.emit({ type: 'status', status: 'running' })
            if (knobs.uncertainSilent > 0) {
              knobs.uncertainSilent--
              throw new SteerUncertain('its reply was lost')
            }
            if (knobs.heldUncertain === null && opts?.steerId && heldNext) {
              heldNext = false
              await new Promise<void>((_, reject) => (knobs.heldUncertain = () => reject(new SteerUncertain('its reply was lost'))))
            }
            if (knobs.uncertain && opts?.steerId) {
              knobs.uncertain = false
              ctx.emit({ type: 'steer', steerId: opts.steerId, state: 'received', how: 'in-turn' })
              throw new SteerUncertain('the connection closed')
            }
            if (knobs.pendingStart > 0) {
              knobs.pendingStart--
              await new Promise<void>((_, reject) => (rejectStart = reject))
            }
          },
          interrupt: () => void interrupts.push(id),
          alive: () => !knobs.dead.has(id),
          dispose: async () => {
            closed = true
            rejectStart?.(new Error('connection closed'))
            if (knobs.closeGate) await knobs.closeGate
          }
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
  // His lowest effort would raise these medium starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: "off" })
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
  Object.assign(knobs, { confirms: true, sendError: null, dead: new Set(), bootGate: null, closeGate: null, pendingStart: 0, uncertain: false, uncertainSilent: 0, heldUncertain: null })
  heldNext = false
  startGate = null
  bootFailNext = null
  dispatchGate = null
  steerRefused = null
  steerRefusedPlain = null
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

  it('a master whose batch closes while its own task still runs stays watching on its harness, and idles when the task ends', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    emit(master, { type: 'background-tasks', tasks: ['suite'] })
    emit(master, { type: 'status', status: 'watching' })
    await registry.delete(a)
    await settle(50)
    expect(batches.open(master)).toBe(false)
    expect(status(master)).toBe('watching')
    expect(registry.liveIds().has(master)).toBe(true)
    // The driver's word, once its list is empty.
    emit(master, { type: 'background-tasks', tasks: [] })
    idle(master)
    await settle()
    expect(status(master)).toBe('idle')
  })

  it('his Stop on a master watching its own task, its batch closed, still ends both at once', async () => {
    const { master } = await pinnedMaster()
    emit(master, { type: 'background-tasks', tasks: ['suite'] })
    emit(master, { type: 'status', status: 'watching' })
    await registry.interrupt(master)
    await settle()
    expect(status(master)).toBe('idle')
    expect(registry.liveIds().has(master)).toBe(false)
  })

  it('unpinned with its own task still running, a master keeps its harness and reads watching until the task ends', async () => {
    const { projectId, master } = await pinnedMaster()
    await child(projectId, master, 'A')
    emit(master, { type: 'background-tasks', tasks: ['suite'] })
    emit(master, { type: 'status', status: 'watching' })
    registry.setMaster(master, false)
    await settle()
    expect(status(master)).toBe('watching')
    expect(registry.liveIds().has(master)).toBe(true)
    // The task ends: idle, and the harness that sat through the unpin goes.
    emit(master, { type: 'background-tasks', tasks: [] })
    idle(master)
    await settle()
    expect(status(master)).toBe('idle')
    expect(registry.liveIds().has(master)).toBe(false)
  })

  it('his Stop on a running master with a report parked settles it idle: no turn starts, the row is stamped stopped, the report waits (R1-O1)', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    await child(projectId, master, 'B')
    expect(status(master)).toBe('running')
    // A settles while the master's turn runs: its report parks until the turn ends.
    finish(a)
    await settle(50)
    const parked = (): unknown[] => (registry as unknown as { pendingReports: Map<string, unknown[]> }).pendingReports.get(master) ?? []
    expect(parked().length).toBeGreaterThan(0)
    const before = sends.get(master)?.length ?? 0
    await registry.stopRun(master, { person: true })
    idle(master)
    await settle(80)
    expect(sends.get(master)?.length ?? 0).toBe(before)
    expect(status(master)).toBe('idle')
    const last = store.events(master).map((r) => r.event).filter((e) => e.type === 'status').at(-1)
    expect(last).toMatchObject({ status: 'idle', stopped: true })
    expect(parked().length).toBeGreaterThan(0)
  })

  it('after his Stop, a later report wakes nothing; his own message carries every parked report (R2-S3)', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const b = await child(projectId, master, 'B')
    finish(a)
    await settle(50)
    await registry.stopRun(master, { person: true })
    idle(master)
    await settle(80)
    const before = sends.get(master)?.length ?? 0
    // B settles after the Stop: its report parks beside A's, and no turn starts.
    finish(b)
    await settle(80)
    expect(sends.get(master)?.length ?? 0).toBe(before)
    expect(status(master)).not.toBe('running')
    // His own message goes, carrying both reports.
    await registry.send(master, 'what happened?')
    await settle(80)
    const sent = sends.get(master)!.slice(before).join('\n')
    expect(sends.get(master)!.length).toBe(before + 1)
    expect(sent).toContain('what happened?')
    expect(sent.match(/<subagent-report/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })

  it('his message after a Stop with only the first report parked carries it (R2-S3)', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    await child(projectId, master, 'B')
    finish(a)
    await settle(50)
    await registry.stopRun(master, { person: true })
    idle(master)
    await settle(80)
    const before = sends.get(master)?.length ?? 0
    await registry.send(master, 'go on')
    await settle(80)
    expect(sends.get(master)!.length).toBe(before + 1)
    expect(sends.get(master)!.at(-1)).toContain('<subagent-report')
  })

  it("a driver that settles a stopped master as watching itself (a task still alive) starts no turn with the parked report (R2-S3)", async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    await child(projectId, master, 'B')
    finish(a)
    await settle(50)
    await registry.stopRun(master, { person: true })
    const before = sends.get(master)?.length ?? 0
    emit(master, { type: 'status', status: 'watching' })
    await settle(80)
    expect(sends.get(master)?.length ?? 0).toBe(before)
    const parked = (registry as unknown as { pendingReports: Map<string, unknown[]> }).pendingReports.get(master) ?? []
    expect(parked.length).toBeGreaterThan(0)
  })

  it('his Stop holds across a restart: a report delivered to the master by the next run wakes nothing, and his message carries it (R3-O1)', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    await child(projectId, master, 'B')
    await registry.stopRun(master, { person: true })
    idle(master)
    await settle(80)
    expect(registry.stopMarked(master)).toBe(true)
    // The app restarts: a fresh registry on the same database.
    cancelMirrors()
    setBatches(null)
    batches.dispose()
    await registry.close()
    registry = new SessionRegistry(store)
    // His lowest effort would raise these medium starts and tell each in its first message; this file tests other things.
    registry.setPlaybook(null, { lines: [], floor: "off" })
    setOrchestrationRegistry(registry)
    batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
    batches.attach()
    setBatches(batches)
    const before = sends.get(master)?.length ?? 0
    registry.deliverAgentReport(master, { agentId: a, title: 'A', status: 'idle', settle: true, text: '<subagent-report>\nA settled.\n</subagent-report>' })
    await settle(80)
    expect(sends.get(master)?.length ?? 0).toBe(before)
    await registry.send(master, 'and now?')
    await settle(80)
    expect(sends.get(master)!.length).toBe(before + 1)
    expect(sends.get(master)!.at(-1)).toContain('A settled.')
  })

  /** A second registry on the same database, as the app after a restart while the first one's work was cut. */
  const restarted = (): SessionRegistry => {
    const next = new SessionRegistry(store)
    setOrchestrationRegistry(next)
    return next
  }

  it("a restart while his Stop of a watching master waits on its harness's teardown: the boot nudges nothing and the row rests (R4-S2)", async () => {
    const { projectId, master } = await pinnedMaster()
    await child(projectId, master, 'A')
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    expect(store.listResumeAfterBoot().some((r) => r.sessionId === master)).toBe(true)
    let closed!: () => void
    knobs.closeGate = new Promise((r) => (closed = r))
    void registry.stopRun(master, { person: true })
    await settle()
    // The app goes down here, the teardown not done: its boot ledger row is still there.
    const before = sends.get(master)?.length ?? 0
    const next = restarted()
    try {
      await new BootResumer({ store, registry: next, gapMs: 0, log: () => {} }).run()
      await settle(50)
      expect(sends.get(master)?.length ?? 0).toBe(before)
      expect(store.listResumeAfterBoot().some((r) => r.sessionId === master)).toBe(false)
      expect(store.getSession(master)?.status).toBe('idle')
    } finally {
      closed()
      knobs.closeGate = null
      await next.close()
      setOrchestrationRegistry(registry)
    }
  })

  it("a restart after his Stop of a running master whose driver had not settled yet: the boot nudges nothing (R4-S2)", async () => {
    const { projectId, master } = await pinnedMaster()
    await child(projectId, master, 'A')
    expect(status(master)).toBe('running')
    await registry.stopRun(master, { person: true })
    // The interrupt went out; the driver never settled before the app went down.
    expect(status(master)).toBe('running')
    const before = sends.get(master)?.length ?? 0
    const next = restarted()
    await new BootResumer({ store, registry: next, gapMs: 0, log: () => {} }).run()
    await settle(50)
    expect(sends.get(master)?.length ?? 0).toBe(before)
    expect(store.listResumeAfterBoot().some((r) => r.sessionId === master)).toBe(false)
    expect(store.getSession(master)?.status).toBe('idle')
    await next.close()
    setOrchestrationRegistry(registry)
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
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId, notInTurn: expect.any(Function), receipt: true, retry: expect.anything() })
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
    // The fresh harness is asked its receipt, as the first was (R5-S3).
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId, notInTurn: expect.any(Function), receipt: true, retry: expect.anything() })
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
    // Released by the queue: the driver's last check is the release's (it hands the item over).
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId, notInTurn: expect.any(Function), retry: expect.anything(), still: expect.any(Function) })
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
    expect(sendOpts.get(id)?.at(-1)).toEqual({ steerId: row.steerId, notInTurn: expect.any(Function), receipt: true, retry: expect.anything(), still: expect.any(Function) })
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
    // The retry is the input the silent turn was handed: the question, wrapped once, as it was.
    expect(held[0]).toMatchObject({ text: sends.get(s.id)?.at(-1), ask: true, stored: true })
    expect(held[0].text).toContain(wrapAsk('is it deployed?'))
  })

  // The first-output watchdog's silence (the error, then the idle), driven as the driver says it.
  const silence = (id: string): void => {
    emit(id, { type: 'error', message: FIRST_OUTPUT_SILENCE })
    emit(id, { type: 'status', status: 'idle' })
  }
  const him = { kind: 'key' as const, keyId: 'phone', owner: true }
  const ORDER = "Run the batch's Gate step again."
  const PLAIN = 'Run the gate again, please.'
  const orderRows = (id: string) =>
    registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'user-text' && r.event.order ? [r.event] : []))
  const plainRows = (id: string) =>
    registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'user-text' && r.event.text === PLAIN ? [r.event] : []))
  const receipt = (id: string, steerId: string | undefined) =>
    registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'steer' && r.event.steerId === steerId ? [r.event.state] : []))
  /** The row says running (a Chat send preparing) while the harness has no turn open. */
  async function preparing(): Promise<string> {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, 'hello')
    await settle()
    emit(s.id, { type: 'status', status: 'idle' })
    await settle()
    emit(s.id, { type: 'status', status: 'running' })
    return s.id
  }

  // R17 (R1's decision): the host never resends a board order. A silent turn that carried one ends with its receipt
  // not delivered, and the board offers the press again. Only a plain message keeps the watchdog's retry.
  it('a board order whose turn comes back silent is not sent again: its receipt reads not delivered (R17)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle()
    const row = orderRows(s.id)[0]
    expect(row?.steerId).toBeTruthy()
    // No receipt shows while it is out.
    expect(receipt(s.id, row?.steerId)).toEqual([])
    silence(s.id)
    await settle(60)
    expect(sends.get(s.id)).toHaveLength(1)
    expect(registry.queueList(s.id)).toEqual([])
    expect(receipt(s.id, row?.steerId)).toEqual(['failed'])
    expect(orderRows(s.id)).toHaveLength(1)
    // An older caller's order, the flag and no id: the same.
    const older = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(older.id, 'Update your status now.', { order: true, by: him })
    await settle()
    silence(older.id)
    await settle(60)
    expect(sends.get(older.id)).toHaveLength(1)
    expect(registry.queueList(older.id)).toEqual([])
    expect(receipt(older.id, orderRows(older.id)[0]?.steerId)).toEqual(['failed'])
  })

  it('a board order that opened the turn live, its start reply never answered (Muse): the close sends nothing again (R17-S1)', async () => {
    const id = await preparing()
    knobs.pendingStart = 1
    expect(registry.queueAdd(id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    const steerId = orderRows(id)[0]?.steerId
    expect(sends.get(id)).toHaveLength(2)
    silence(id)
    await settle(80)
    // The replacement settles with nothing to send; a later settle sends nothing either.
    idle(id)
    await settle(80)
    expect(sends.get(id)).toHaveLength(2)
    expect(registry.queueList(id)).toEqual([])
    expect(receipt(id, steerId).at(-1)).toBe('failed')
    expect(orderRows(id)).toHaveLength(1)
  })

  it('a plain message whose turn comes back silent is sent once more, as it was handed; a second silence ends it (R17)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    const first = sends.get(s.id)?.at(-1)
    silence(s.id)
    await settle(60)
    expect(spawns.get(s.id)).toBe(2)
    expect(sends.get(s.id)).toEqual([first, first])
    expect(sendOpts.get(s.id)?.at(-1)?.retry).toMatchObject({ retried: true, by: him })
    expect(registry.queueList(s.id)).toEqual([])
    silence(s.id)
    await settle(60)
    expect(sends.get(s.id)).toHaveLength(2)
    expect(registry.queueList(s.id)).toEqual([])
    expect(status(s.id)).toBe('error')
    expect(plainRows(s.id)).toHaveLength(1)
  })

  // R11-S1: the watchdog retries the send it armed on, never the thread's latest user row. A message that completed is
  // not sent again when a later automatic wake (a child's report, Away's line) writes no user row and goes silent.
  it('a wake with no user row that comes back silent replays nothing: the completed message before it stays done', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle()
    const sentBefore = sends.get(s.id)?.length ?? 0
    ;(registry as unknown as { drainReports(id: string, opts: { wake?: boolean }): boolean }).drainReports(s.id, { wake: true })
    await settle()
    expect(sends.get(s.id)?.length ?? 0).toBeGreaterThan(sentBefore)
    ;(registry as unknown as { recoverSilence(id: string): void }).recoverSilence(s.id)
    expect(registry.queueList(s.id)).toEqual([])
  })

  // R12: the retry is the turn's own: a continuation goes again as itself, a Send now into the turn leaves it, a forward
  // stays literal.
  it('Continue after Pause that comes back silent retries the continuation, never the message before the pause (R12-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    await registry.pauseRun(s.id)
    await settle()
    await registry.resumePausedRun(s.id)
    await settle()
    expect(sends.get(s.id)?.at(-1)).toContain('<continue-paused-run>')
    ;(registry as unknown as { recoverSilence(id: string): void }).recoverSilence(s.id)
    const held = registry.queueList(s.id)
    expect(held).toHaveLength(1)
    expect(held[0].text).toContain('<continue-paused-run>')
    expect(sends.get(s.id)?.filter((t) => t === PLAIN).length).toBe(1)
  })

  it('a Send now into the turn before its first output leaves the retry the message that opened it (R12-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    const queued = registry.queueAdd(s.id, 'and look at this', { by: him, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    expect(queued.kind).toBe('queued')
    if (queued.kind !== 'queued') return
    await registry.queueSteer(s.id, queued.item.id)
    await settle()
    ;(registry as unknown as { recoverSilence(id: string): void }).recoverSilence(s.id)
    const held = registry.queueList(s.id)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ text: PLAIN, by: him })
  })

  it('a literal forward that comes back silent is retried as a forward, never as the command its words lead with (R12-S3)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, '/compact is what I meant\n\n<forwarded-message from="T" wrote="thread">\nx\n</forwarded-message>', { forward: true, by: { kind: 'owner' } })
    await settle()
    ;(registry as unknown as { recoverSilence(id: string): void }).recoverSilence(s.id)
    const held = registry.queueList(s.id)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ forward: true })
  })

  // R13: the timer owns its record.
  it("a report wake, then a forward with a file before the first frame: the silence retries the wake's own record, none (R13-S1)", async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    ;(registry as unknown as { drainReports(id: string, opts: { wake?: boolean }): boolean }).drainReports(s.id, { wake: true })
    await settle()
    const queued = registry.queueAdd(s.id, 'see this', { by: { kind: 'owner' }, forward: true, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    expect(queued.kind).toBe('queued')
    if (queued.kind !== 'queued') return
    await registry.queueSteer(s.id, queued.item.id)
    await settle()
    const before = sends.get(s.id)?.length ?? 0
    silence(s.id)
    await settle(60)
    expect(registry.queueList(s.id)).toEqual([])
    expect(sends.get(s.id)?.length ?? 0).toBe(before)
  })

  it('a message that arms the timer while a Chat send is still preparing is what the silence retries (R13-S1)', async () => {
    const id = await preparing()
    expect(registry.queueAdd(id, PLAIN, { steer: true, by: him }).kind).toBe('steered')
    await settle()
    // The Chat send, prepared, goes into the turn the message opened.
    await registry.send(id, 'and the chat words', { steer: true }).catch(() => undefined)
    await settle()
    const opening = sends.get(id)?.at(-2)
    expect(opening).toContain(PLAIN)
    silence(id)
    await settle(60)
    expect(sends.get(id)).toHaveLength(4)
    expect(sends.get(id)?.at(-1)).toBe(opening)
    expect(sendOpts.get(id)?.at(-1)?.retry).toMatchObject({ retried: true })
  })

  it('a message sent with pending news goes silent: the retry carries the news it was handed with (R13-S2)', async () => {
    let owed = true
    registry.setToolNotice(() => {
      if (!owed) return null
      owed = false
      return 'NEWS: Offline writes posted its status.'
    })
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    expect(sends.get(s.id)?.at(-1)).toContain('NEWS: Offline writes posted its status.')
    silence(s.id)
    await settle(60)
    const second = sends.get(s.id)?.at(-1) ?? ''
    expect(sends.get(s.id)).toHaveLength(2)
    expect(second).toContain('NEWS: Offline writes posted its status.')
    expect(second).toContain(PLAIN)
    registry.setToolNotice(null)
  })

  // R14: his Stop ends the retry, a report due after the message stays on the list, the steer keeps its id.
  it("his Stop before a silent message's timer fires ends the retry too: nothing is sent again (R14-S1)", async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    await registry.interrupt(s.id, { person: true })
    await settle()
    expect(interrupts).toContain(s.id)
    silence(s.id)
    await settle(60)
    expect(registry.queueList(s.id)).toEqual([])
    expect(sends.get(s.id)).toHaveLength(1)
    expect(plainRows(s.id)).toHaveLength(1)
  })

  it('a report due after the message went in reaches the thread once the retry finishes, with no press (R14-S2)', async () => {
    const parent = await registry.create({ cwd: root, provider: 'claude', title: 'Parent' })
    const kid = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id, title: 'Kid' })
    await registry.send(kid.id, 'work')
    await settle()
    await registry.send(parent.id, PLAIN, { by: him })
    await settle()
    finish(kid.id)
    await settle()
    silence(parent.id)
    await settle(60)
    expect(sends.get(parent.id)?.at(-1)).toContain(PLAIN)
    emit(parent.id, { type: 'assistant-text', text: 'Gate passed.', delta: false } as AgentEvent)
    finish(parent.id)
    await settle(80)
    expect(registry.queueList(parent.id)).toEqual([])
    expect(sends.get(parent.id)?.filter((t) => t.includes('<subagent-report>'))).toHaveLength(1)
  })

  it('a message that opened the turn as a steer: its bubble reads queued while the retry waits, then received (R14-S3)', async () => {
    const id = await preparing()
    expect(registry.queueAdd(id, PLAIN, { steer: true, by: him }).kind).toBe('steered')
    await settle()
    await registry.send(id, 'and the chat words', { steer: true }).catch(() => undefined)
    await settle()
    const steerId = plainRows(id)[0]?.steerId
    expect(steerId).toBeTruthy()
    knobs.dead.add(id)
    silence(id)
    await settle(60)
    expect(spawns.get(id)).toBe(2)
    expect(sendOpts.get(id)?.at(-1)?.retry).toMatchObject({ steerId })
    expect(receipt(id, steerId)).toContain('queued')
    marks.get(id)!('first-content')
    expect(receipt(id, steerId)).not.toContain('failed')
    expect(receipt(id, steerId).at(-1)).toBe('received')
    expect(plainRows(id)).toHaveLength(1)
  })

  // R15: the silent harness is put down before its settle, a retry claims no report, a give-up settles the bubble.
  it('the silent harness is retired before its settle: the retry waits for its teardown, then a fresh one takes the message once (R15-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    const first = sends.get(s.id)?.at(-1)
    let closed!: () => void
    knobs.closeGate = new Promise((r) => (closed = r))
    try {
      silence(s.id)
      await settle(60)
      expect(spawns.get(s.id)).toBe(1)
      expect(sends.get(s.id)).toHaveLength(1)
    } finally {
      closed()
    }
    await settle(60)
    expect(spawns.get(s.id)).toBe(2)
    expect(sends.get(s.id)).toEqual([first, first])
    expect(registry.queueList(s.id)).toEqual([])
    expect(plainRows(s.id)).toHaveLength(1)
  })

  it('a held and a due report parked while the message is silent: one send after the retry carries both, with no press (R15-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    registry.deliverAgentReport(s.id, { agentId: 'a', title: 'A', status: 'watching', text: 'REPORT-HELD' }, { hold: true })
    registry.deliverAgentReport(s.id, { agentId: 'b', title: 'B', status: 'idle', text: 'REPORT-DUE' })
    silence(s.id)
    await settle(60)
    expect(sends.get(s.id)?.at(-1)).toContain(PLAIN)
    emit(s.id, { type: 'assistant-text', text: 'Gate passed.', delta: false } as AgentEvent)
    finish(s.id)
    await settle(80)
    expect(registry.queueList(s.id)).toEqual([])
    const carried = sends.get(s.id)?.filter((t) => t.includes('REPORT-HELD') || t.includes('REPORT-DUE')) ?? []
    expect(carried).toHaveLength(1)
    expect(carried[0]).toContain('REPORT-HELD')
    expect(carried[0]).toContain('REPORT-DUE')
  })

  it('a message that opened the turn as a steer and comes back silent twice: its bubble ends not delivered (R15-S3)', async () => {
    const id = await preparing()
    expect(registry.queueAdd(id, PLAIN, { steer: true, by: him }).kind).toBe('steered')
    await settle()
    const opening = sends.get(id)?.at(-1)
    const steerId = plainRows(id)[0]?.steerId
    expect(steerId).toBeTruthy()
    knobs.dead.add(id)
    silence(id)
    await settle(60)
    expect(spawns.get(id)).toBe(2)
    expect(receipt(id, steerId).at(-1)).toBe('sent')
    silence(id)
    await settle(60)
    expect(receipt(id, steerId).at(-1)).toBe('failed')
    expect(sends.get(id)?.filter((t) => t === opening)).toHaveLength(2)
    expect(plainRows(id)).toHaveLength(1)
  })

  // R16: his Stop while the old harness closes ends the retry; a send the watchdog took over is queued once.
  it('his Stop while the silent harness closes ends the retry: one send, one row, nothing queued, the thread settled (R16-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    let closed!: () => void
    knobs.closeGate = new Promise((r) => (closed = r))
    try {
      silence(s.id)
      await settle(60)
      await registry.interrupt(s.id, { person: true })
      await settle()
    } finally {
      closed()
    }
    await settle(80)
    expect(sends.get(s.id)).toHaveLength(1)
    expect(plainRows(s.id)).toHaveLength(1)
    expect(registry.queueList(s.id)).toEqual([])
    expect(status(s.id)).toBe('idle')
  })

  it('his Stop ends the retry while the old harness closes: the message queued behind it goes, with no other press (R17-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    // A message with a file waits in the queue behind the running turn.
    expect(registry.queueAdd(s.id, 'and this file', { by: him, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] }).kind).toBe('queued')
    let closed!: () => void
    knobs.closeGate = new Promise((r) => (closed = r))
    try {
      silence(s.id)
      await settle(60)
      // The phone's Stop while the retry waits for the old harness to close.
      await registry.stopRun(s.id, { person: true })
      await settle()
    } finally {
      closed()
    }
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t === PLAIN)).toHaveLength(1)
    expect(sends.get(s.id)?.filter((t) => t.includes('and this file'))).toHaveLength(1)
    expect(registry.queueList(s.id)).toEqual([])
  })

  it('a start reply still pending when the message goes silent: the close rejects it, one retry goes, and a second silence queues nothing (R16-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, 'go')
    await settle()
    expect(registry.queueAdd(s.id, PLAIN, { by: him }).kind).toBe('queued')
    knobs.pendingStart = 2
    finish(s.id)
    await settle()
    const first = sends.get(s.id)?.at(-1)
    expect(first).toContain(PLAIN)
    expect(sends.get(s.id)).toHaveLength(2)
    silence(s.id)
    await settle(80)
    expect(registry.queueList(s.id)).toEqual([])
    expect(spawns.get(s.id)).toBe(2)
    expect(sends.get(s.id)).toHaveLength(3)
    expect(sends.get(s.id)?.at(-1)).toBe(first)
    expect(plainRows(s.id)).toHaveLength(1)
    silence(s.id)
    await settle(80)
    expect(registry.queueList(s.id)).toEqual([])
    expect(sends.get(s.id)).toHaveLength(3)
    expect(plainRows(s.id)).toHaveLength(1)
    expect(status(s.id)).toBe('error')
  })

  it('a report the message carried, its start reply lost and the retry stopped: the next real turn gets the report once (R17-S3)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, 'go')
    await settle()
    // A report is due while the turn runs, and the message waits behind it: the drain sends them together.
    registry.deliverAgentReport(s.id, { agentId: 'b', title: 'B', status: 'idle', text: 'REPORT-CARRIED' })
    expect(registry.queueAdd(s.id, PLAIN, { by: him }).kind).toBe('queued')
    knobs.pendingStart = 1
    finish(s.id)
    await settle()
    expect(sends.get(s.id)?.at(-1)).toContain('REPORT-CARRIED')
    let closed!: () => void
    knobs.closeGate = new Promise((r) => (closed = r))
    try {
      silence(s.id)
      await settle(60)
      // He stops the retry while the old harness closes.
      await registry.stopRun(s.id, { person: true })
      await settle()
    } finally {
      closed()
    }
    await settle(80)
    // The next real turn: the report goes with it, once.
    registry.queueAdd(s.id, 'and now this', { by: him })
    await settle(80)
    emit(s.id, { type: 'assistant-text', text: 'ok', delta: false } as AgentEvent)
    finish(s.id)
    await settle(80)
    const carrying = sends.get(s.id)?.filter((t) => t.includes('REPORT-CARRIED')) ?? []
    // The lost send, then the one real turn that read it.
    expect(carrying).toHaveLength(2)
  })

  // R18: the rule reaches every path: an order pending on a harness the watchdog retires, a Stop during the replacement
  // boot, an order the running cap held.
  it('a plain opener, then an order steered in whose reply is pending, then the watchdog: the plain message is retried once and the order is not delivered (R18-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Idle' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    // Mid-turn, the order goes in as a steer, and the harness never answers it.
    knobs.pendingStart = 1
    expect(registry.queueAdd(s.id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    const steerId = orderRows(s.id)[0]?.steerId
    expect(sends.get(s.id)).toHaveLength(2)
    silence(s.id)
    await settle(80)
    idle(s.id)
    await settle(80)
    // The plain message goes once more to a fresh harness; the order reached a harness once and is not delivered.
    expect(sends.get(s.id)?.filter((t) => t === PLAIN)).toHaveLength(2)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(receipt(s.id, steerId).at(-1)).toBe('failed')
    expect(registry.queueList(s.id)).toEqual([])
    expect(orderRows(s.id)).toHaveLength(1)
  })

  it('his Stop during the replacement boot: the retry is not sent, the next message goes by itself and carries the report once (R18-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, 'go')
    await settle()
    registry.deliverAgentReport(s.id, { agentId: 'b', title: 'B', status: 'idle', text: 'REPORT-CARRIED' })
    expect(registry.queueAdd(s.id, PLAIN, { by: him }).kind).toBe('queued')
    finish(s.id)
    await settle()
    expect(sends.get(s.id)?.at(-1)).toContain('REPORT-CARRIED')
    // A message with a file waits behind it.
    expect(registry.queueAdd(s.id, 'and this file', { by: him, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] }).kind).toBe('queued')
    // The old harness closes at once; the replacement's boot is held.
    let booted!: () => void
    knobs.bootGate = new Promise((r) => (booted = r))
    try {
      silence(s.id)
      await settle(60)
      expect(spawns.get(s.id)).toBe(2)
      await registry.stopRun(s.id, { person: true })
      await settle()
    } finally {
      knobs.bootGate = null
      booted()
    }
    await settle(120)
    expect(sends.get(s.id)?.filter((t) => t.includes(PLAIN))).toHaveLength(1)
    const next = sends.get(s.id)?.filter((t) => t.includes('and this file')) ?? []
    expect(next).toHaveLength(1)
    expect(next[0]).toContain('REPORT-CARRIED')
    expect(sends.get(s.id)?.filter((t) => t.includes('REPORT-CARRIED'))).toHaveLength(2)
    expect(registry.queueList(s.id)).toEqual([])
  })

  it('an order the running cap held keeps its receipt: a silence on its turn says its row not delivered (R18-S3)', async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    registry.reclaimGraceMs = 0
    const busy = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(busy.id, 'go')
    await settle()
    const master = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    registry.queueAdd(master.id, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle()
    expect(store.getSession(master.id)?.status).toBe('queued')
    const row = orderRows(master.id)[0]
    expect(row?.steerId).toBeTruthy()
    // A slot opens: the held order starts.
    finish(busy.id)
    await registry.scheduler.tick()
    for (let i = 0; i < 50 && !sends.get(master.id)?.length; i++) await settle(10)
    expect(sends.get(master.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    silence(master.id)
    await settle(60)
    expect(sends.get(master.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(receipt(master.id, row?.steerId)).toEqual(['failed'])
    expect(orderRows(master.id)).toHaveLength(1)
    expect(registry.queueList(master.id)).toEqual([])
  })

  // R23: the release owns both the dispatch decision and the order's receipt, on the order's one row.
  it('an order queued after a refusal keeps Queued at boot while the queue still holds it, then goes once and its row moves on (R23-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    knobs.sendError = 'Muse Code is still running a turn'
    expect(registry.queueAdd(s.id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    knobs.sendError = null
    const steerId = orderRows(s.id)[0]?.steerId
    expect(receipt(s.id, steerId).at(-1)).toBe('queued')
    // The boot's pass over receipts the old process left open (index.ts): the queue owns this one still.
    registry.settleSteersAtBoot()
    expect(receipt(s.id, steerId).at(-1)).toBe('queued')
    finish(s.id)
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(orderRows(s.id)).toHaveLength(1)
    expect(receipt(s.id, steerId)).not.toContain('failed')
  })

  it('a board order into a failed master, his Archive while the harness still loads, then his Restore: held, then one handoff on its one row (R23-S3)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, 'run the gate', { by: him })
    await settle()
    emit(s.id, { type: 'error', message: 'the gate failed' })
    emit(s.id, { type: 'status', status: 'error' })
    await settle()
    let loaded!: () => void
    dispatchGate = new Promise((r) => (loaded = r))
    registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle()
    void registry.setArchived(s.id, true)
    await settle()
    loaded()
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(registry.queueList(s.id).map((q) => q.text)).toEqual([ORDER])
    await registry.setArchived(s.id, false)
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(orderRows(s.id)).toHaveLength(1)
    expect(receipt(s.id, orderRows(s.id)[0]?.steerId)).not.toContain('failed')
  })

  it('a board order whose start is refused, then a turn of his, then Send now: it steers under the id on its one row (R23-S4)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, 'run the gate', { by: him })
    await settle()
    idle(s.id)
    await settle()
    knobs.sendError = 'turn/start was refused'
    registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle(60)
    knobs.sendError = null
    expect(registry.queueList(s.id).map((q) => q.text)).toEqual([ORDER])
    const rowId = orderRows(s.id)[0]?.steerId
    expect(rowId).toBeTruthy()
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    expect(status(s.id)).toBe('running')
    await registry.queueSteer(s.id, registry.queueList(s.id)[0]!.id)
    await settle(60)
    const i = (sends.get(s.id) ?? []).findIndex((t) => t.includes(ORDER))
    expect([orderRows(s.id).length, sendOpts.get(s.id)?.[i]?.steerId, receipt(s.id, rowId).at(-1)]).toEqual([1, rowId, 'sent'])
  })

  // R22: every queue release carries his halt count to the driver's dispatch; a booting start still holds an order.
  it('a board order into a failed master, his Stop while the harness still loads: it never starts, its row reads not delivered (R22-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, 'run the gate', { by: him })
    await settle()
    emit(s.id, { type: 'error', message: 'the gate failed' })
    emit(s.id, { type: 'status', status: 'error' })
    await settle()
    let loaded!: () => void
    dispatchGate = new Promise((r) => (loaded = r))
    registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle()
    await registry.stopRun(s.id, { person: true })
    await settle()
    loaded()
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(s.id)).toHaveLength(1)
    expect(receipt(s.id, orderRows(s.id)[0]?.steerId).at(-1)).toBe('failed')
    expect(registry.queueList(s.id)).toEqual([])
  })

  it("a board order while the master's picked start still boots is refused as unstarted, and nothing waits (R22-S3)", async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    registry.reclaimGraceMs = 0
    const busy = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(busy.id, 'go')
    await settle()
    const master = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(master.id, 'open the batch', { by: him })
    await settle()
    expect(store.getSession(master.id)?.status).toBe('queued')
    // A slot opens: the scheduler picks the master's start, and its boot is slow.
    let booted!: () => void
    startGate = new Promise((r) => (booted = r))
    finish(busy.id)
    await registry.scheduler.tick()
    for (let i = 0; i < 50 && store.getSession(master.id)?.status !== 'starting'; i++) await settle(10)
    expect(store.getSession(master.id)?.status).toBe('starting')
    try {
      expect(() => registry.queueAdd(master.id, ORDER, { order: true, orderId: 'o-1', by: him })).toThrow(ORDER_HELD_UNSTARTED)
      expect(registry.queueList(master.id)).toEqual([])
    } finally {
      startGate = null
      booted()
    }
    await settle(80)
    expect(sends.get(master.id)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(master.id)).toHaveLength(0)
  })

  // R21: a fresh order reaches a failed master that can take it, or says what holds it; an uncertain handoff ends at
  // the order's own row.
  it('a board order to a failed master starts its turn through the queue: one press, one handoff (R21-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, 'run the gate', { by: him })
    await settle()
    emit(s.id, { type: 'error', message: 'the gate failed' })
    emit(s.id, { type: 'status', status: 'error' })
    await settle()
    expect(status(s.id)).toBe('error')
    registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle(60)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(registry.queueList(s.id)).toEqual([])
    expect(orderRows(s.id)).toHaveLength(1)
  })

  it('a board order to a paused master is refused with what holds it, and nothing waits (R21-S1)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, 'run the gate', { by: him })
    await settle()
    await registry.pauseRun(s.id)
    await settle()
    expect(() => registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him })).toThrow(ORDER_HELD_PAUSED)
    expect(registry.queueList(s.id)).toEqual([])
    expect(orderRows(s.id)).toHaveLength(0)
  })

  it('a queued board order whose first harness is gone and whose replacement loses the reply: not put back, and its row reads sent (R21-S2, R21-S3)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, 'go')
    await settle()
    expect(registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him }).kind).toBe('queued')
    knobs.dead.add(s.id)
    knobs.uncertainSilent = 1
    finish(s.id)
    await settle(80)
    expect(spawns.get(s.id)).toBe(2)
    expect(registry.queueList(s.id)).toEqual([])
    // Released again: nothing of it goes.
    finish(s.id)
    registry.queueAdd(s.id, 'and then this', { by: him })
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(orderRows(s.id)).toHaveLength(1)
    expect(receipt(s.id, orderRows(s.id)[0]?.steerId)).toEqual(['sent'])
  })

  it('an order queued after a refusal, then released and uncertain: its row moves from queued to sent (R21-S3)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    // The harness refuses it mid-turn: it waits in the queue, its row Queued.
    knobs.sendError = 'Muse Code is still running a turn'
    expect(registry.queueAdd(s.id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    knobs.sendError = null
    const steerId = orderRows(s.id)[0]?.steerId
    expect(receipt(s.id, steerId).at(-1)).toBe('queued')
    knobs.uncertainSilent = 1
    finish(s.id)
    await settle(80)
    expect(registry.queueList(s.id)).toEqual([])
    expect(receipt(s.id, steerId).at(-1)).toBe('sent')
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(orderRows(s.id)).toHaveLength(1)
  })

  // R20: an order's words have one route, the driver handoff.
  it('a board order into a master waiting on its threads: the wait ends with no order text, and the order reaches the harness once (R20-S1)', async () => {
    const { projectId, master } = await pinnedMaster()
    const a = await child(projectId, master, 'A')
    const waiting = orchWaitForAgent(registry.get(master)!, { agentId: a })
    await settle()
    expect(registry.queueAdd(master, ORDER, { order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    const report = await waiting
    const copies = (sends.get(master)?.filter((t) => t.includes(ORDER)).length ?? 0) + (report.includes(ORDER) ? 1 : 0)
    expect(copies).toBe(1)
    expect(JSON.parse(report)).toMatchObject({ status: 'steered' })
  })

  it('a board order the queue releases, its start reply lost: it is not put back, and nothing sends it again (R20-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, 'go')
    await settle()
    expect(registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him }).kind).toBe('queued')
    knobs.uncertainSilent = 1
    finish(s.id)
    await settle(60)
    expect(registry.queueList(s.id)).toEqual([])
    // A later release sends nothing of it.
    registry.queueAdd(s.id, 'and then this', { by: him })
    await settle(60)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(orderRows(s.id)).toHaveLength(1)
    // Its own row says where it went (R21-S3).
    expect(receipt(s.id, orderRows(s.id)[0]?.steerId)).toEqual(['sent'])
  })

  it('a queued board order sent with Send now, its steer reply lost: it is not put back (R20-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, 'go')
    await settle()
    const queued = registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    expect(queued.kind).toBe('queued')
    if (queued.kind !== 'queued') return
    knobs.uncertainSilent = 1
    await registry.queueSteer(s.id, queued.item.id)
    await settle(60)
    expect(registry.queueList(s.id)).toEqual([])
    finish(s.id)
    await settle(60)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(orderRows(s.id)).toHaveLength(1)
  })

  it('an uncertain order with no echo is never marked received by a later turn (R20-S4)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    knobs.uncertainSilent = 1
    expect(registry.queueAdd(s.id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    const steerId = orderRows(s.id)[0]?.steerId
    expect(receipt(s.id, steerId)).toEqual(['sent'])
    // The turn ends; an unrelated turn later speaks.
    finish(s.id)
    await settle()
    await registry.send(s.id, 'something else', { by: him })
    await settle()
    marks.get(s.id)!('first-content')
    emit(s.id, { type: 'assistant-text', text: 'ok', delta: false } as AgentEvent)
    await settle()
    expect(receipt(s.id, steerId)).toEqual(['sent'])
  })

  it('a board order to a master at rest whose harness was put down, his Pause while its fresh boot loads, then the boot fails, then his Continue: one row, Not delivered, never handed over, nothing queued (R29-S1)', async () => {
    const { master } = await pinnedMaster()
    finish(master)
    await settle()
    registry.reclaimGraceMs = 0
    registry.reclaimIdle(10, Date.now() + 60_000)
    let booted!: () => void
    startGate = new Promise((r) => (booted = r))
    bootFailNext = 'exited with code 1'
    registry.queueAdd(master, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle()
    await registry.pauseRun(master)
    startGate = null
    booted()
    await settle(80)
    await registry.resumePausedRun(master)
    await settle(80)
    finish(master)
    await settle(80)
    expect(sends.get(master)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(master)).toHaveLength(1)
    expect(receipt(master, orderRows(master)[0]?.steerId).at(-1)).toBe('failed')
    expect(registry.queueList(master)).toEqual([])
  })

  it('a board order to a master at rest whose harness was put down, his Stop while its fresh boot loads, then the boot fails: one row, Not delivered, never handed over, nothing queued, even after a later turn settles (R28-S1)', async () => {
    const { master } = await pinnedMaster()
    finish(master)
    await settle()
    registry.reclaimGraceMs = 0
    registry.reclaimIdle(10, Date.now() + 60_000)
    let booted!: () => void
    startGate = new Promise((r) => (booted = r))
    bootFailNext = 'exited with code 1'
    registry.queueAdd(master, ORDER, { order: true, orderId: 'o-1', by: him })
    await settle()
    await registry.stopRun(master, { person: true })
    startGate = null
    booted()
    await settle(80)
    await registry.send(master, PLAIN, { by: him })
    await settle()
    finish(master)
    await settle(80)
    expect(sends.get(master)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(master)).toHaveLength(1)
    expect(receipt(master, orderRows(master)[0]?.steerId).at(-1)).toBe('failed')
    expect(registry.queueList(master)).toEqual([])
  })

  it('a board order steered straight into a running master, its steer refused outright after his Stop (Muse): nothing goes, its one row reads not delivered, nothing waits (R27-O1)', async () => {
    const { master } = await pinnedMaster()
    let refuse!: () => void
    steerRefusedPlain = new Promise((r) => (refuse = r))
    const added = registry.queueAdd(master, ORDER, { order: true, orderId: 'o-1', by: him })
    expect(added.kind).toBe('steered')
    await settle()
    await registry.stopRun(master, { person: true })
    refuse()
    await settle(80)
    finish(master)
    await settle(80)
    expect(sends.get(master)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(master)).toHaveLength(1)
    expect(receipt(master, orderRows(master)[0]?.steerId).at(-1)).toBe('failed')
    expect(registry.queueList(master)).toEqual([])
  })

  it('a board order steered straight into a running master, its steer refused after his Stop: no turn of its own starts, its one row reads not delivered, nothing waits (R25-S1)', async () => {
    const { master } = await pinnedMaster()
    expect(status(master)).toBe('running')
    let refuse!: () => void
    steerRefused = new Promise((r) => (refuse = r))
    const added = registry.queueAdd(master, ORDER, { order: true, orderId: 'o-1', by: him })
    expect(added.kind).toBe('steered')
    await settle()
    await registry.stopRun(master, { person: true })
    refuse()
    await settle(80)
    expect(sends.get(master)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(master)).toHaveLength(1)
    expect(receipt(master, orderRows(master)[0]?.steerId).at(-1)).toBe('failed')
    expect(registry.queueList(master)).toEqual([])
  })

  it('a board order Send now steers into the live turn, its steer refused after his Stop: no turn of its own starts, and its one row reads not delivered (R24-O3)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    const added = registry.queueAdd(s.id, ORDER, { order: true, orderId: 'o-1', by: him })
    expect(added.kind).toBe('queued')
    let refuse!: () => void
    steerRefused = new Promise((r) => (refuse = r))
    const going = registry.queueSteer(s.id, (added as { item: { id: string } }).item.id).catch(() => undefined)
    await settle()
    await registry.stopRun(s.id, { person: true })
    refuse()
    await going
    await settle(60)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER)) ?? []).toHaveLength(0)
    expect(orderRows(s.id)).toHaveLength(1)
    expect(receipt(s.id, orderRows(s.id)[0]?.steerId).at(-1)).toBe('failed')
    expect(registry.queueList(s.id)).toEqual([])
  })

  it('his Stop settles an order whose steer reply is pending; the late uncertain reply leaves the Stop receipt (R20-S4)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    heldNext = true
    expect(registry.queueAdd(s.id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    const steerId = orderRows(s.id)[0]?.steerId
    await registry.interrupt(s.id, { person: true })
    await settle()
    emit(s.id, { type: 'error', message: 'turn ended: interrupted' })
    idle(s.id)
    await settle()
    const stopped = receipt(s.id, steerId).at(-1)
    knobs.heldUncertain?.()
    await settle()
    expect(receipt(s.id, steerId).at(-1)).toBe(stopped)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(registry.queueList(s.id)).toEqual([])
  })

  // R19: an order is handed to a harness at most once, inside the drivers too.
  it('a board order steered in whose connection closes after its user message landed: received, and never handed over again (R19-S2)', async () => {
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Busy' })
    await registry.send(s.id, PLAIN, { by: him })
    await settle()
    knobs.uncertain = true
    expect(registry.queueAdd(s.id, ORDER, { steer: true, order: true, orderId: 'o-1', by: him }).kind).toBe('steered')
    await settle()
    const steerId = orderRows(s.id)[0]?.steerId
    expect(registry.queueList(s.id)).toEqual([])
    emit(s.id, { type: 'assistant-text', text: 'ok', delta: false } as AgentEvent)
    finish(s.id)
    await settle(80)
    expect(sends.get(s.id)?.filter((t) => t.includes(ORDER))).toHaveLength(1)
    expect(receipt(s.id, steerId).at(-1)).toBe('received')
    expect(registry.queueList(s.id)).toEqual([])
    expect(orderRows(s.id)).toHaveLength(1)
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
    await registry.send(s.id, 'fix it')
    await settle()
    emit(s.id, { type: 'tool-call', callId: 'd1', name: 'Edit', input: { file_path: join(root, 'a.ts'), old_string: 'x', new_string: 'y' } } as AgentEvent)
    emit(s.id, { type: 'tool-result', callId: 'd1', output: 'ok', isError: false } as AgentEvent)
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    expect(pending.has(s.id)).toBe(true)
  })

  it('only work that went through arms the pass: a shell read and a denied edit do not, nor an interrupted turn\'s edit the next turn (R1-S12, R2-S10)', async () => {
    const ws = await registry.createWorkspace(root, 'ws-pass2')
    registry.setTurnPass(ws.id, { verify: true, build: false, commit: 'off' })
    const s = await registry.create({ cwd: root, provider: 'claude', workspaceId: ws.id, threadType: 'implementation', title: 'Build' })
    const pending = (registry as unknown as { passPending: Map<string, unknown> }).passPending
    // Whether the turn armed the pass, read as it completes (its settle runs the pass and takes it).
    const turn = async (words: string, events: AgentEvent[], ends: 'complete' | 'interrupted' = 'complete'): Promise<boolean> => {
      await registry.send(s.id, words)
      await settle()
      for (const e of events) emit(s.id, e)
      if (ends === 'complete') emit(s.id, { type: 'turn-complete' } as AgentEvent)
      else emit(s.id, { type: 'status', status: 'error' })
      const armed = pending.has(s.id)
      pending.delete(s.id)
      emit(s.id, { type: 'status', status: 'idle' })
      await settle()
      return armed
    }
    const edit = (id: string): AgentEvent => ({ type: 'tool-call', callId: id, name: 'Edit', input: { file_path: join(root, 'a.ts'), old_string: 'x', new_string: 'y' } }) as AgentEvent
    const result = (id: string, isError = false): AgentEvent => ({ type: 'tool-result', callId: id, output: isError ? 'denied' : 'ok', isError }) as AgentEvent
    // A plain question answered in words; one answered with a shell read; a denied edit.
    expect(await turn('when does the rollout start?', [{ type: 'assistant-text', text: 'At nine.', delta: false } as AgentEvent])).toBe(false)
    expect(await turn('what branch is this?', [{ type: 'tool-call', callId: 'b1', name: 'Bash', input: { command: 'git branch --show-current' } } as AgentEvent, result('b1')])).toBe(false)
    expect(await turn('fix the typo', [edit('e0'), result('e0', true)])).toBe(false)
    // An edit in a turn that is stopped leaves nothing for the reply after it.
    await turn('fix the typo', [edit('e1'), result('e1')], 'interrupted')
    expect(await turn('and why?', [{ type: 'assistant-text', text: 'Because.', delta: false } as AgentEvent])).toBe(false)
    expect(await turn('fix the typo', [edit('e2'), result('e2')])).toBe(true)
    // A patch that only deletes a file is work too (R3-S5).
    const remove = { type: 'tool-call', callId: 'p1', name: 'apply_patch', input: [{ path: join(root, 'old.ts'), kind: { type: 'delete' } }] } as AgentEvent
    expect(await turn('remove the obsolete file', [remove, result('p1')])).toBe(true)
  })

  it('a shell turn arms no pass, even while the shared checkout changes under it; nor a shell that rewrote files (R5-S1)', async () => {
    const { execFileSync } = await import('node:child_process')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const repo = join(root, 'repo')
    mkdirSync(repo, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    writeFileSync(join(repo, 'gen.ts'), 'old\n')
    const ws = await registry.createWorkspace(repo, 'ws-shell')
    registry.setTurnPass(ws.id, { verify: true, build: false, commit: 'off' })
    const s = await registry.create({ cwd: repo, provider: 'claude', workspaceId: ws.id, threadType: 'implementation', title: 'Build' })
    const passes = (): number => registry.eventsAfter(s.id, 0).filter((r) => r.event.type === 'turn-pass').length
    const turn = async (words: string, command: string, during: () => void): Promise<void> => {
      await registry.send(s.id, words)
      await settle(100)
      emit(s.id, { type: 'tool-call', callId: words, name: 'Bash', input: { command } } as AgentEvent)
      during()
      emit(s.id, { type: 'tool-result', callId: words, output: 'ok', isError: false } as AgentEvent)
      emit(s.id, { type: 'turn-complete' } as AgentEvent)
      emit(s.id, { type: 'status', status: 'idle' })
      await settle(300)
    }
    // He saves a file in the editor (or another thread does) while this one only reads the branch.
    await turn('what branch is this?', 'git branch --show-current', () => writeFileSync(join(repo, 'notes.md'), 'his edit\n'))
    expect(passes()).toBe(0)
    // A generator that rewrote a file: no record says the edit is this turn's alone, so no pass either.
    await turn('regenerate the types', 'bun run gen', () => writeFileSync(join(repo, 'gen.ts'), 'new and longer\n'))
    expect(passes()).toBe(0)
  })

  it('a completed plan stays complete through a question; a turn that changes its file opens it again, by any tool, and a denied edit does not (R1-S12, R2-S10)', async () => {
    const { writeFileSync } = await import('node:fs')
    const planPath = join(root, 'plan.md')
    writeFileSync(planPath, '# The plan\n')
    const s = await registry.create({ cwd: root, provider: 'claude', threadType: 'planning', title: 'Plan' })
    const store = (registry as unknown as { store: Store }).store
    store.updateSession(s.id, { planPath, planCompletedAt: 5 })
    const turn = async (words: string, during: () => void): Promise<void> => {
      await registry.send(s.id, words)
      await settle()
      during()
      emit(s.id, { type: 'turn-complete' } as AgentEvent)
      emit(s.id, { type: 'status', status: 'idle' })
      await settle()
    }
    await turn('when would the rollout start?', () => emit(s.id, { type: 'assistant-text', text: 'Once you start the build.', delta: false } as AgentEvent))
    expect(registry.get(s.id)!.planCompletedAt).toBe(5)
    // An Edit he denied: a call, no change.
    await turn('tighten step two', () => {
      emit(s.id, { type: 'tool-call', callId: 'w0', name: 'Edit', input: { file_path: planPath, old_string: 'a', new_string: 'b' } } as AgentEvent)
      emit(s.id, { type: 'tool-result', callId: 'w0', output: 'denied', isError: true } as AgentEvent)
    })
    expect(registry.get(s.id)!.planCompletedAt).toBe(5)
    // A shell that rewrites it: no edit call, a change.
    await turn('add a step', () => {
      emit(s.id, { type: 'tool-call', callId: 'sh', name: 'Bash', input: { command: 'echo step >> plan.md' } } as AgentEvent)
      writeFileSync(planPath, '# The plan\n- one more\n')
      emit(s.id, { type: 'tool-result', callId: 'sh', output: '', isError: false } as AgentEvent)
    })
    expect(registry.get(s.id)!.planCompletedAt).toBeNull()
  })

  it('a plan completed earlier, auto-start now on: a question answered in words starts no build; plan_complete in a turn does (R2-S4)', async () => {
    const { writeFileSync } = await import('node:fs')
    const planPath = join(root, 'rollout.md')
    writeFileSync(planPath, '# Roll it out\n\n- [ ] one\n')
    const s = await registry.create({ cwd: root, provider: 'claude', threadType: 'planning', title: 'Plan' })
    const store = (registry as unknown as { store: Store }).store
    // Completed while auto-start was off, no build since; the setting is on now (the default).
    store.updateSession(s.id, { planPath, planCompletedAt: 5 })
    const threads = (): number => registry.list().length
    const before = threads()
    await registry.send(s.id, 'what would the rollout look like?')
    await settle()
    emit(s.id, { type: 'assistant-text', text: 'Three stages.', delta: false } as AgentEvent)
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(60)
    expect(threads()).toBe(before)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    expect(registry.get(s.id)!.planCompletedAt).toBe(5)
    // A turn that calls plan_complete and then fails, or is stopped, leaves nothing for the next turn (R3-S2).
    await registry.send(s.id, 'finish it')
    await settle()
    await registry.completePlan(s.id)
    emit(s.id, { type: 'error', message: 'stream ended: overloaded' })
    emit(s.id, { type: 'status', status: 'error' })
    await settle(60)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    await registry.send(s.id, 'what does the plan cover?')
    await settle()
    emit(s.id, { type: 'assistant-text', text: 'Three stages.', delta: false } as AgentEvent)
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(100)
    expect(threads()).toBe(before)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    await registry.send(s.id, 'finish it')
    await settle()
    await registry.completePlan(s.id)
    await registry.interrupt(s.id, { person: true })
    emit(s.id, { type: 'error', message: 'turn ended: interrupted' })
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(60)
    await registry.send(s.id, 'and the rollout?')
    await settle()
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(100)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    // Error then Idle with his follow-up already queued: the queued send starts as the turn settles, and the failed
    // turn's completion still starts nothing (R4-S1).
    await registry.send(s.id, 'finish it')
    await settle()
    await registry.completePlan(s.id)
    expect(registry.queueAdd(s.id, 'and the risks?').kind).toBe('queued')
    emit(s.id, { type: 'error', message: 'stream ended: overloaded' })
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(100)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(100)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    // Pause, then Stop, then a question answered in words: the paused turn's completion is gone (R4-S1).
    await registry.send(s.id, 'finish it')
    await settle()
    await registry.completePlan(s.id)
    await registry.pauseRun(s.id)
    await registry.interrupt(s.id, { person: true })
    await settle()
    await registry.send(s.id, 'what does it cover?')
    await settle()
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(100)
    expect(registry.get(s.id)!.implementationId).toBeFalsy()
    // A turn that calls plan_complete and goes through starts the build at its settle.
    await registry.send(s.id, 'finish it')
    await settle()
    await registry.completePlan(s.id)
    emit(s.id, { type: 'turn-complete' } as AgentEvent)
    emit(s.id, { type: 'status', status: 'idle' })
    await settle(100)
    expect(registry.get(s.id)!.implementationId).toBeTruthy()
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
    expect(sendOpts.get(s.id)?.at(-1)?.steerId).toBeUndefined()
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

  it('pausing a watching master whose batch waits at the cap pauses the queued threads too: a freed slot starts none, and Resume gives them back to the scheduler once (R1-O2)', async () => {
    const { projectId, master } = await pinnedMaster()
    // The master holds the one slot: its batch threads wait.
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const a = await child(projectId, master, 'A')
    const b = await child(projectId, master, 'B')
    expect([a, b].map(status)).toEqual(['queued', 'queued'])
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    await registry.pauseRun(master)
    expect([master, a, b].map(status)).toEqual(['paused', 'paused', 'paused'])
    // A slot frees: nothing of the paused batch starts.
    registry.admission = { cap: () => 10, memoryLow: () => false }
    await registry.scheduler.tick()
    await settle(50)
    expect(sends.get(a)).toBeUndefined()
    expect(sends.get(b)).toBeUndefined()
    expect([master, a, b].map(status)).toEqual(['paused', 'paused', 'paused'])
    await registry.resumePausedRun(master)
    await registry.scheduler.tick()
    for (let i = 0; i < 50 && !(sends.get(a)?.length && sends.get(b)?.length); i++) await settle(10)
    expect(sends.get(a)).toHaveLength(1)
    expect(sends.get(a)?.[0]).toContain('work A')
    expect(sends.get(b)).toHaveLength(1)
    expect(sends.get(b)?.[0]).toContain('work B')
    expect(status(master)).toBe('watching')
  })

  it("his Pause on a master whose harness is still booting holds its queued batch threads at once: a slot freed meanwhile starts none (R2-S7)", async () => {
    let booted!: () => void
    startGate = new Promise((r) => (booted = r))
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const m = await registry.create({ cwd: root, provider: 'claude', title: 'Master', master: true })
    void registry.send(m.id, 'open the batch')
    await settle()
    const a = await registry.create({ cwd: root, provider: 'claude', masterId: m.id, title: 'A' })
    await registry.send(a.id, 'work A')
    const b = await registry.create({ cwd: root, provider: 'claude', masterId: m.id, title: 'B' })
    await registry.send(b.id, 'work B')
    await settle()
    expect([a.id, b.id].map(status)).toEqual(['queued', 'queued'])
    // The cascade waits on the master's boot; a slot frees meanwhile.
    const pausing = registry.pauseRun(m.id)
    registry.admission = { cap: () => 10, memoryLow: () => false }
    await registry.scheduler.tick()
    await settle(50)
    expect([a.id, b.id].map(status)).toEqual(['paused', 'paused'])
    startGate = null
    booted()
    await pausing
    await settle(50)
    expect([a.id, b.id].map(status)).toEqual(['paused', 'paused'])
  })

  it("his Pause holds a batch thread the scheduler already picked, its driver still preparing, while the cascade waits on the master's own boot (R4-S4)", async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const m = await registry.create({ cwd: root, provider: 'claude', title: 'Master', master: true })
    await registry.send(m.id, 'open the batch')
    await settle()
    const a = await registry.create({ cwd: root, provider: 'claude', masterId: m.id, title: 'A' })
    await registry.send(a.id, 'work A')
    await settle()
    expect(status(a.id)).toBe('queued')
    // The master's harness is put down at rest; its next boot will wait.
    idle(m.id)
    await settle()
    registry.reclaimGraceMs = 0
    registry.reclaimIdle(10, Date.now() + 60_000)
    await settle()
    // A slot frees: the scheduler picks A, whose driver prepares its brief and waits.
    let prepared!: () => void
    dispatchGate = new Promise((r) => (prepared = r))
    registry.admission = { cap: () => 10, memoryLow: () => false }
    await registry.scheduler.tick()
    await settle()
    expect(sends.get(a.id)).toBeUndefined()
    // The master boots again, and waits.
    let booted!: () => void
    knobs.bootGate = new Promise((r) => (booted = r))
    void registry.send(m.id, 'and now')
    await settle()
    const pausing = registry.pauseRun(m.id)
    // A's driver finishes preparing while the cascade still waits on the master.
    prepared()
    await settle(50)
    expect(sends.get(a.id)).toBeUndefined()
    knobs.bootGate = null
    booted()
    await pausing
    await settle(50)
    expect(sends.get(a.id)).toBeUndefined()
    expect(status(a.id)).toBe('paused')
  })

  it('a watching master whose only queued thread is on another host is paused with it (R2-S7)', async () => {
    const { master } = await pinnedMaster()
    const far = {
      children: () => [{ environmentId: 'env_m', sessionId: 'x', title: 'Far', kind: 'started' as const, status: 'queued' as const, cwd: '/x', provider: 'codex', model: 'g', agentType: 'implementer', masterId: master, seenAt: 1 }],
      refresh: async () => ({ children: [], unreachable: [] }),
      act: async () => ({ succeeded: ['env_m:x'], failed: [] }),
      adopt: async () => ({ adopted: [], refused: [] })
    }
    batches.dispose()
    batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master', remote: far })
    batches.attach()
    setBatches(batches)
    idle(master)
    await settle()
    expect(['idle', 'watching']).toContain(status(master))
    await registry.pauseRun(master)
    expect(status(master)).toBe('paused')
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

/** Where a code chat that pinned itself is told its batch tools are: every one, by name. */
const MASTER_TOOLS_DEFERRED = masterToolsDeferred(batchToolsFor({ master: false, fenced: false, mayPin: true }))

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

  it('who never pins itself: a chat that a thread of a job started, a chat in a batch, a code chat with no project, another type, a subagent; a Work chat does, with a project or none', async () => {
    const chat = { threadType: 'chat', parentId: null, isMaster: false, masterId: null, projectId: 'p' } as const
    expect(chatPinsItself(chat)).toBe(true)
    // A chat of a job in one of its repos pins itself where he started it, never one a thread, a routine or another computer did.
    const inJob = { ...chat, linkFrom: { by: 'thread', projectSector: 'x' } as SessionMeta['linkFrom'] }
    expect(chatPinsItself(inJob)).toBe(true)
    for (const from of [{ startedBy: 'w' }, { routineRunId: 'r' }, { farStarter: 'project' as const }]) expect(chatPinsItself({ ...inJob, ...from })).toBe(false)
    expect(chatPinsItself({ ...chat, masterId: 'm' })).toBe(false)
    expect(chatPinsItself({ ...chat, projectId: null })).toBe(false)
    // A Work chat's batch runs in no checkout: it needs no project (a job's chat, a Work Chat), and the same walls hold.
    const work = { ...chat, scope: 'work' } as const
    expect(chatPinsItself(work)).toBe(true)
    expect(chatPinsItself({ ...work, projectId: null })).toBe(true)
    expect(chatPinsItself({ ...work, projectId: null, masterId: 'm' })).toBe(false)
    expect(chatPinsItself({ ...work, projectId: null, threadType: 'research' })).toBe(false)
    expect(chatPinsItself({ ...work, projectId: null, parentId: 'x' })).toBe(false)
    expect(chatPinsItself({ ...work, projectId: null, isMaster: true })).toBe(false)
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
    const all = ['batch_rules', 'batch_gate', 'deploy_watch', 'adopt_thread', 'archive_threads', 'restart_elsewhere', 'move_thread', 'needs_you']
    expect(batchToolsFor({ master: true, fenced: false, mayPin: false })).toEqual(all)
    // A job's master he started has all but the start again; one a thread started has no early gate, no deploy watch and no move.
    expect(batchToolsFor({ master: true, fenced: true, whole: true, mayPin: false })).toEqual(all.filter((n) => n !== 'restart_elsewhere'))
    expect(batchToolsFor({ master: true, fenced: true, mayPin: false })).toEqual(['batch_rules', 'adopt_thread', 'archive_threads', 'needs_you'])
    expect(batchToolsFor({ master: false, fenced: false, mayPin: true })).toEqual(all)
    expect(batchToolsFor({ master: false, fenced: false, mayPin: false })).toEqual([])
    // A Work chat that may pin itself is listed what a Work master is.
    expect(batchToolsFor({ master: false, fenced: true, mayPin: true })).toEqual(batchToolsFor({ master: true, fenced: true, mayPin: false }))
    expect(batchToolsFor({ master: false, fenced: true, mayPin: false })).toEqual([])
    // The notice names every one of them for tool search, and for a Work chat only its own.
    for (const name of all) expect(MASTER_TOOLS_DEFERRED).toContain(`mcp__app__${name}`)
    const workNotice = masterToolsDeferred(batchToolsFor({ master: false, fenced: true, mayPin: true }))
    for (const name of ['batch_gate', 'deploy_watch', 'move_thread']) expect(workNotice).not.toContain(name)
    expect(workNotice).toContain('mcp__app__batch_rules')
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

  it("the bridge hears which batch tools a thread lists: a chat that may pin itself and a master, never a plain thread; report_findings a reviewer's", async () => {
    setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
    setAppToolsRegistry(registry)
    const env = (id: string): Record<string, string> => bridgeMcpConfig(id)!.env as Record<string, string>
    try {
      const { projectId, chat } = await chatMidTurn('codex')
      expect(env(chat)).toMatchObject({ TEMP_CODE_MAY_PIN: '1' })
      expect(env(chat).TEMP_CODE_MASTER).toBeUndefined()
      // Pinned mid-life: the next harness is a master's (heardPin puts this one down at the next turn).
      await startFrom(chat)
      expect(env(chat)).toMatchObject({ TEMP_CODE_MASTER: '1' })
      expect(env(chat).TEMP_CODE_MAY_PIN).toBeUndefined()
      const impl = await registry.create({ cwd: root, provider: 'codex', projectId, threadType: 'implementation', title: 'Impl' })
      expect(Object.keys(env(impl.id)).filter((k) => /MASTER|MAY_PIN|REVIEWER/.test(k))).toEqual([])
      const reviewer = await registry.create({ cwd: root, provider: 'codex', projectId, agentType: 'reviewer', parentId: impl.id, title: 'Review: a → b' })
      expect(env(reviewer.id)).toMatchObject({ TEMP_CODE_REVIEWER: '1' })
    } finally {
      setAppBridge(null)
      setAppToolsRegistry(null as never)
    }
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
    expect(MASTER_MECHANICS).toContain('While a batch thread is live you edit no code')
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
    const request = { sessionId: sub, archived: true, report: true }
    const check = await registry.archiveRequest(request)
    expect(check).toMatchObject({ kind: 'archive-check', message: '1 working.' })
    expect(await registry.archiveRequest({ ...request, confirmBatch: check!.stamp })).toBeNull()
    expect(registry.get(leaf)?.archived).toBe(true)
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
    // A sibling queued after it waits until the red step is put right, not just until it idles.
    expect(registry.scheduler.afterState({ after: sub })).toMatchObject({ met: false })
    row.steps.find((s) => s.kind === 'land')!.status = 'passed'
    expect(registry.scheduler.afterState({ after: sub })).toEqual({ met: true })
  })
})

describe('round 24: one registration, and the pin (B-end-matrix.md "Round 24")', () => {
  it("R10-S1: a far-owned planner's build started with app_start_thread is handed its master's host in its create, before its first send", async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    // A planner here whose master lives on another host, which owns it here.
    const planner = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'planning', title: 'Plan', masterId: 'farM' })
    setBatchOwnerLookup((id) => (id === planner.id ? 'env_mac' : null))
    const joined: { id: string; starters: string[]; sent: boolean }[] = []
    ;(registry as unknown as { joinFarMaster: (t: SessionMeta, starters: string[]) => void }).joinFarMaster = (t, starters) => void joined.push({ id: t.id, starters, sent: sends.has(t.id) })
    try {
      const started = await startFrom(planner.id, { title: 'Build the menu' })
      const build = (started as { threadId: string }).threadId
      expect(registry.get(build)).toMatchObject({ masterId: 'farM', startedBy: planner.id })
      expect(joined).toEqual([{ id: build, starters: [planner.id], sent: false }])
    } finally {
      setBatchOwnerLookup(null)
    }
  })

  it("R11-S2: a subagent of a far-owned root starts a root with app_start_thread: registered through its root's owner before its first send; startedBy stays the subagent", async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    // A root here whose master lives on another host, which owns it here; and a subagent of it.
    const owned = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'implementation', title: 'Root', masterId: 'farM' })
    const sub = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, title: 'Sub', parentId: owned.id })
    setBatchOwnerLookup((id) => (id === owned.id ? 'env_mac' : null))
    const joined: { id: string; starters: string[]; sent: boolean }[] = []
    ;(registry as unknown as { joinFarMaster: (t: SessionMeta, starters: string[]) => void }).joinFarMaster = (t, starters) => void joined.push({ id: t.id, starters, sent: sends.has(t.id) })
    try {
      const started = await startFrom(sub.id, { title: 'A new root' })
      const made = (started as { threadId: string }).threadId
      expect(registry.get(made)).toMatchObject({ masterId: 'farM', startedBy: sub.id, parentId: null })
      expect(joined).toEqual([{ id: made, starters: [owned.id], sent: false }])
    } finally {
      setBatchOwnerLookup(null)
    }
  })

  it('R10-S3: pinned again through setMaster, a master whose run stopped with its release owed goes on from the pin itself', async () => {
    const steps: string[] = []
    let open!: () => void
    const held = new Promise<void>((r) => (open = r))
    batches.dispose()
    batches = new Batches({
      registry,
      store,
      runGate: async (o) => {
        steps.push(o.step)
        if (steps.length === 1) await held
        return { ok: true, log: o.step === 'release' ? `pushed master at ${'a'.repeat(40)} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277)` : 'stub', ms: 1, exitCode: 0 }
      },
      branchOf: async () => 'master',
      revParse: async () => 'a'.repeat(40)
    })
    batches.attach()
    setBatches(batches)
    const { chat } = await chatMidTurn()
    const impl = ((await startFrom(chat)) as { threadId: string }).threadId
    await settle()
    idle(chat)
    await settle()
    finish(impl)
    for (let i = 0; i < 100 && steps.length === 0; i++) await settle(10)
    expect(steps).toEqual(['gate'])
    // He takes the pin away while the gate runs; it comes back green: the release stays owed.
    registry.setMaster(chat, false)
    open()
    await settle(80)
    expect(steps).toEqual(['gate'])
    // The pin again, and nothing else: the run goes on from it.
    registry.setMaster(chat, true)
    for (let i = 0; i < 100 && !steps.includes('release'); i++) await settle(10)
    expect(steps).toEqual(['gate', 'gate', 'release'])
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

it('clears a checked need and a retried shell step on the live board and menu', async () => {
  batches.dispose()
  batches = new Batches({ registry, store, environmentId: 'proof', hardware: 'this-machine', pushEveryMs: 0 })
  batches.attach()
  setBatches(batches)
  registry.setBatchNews(id => batches.needNews(id))
  const ws = await registry.createWorkspace(root, 'ws')
  const project = await registry.createProject(ws.id, 'Proof', 'local')
  const m = await registry.create({ cwd: root, provider: 'claude', agentType: 'orchestrator', permission: 'auto', projectId: project.id, threadType: 'chat', title: 'Proof' })
  registry.setMaster(m.id, true)
  await registry.send(m.id, 'Start')
  const master = () => registry.get(m.id)!
  const board = hostBoardDigests(registry, store, () => true)
  const detach = board.attach()
  const watch = new MastersWatch({
    localId: 'proof',
    hosts: () => [{ id: 'proof', name: 'Proof', up: true }],
    ask: () => mastersBrief({
      hostId: 'proof', listRaw: () => registry.listRaw(), failure: id => registry.foldOf(id)?.failure,
      batch: id => batches.peek(id), farThreads: () => [], line: id => board.lineOf(id)
    }),
    onLocal: listener => {
      const offBatch = batches.onChange(state => listener({ push: 'batch', state }))
      const offMeta = registry.onMeta(session => listener({ push: 'session', session }))
      return () => { offBatch(); offMeta() }
    }
  })
  const read = async () => {
    const { state } = await board.board(m.id, () => batches.get(m.id))
    return {
      items: state.needs?.map(n => n.title),
      failed: state.steps.filter(s => s.status === 'failed' && !s.resolved).map(s => s.name),
      dot: watch.snapshot().rows.some(r => r.id === m.id && r.needsHim)
    }
  }
  const clear = { items: [], failed: [], dot: false }
  watch.start()
  try {
    await vi.waitFor(() => expect(watch.snapshot().rows.some(r => r.id === m.id)).toBe(true))
    expect(batches.needsYouTool(master(), { title: 'Sign in', check: 'test -f signed-in' })).toMatch(/^raised/)
    await batches.checkNeeds()
    expect(await read()).toEqual({ ...clear, items: ['Sign in'], dot: true })
    idle(m.id)
    await settle()
    await registry.send(m.id, 'Check sign-in')
    expect(sends.get(m.id)?.at(-1)).toContain('Sign in')
    const turns = sends.get(m.id)?.length
    writeFileSync(join(master().cwd, 'signed-in'), '')
    await batches.checkNeeds()
    expect(await read()).toEqual(clear)
    expect(sends.get(m.id)).toHaveLength(turns!)
    const c = await child(project.id, m.id, 'Build')
    const steps = [{ id: 'smoke', kind: 'shell' as const, name: 'Smoke', run: 'test -f pass', cwd: root }]
    batches.setRules(m.id, { steps })
    finish(c)
    await vi.waitFor(async () => expect(await read()).toEqual({ ...clear, failed: ['Smoke'], dot: true }), { timeout: 5000 })
    writeFileSync(join(root, 'pass'), '')
    batches.rulesTool(master(), { steps })
    await vi.waitFor(() => expect(batches.get(m.id).steps.find(s => s.id === 'smoke')?.status).toBe('passed'), { timeout: 5000 })
    expect(await read()).toEqual(clear)
  } finally {
    watch.stop()
    detach()
  }
}, 15_000)

describe('master archive', () => {
  it('shelves the settled batch and restores only what this archive took', async () => {
    const { master } = await pinnedMaster()
    const create = () => registry.create({ cwd: root, provider: 'claude', masterId: master, title: 'Batch thread' })
    const a = await create()
    const b = await create()
    await registry.setArchived(b.id, true)
    await registry.setArchived(master, true)
    expect(store.getSession(a.id)?.archived).toBe(true)
    await registry.setArchived(master, false)
    expect(store.getSession(a.id)?.archived).toBe(false)
    expect(store.getSession(b.id)?.archived).toBe(true)
  })
})

describe('master archive safeguards', () => {
  async function batch() {
    const { master } = await pinnedMaster()
    idle(master)
    const create = async (title: string) => (await registry.create({ cwd: root, provider: 'claude', masterId: master, title })).id
    return { master, create }
  }
  const archived = (id: string) => store.getSession(id)?.archived
  const hold = (master: string, id: string) => (batches as unknown as { row(id: string): StoredBatch }).row(master).held.push(id)

  it('requires the current confirmation for running, waiting and held work, even via fleet archive', async () => {
    const { master, create } = await batch()
    const running = await child('p', master, 'Running')
    const waiting = await create('Waiting')
    store.updateSession(waiting, { status: 'waiting' })
    const held = await create('Held')
    hold(master, held)
    const result = await registry.batch('archive', [master])
    expect(result.failed[0].error).toContain('1 working, 1 waiting, 1 unlanded branch')
    expect(result.failed[0].error).not.toContain('[archive:')
    const request = { sessionId: master, archived: true, report: true }
    const check = await registry.archiveRequest(request)
    expect(check).toMatchObject({ kind: 'archive-check', stops: true, message: '1 working, 1 waiting, 1 unlanded branch.' })
    const confirmBatch = check!.stamp
    expect(interrupts).not.toContain(running)
    expect([master, running, waiting, held].map(archived)).toEqual([false, false, false, false])
    const later = await create('Later')
    store.updateSession(later, { status: 'queued' })
    await expect(registry.setArchived(master, true, { confirmBatch })).rejects.toThrow('2 waiting')
    expect(interrupts).not.toContain(running)
    const again = await registry.archiveRequest(request)
    expect(await registry.archiveRequest({ ...request, confirmBatch: again!.stamp })).toBeNull()
    expect(interrupts).toContain(running)
    expect([master, running, waiting, held, later].map(archived)).toEqual([true, true, true, true, true])
    expect(batches.archiveHeld(master, held)).toBe(true)
    await registry.setArchived(master, false)
    expect([master, running, waiting, held, later].map(archived)).toEqual([false, false, false, false, false])
  })

  it('a dormant pick leaves the whole batch if any child needs to stay', async () => {
    const { master, create } = await batch()
    const focus = await create('Focus')
    const pinned = await create('Pinned')
    const held = await create('Held')
    const live = await create('Running')
    const settled = await create('Settled')
    store.updateSession(pinned, { pinned: true })
    store.updateSession(live, { status: 'running' })
    hold(master, held)
    await registry.setArchived(master, true, { dormantExclude: [focus] })
    expect([master, settled, focus, pinned, held, live].map(archived)).toEqual([false, false, false, false, false, false])
  })

  it('a dormant pick never releases a queued child by archiving its after sibling', async () => {
    const { master, create } = await batch()
    const after = await create('Not started')
    const queued = await registry.create({ cwd: root, provider: 'claude', masterId: master, title: 'Next', after })
    await registry.send(queued.id, 'wait for after')
    expect(status(queued.id)).toBe('queued')
    await registry.setArchived(master, true, { dormantExclude: [] })
    await registry.scheduler.tick()
    await settle()
    expect([master, after, queued.id].map(archived)).toEqual([false, false, false])
    expect(status(queued.id)).toBe('queued')
    expect(sends.has(queued.id)).toBe(false)
  })

  it('a focused grandchild protects every master above it, then a settled batch goes together', async () => {
    const { master, create } = await batch()
    const sub = await create('Sub')
    store.updateSession(sub, { isMaster: true })
    const leaf = await registry.create({ cwd: root, provider: 'claude', masterId: sub, title: 'Leaf' })
    const ids = [master, sub, leaf.id]
    await registry.setArchived(master, true, { dormantExclude: [leaf.id] })
    expect(ids.map(archived)).toEqual([false, false, false])
    await registry.setArchived(master, true, { dormantExclude: [] })
    expect(ids.map(archived)).toEqual([true, true, true])
    await registry.setArchived(master, false)
    expect(ids.map(archived)).toEqual([false, false, false])
  })

  it('a skipped member on another host protects the local batch', async () => {
    const { master, create } = await batch()
    const local = await create('Local')
    vi.spyOn(batches, 'archiveFarIds').mockReturnValue(['far:kid'])
    const far = vi.spyOn(batches, 'archiveMember').mockResolvedValue({ working: 0, waiting: 0, stopped: 0, pinned: 0, offline: 0, held: 0, stamp: 's', skip: true })
    const request = { sessionId: master, archived: true, dormantExclude: [], report: true }
    expect(await registry.archiveRequest(request)).toMatchObject({ kind: 'archive-skipped' })
    expect([master, local].map(archived)).toEqual([false, false])
    expect(far).toHaveBeenCalledTimes(1)
    far.mockResolvedValue({ ...settledPeer, skip: true, archived: true })
    expect(await registry.archiveRequest(request)).toBeNull()
    expect([master, local].map(archived)).toEqual([true, true])
    await registry.setArchived(master, false)
    expect(far.mock.calls.map(([, req]) => req.action)).toEqual(['check', 'check'])
  })

  it('a planning member keeps its batch until it has a build', async () => {
    const { master } = await batch()
    const plan = await registry.create({ cwd: root, provider: 'claude', masterId: master, threadType: 'planning' })
    store.updateSession(plan.id, { planPath: '/plan.md' })
    await registry.setArchived(master, true, { dormantExclude: [] })
    expect([master, plan.id].map(archived)).toEqual([false, false])
    store.updateSession(plan.id, { implementationId: 'build' })
    await registry.setArchived(master, true, { dormantExclude: [] })
    expect([master, plan.id].map(archived)).toEqual([true, true])
  })

  it('repairs old local rows once before status recovery and leaves a prior hand archive alone', async () => {
    const { master, create } = await batch()
    const kept = await create('Kept')
    const old = await create('Old')
    const working = await create('Working')
    const held = await create('Held')
    hold(master, held)
    store.updateSession(working, { status: 'watching' })
    store.updateSession(old, { archived: true })
    store.updateSession(master, { archived: true })
    await registry.masterArchive.repair()
    registry.resetStaleStatuses()
    expect([kept, old, working, held].map(archived)).toEqual([true, true, false, false])
    expect(await registry.masterArchive.repair()).toBe(0)
    await registry.setArchived(master, false)
    expect([kept, old, working, held].map(archived)).toEqual([false, true, false, false])
  })

  it('repairs a settled sub-master with its descendants, leaving a busy branch housed', async () => {
    const { master, create } = await batch()
    const settled = await create('Sub')
    const busy = await create('Busy sub')
    for (const id of [settled, busy]) store.updateSession(id, { isMaster: true })
    const leaf = await registry.create({ cwd: root, provider: 'claude', masterId: settled, title: 'Leaf' })
    const live = await registry.create({ cwd: root, provider: 'claude', masterId: busy, title: 'Active' })
    store.updateSession(live.id, { status: 'running' })
    store.updateSession(master, { archived: true })
    expect(await registry.masterArchive.repair()).toBe(2)
    expect([settled, leaf.id, busy, live.id].map(archived)).toEqual([true, true, false, false])
    await registry.setArchived(master, false)
    expect([settled, leaf.id].map(archived)).toEqual([false, false])
  })

  it('does not claim a batch archive, or a child he restored and then archived himself', async () => {
    const { master, create } = await batch()
    const prior = await create('Batch archive')
    await batches.archive(master, 'all')
    expect(archived(prior)).toBe(true)
    const one = await create('Independent')
    await registry.setArchived(master, true)
    await registry.setArchived(one, false)
    await registry.setArchived(one, true)
    await registry.setArchived(master, false)
    expect([one, prior].map(archived)).toEqual([true, true])
  })

  it('restores locally first, keeps the far claim through a failure and retries only on the right link', async () => {
    const { master, create } = await batch()
    const local = await create('Local')
    const far = 'pc:kid'
    const ok = { working: 0, waiting: 0, stopped: 0, pinned: 0, offline: 0, held: 0, stamp: 's', skip: false }
    vi.spyOn(batches, 'archiveFarIds').mockReturnValue([far])
    const send = vi.spyOn(batches, 'archiveMember').mockResolvedValue(ok)
    await registry.setArchived(master, true)
    send.mockClear()
    await registry.masterArchive.retryMembers()
    expect(send).not.toHaveBeenCalled()
    const seen: boolean[][] = []
    send.mockImplementationOnce(async () => {
      seen.push([!!archived(master), !!archived(local)])
      throw new Error('PC offline')
    })
    const reply = await registry.archiveRequest({ sessionId: master, archived: false, report: true })
    expect(reply).toEqual({ kind: 'restore-pending', message: 'One thread will return when its computer reconnects.' })
    expect(seen).toEqual([[false, false]])
    expect(store.getSetting('archive:far:' + far)).toBe(master)
    batches.linkUp('mac')
    expect(send).toHaveBeenCalledTimes(1)
    batches.linkUp('pc')
    await vi.waitFor(() => expect(store.getSetting('archive:far:' + far)).toBeFalsy())
    expect(send).toHaveBeenLastCalledWith(far, { action: 'restore', masterId: master })
    await registry.masterArchive.retryMembers()
    expect(send).toHaveBeenCalledTimes(2)
  })

  const git = (...args: string[]) => execFileSync('git', [
    '-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args
  ], { stdio: 'pipe' })

  function repoWithBuild() {
    git('init', '-b', 'master')
    git('commit', '--allow-empty', '-m', 'base')
    git('checkout', '-b', 'test-build')
    git('commit', '--allow-empty', '-m', 'work')
    git('checkout', 'master')
  }

  it('counts pins, stopped rows and actual unlanded commits, even without a batch hold', async () => {
    repoWithBuild()
    const { master, create } = await batch()
    const pin = await create('Pinned')
    store.updateSession(pin, { pinned: true })
    const stopped = await create('Stopped')
    store.updateSession(stopped, { status: 'stopped' })
    const build = await registry.create({ cwd: root, provider: 'claude', masterId: master, title: 'Test build', threadType: 'implementation' })
    const request = { sessionId: master, archived: true, report: true }
    expect((await registry.archiveRequest(request))?.message).toBe('1 stopped, 1 pinned, 1 unlanded branch.')
    expect(archived(build.id)).toBe(false)
    git('merge', '--ff-only', 'test-build')
    const check = await registry.archiveRequest(request)
    expect(check).toMatchObject({ stops: false, message: '1 stopped, 1 pinned.' })
    await registry.archiveRequest({ ...request, confirmBatch: check!.stamp })
    expect([master, pin, stopped, build.id].map(archived)).toEqual([true, true, true, true])
  })

  it('a merged build and one with no branch need no confirm and do not block a dormant archive', async () => {
    repoWithBuild()
    const { master } = await batch()
    const build = async (title: string) => (await registry.create({ cwd: root, provider: 'claude', masterId: master, title, threadType: 'implementation' })).id
    const ids = [master, await build('Test build'), await build('Never branched')]
    await registry.setArchived(master, true, { dormantExclude: [] })
    expect(ids.map(archived)).toEqual([false, false, false])
    git('merge', '--ff-only', 'test-build')
    expect(await registry.archiveRequest({ sessionId: master, archived: true, report: true })).toBeNull()
    expect(ids.map(archived)).toEqual([true, true, true])
    await registry.setArchived(master, false)
    await registry.setArchived(master, true, { dormantExclude: [] })
    expect(ids.map(archived)).toEqual([true, true, true])
  })

  it('boot repair checks an unfinished branch and spares it even when the batch lost its hold', async () => {
    repoWithBuild()
    const { master } = await batch()
    const build = await registry.create({ cwd: root, provider: 'claude', masterId: master, title: 'Test build', threadType: 'implementation' })
    store.updateSession(master, { archived: true })
    expect(await registry.masterArchive.repair()).toBe(0)
    expect(archived(build.id)).toBe(false)
  })

  const settledPeer = { working: 0, waiting: 0, stopped: 0, pinned: 0, offline: 0, held: 0, stamp: 's', skip: false }

  it.each(['settled', 'busy', 'restored'])('checks an offline member on reconnect only after confirmation (%s)', async state => {
    const { master, create } = await batch()
    const local = await create('Local')
    const id = 'pc:kid'
    vi.spyOn(batches, 'archiveFarIds').mockReturnValue([id])
    const send = vi.spyOn(batches, 'archiveMember').mockRejectedValue(new PeerOfflineError('pc'))
    const request = { sessionId: master, archived: true, report: true }
    await registry.setArchived(master, true, { dormantExclude: [] })
    const check = await registry.archiveRequest(request)
    expect(check?.message).toBe('1 on a computer out of reach.')
    expect([master, local].map(archived)).toEqual([false, false])
    expect(store.getSetting('archive:away:' + id)).toBeFalsy()
    await registry.archiveRequest({ ...request, confirmBatch: check!.stamp })
    expect([master, local].map(archived)).toEqual([true, true])
    expect(store.getSetting('archive:away:' + id)).toBe(master)
    if (state === 'restored') await registry.setArchived(master, false)
    send.mockClear().mockResolvedValue(state === 'busy' ? { ...settledPeer, working: 1, skip: true } : settledPeer)
    await registry.masterArchive.retryMembers('pc')
    expect(send.mock.calls.map(([, req]) => req.action)).toEqual(
      state === 'restored' ? [] : state === 'busy' ? ['check'] : ['check', 'take'])
    expect(send.mock.calls.every(([, req]) => req.dormantExclude?.length === 0)).toBe(true)
    if (state === 'busy') {
      expect(store.getSetting('archive:away:' + id)).toBe(master)
      send.mockClear().mockResolvedValue(settledPeer)
      await registry.masterArchive.retryMembers()
      expect(send.mock.calls.map(([, req]) => req.action)).toEqual(['check', 'take'])
    }
    expect(store.getSetting('archive:away:' + id)).toBeFalsy()
    if (state === 'settled') {
      await registry.setArchived(master, false)
      expect(send).toHaveBeenLastCalledWith(id, { masterId: master, action: 'restore' })
    }
  })

  it('undoes just this attempt if a new member arrives after the check', async () => {
    const { master, create } = await batch()
    const old = await create('Old hand archive')
    await registry.setArchived(old, true)
    const local = await create('Local')
    vi.spyOn(batches, 'archiveFarIds').mockReturnValue(['pc:kid'])
    const before: boolean[] = []
    const send = vi.spyOn(batches, 'archiveMember').mockImplementation(async (_, req) => {
      if (req.action === 'take') {
        before.push(!!archived(local))
        await create('Late arrival')
      }
      return settledPeer
    })
    await expect(registry.setArchived(master, true, { dormantExclude: [] })).rejects.toThrow('changed')
    expect(before).toEqual([false])
    expect(send.mock.calls.map(([, req]) => req.action)).toEqual(['check', 'take', 'restore'])
    expect([master, local, old].map(archived)).toEqual([false, false, true])
    expect(store.getSetting('archive:owner:' + local)).toBeFalsy()
    expect(store.getSetting('archive:far:pc:kid')).toBeFalsy()
  })

  it('a far member checks the stamp and the restore claim on the owning host', async () => {
    const { master, create } = await batch()
    const id = await create('Remote')
    const request = { masterId: master, action: 'check' as const }
    const { stamp } = await registry.masterArchive.member(id, request)
    store.updateSession(id, { status: 'running' })
    await expect(registry.masterArchive.member(id, { ...request, action: 'take', stamp })).rejects.toThrow('changed')
    expect(archived(id)).toBe(false)
    store.updateSession(id, { status: 'idle' })
    await registry.masterArchive.member(id, { ...request, action: 'take', stamp })
    expect(archived(id)).toBe(true)
    await registry.masterArchive.member(id, { ...request, action: 'restore' })
    expect(archived(id)).toBe(false)
    await registry.setArchived(id, true)
    await registry.masterArchive.member(id, { ...request, action: 'restore' })
    expect(archived(id)).toBe(true)
  })
})
