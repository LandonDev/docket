import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { BootResumer } from './resumeAfterBoot'
import { ROOT_FLOOR_MS, ThreadScheduler, type SchedulerRegistry } from './scheduler'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent, SessionMeta } from '../../shared/events'

/**
 * Helpers before new threads (scheduler.ts `helper`, `slots`, `retake`; sessions.ts `holdWait`): a running thread's
 * queued helpers start before any thread with no running parent, and a thread inside wait_for_agent holds no slot
 * and takes one back, first in line, when its wait ends. First on a box played in memory (36 parents each wanting
 * five helpers, a deep tree, the old order beside the new), then on a real registry with a fake claude driver
 * (the order, the wait, the words, a paused parent, another host's threads, a restart with a full queue).
 */

// ── a box played in memory ───────────────────────────────────────────────

type Plan = { helpers: Plan[]; work: number }
type Thread = {
  id: string
  createdAt: number
  parentId: string | null
  status: SessionMeta['status']
  plan: Plan
  /** Ticks of its own work left before it spawns (or ends, with no helpers). */
  left: number
  phase: 'own' | 'waiting' | 'back' | 'last' | 'done'
  kids: string[]
  startedAt: number | null
  endedAt: number | null
}

/**
 * A host in memory: threads work in ticks. Each does its own work, spawns its helpers and waits on all of them
 * (as wait_for_agent with mode "all"), then does one last tick and ends. `fix: false` is the box as it was: age
 * alone orders the queue and a waiting thread keeps its slot.
 */
function box(cap: number, fix: boolean, msPerTick = 0) {
  const threads = new Map<string, Thread>()
  const blocked = new Set<string>()
  let clock = 0
  let seq = 0
  let peak = 0
  /** The most harnesses up at once: the threads at work and the ones waiting on helpers. */
  let peakUp = 0
  const add = (plan: Plan, parentId: string | null): Thread => {
    const t: Thread = { id: `t${String(++seq).padStart(4, '0')}`, createdAt: ++clock, parentId, status: 'queued', plan, left: plan.work, phase: 'own', kids: [], startedAt: null, endedAt: null }
    threads.set(t.id, t)
    return t
  }
  const meta = (t: Thread): SessionMeta => ({ id: t.id, createdAt: t.createdAt, status: t.status, archived: false, parentId: t.parentId, after: null, title: t.id }) as unknown as SessionMeta
  const reg: SchedulerRegistry = {
    session: (id) => (threads.has(id) ? meta(threads.get(id)!) : null),
    queued: () => [...threads.values()].filter((t) => t.status === 'queued').map(meta),
    // A harness up: running, whatever it waits on.
    liveIds: () => new Set([...threads.values()].filter((t) => t.status === 'running').map((t) => t.id)),
    hasUserText: () => true,
    startQueued: async (id) => {
      const t = threads.get(id)!
      t.status = 'running'
      t.startedAt = clock
      return true
    },
    setQueuedLine: () => {},
    onMeta: () => () => {},
    onRemoved: () => () => {},
    cap: () => cap,
    ...(fix ? { blocked: () => blocked } : {})
  }
  const scheduler = new ThreadScheduler(reg)
  // The scheduler's clock runs with the box's: `msPerTick` of waiting a tick, for the 20-minute floor.
  scheduler.now = () => clock * msPerTick
  if (!fix) {
    // The box as it was: no helper goes first, and no thread is held at the cap long enough to matter.
    ;(scheduler as unknown as { helper: () => boolean }).helper = () => false
    scheduler.now = () => 0
  }
  const working = (): number => [...threads.values()].filter((t) => t.status === 'running' && !blocked.has(t.id)).length
  const tick = async (): Promise<void> => {
    clock++
    for (const t of [...threads.values()]) {
      if (t.status !== 'running') continue
      if (t.phase === 'own') {
        if (--t.left > 0) continue
        if (t.plan.helpers.length === 0) {
          t.phase = 'done'
          t.status = 'done'
          t.endedAt = clock
          continue
        }
        t.kids = t.plan.helpers.map((p) => add(p, t.id).id)
        t.phase = 'waiting'
        if (fix) blocked.add(t.id)
      } else if (t.phase === 'waiting') {
        if (!t.kids.every((id) => threads.get(id)!.status === 'done')) continue
        if (!fix) {
          t.phase = 'last'
          continue
        }
        t.phase = 'back'
        scheduler.retake(t.id, () => {
          blocked.delete(t.id)
          t.phase = 'last'
        })
      } else if (t.phase === 'last') {
        t.phase = 'done'
        t.status = 'done'
        t.endedAt = clock
      }
    }
    await scheduler.tick()
    // The starts a pass picked settle on the next microtasks.
    await Promise.resolve()
    await Promise.resolve()
    peak = Math.max(peak, working())
    peakUp = Math.max(peakUp, [...threads.values()].filter((t) => t.status === 'running').length)
  }
  /** Run until every thread is done; -1 when nothing moved for `stall` ticks (the box full of waiting threads). */
  const run = async (stall = 50, limit = 20_000): Promise<number> => {
    let quiet = 0
    let before = ''
    for (let i = 0; i < limit; i++) {
      await tick()
      if ([...threads.values()].every((t) => t.status === 'done')) return clock
      const now = [...threads.values()].map((t) => `${t.status}${t.phase}${t.left}`).join()
      quiet = now === before ? quiet + 1 : 0
      before = now
      if (quiet >= stall) return -1
    }
    return -1
  }
  return { threads, add, run, tick, scheduler, working, peak: () => peak, peakUp: () => peakUp, blocked }
}

const leaf = (work = 3): Plan => ({ helpers: [], work })
const parent = (n: number, work = 1, helper: () => Plan = leaf): Plan => ({ helpers: Array.from({ length: n }, helper), work })

describe('a box played in memory', () => {
  it('36 parents each wanting 5 helpers at a cap of 36: every thread finishes, and no more than 36 ever work at once', async () => {
    const b = box(36, true)
    for (let i = 0; i < 36; i++) b.add(parent(5), null)
    const took = await b.run()
    expect(took).toBeGreaterThan(0)
    expect([...b.threads.values()]).toHaveLength(36 * 6)
    expect([...b.threads.values()].every((t) => t.status === 'done')).toBe(true)
    expect(b.peak()).toBeLessThanOrEqual(36)
  })

  it('the same batch on the box as it was never finishes: every slot is a parent waiting on a helper still in line', async () => {
    const b = box(36, false)
    for (let i = 0; i < 36; i++) b.add(parent(5), null)
    expect(await b.run()).toBe(-1)
    const all = [...b.threads.values()]
    expect(all.filter((t) => t.status === 'running')).toHaveLength(36)
    expect(all.filter((t) => t.status === 'running').every((t) => t.phase === 'waiting')).toBe(true)
    expect(all.filter((t) => t.status === 'queued')).toHaveLength(180)
  })

  it('60 parents at a cap of 36, the 2026-12-19 batch: the old order locks, the new one finishes, helpers of a parent at work first', async () => {
    const old = box(36, false)
    for (let i = 0; i < 60; i++) old.add(parent(5), null)
    expect(await old.run()).toBe(-1)
    const b = box(36, true)
    const roots = Array.from({ length: 60 }, () => b.add(parent(5), null))
    expect(await b.run()).toBeGreaterThan(0)
    expect(b.peak()).toBeLessThanOrEqual(36)
    // A root past the first 36 starts only once no helper of a parent at work is left in line ahead of it.
    const late = roots.slice(36)
    const helpersOfFirst = [...b.threads.values()].filter((t) => t.parentId && roots.slice(0, 36).some((r) => r.id === t.parentId))
    expect(Math.min(...late.map((t) => t.startedAt!))).toBeGreaterThanOrEqual(Math.min(...helpersOfFirst.map((t) => t.startedAt!)))
  })

  it('a deep tree: a helper that starts helpers of its own gives its slot up in turn, at a cap of 2', async () => {
    const b = box(2, true)
    // Three levels: 2 roots, each with 3 helpers, each of those with 2 more.
    for (let i = 0; i < 2; i++) b.add(parent(3, 1, () => parent(2)), null)
    expect(await b.run()).toBeGreaterThan(0)
    expect([...b.threads.values()]).toHaveLength(2 + 6 + 12)
    expect(b.peak()).toBeLessThanOrEqual(2)
  })

  it('a deep tree on the box as it was locks at once', async () => {
    const b = box(2, false)
    for (let i = 0; i < 2; i++) b.add(parent(3, 1, () => parent(2)), null)
    expect(await b.run()).toBe(-1)
  })

  it('the processes up stay within twice the cap for parents and helpers: at most as many wait as work', async () => {
    const b = box(36, true)
    for (let i = 0; i < 200; i++) b.add(parent(5), null)
    expect(await b.run()).toBeGreaterThan(0)
    expect(b.peak()).toBeLessThanOrEqual(36)
    expect(b.peakUp()).toBeLessThanOrEqual(72)
  })

  it('a wide tree three deep stays within the cap a level: a helper\'s own helpers go before its siblings', async () => {
    const b = box(4, true)
    // One root, 40 helpers, each with 3 of its own: by age alone all 40 would come up and wait.
    b.add(parent(40, 1, () => parent(3)), null)
    expect(await b.run()).toBeGreaterThan(0)
    expect([...b.threads.values()]).toHaveLength(1 + 40 + 120)
    expect(b.peak()).toBeLessThanOrEqual(4)
    // The root, at most 4 helpers waiting, at most 4 at work.
    expect(b.peakUp()).toBeLessThanOrEqual(1 + 4 + 4)
  })

  it('the 20-minute floor under a long batch: roots held that long go ahead of helpers, and no more than twice the cap wait', async () => {
    // Five minutes a tick: every root still in line passes the floor after four ticks.
    const b = box(6, true, 5 * 60_000)
    const roots = Array.from({ length: 60 }, () => b.add(parent(4, 1, () => leaf(6)), null))
    expect(await b.run()).toBeGreaterThan(0)
    expect(b.peak()).toBeLessThanOrEqual(6)
    // Past the floor a root goes through a full waiting room, up to twice the cap waiting: at most 6 at work and 12 waiting.
    expect(b.peakUp()).toBeLessThanOrEqual(6 + 12)
    // A root past the floor did start while helpers of other roots were still in line.
    const helperStarts = [...b.threads.values()].filter((t) => t.parentId).map((t) => t.startedAt!)
    expect(roots.some((r, i) => i >= 6 && r.startedAt! < Math.max(...helperStarts))).toBe(true)
  })

  it('a cap of 1 still finishes a tree: the one slot passes down the tree and back up it', async () => {
    const b = box(1, true)
    b.add(parent(2, 1, () => parent(2)), null)
    expect(await b.run()).toBeGreaterThan(0)
    expect(b.peak()).toBe(1)
  })
})

describe('the scheduler alone: who goes first', () => {
  function fake(rows: SessionMeta[], cap = 1) {
    const started: string[] = []
    const lines = new Map<string, string | null>()
    const reg: SchedulerRegistry = {
      session: (id) => rows.find((s) => s.id === id) ?? null,
      queued: () => rows.filter((s) => s.status === 'queued' && !s.archived),
      liveIds: () => new Set(rows.filter((s) => s.status === 'running').map((s) => s.id)),
      hasUserText: () => true,
      startQueued: (id) => {
        started.push(id)
        return new Promise<boolean>(() => {})
      },
      setQueuedLine: (id, line) => void lines.set(id, line?.detail ?? null),
      onMeta: () => () => {},
      onRemoved: () => () => {},
      cap: () => cap
    }
    return { reg, started, lines }
  }
  const row = (id: string, createdAt: number, status: SessionMeta['status'] = 'queued', parentId: string | null = null): SessionMeta =>
    ({ id, createdAt, status, archived: false, parentId, after: null, title: id }) as unknown as SessionMeta
  const order = (s: ThreadScheduler): string[] => s.line().queued.map((q) => q.id)

  it('a queued helper of a running parent goes before an older root; among helpers and among the rest, oldest first', () => {
    const rows = [row('p', 1, 'running'), row('root-old', 2), row('root-new', 3), row('kid-b', 5, 'queued', 'p'), row('kid-a', 4, 'queued', 'p')]
    const scheduler = new ThreadScheduler(fake(rows).reg)
    expect(order(scheduler)).toEqual(['kid-a', 'kid-b', 'root-old', 'root-new'])
  })

  it('a helper keeps its age when its parent is not at work: queued, idle, paused, stopped, errored, archived or gone', () => {
    for (const status of ['queued', 'idle', 'paused', 'stopped', 'error', 'done'] as const) {
      const rows = [row('p', 1, status), row('root', 2), row('kid', 3, 'queued', 'p')]
      expect(order(new ThreadScheduler(fake(rows).reg)).filter((id) => id !== 'p')).toEqual(['root', 'kid'])
    }
    const archived = [{ ...row('p', 1, 'running'), archived: true } as SessionMeta, row('root', 2), row('kid', 3, 'queued', 'p')]
    expect(order(new ThreadScheduler(fake(archived).reg))).toEqual(['root', 'kid'])
    expect(order(new ThreadScheduler(fake([row('root', 2), row('kid', 3, 'queued', 'gone')]).reg))).toEqual(['root', 'kid'])
  })

  it('a watching or starting parent counts as at work: it waits for its helpers', () => {
    for (const status of ['watching', 'starting', 'waiting'] as const) {
      const rows = [row('p', 1, status), row('root', 2), row('kid', 3, 'queued', 'p')]
      expect(order(new ThreadScheduler(fake(rows).reg))).toEqual(['kid', 'root'])
    }
  })

  it("a thread a running thread's wait names goes first too: a master's wait on a batch thread", () => {
    const rows = [row('master', 1, 'running'), row('root', 2), row('batch-thread', 3)]
    const { reg } = fake(rows)
    reg.awaited = () => new Set(['batch-thread'])
    expect(order(new ThreadScheduler(reg))).toEqual(['batch-thread', 'root'])
  })

  it("a helper another host's thread spawned here goes first: its parent waits on that host, out of sight", () => {
    const rows = [row('local-run', 1, 'running'), row('root', 2), row('far-kid', 3, 'queued', 'thread-on-the-mac')]
    const { reg } = fake(rows)
    reg.callerCap = (id) => (id === 'far-kid' ? { key: 'env_mac', max: 4, live: () => new Set() } : null)
    expect(order(new ThreadScheduler(reg))).toEqual(['far-kid', 'root'])
  })

  it('a slot frees: the helper starts, not the older root', async () => {
    const rows = [row('p', 1, 'running'), row('other', 2, 'running'), row('root', 3), row('kid', 4, 'queued', 'p')]
    const { reg, started } = fake(rows, 2)
    const scheduler = new ThreadScheduler(reg)
    await scheduler.tick()
    expect(started).toEqual([])
    rows[1] = row('other', 2, 'idle')
    await scheduler.tick()
    expect(started).toEqual(['kid'])
  })

  it('the 20-minute floor: a root held at the cap that long ranks with the helpers, so one busy tree starves no other', async () => {
    const rows = [row('p', 1, 'running'), row('root', 2), row('kid', 3, 'queued', 'p')]
    const { reg } = fake(rows)
    const scheduler = new ThreadScheduler(reg)
    let now = 1_000_000
    scheduler.now = () => now
    await scheduler.tick()
    expect(order(scheduler)).toEqual(['kid', 'root'])
    now += ROOT_FLOOR_MS - 1
    expect(order(scheduler)).toEqual(['kid', 'root'])
    now += 1
    // Both in the first group now: the root is the older.
    expect(order(scheduler)).toEqual(['root', 'kid'])
  })

  it("a helper's own helper goes before its siblings: the deepest first, then the oldest", () => {
    const rows = [
      row('p', 1, 'running'),
      row('kid-1', 2, 'running', 'p'),
      row('kid-2', 3, 'queued', 'p'),
      row('kid-3', 4, 'queued', 'p'),
      row('grandkid-b', 6, 'queued', 'kid-1'),
      row('grandkid-a', 5, 'queued', 'kid-1'),
      row('root', 0)
    ]
    expect(order(new ThreadScheduler(fake(rows).reg))).toEqual(['grandkid-a', 'grandkid-b', 'kid-2', 'kid-3', 'root'])
  })

  it('as many threads waiting on helpers as the cap: a free slot goes to a helper, never to a thread no one waits for', async () => {
    const rows = [row('p1', 1, 'running'), row('p2', 2, 'running'), row('root', 3), row('kid', 4, 'queued', 'p1')]
    const { reg, started, lines } = fake(rows, 2)
    reg.blocked = () => new Set(['p1', 'p2'])
    const scheduler = new ThreadScheduler(reg)
    // Both slots are free and two threads wait on helpers: the root would be a third process up for nothing.
    expect(scheduler.admit(rows[2]!)).toBe('queue')
    await scheduler.tick()
    expect(started).toEqual(['kid'])
    // Its line says what holds it: slots are free, the threads waiting on helpers are as many as the cap.
    expect(lines.get('root')).toBe('1 of 2 running, 2 waiting on helpers')
    // One parent is done: the root has room.
    rows[1] = row('p2', 2, 'idle')
    reg.blocked = () => new Set(['p1'])
    await scheduler.tick()
    expect(started).toEqual(['kid', 'root'])
  })

  it('waits that never return (on children he paused) hold a root at the waiting room only until the 20-minute floor', async () => {
    const rows = [
      row('p1', 1, 'running'),
      row('p2', 2, 'running'),
      row('kid1', 3, 'paused', 'p1'),
      row('kid2', 4, 'paused', 'p2'),
      row('root', 5)
    ]
    const { reg, started, lines } = fake(rows, 2)
    reg.blocked = () => new Set(['p1', 'p2'])
    const scheduler = new ThreadScheduler(reg)
    let now = 5_000_000
    scheduler.now = () => now
    await scheduler.tick()
    expect(started).toEqual([])
    expect(lines.get('root')).toBe('0 of 2 running, 2 waiting on helpers')
    // A send on it meanwhile is held the same way (takeSlot's waiting room).
    expect(scheduler.admit(rows[4]!)).toBe('queue')
    now += ROOT_FLOOR_MS - 1
    await scheduler.tick()
    expect(started).toEqual([])
    now += 1
    expect(scheduler.admit(rows[4]!)).toBe('start')
    await scheduler.tick()
    expect(started).toEqual(['root'])
  })

  it('short memory with nothing at work: one helper starts at a time, so waiting harnesses never lock their helpers out', async () => {
    const rows = [row('p1', 1, 'running'), row('root', 2), row('kid-a', 3, 'queued', 'p1'), row('kid-b', 4, 'queued', 'p1')]
    const { reg, started, lines } = fake(rows, 2)
    reg.blocked = () => new Set(['p1'])
    reg.memoryLow = () => true
    const scheduler = new ThreadScheduler(reg)
    await scheduler.tick()
    expect(started).toEqual(['kid-a'])
    expect(lines.get('root')).toBe('Waiting for memory')
    // The one started is at work (its start reserved): nothing more until memory clears or it ends.
    await scheduler.tick()
    expect(started).toEqual(['kid-a'])
    // With a thread at work, short memory holds every start, helpers too, as before.
    rows.push(row('w', 5, 'running'))
    const again = fake(rows, 2)
    again.reg.blocked = () => new Set(['p1'])
    again.reg.memoryLow = () => true
    await new ThreadScheduler(again.reg).tick()
    expect(again.started).toEqual([])
  })

  it('a row that moves from the cap to the waiting room takes its new words at once, not after the place limit', async () => {
    const rows = [row('p1', 1, 'running'), row('w', 2, 'running'), row('root', 3)]
    const { reg, lines } = fake(rows, 2)
    let blocked = new Set<string>()
    reg.blocked = () => blocked
    const scheduler = new ThreadScheduler(reg)
    scheduler.lineGapMs = 60_000
    await scheduler.tick()
    expect(lines.get('root')).toBe('2 of 2 running, next in line')
    // p1 now waits on helpers and w ends: a slot is free, and one waits at a cap of one.
    rows[1] = row('w', 2, 'idle')
    reg.cap = () => 1
    blocked = new Set(['p1'])
    await scheduler.tick()
    expect(lines.get('root')).toBe('0 of 1 running, 1 waiting on helpers')
  })

  it('a wait that cannot return holds no place in the waiting room: the root starts at once', async () => {
    const rows = [row('p1', 1, 'running'), row('p2', 2, 'running'), row('root', 3)]
    const { reg, started } = fake(rows, 2)
    reg.blocked = () => new Set(['p1', 'p2'])
    reg.stuck = () => new Set(['p1', 'p2'])
    await new ThreadScheduler(reg).tick()
    expect(started).toEqual(['root'])
  })

  it('past the floor a root goes through a full waiting room only while fewer than twice the cap wait', async () => {
    const rows = [row('p1', 1, 'running'), row('p2', 2, 'running'), row('p3', 3, 'running'), row('p4', 4, 'running'), row('root', 5)]
    const { reg, started } = fake(rows, 2)
    reg.blocked = () => new Set(['p1', 'p2', 'p3', 'p4'])
    const scheduler = new ThreadScheduler(reg)
    let now = 1_000_000
    scheduler.now = () => now
    await scheduler.tick()
    now += ROOT_FLOOR_MS
    await scheduler.tick()
    // Four wait at a cap of two: the floor's way through is shut too, and only a returning wait opens the room.
    expect(started).toEqual([])
    reg.blocked = () => new Set(['p1', 'p2', 'p3'])
    rows[3] = row('p4', 4, 'idle')
    await scheduler.tick()
    expect(started).toEqual(['root'])
  })

  it('the floor wakes a pass by its own timer: a host whose threads all wait sees no change to run one', async () => {
    vi.useFakeTimers()
    try {
      const rows = [row('p1', 1, 'running'), row('kid1', 2, 'paused', 'p1'), row('root', 3)]
      const { reg, started } = fake(rows, 1)
      reg.blocked = () => new Set(['p1'])
      const scheduler = new ThreadScheduler(reg)
      scheduler.now = () => Date.now()
      await scheduler.tick()
      expect(started).toEqual([])
      await vi.advanceTimersByTimeAsync(ROOT_FLOOR_MS - 1000)
      expect(started).toEqual([])
      await vi.advanceTimersByTimeAsync(1000)
      expect(started).toEqual(['root'])
      scheduler.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a row the waiting room holds puts down no idle harness: a freed slot could not be its', async () => {
    const rows = [row('p1', 1, 'running'), row('p2', 2, 'running'), row('root', 3)]
    const { reg } = fake(rows, 2)
    reg.blocked = () => new Set(['p1', 'p2'])
    const asked: number[] = []
    reg.reclaimIdle = (n) => {
      asked.push(n)
      return { freed: 0, nextAt: null }
    }
    await new ThreadScheduler(reg).tick()
    expect(asked).toEqual([])
    // At the cap, a row waits on the cap itself: harnesses are put down for it, as before.
    reg.blocked = () => new Set()
    await new ThreadScheduler(reg).tick()
    expect(asked).toEqual([1])
  })

  it('a thread waiting on its helpers holds no slot, and counts again the moment its wait is given back', async () => {
    const rows = [row('p', 1, 'running'), row('kid', 2, 'queued', 'p')]
    const { reg, started } = fake(rows)
    const blocked = new Set<string>()
    reg.blocked = () => blocked
    const scheduler = new ThreadScheduler(reg)
    await scheduler.tick()
    expect(started).toEqual([])
    expect(scheduler.counts()).toEqual({ running: 1, queued: 1 })
    blocked.add('p')
    expect(scheduler.counts()).toEqual({ running: 0, queued: 1 })
    await scheduler.tick()
    expect(started).toEqual(['kid'])
    // The helper holds the one slot (its start reserved): the parent's wait ends, and it waits for the slot.
    let back = false
    scheduler.retake('p', () => {
      back = true
      blocked.delete('p')
    })
    expect(back).toBe(false)
    expect(scheduler.backLine('p')).toEqual({ ahead: 0, running: 1, cap: 1 })
    rows[1] = row('kid', 2, 'idle', 'p')
    await scheduler.tick()
    expect(back).toBe(true)
    expect(scheduler.backLine('p')).toBeNull()
    expect(scheduler.counts().running).toBe(1)
  })

  it('a slot is given back at once when one is free, and before any queued thread when one frees', async () => {
    const rows = [row('p', 1, 'running'), row('w', 2, 'running'), row('root', 3)]
    const { reg, started } = fake(rows, 2)
    const blocked = new Set(['p'])
    reg.blocked = () => blocked
    const scheduler = new ThreadScheduler(reg)
    // One of two slots is free: the parent takes it in the call.
    let now = false
    scheduler.retake('p', () => {
      now = true
      blocked.delete('p')
    })
    expect(now).toBe(true)
    // Full again, a second parent back from its wait, and a root in line: the freed slot is the parent's.
    blocked.add('p')
    rows.push(row('x', 4, 'running'))
    let back = false
    scheduler.retake('p', () => {
      back = true
      blocked.delete('p')
    })
    expect(back).toBe(false)
    rows[1] = row('w', 2, 'idle')
    await scheduler.tick()
    expect(back).toBe(true)
    expect(started).toEqual([])
  })

  it('short memory holds every start and no thread back from its wait: it starts no process', async () => {
    const rows = [row('p', 1, 'running'), row('w', 2, 'running'), row('root', 3)]
    const { reg, started } = fake(rows, 2)
    const blocked = new Set(['p'])
    reg.blocked = () => blocked
    reg.memoryLow = () => true
    const scheduler = new ThreadScheduler(reg)
    let back = false
    scheduler.retake('p', () => {
      back = true
      blocked.delete('p')
    })
    expect(back).toBe(true)
    await scheduler.tick()
    expect(started).toEqual([])
  })

  it('a message or the end of the turn takes a waiting thread out of line', async () => {
    const rows = [row('p', 1, 'running'), row('w', 2, 'running')]
    const { reg } = fake(rows, 1)
    reg.blocked = () => new Set(['p'])
    const scheduler = new ThreadScheduler(reg)
    let back = false
    const cancel = scheduler.retake('p', () => (back = true))
    expect(scheduler.backLine('p')).not.toBeNull()
    cancel()
    expect(scheduler.backLine('p')).toBeNull()
    rows[1] = row('w', 2, 'idle')
    await scheduler.tick()
    expect(back).toBe(false)
  })

  it("a queued row's line says how many run and how many are ahead of it, a thread back from its wait counted", async () => {
    const rows = [row('p', 1, 'running'), row('w', 2, 'running'), row('a', 3), row('b', 4), row('kid', 5, 'queued', 'w')]
    const { reg, lines } = fake(rows, 1)
    const blocked = new Set<string>()
    reg.blocked = () => blocked
    const scheduler = new ThreadScheduler(reg)
    await scheduler.tick()
    expect(Object.fromEntries(lines)).toEqual({ kid: '2 of 1 running, next in line', a: '2 of 1 running, 1 ahead', b: '2 of 1 running, 2 ahead' })
    expect(scheduler.lineOf('b')).toEqual({ line: 'Queued  2 of 1 running, 2 ahead', detail: '2 of 1 running, 2 ahead' })
    // A place in line that only moved waits for the gap: the reason is the same, and every start moves every row.
    blocked.add('p')
    scheduler.retake('p', () => {})
    await scheduler.tick()
    expect(lines.get('b')).toBe('2 of 1 running, 2 ahead')
    scheduler.lineGapMs = 0
    await scheduler.tick()
    expect(Object.fromEntries(lines)).toEqual({ kid: '1 of 1 running, 1 ahead', a: '1 of 1 running, 2 ahead', b: '1 of 1 running, 3 ahead' })
  })
})

// ── a real registry, a fake claude driver ────────────────────────────────

const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
const boots: string[] = []

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        boots.push(id)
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
let cap = 2
const wire = (): void => {
  registry.admission = { cap: () => cap, memoryLow: () => false }
  registry.reclaimGraceMs = 0
  registry.scheduler.lineGapMs = 0
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-helpers-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  cap = 2
  wire()
  emits.clear()
  sends.clear()
  boots.length = 0
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** The host at rest: the queue's pass has run and no thread is still booting. A loaded box takes longer than any
 *  fixed pause, so it waits on the state, up to 3 s. */
async function settle(ms = 30): Promise<void> {
  await sleep(ms)
  for (let i = 0; i < 150; i++) {
    await registry.scheduler.tick()
    if (!registry.list().some((m) => m.status === 'starting')) return
    await sleep(20)
  }
}
const status = (id: string): string | undefined => store.getSession(id)?.status
const detail = (id: string): string | null | undefined => registry.get(id)?.statusDetail
const idle = (id: string): void => emits.get(id)!({ type: 'status', status: 'idle' })

/** A thread made and sent as the composer does; with `parentId`, as spawn_agent does. */
async function thread(text: string, extra: { parentId?: string; title?: string; id?: string } = {}): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude', title: text, ...extra })
  await registry.send(s.id, text)
  await settle()
  return s.id
}

describe('on a real registry', () => {
  it('a slot frees: the helper of a running parent starts before the older root', async () => {
    const p = await thread('parent')
    const other = await thread('other')
    const older = await thread('older root')
    const kid = await thread('helper', { parentId: p })
    expect([p, other, older, kid].map(status)).toEqual(['running', 'running', 'queued', 'queued'])
    expect(detail(kid)).toBe('2 of 2 running, next in line')
    expect(detail(older)).toBe('2 of 2 running, 1 ahead')
    idle(other)
    await settle()
    expect([older, kid].map(status)).toEqual(['queued', 'running'])
    expect(detail(older)).toBe('2 of 2 running, next in line')
  })

  it('a parent inside its wait gives its slot to its queued helpers and takes it back when the wait ends', async () => {
    cap = 1
    const p = await thread('parent')
    const a = await thread('helper a', { parentId: p })
    const b = await thread('helper b', { parentId: p })
    expect([p, a, b].map(status)).toEqual(['running', 'queued', 'queued'])
    // wait_for_agent begins (orchestration.ts `holdAwaited` then `holdWait`).
    registry.setAwaiting(p, [a, b], true)
    expect(detail(p)).toBe('Waiting on helper a and 1 more, 2 queued')
    const slot = registry.holdWait(p)
    await settle()
    // The parent keeps its harness and holds no slot: one helper runs in it.
    expect(registry.liveIds().has(p)).toBe(true)
    expect([a, b].map(status)).toEqual(['running', 'queued'])
    expect(registry.scheduler.counts()).toEqual({ running: 1, queued: 1 })
    expect(detail(p)).toBe('Waiting on helper a and 1 more, 1 queued')
    idle(a)
    await settle()
    expect(status(b)).toBe('running')
    expect(detail(p)).toBe('Waiting on helper a and 1 more')
    // The wait has its answer while helper b still works: the parent waits for a slot, saying so.
    let back = false
    void slot.back().then(() => (back = true))
    await settle()
    expect(back).toBe(false)
    expect(detail(p)).toBe('Waiting for a free slot')
    idle(b)
    await settle()
    expect(back).toBe(true)
    slot.release()
    registry.setAwaiting(p, [a, b], false)
    expect(registry.scheduler.counts().running).toBe(1)
    expect(detail(p)).not.toBe('Waiting for a free slot')
  })

  it('a wait whose every child is paused cannot return: it is stuck, and one on a child at work is not', async () => {
    // Room for the paused child's harness and one more helper.
    cap = 2
    const p = await thread('parent')
    const kid = await thread('helper', { parentId: p })
    registry.setAwaiting(p, [kid], true)
    registry.holdWait(p)
    await settle()
    expect(status(kid)).toBe('running')
    expect(registry.stuckOnHelpers().has(p)).toBe(false)
    // The child alone reads paused (his Pause reaches a whole tree; a row a host relays can read so alone).
    emits.get(kid)!({ type: 'status', status: 'paused' })
    await settle()
    expect([p, kid].map(status)).toEqual(['running', 'paused'])
    expect(registry.stuckOnHelpers().has(p)).toBe(true)
    // An `all` wait whose other agents are done and one paused cannot return either; one with every agent done is
    // not stuck (it returns).
    const done = await thread('done helper', { parentId: p })
    idle(done)
    await settle()
    registry.setAwaiting(p, [done], true)
    expect(registry.stuckOnHelpers().has(p)).toBe(true)
    // A wait that also names an agent this host does not hold (another host's) may still answer.
    registry.setAwaiting(p, ['env_mac:far-agent'], true)
    expect(registry.stuckOnHelpers().has(p)).toBe(false)
  })

  it('a slot given back at once pushes nothing: the line never said it waited', async () => {
    cap = 2
    const p = await thread('parent')
    const a = await thread('helper', { parentId: p })
    const slot = registry.holdWait(p)
    await settle()
    expect(status(a)).toBe('running')
    idle(a)
    await settle()
    const pushed: string[] = []
    const off = registry.onMeta((m) => void pushed.push(m.id))
    await slot.back()
    off()
    expect(pushed.filter((id) => id === p)).toEqual([])
    slot.release()
  })

  it("a master waiting on batch threads is pushed when one leaves the queue, not on every change of one at work", async () => {
    cap = 2
    const master = await thread('master')
    const one = await registry.create({ cwd: root, provider: 'claude', title: 'one', masterId: master })
    await registry.send(one.id, 'one')
    const two = await registry.create({ cwd: root, provider: 'claude', title: 'two', masterId: master })
    await registry.send(two.id, 'two')
    await settle()
    expect([one.id, two.id].map(status)).toEqual(['running', 'queued'])
    registry.setAwaiting(master, [one.id, two.id], true)
    expect(detail(master)).toBe('Waiting on one and 1 more, 1 queued')
    const pushed: string[] = []
    const off = registry.onMeta((m) => void pushed.push(m.id))
    // The running one changes (a new title): the master's count did not move.
    await registry.rename(one.id, 'one again')
    expect(pushed.filter((id) => id === master)).toEqual([])
    // The queued one starts: the count moved, the master is pushed with its new line.
    const slot = registry.holdWait(master)
    await settle()
    expect(status(two.id)).toBe('running')
    expect(pushed.filter((id) => id === master).length).toBeGreaterThan(0)
    expect(detail(master)).toBe('Waiting on one again and 1 more')
    off()
    slot.release()
    registry.setAwaiting(master, [one.id, two.id], false)
  })

  it('a message into the turn ends the wait for a slot at once: the person is never held', async () => {
    cap = 1
    const p = await thread('parent')
    const a = await thread('helper', { parentId: p })
    const slot = registry.holdWait(p)
    await settle()
    expect(status(a)).toBe('running')
    let back = false
    void slot.back().then(() => (back = true))
    await settle()
    expect(back).toBe(false)
    // What the wait does on a steer or an abort (`raced`, then the finally).
    slot.release()
    await settle()
    expect(back).toBe(true)
    expect(registry.scheduler.counts().running).toBe(2)
  })

  it('a parent with a command of its own at work keeps its slot through the wait', async () => {
    cap = 1
    const p = await thread('parent')
    const a = await thread('helper', { parentId: p })
    emits.get(p)!({ type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'bun run typecheck' } } as AgentEvent)
    const slot = registry.holdWait(p)
    await settle()
    expect(status(a)).toBe('queued')
    expect(registry.scheduler.counts().running).toBe(1)
    slot.release()
  })

  it('a turn that ended under its wait counts again: the next turn is not that wait', async () => {
    cap = 1
    const p = await thread('parent')
    const a = await thread('helper', { parentId: p })
    registry.holdWait(p)
    await settle()
    expect(status(a)).toBe('running')
    idle(p)
    await registry.send(p, 'next')
    await settle()
    expect(status(p)).toBe('running')
    expect(registry.blockedOnHelpers().has(p)).toBe(false)
    expect(registry.scheduler.counts().running).toBe(2)
  })

  it('a paused parent: its queued helpers are held and have no place in line, and the root behind them starts', async () => {
    const p = await thread('parent')
    const other = await thread('other')
    const kid = await thread('helper', { parentId: p })
    const rootAfter = await thread('a root')
    expect([kid, rootAfter].map(status)).toEqual(['queued', 'queued'])
    await registry.pauseRun(p)
    await settle()
    expect(status(p)).toBe('paused')
    // A paused thread keeps its harness, and so its slot, as before. Its helper is held with the word alone and is
    // no one's turn: the root behind it is next.
    expect([kid, rootAfter].map(status)).toEqual(['queued', 'queued'])
    expect(detail(kid)).toBeNull()
    expect(detail(rootAfter)).toBe('2 of 2 running, next in line')
    idle(other)
    await settle()
    expect([kid, rootAfter].map(status)).toEqual(['queued', 'running'])
    expect(boots).not.toContain(kid)
  })

  describe("another host's threads", () => {
    const owners = new Map<string, string>()
    let max = 2
    const far = (): void => {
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
      far()
    })

    it("a helper a Mac's thread spawned here starts before this host's older root, and still under the Mac's cap here", async () => {
      const a = await thread('a')
      const b = await thread('b')
      const older = await thread('older root')
      owners.set('far-1', 'env_mac')
      owners.set('far-2', 'env_mac')
      owners.set('far-3', 'env_mac')
      max = 2
      const f1 = await thread('far one', { id: 'far-1', parentId: 'thread-on-the-mac' })
      const f2 = await thread('far two', { id: 'far-2', parentId: 'thread-on-the-mac' })
      const f3 = await thread('far three', { id: 'far-3', parentId: 'thread-on-the-mac' })
      expect([older, f1, f2, f3].map(status)).toEqual(['queued', 'queued', 'queued', 'queued'])
      cap = 5
      await registry.scheduler.tick()
      await settle()
      // Three slots free: the Mac's two (its cap here), then this host's root; the third waits on the Mac's cap.
      expect([f1, f2, older, f3].map(status)).toEqual(['running', 'running', 'running', 'queued'])
      expect(detail(f3)).toBe('Waiting for a free slot')
      expect([a, b].map(status)).toEqual(['running', 'running'])
    })

    it("a thread a Mac started here gives up this host's slot while it waits on its helpers", async () => {
      cap = 1
      owners.set('far-p', 'env_mac')
      const p = await thread('far parent', { id: 'far-p' })
      const kid = await thread('helper', { parentId: p })
      expect([p, kid].map(status)).toEqual(['running', 'queued'])
      const slot = registry.holdWait(p)
      await settle()
      expect(status(kid)).toBe('running')
      slot.release()
    })
  })

  it('a restart with a full queue: the line keeps its order, helpers of the parents brought back first', async () => {
    const p = await thread('parent')
    const other = await thread('other')
    const r1 = await thread('root one')
    const k1 = await thread('helper one', { parentId: p })
    const r2 = await thread('root two')
    const k2 = await thread('helper two', { parentId: p })
    expect([r1, k1, r2, k2].map(status)).toEqual(['queued', 'queued', 'queued', 'queued'])
    const before = registry.scheduler.line().queued.map((s) => s.id)
    expect(before).toEqual([k1, k2, r1, r2])
    registry.recordForResume(10)
    await registry.close()
    registry = new SessionRegistry(store)
    registry.resetStaleStatuses()
    wire()
    sends.clear()
    const resumer = new BootResumer({ store, registry, gapMs: 0, log: () => {} })
    const resumed = resumer.run()
    registry.scheduler.holdUntil(resumed)
    await resumed
    await settle()
    // The two that ran are back in their slots; the four that waited still wait, in the order they had.
    expect([p, other].map(status)).toEqual(['running', 'running'])
    expect([r1, k1, r2, k2].map(status)).toEqual(['queued', 'queued', 'queued', 'queued'])
    expect(registry.scheduler.line().queued.map((s) => s.id)).toEqual(before)
    idle(other)
    await settle()
    expect([k1, k2, r1, r2].map(status)).toEqual(['running', 'queued', 'queued', 'queued'])
    expect(sends.get(k1)).toEqual(['helper one'])
    idle(k1)
    await settle()
    expect([k2, r1, r2].map(status)).toEqual(['running', 'queued', 'queued'])
    // No helper is left in line: the roots go, oldest first.
    idle(k2)
    await settle()
    expect([r1, r2].map(status)).toEqual(['running', 'queued'])
  })
})
