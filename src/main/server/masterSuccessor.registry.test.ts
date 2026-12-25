/**
 * "New master from this…" through the real registry (masterSuccessor.ts):
 * the window's create with a successor pick, and app_start_thread's `from`.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { SUCCESSOR_HEADING } from '@shared/preamble'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import type { CheckpointStore } from './checkpoint'
import type { DriverCtx } from './drivers/types'
import { appStartThread } from './apptools'
import { Batches, setBatches } from './batch'
import { cancelMirrors } from './mirror'
import { setOrchestrationRegistry } from './orchestration'

const sends = new Map<string, string[]>()
const ctxs = new Map<string, DriverCtx>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        const id = ctx.session.id
        ctxs.set(id, ctx)
        return {
          send: async (text: string) => {
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => {},
          dispose: async () => {}
        }
      }
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let batches: Batches

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-successor-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'W', path: root, git: true, createdAt: 1 })
  store.insertProject({ id: 'p39', workspaceId: 'w', name: 'Update 39', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  setOrchestrationRegistry(registry)
  batches = new Batches({ registry, store })
  setBatches(batches)
  sends.clear()
  ctxs.clear()
})
afterEach(async () => {
  cancelMirrors()
  setBatches(null)
  batches.dispose()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const firstUser = (id: string): (AgentEvent & { type: 'user-text' }) | undefined =>
  registry.eventsAfter(id, 0).map((r) => r.event).find((e): e is AgentEvent & { type: 'user-text' } => e.type === 'user-text')

/** The Update 39 master, its turn over, with his rules, steps someone wrote, and notes. */
async function oldMaster(): Promise<string> {
  const m = await registry.create({ projectId: 'p39', provider: 'claude', title: 'Update 39 Master', master: true })
  await registry.send(m.id, 'run the release')
  ctxs.get(m.id)!.emit({ type: 'status', status: 'idle' })
  await registry.setThreadRules(m.id, { standing: { lines: ['Fable plans, Opus builds.'] } })
  batches.setRules(m.id, { land: 'all-at-once' })
  registry.notes.update(m.id, { section: 'State', mode: 'replace', content: 'Released 1.39.' })
  return m.id
}

describe('a successor master', () => {
  it("from the window's draft: pinned, with the rules, the steps, the notes as its seed and the block; the closed old one archived", async () => {
    const old = await oldMaster()
    const kept = await registry.create({ cwd: root, provider: 'claude', masterId: old, title: 'Keep this row' })
    store.updateSession(kept.id, { status: 'done' })
    // The pass has closed. The child still belongs to that batch.
    vi.spyOn(batches, 'unfinished').mockReturnValue(false)
    const made = await registry.createSession({ id: 'm40', provider: 'claude', projectId: 'p39', firstMessage: 'Start Update 40.', successor: { fromId: old } })
    expect(made).toMatchObject({ isMaster: true, title: 'Update 40 Master', projectId: 'p39', masterId: null })
    expect(registry.get('m40')!.threadRules?.standing).toEqual({ lines: ['Fable plans, Opus builds.'] })
    expect(batches.rules('m40').land).toBe('all-at-once')
    const row = firstUser('m40')!
    expect(row.attachments?.map((a) => a.sessionId)).toEqual([old])
    expect(row.preamble!.text).toContain(SUCCESSOR_HEADING)
    expect(row.preamble!.text).toContain(`.temp-code/threads/${old}-update-39-master.md`)
    expect(sends.get('m40')![0]).toContain('was archived as you started')
    await vi.waitFor(() => expect(registry.get(old)!.archived).toBe(true))
    expect(store.getSetting('archive:handover:' + old)).toBe('1')
    await registry.masterArchive.repair()
    registry.resetStaleStatuses()
    expect(registry.get(kept.id)?.archived).toBe(false)
    // A database from before the marker has only the successor's first stamp.
    store.setSetting('archive:handover:' + old, null)
    store.setSetting('archive:repaired-batches:1', null)
    registry.setMaster('m40', false)
    await registry.masterArchive.repair()
    registry.resetStaleStatuses()
    expect(registry.get(kept.id)?.archived).toBe(false)
  })

  it('a master whose batch stopped on a failed gate stays in view: the successor neither archives it nor calls its batch closed', async () => {
    const old = await oldMaster()
    // Its batch's end ran red: the gate failed, and the master read it and went idle.
    batches.flush()
    const row = JSON.parse(store.getSetting(`batch:${old}`)!) as { steps: { id: string; kind: string; status: string }[] }
    for (const step of row.steps) if (step.kind === 'gate') step.status = 'failed'
    store.setSetting(`batch:${old}`, JSON.stringify(row))
    batches.dispose()
    batches = new Batches({ registry, store })
    setBatches(batches)
    expect(batches.open(old)).toBe(false)
    expect(batches.unfinished(old)).toBe(true)
    await registry.createSession({ id: 'm40', provider: 'claude', projectId: 'p39', firstMessage: 'Start Update 40.', successor: { fromId: old } })
    expect(sends.get('m40')![0]).toContain('is still running: leave its threads to it')
    await new Promise((r) => setTimeout(r, 20))
    expect(registry.get(old)!.archived).toBe(false)
  })

  it("a master whose batch still owes its last word (a far host out of reach after the steps passed) stays: the successor neither archives it nor calls its batch closed (R8-S1)", async () => {
    const old = await oldMaster()
    // Every end step passed, the last word owed and the end's guard let go, as while a far host's link is down.
    batches.flush()
    const row = JSON.parse(store.getSetting(`batch:${old}`)!) as { steps: { status: string }[]; phase?: unknown; finishedAt: number | null }
    for (const step of row.steps) step.status = 'passed'
    row.phase = { at: 'owed' }
    row.finishedAt = null
    store.setSetting(`batch:${old}`, JSON.stringify(row))
    batches.dispose()
    batches = new Batches({ registry, store })
    setBatches(batches)
    expect(batches.open(old)).toBe(true)
    expect(batches.unfinished(old)).toBe(true)
    await registry.createSession({ id: 'm40', provider: 'claude', projectId: 'p39', firstMessage: 'Start Update 40.', successor: { fromId: old } })
    expect(sends.get('m40')![0]).toContain('is still running: leave its threads to it')
    await new Promise((r) => setTimeout(r, 20))
    expect(registry.get(old)!.archived).toBe(false)
  })

  it('a restart that cut the old master\'s archive after the first row: boot finishes it, unless its batch no longer may close', async () => {
    const old = await oldMaster()
    await registry.createSession({ id: 'm40', provider: 'claude', projectId: 'p39', successor: { fromId: old } })
    // The first row is on disk, the archive is owed, and the host went down before it ran.
    store.setSetting(`successor-archive:${old}`, 'm40')
    registry.resetStaleStatuses()
    await vi.waitFor(() => expect(registry.get(old)!.archived).toBe(true))
    await vi.waitFor(() => expect(store.getSetting(`successor-archive:${old}`)).toBeNull())
    // An old master that has work again stays, and the record is spent.
    const other = await oldMaster()
    ctxs.get(other)!.emit({ type: 'status', status: 'running' })
    store.setSetting(`successor-archive:${other}`, 'm41')
    registry.finishFollowedArchives()
    expect(store.getSetting(`successor-archive:${other}`)).toBeNull()
    expect(registry.get(other)!.archived).toBe(false)
  })

  it('a self-handover a restart cut: the mark is kept with the first row, and boot archives an old master at rest through the one durable archive', async () => {
    const old = await oldMaster()
    // The old master's turn asked for its successor, and the host went down before that turn settled.
    store.setSetting(`successor-handover:${old}`, 'm40')
    registry.resetStaleStatuses()
    await vi.waitFor(() => expect(registry.get(old)!.archived).toBe(true))
    await vi.waitFor(() => expect(store.getSetting(`successor-archive:${old}`)).toBeNull())
    expect(store.getSetting(`successor-handover:${old}`)).toBeNull()
    // One with work again keeps the mark for the settle that ends that work.
    const busy = await oldMaster()
    ctxs.get(busy)!.emit({ type: 'status', status: 'running' })
    store.setSetting(`successor-handover:${busy}`, 'm41')
    registry.finishFollowedArchives()
    expect(store.getSetting(`successor-handover:${busy}`)).toBe('m41')
    ctxs.get(busy)!.emit({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(busy)!.archived).toBe(true))
    expect(store.getSetting(`successor-archive:${busy}`)).toBeNull()
  })

  it('a create with no message archives nothing until its first send, which carries the seed and the block', async () => {
    const old = await oldMaster()
    await registry.createSession({ id: 'm40', provider: 'claude', projectId: 'p39', successor: { fromId: old } })
    expect(registry.get(old)!.archived).toBe(false)
    await registry.send('m40', 'Start Update 40.')
    expect(firstUser('m40')!.attachments?.map((a) => a.sessionId)).toEqual([old])
    expect(firstUser('m40')!.preamble!.text).toContain(SUCCESSOR_HEADING)
    await vi.waitFor(() => expect(registry.get(old)!.archived).toBe(true))
  })

  it('a Work thread may not follow a code master', async () => {
    const old = await oldMaster()
    const work = { ...registry.get(old)!, id: 'w1', isMaster: false, scope: 'work' as const }
    expect(await appStartThread(registry, work, { threadType: 'chat', provider: 'claude', master: true, from: old, firstMessage: 'x' })).toMatch(/^refused: /)
  })

  it('from app_start_thread: the old master starts its own successor, which joins no batch, and is archived when its turn ends', async () => {
    const old = await oldMaster()
    // Its own turn runs: it is the one asking.
    ctxs.get(old)!.emit({ type: 'status', status: 'running' })
    const result = await appStartThread(registry, registry.get(old)!, { threadType: 'chat', provider: 'claude', master: true, from: old, firstMessage: 'Start Update 40.' })
    if (typeof result === 'string') throw new Error(result)
    const made = registry.get(result.threadId)!
    expect(made).toMatchObject({ isMaster: true, title: 'Update 40 Master', masterId: null, startedBy: old })
    expect(firstUser(made.id)!.attachments?.map((a) => a.sessionId)).toEqual([old])
    await vi.waitFor(() => expect(sends.has(made.id)).toBe(true))
    expect(sends.get(made.id)![0]).toContain('handed this work to you')
    // The kickoff the harness read carries the rules the new master holds.
    expect(sends.get(made.id)![0]).toContain('"Fable plans, Opus builds."')
    expect(registry.get(old)!.archived).toBe(false)
    ctxs.get(old)!.emit({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(old)!.archived).toBe(true))
  })

  it('a master whose turn ends in an error is not archived, and the mark is spent', async () => {
    const old = await oldMaster()
    ctxs.get(old)!.emit({ type: 'status', status: 'running' })
    const result = await appStartThread(registry, registry.get(old)!, { threadType: 'chat', provider: 'claude', master: true, from: old, firstMessage: 'Start Update 40.' })
    if (typeof result === 'string') throw new Error(result)
    ctxs.get(old)!.emit({ type: 'status', status: 'error' })
    await new Promise((r) => setTimeout(r, 50))
    expect(registry.get(old)!.archived).toBe(false)
    expect(store.getSetting('successor-handover:' + old)).toBeNull()
  })

  it('app_start_thread refuses from without master, and from a thread that is not a master', async () => {
    const old = await oldMaster()
    const chat = await registry.create({ projectId: 'p39', provider: 'claude', title: 'A chat' })
    expect(await appStartThread(registry, registry.get(old)!, { threadType: 'chat', provider: 'claude', from: old, firstMessage: 'x' })).toMatch(/pass master: true/)
    expect(await appStartThread(registry, registry.get(old)!, { threadType: 'chat', provider: 'claude', master: true, from: chat.id, firstMessage: 'x' })).toMatch(/is not a master thread/)
  })
})
