import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { BootResumer } from './resumeAfterBoot'
import { PASS_GAP_MS, ThreadScheduler, type SchedulerRegistry } from './scheduler'
import { setLagForTests } from './stalls'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent, SessionMeta } from '../../shared/events'

/**
 * The thread scheduler (scheduler.ts) on a real registry with a fake
 * claude driver: `after`, the running cap (admission.ts: the cap in admit
 * and in the pass with its reservation, Start now past it, the focused
 * exemption, a settle freeing a slot oldest first), the stored first
 * message, the activity lines, the boot order and the batch's Stop on a
 * queued row.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
const boots: string[] = []
const failBoots = new Set<string>()

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        boots.push(id)
        if (failBoots.has(id)) throw new Error('boot refused')
        emits.set(id, ctx.emit)
        return {
          send: async (text: string) => {
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => {},
          alive: () => true,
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
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-scheduler-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  // His lowest effort would raise these medium starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: "off" })
  emits.clear()
  sends.clear()
  boots.length = 0
  failBoots.clear()
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const status = (id: string): string | undefined => store.getSession(id)?.status
const line = (id: string): string | null | undefined => registry.get(id)?.activity
const detail = (id: string): string | null | undefined => registry.get(id)?.statusDetail

/** A root that opted into the queue, its first message sent. */
async function queued(text: string, extra: { after?: string; masterId?: string; title?: string } = {}): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude', queue: true, ...extra })
  await registry.send(s.id, text)
  await settle()
  return s.id
}
const idle = (id: string): void => emits.get(id)!({ type: 'status', status: 'idle' })

describe('no cap configured', () => {
  it('five queued roots all start at once, each with the message its create stored', async () => {
    const ids: string[] = []
    for (let i = 1; i <= 5; i++) ids.push(await queued(`task ${i}`, { title: `T${i}` }))
    expect(ids.map(status)).toEqual(['running', 'running', 'running', 'running', 'running'])
    expect(ids.map((id) => sends.get(id))).toEqual(ids.map((_, i) => [`task ${i + 1}`]))
    expect(ids.map(line).filter((l) => l?.startsWith("Queued"))).toEqual([])
  })

  it("a master's child with no after starts at once too", async () => {
    const master = await queued('master')
    const child = await queued('child', { masterId: master })
    expect(status(child)).toBe('running')
  })

  it('the stored first message carries the preamble stamp a held-back boot keeps', async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    registry.setWorkspacePreamble(ws.id, 'Rules here.', true)
    const project = await registry.createProject(ws.id, 'P', 'local')
    const sibling = await registry.create({ cwd: root, provider: 'claude', title: 'Sibling' })
    const s = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, queue: true, after: sibling.id })
    await registry.send(s.id, 'do it')
    await settle()
    expect(status(s.id)).toBe('queued')
    const rows = registry.eventsAfter(s.id, 0)
    const user = rows.find((r) => r.event.type === 'user-text')
    expect(user?.event).toMatchObject({ type: 'user-text', text: 'do it' })
    expect(rows.filter((r) => r.event.type === 'user-text')).toHaveLength(1)
    // The held message is the start the scheduler owes, on its one record: no follow-up in the queue, once on the transcript.
    expect(registry.queueList(s.id)).toEqual([])
    expect(store.owedStart(s.id)).toMatchObject({ kind: 'brief', input: { text: 'do it' }, state: 'waiting' })
    expect(store.firstUserPreamble(s.id)).toEqual((user?.event as { preamble?: unknown }).preamble ?? null)
    await registry.startQueued(s.id)
    await settle()
    expect(registry.eventsAfter(s.id, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
    expect(sends.get(s.id)).toHaveLength(1)
    expect(sends.get(s.id)![0]).toContain('do it')
  })
})

describe('after', () => {
  it('a pass reads the queued roots off the index: a burst of meta changes never lists the table', async () => {
    const sibling = await registry.create({ cwd: root, provider: 'claude', title: 'Sibling' })
    const waiter = await queued('wait', { after: sibling.id })
    const lists = vi.spyOn(store, 'listSessions')
    await registry.send(sibling.id, 'go')
    for (let i = 0; i < 200; i++) registry.append(sibling.id, { type: 'context', tokens: 100 + i, window: 1000 })
    await settle()
    expect(status(waiter)).toBe('queued')
    idle(sibling.id)
    await settle()
    expect(status(waiter)).toBe('running')
    expect(lists).not.toHaveBeenCalled()
  })

  it('holds until the sibling is idle after a turn, then starts', async () => {
    const sibling = await registry.create({ cwd: root, provider: 'claude', title: 'Sibling' })
    const waiter = await queued('wait', { after: sibling.id })
    // The sibling has not run: a fresh idle thread is not a settled one.
    expect(status(waiter)).toBe('queued')
    expect(line(waiter)).toBe('Queued  waiting for Sibling')
    expect(detail(waiter)).toBe('Waiting for Sibling')
    await registry.send(sibling.id, 'go')
    await settle()
    expect(status(waiter)).toBe('queued')
    idle(sibling.id)
    await settle()
    expect(status(waiter)).toBe('running')
  })

  it('an errored sibling keeps the waiter queued and the line says why; archiving it releases', async () => {
    const sibling = await registry.create({ cwd: root, provider: 'claude', title: 'Broken' })
    await registry.send(sibling.id, 'go')
    await settle()
    const waiter = await queued('wait', { after: sibling.id })
    emits.get(sibling.id)!({ type: 'status', status: 'error' })
    await settle()
    expect(status(waiter)).toBe('queued')
    expect(line(waiter)).toBe('Queued  waiting for Broken (errored)')
    expect(detail(waiter)).toBe('Waiting for Broken (errored)')
    await registry.setArchived(sibling.id, true)
    await settle()
    expect(status(waiter)).toBe('running')
  })

  it('a deleted sibling releases the waiter', async () => {
    const sibling = await registry.create({ cwd: root, provider: 'claude', title: 'Gone' })
    const waiter = await queued('wait', { after: sibling.id })
    await registry.delete(sibling.id)
    await settle()
    expect(status(waiter)).toBe('running')
  })

  it('Start now starts a queued thread past its after', async () => {
    const sibling = await queued('busy')
    const waiter = await queued('wait', { after: sibling })
    expect(status(waiter)).toBe('queued')
    expect(await registry.startQueued(waiter)).toBe(true)
    await settle()
    expect(status(waiter)).toBe('running')
    expect(await registry.startQueued(waiter)).toBe(false)
  })
})

describe('boot', () => {
  it('runs the resumer first: nothing queued starts until the boot resume is done', async () => {
    let release!: () => void
    const resume = new Promise<void>((r) => {
      release = r
    })
    registry.scheduler.holdUntil(resume)
    const a = await queued('a')
    expect(status(a)).toBe('queued')
    expect(line(a)).toBe('Queued')
    release()
    await settle()
    expect(status(a)).toBe('running')
  })

  it('a queued thread survives a restart: the first user row is the message it starts with', async () => {
    const busy = await queued('busy')
    const held = await queued('held', { title: 'Held', after: busy })
    expect(status(held)).toBe('queued')
    // A new registry over the same store: the in-memory queue is gone.
    await registry.close()
    registry = new SessionRegistry(store)
    // His lowest effort would raise these medium starts and tell each in its first message; this file tests other things.
    registry.setPlaybook(null, { lines: [], floor: "off" })
    registry.scheduler.holdUntil(new BootResumer({ store, registry }).run())
    await settle()
    expect(status(held)).toBe('queued')
    idle(busy)
    emits.get(busy)?.({ type: 'status', status: 'idle' })
    store.updateSession(busy, { status: 'idle' })
    await registry.scheduler.tick()
    await settle()
    expect(status(held)).toBe('running')
    expect(sends.get(held)).toEqual(['held'])
    expect(registry.eventsAfter(held, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
  })
})

describe('the batch', () => {
  it('Stop on a queued root removes it from the queue (archives it)', async () => {
    const busy = await queued('busy')
    const q = await queued('later', { after: busy })
    const result = await registry.batch('stop', [q])
    expect(result.succeeded).toEqual([q])
    expect(store.getSession(q)?.archived).toBe(true)
    expect(sends.has(q)).toBe(false)
  })
})

describe('the running cap', () => {
  let cap = Number.POSITIVE_INFINITY
  const capAt = (n: number, graceMs = 0): void => {
    cap = n
    registry.admission = { cap: () => cap, memoryLow: () => false }
    registry.reclaimGraceMs = graceMs
    // A place in line is pushed as it moves here; the app spaces those pushes (LINE_GAP_MS).
    registry.scheduler.lineGapMs = 0
  }
  /** A thread created and sent like the composer does: no queue flag. */
  async function plain(text: string, extra: { title?: string } = {}): Promise<string> {
    const s = await registry.create({ cwd: root, provider: 'claude', ...extra })
    await registry.send(s.id, text)
    await settle()
    return s.id
  }

  it('holds every start past the cap, with no harness booted for the queued one', async () => {
    capAt(2)
    const ids = [await plain('a'), await plain('b'), await plain('c')]
    expect(ids.map(status)).toEqual(['running', 'running', 'queued'])
    expect(boots).not.toContain(ids[2])
    expect(line(ids[2]!)).toBe('Queued  2 of 2 running, next in line')
    expect(detail(ids[2]!)).toBe('2 of 2 running, next in line')
    expect(registry.scheduler.counts()).toEqual({ running: 2, queued: 1 })
  })

  it('a settle frees a slot, oldest first', async () => {
    capAt(1)
    const a = await plain('a')
    const b = await plain('b')
    const c = await plain('c')
    expect([a, b, c].map(status)).toEqual(['running', 'queued', 'queued'])
    idle(a)
    await settle()
    // The idle harness gave its slot up; the oldest queued thread took it.
    expect(registry.liveIds().has(a)).toBe(false)
    expect([b, c].map(status)).toEqual(['running', 'queued'])
    expect(sends.get(b)).toEqual(['b'])
    expect(line(c)).toBe('Queued  1 of 1 running, next in line')
    idle(b)
    await settle()
    expect(status(c)).toBe('running')
    expect(sends.get(c)).toEqual(['c'])
  })

  it('Start now starts one thread past the cap', async () => {
    capAt(1)
    await plain('a')
    const b = await plain('b')
    expect(status(b)).toBe('queued')
    expect(await registry.startQueued(b)).toBe(true)
    await settle()
    expect(status(b)).toBe('running')
    expect(registry.scheduler.counts().running).toBe(2)
  })

  it('a focused thread is admitted past the cap, up to two', async () => {
    capAt(1)
    await plain('busy')
    const focused = new Set<string>()
    registry.scheduler.focused = (id) => focused.has(id)
    const ids: string[] = []
    for (const text of ['one', 'two', 'three']) {
      const s = await registry.create({ cwd: root, provider: 'claude' })
      focused.add(s.id)
      await registry.send(s.id, text)
      await settle()
      ids.push(s.id)
    }
    expect(ids.map(status)).toEqual(['running', 'running', 'queued'])
  })

  it('after and the cap: the sibling settling meets after, the slot frees once its harness is put down', async () => {
    capAt(1, 60_000)
    const sibling = await plain('go', { title: 'Sibling' })
    const waiter = await queued('wait', { after: sibling })
    expect(line(waiter)).toBe('Queued  waiting for Sibling')
    idle(sibling)
    await settle()
    // After is met; the idle sibling still holds the one slot inside its grace.
    expect(status(waiter)).toBe('queued')
    expect(line(waiter)).toBe('Queued  1 of 1 running, next in line')
    registry.reclaimGraceMs = 0
    await registry.scheduler.tick()
    await settle()
    expect(status(waiter)).toBe('running')
  })

  it('a send on an idle thread whose harness is gone takes a slot through the same admit', async () => {
    capAt(1)
    const a = await plain('a')
    idle(a)
    const b = await plain('b')
    // a's idle harness gave b its slot.
    expect(status(b)).toBe('running')
    expect(registry.liveIds().has(a)).toBe(false)
    await registry.send(a, 'again')
    await settle()
    expect(status(a)).toBe('queued')
    expect(line(a)).toBe('Queued  1 of 1 running, next in line')
    idle(b)
    await settle()
    expect(status(a)).toBe('running')
    expect(sends.get(a)?.at(-1)).toBe('again')
    expect(registry.eventsAfter(a, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(2)
  })

  it('a watching row with no harness holds no slot: slots are counted by handle', async () => {
    capAt(1)
    const a = await plain('a')
    emits.get(a)!({ type: 'status', status: 'watching' })
    expect(registry.liveIds().has(a)).toBe(true)
    // Stop drops the harness; the row's status alone never holds the slot.
    await registry.interrupt(a)
    await settle()
    expect(registry.liveIds().has(a)).toBe(false)
    const b = await plain('b')
    await settle()
    expect(status(b)).toBe('running')
  })

  it('a waiting or watching thread keeps its slot; an idle one with anything queued keeps its harness', async () => {
    capAt(1)
    const a = await plain('a')
    emits.get(a)!({ type: 'status', status: 'watching' })
    const b = await plain('b')
    await settle()
    expect(status(b)).toBe('queued')
    expect(registry.reclaimIdle(5)).toEqual({ freed: 0, nextAt: null })
  })
})

describe('the scheduler alone', () => {
  /** A fake registry whose starts never finish: the reservation is all that counts them. */
  function fakeRegistry(rows: SessionMeta[]) {
    const started: string[] = []
    const reg: SchedulerRegistry = {
      session: (id) => rows.find((s) => s.id === id) ?? null,
      queued: () => rows.filter((s) => s.status === 'queued' && !s.archived),
      liveIds: () => new Set(rows.filter((s) => s.status === 'running').map((s) => s.id)),
      hasUserText: () => true,
      startQueued: (id) => {
        started.push(id)
        return new Promise<boolean>(() => {})
      },
      setQueuedLine: () => {},
      onMeta: () => () => {},
      onRemoved: () => () => {},
      cap: () => 2
    }
    return { reg, started }
  }
  const row = (id: string, createdAt: number, status: SessionMeta['status'] = 'queued'): SessionMeta =>
    ({ id, createdAt, status, archived: false, parentId: null, after: null, title: id }) as unknown as SessionMeta

  it('a sibling waiting on a sub-master he stopped waits for its batch, and starts once the batch closes', async () => {
    const sub = { ...row('sub', 1, 'idle'), isMaster: true } as SessionMeta
    const waiter = { ...row('wait', 2), after: 'sub' } as SessionMeta
    const { reg, started } = fakeRegistry([sub, waiter])
    let open = true
    reg.batchOpen = (id) => id === 'sub' && open
    const scheduler = new ThreadScheduler(reg)
    expect(scheduler.afterState(waiter)).toEqual({ met: false, title: 'sub', why: 'running' })
    await scheduler.tick()
    expect(started).toEqual([])
    open = false
    expect(scheduler.afterState(waiter)).toEqual({ met: true })
    await scheduler.tick()
    expect(started).toEqual(['wait'])
  })

  it('a parked watching thread wakes past the cap: its slot was given up only while nothing ran in it', () => {
    const rows = [row('a', 1, 'running'), row('b', 2, 'running'), row('quiet', 3, 'watching'), row('new', 4, 'idle')]
    const { reg } = fakeRegistry(rows)
    reg.parked = (id) => id === 'quiet'
    const scheduler = new ThreadScheduler(reg)
    expect(scheduler.admit(rows[2], { first: false })).toBe('start')
    expect(scheduler.admit(rows[3], { first: false })).toBe('queue')
  })

  it('a model-test row held by its rule waits and takes no slot, and the real row behind it starts', async () => {
    const rows = [row('trial', 1), row('real', 2)]
    const { reg, started } = fakeRegistry(rows)
    reg.trialHold = (id) => id === 'trial'
    const scheduler = new ThreadScheduler(reg)
    expect(scheduler.admit(rows[0]!, { first: false })).toBe('queue')
    await scheduler.tick()
    expect(started).toEqual(['real'])
    expect(scheduler.lineOf('trial')?.line).toBeTruthy()
    // Its rule lets it go: it starts at the next pass.
    reg.trialHold = () => false
    await scheduler.tick()
    expect(started).toEqual(['real', 'trial'])
  })

  it('a pass reserves the slots of the starts it picks: passes in a row never start past the cap', async () => {
    const { reg, started } = fakeRegistry([row('e', 5), row('a', 1), row('c', 3), row('b', 2), row('d', 4)])
    const scheduler = new ThreadScheduler(reg)
    await scheduler.tick()
    await scheduler.tick()
    await scheduler.tick()
    expect(started).toEqual(['a', 'b'])
    expect(scheduler.counts()).toEqual({ running: 2, queued: 5 })
    expect(scheduler.lineOf('c')).toEqual({ line: 'Queued  2 of 2 running, next in line', detail: '2 of 2 running, next in line' })
  })

  it('a slot freed wakes the parked send once, on the change that freed it: never on a timer, never twice', async () => {
    vi.useFakeTimers()
    const rows = [row('busy', 1, 'running'), row('parked', 2)]
    const { reg, started } = fakeRegistry(rows)
    let changed: (s: SessionMeta) => void = () => {}
    reg.cap = () => 1
    reg.onMeta = (listener) => {
      changed = listener
      return () => {}
    }
    const scheduler = new ThreadScheduler(reg)
    scheduler.attach()
    await scheduler.tick()
    expect(started).toEqual([])
    // Ten minutes with the cap full: no timer starts it.
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(started).toEqual([])
    // The busy thread settles: its meta change, twice in one burst, is the wake.
    rows[0] = { ...rows[0]!, status: 'idle' }
    changed(rows[0])
    changed(rows[0])
    await vi.advanceTimersByTimeAsync(0)
    expect(started).toEqual(['parked'])
    // More changes and more time while its start is in flight: still once.
    changed(rows[0])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(started).toEqual(['parked'])
    scheduler.dispose()
    vi.useRealTimers()
  })

  it('while the loop lags, a storm of changes is one pass per 250 ms, each after a quiet moment', async () => {
    vi.useFakeTimers()
    const { reg } = fakeRegistry([row('a', 1)])
    let passes = 0
    const queued = reg.queued
    reg.queued = () => {
      passes++
      return queued()
    }
    const scheduler = new ThreadScheduler(reg)
    try {
      setLagForTests({ meanMs: 10, maxMs: 30, ewmaMs: 20 })
      scheduler.schedule()
      await vi.advanceTimersByTimeAsync(0)
      expect(passes).toBe(1)
      setLagForTests({ meanMs: 70, maxMs: 300, ewmaMs: 60 })
      for (let i = 0; i < 40; i++) {
        scheduler.schedule()
        await vi.advanceTimersByTimeAsync(10)
      }
      // 400 ms of changes on a lagging loop: the passes wait on the idle bound, never one per change.
      expect(passes).toBe(1)
      setLagForTests({ meanMs: 20, maxMs: 60, ewmaMs: 40 })
      await vi.advanceTimersByTimeAsync(50)
      expect(passes).toBe(2)
      setLagForTests({ meanMs: 70, maxMs: 300, ewmaMs: 60 })
      scheduler.schedule()
      await vi.advanceTimersByTimeAsync(0)
      expect(passes).toBe(2)
      setLagForTests({ meanMs: 20, maxMs: 60, ewmaMs: 40 })
      await vi.advanceTimersByTimeAsync(PASS_GAP_MS - 60)
      expect(passes).toBe(2)
      await vi.advanceTimersByTimeAsync(60)
      expect(passes).toBe(3)
    } finally {
      setLagForTests(null)
      vi.useRealTimers()
      scheduler.dispose()
    }
  })

  it('a pass waiting for a quiet loop starts nothing once the scheduler is disposed', async () => {
    vi.useFakeTimers()
    const { reg, started } = fakeRegistry([row('a', 1)])
    const scheduler = new ThreadScheduler(reg)
    try {
      setLagForTests({ meanMs: 90, maxMs: 300, ewmaMs: 80 })
      scheduler.schedule()
      await vi.advanceTimersByTimeAsync(100)
      scheduler.dispose()
      setLagForTests(null)
      await vi.advanceTimersByTimeAsync(3_000)
      scheduler.schedule()
      await vi.advanceTimersByTimeAsync(100)
      expect(started).toEqual([])
    } finally {
      setLagForTests(null)
      vi.useRealTimers()
    }
  })

  it('threads created in the same millisecond start in the order they were queued', async () => {
    const rows = [row('z', 7), row('m', 7), row('a', 7)]
    const { reg, started } = fakeRegistry(rows)
    const scheduler = new ThreadScheduler(reg)
    for (const id of ['z', 'm', 'a']) scheduler.noteQueued(id)
    await scheduler.tick()
    expect(started).toEqual(['z', 'm'])
  })

  it('a queued subagent waits on the cap like a root', async () => {
    const child = { ...row('child', 1), parentId: 'p' } as SessionMeta
    const { reg, started } = fakeRegistry([row('x', 0, 'running'), row('y', 0, 'running'), child])
    const scheduler = new ThreadScheduler(reg)
    await scheduler.tick()
    expect(started).toEqual([])
    expect(scheduler.admit(child)).toBe('queue')
  })

  it('a scheduler the server has not wired focuses nothing', () => {
    const scheduler = new ThreadScheduler(fakeRegistry([]).reg)
    expect(scheduler.focused('anything')).toBe(false)
  })

  it('gives its own line to whoever forecasts starts: the order a pass takes, and whether no one is admitted now', async () => {
    // Same age: the order they joined decides, then the id; an older thread comes first whatever the list says.
    const { reg } = fakeRegistry([row('c', 2), row('b', 2), row('a', 1), row('run', 0, 'running')])
    const open = new ThreadScheduler(reg)
    expect(open.line()).toEqual({ queued: [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' }), expect.objectContaining({ id: 'c' })], closed: false })
    // Short of memory a pass gives out no slot, however many are free: the line says so.
    expect(new ThreadScheduler({ ...reg, memoryLow: () => true }).line().closed).toBe(true)
    // And while the boot's resume holds every start.
    let done: () => void = () => {}
    open.holdUntil(new Promise<void>((resolve) => (done = resolve)))
    expect(open.line().closed).toBe(true)
    done()
    await Promise.resolve()
    await Promise.resolve()
    expect(open.line().closed).toBe(false)
  })

  it('under the memory floor nothing new starts and the line says why', async () => {
    const { reg, started } = fakeRegistry([row('a', 1)])
    const scheduler = new ThreadScheduler({ ...reg, memoryLow: () => true })
    await scheduler.tick()
    expect(started).toEqual([])
    expect(scheduler.lineOf('a')).toEqual({ line: 'Queued  waiting for memory', detail: 'Waiting for memory' })
  })
})

describe("a far caller's cap (callerCap)", () => {
  /** Who started each thread here, as crossHostThreads.ts keeps it (`crossHost.owner.<id>`). */
  const owners = new Map<string, string>()
  let max = 2
  const wire = (): void => {
    registry.callerCap = (id) => {
      const key = owners.get(id)
      if (!key) return null
      const live = new Set([...owners].filter(([s, k]) => k === key && ['starting', 'running', 'waiting', 'watching'].includes(status(s) ?? '')).map(([s]) => s))
      return { key, max, live: () => live }
    }
  }
  beforeEach(() => {
    owners.clear()
    max = 2
    wire()
  })
  /** A thread another host started here: its owner is written before its row, as the serving side does. */
  async function far(text: string, owner = 'env_box'): Promise<string> {
    const id = `far-${owners.size}`
    owners.set(id, owner)
    const s = await registry.create({ id, cwd: root, provider: 'claude' })
    await registry.send(s.id, text)
    await settle()
    return s.id
  }

  it("holds a start past its host's cap here, says so, and starts it when one of that host's threads ends", async () => {
    const a = await far('a')
    const b = await far('b')
    const c = await far('c')
    expect([a, b, c].map(status)).toEqual(['running', 'running', 'queued'])
    expect(boots).not.toContain(c)
    expect(detail(c)).toBe('Waiting for a free slot')
    // Another host's threads and this host's own wait on nothing of it.
    const other = await far('other', 'env_pc')
    const own = await registry.create({ cwd: root, provider: 'claude' })
    await registry.send(own.id, 'own')
    await settle()
    expect([other, own.id].map(status)).toEqual(['running', 'running'])
    idle(a)
    await settle()
    expect(status(c)).toBe('running')
    expect(sends.get(c)).toEqual(['c'])
  })

  it('a pass starts only as many as the room frees, oldest first', async () => {
    max = 1
    const a = await far('a')
    const b = await far('b')
    const c = await far('c')
    expect([a, b, c].map(status)).toEqual(['running', 'queued', 'queued'])
    max = 2
    await registry.scheduler.tick()
    await settle()
    expect([b, c].map(status)).toEqual(['running', 'queued'])
    expect(detail(c)).toBe('Waiting for a free slot')
  })

  it('a held start survives a restart and starts when a slot frees', async () => {
    const a = await far('a')
    await far('b')
    const c = await far('c')
    expect(status(c)).toBe('queued')
    await registry.close()
    registry = new SessionRegistry(store)
    // His lowest effort would raise these medium starts and tell each in its first message; this file tests other things.
    registry.setPlaybook(null, { lines: [], floor: "off" })
    wire()
    registry.scheduler.holdUntil(new BootResumer({ store, registry }).run())
    await settle()
    expect(status(c)).toBe('queued')
    store.updateSession(a, { status: 'idle' })
    await registry.scheduler.tick()
    await settle()
    expect(status(c)).toBe('running')
    expect(sends.get(c)).toEqual(['c'])
    expect(registry.eventsAfter(c, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
  })

  it('Stop on a held start takes it out of line', async () => {
    await far('a')
    await far('b')
    const c = await far('c')
    await registry.batch('stop', [c])
    expect(store.getSession(c)?.archived).toBe(true)
    expect(sends.has(c)).toBe(false)
  })
})
