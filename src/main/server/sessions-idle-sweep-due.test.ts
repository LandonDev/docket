import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta, SessionStatus } from '@shared/events'
import { listensUnder, workUnder, type Scan } from './threadPorts'

/**
 * The idle sweep asks a harness's status and rest before it reads its thread's log, reads only the end of that log,
 * and puts a fleet down a few a turn. None of it may change what is put down, parked or kept, or in what order: here
 * the sweep as it was before (`before`, `cardsBefore`) and the sweep as it is run over the same made-up fleets.
 */
vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: { claude: {}, pi: { idleDisposeMs: 30 * 60_000 } } }))

const MIN = 60_000
/** How many made-up fleets each host's sweep is held to; a longer proof asks for more. */
const FLEETS = Number(process.env.SWEEP_FLEETS ?? 60)
const NOW = 1_800_000_000_000
type Card = Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>
type Handle = { quiet?: () => boolean; holdsHarness?: () => boolean; pid?: () => number | null; dispose: () => Promise<void> }
type Row = { event: AgentEvent }
/** The registry's own state, as the sweep reads it. */
interface Inside {
  handles: Map<string, Handle>
  starting: Map<string, unknown>
  pendingApprovals: Map<string, Map<string, unknown>>
  watching: Map<string, unknown[]>
  lastActivity: Map<string, number>
  focusBoots: Map<string, number>
  watchingSince: Map<string, number>
  parked: Set<string>
  passActive: Map<string, unknown>
  passPending: Map<string, unknown>
  draining: Set<string>
  nudging: Map<string, unknown>
  queues: Map<string, unknown[]>
  pendingReports: Map<string, { held?: boolean }[]>
  scheduler: { schedule(): void }
  store: { getSession(id: string): SessionMeta | null; lastEvents(id: string, n: number): Row[]; getSetting(key: string): string | null }
  idleScan(): Promise<Scan>
  holdsHarness(id: string): boolean
  idleDisposeMsOf(id: string, idleMs?: number): number
  openCards(id: string): Card[]
  sweepIdle(now?: number, idleMs?: number): Promise<string[]>
  close(): Promise<void>
}
const OVER = new Set<SessionStatus>(['idle', 'watching', 'error', 'stopped', 'starting', 'queued'])
const over = (e: AgentEvent): boolean => e.type === 'turn-complete' || (e.type === 'status' && OVER.has(e.status))

/** The open cards as they were read: the last 400 rows, each time. */
function cardsBefore(reg: Inside, id: string): Card[] {
  const kept = reg.store.getSetting(`openCards:${id}`)
  if (kept !== null) {
    try {
      return JSON.parse(kept) as Card[]
    } catch {
      // the tail
    }
  }
  const open = new Map<string, Card>()
  for (const { event } of reg.store.lastEvents(id, 400)) {
    if (event.type === 'question-request' || event.type === 'approval-request') open.set(event.requestId, event)
    else if (event.type === 'question-resolved' || event.type === 'approval-resolved') open.delete(event.requestId)
    else if (over(event)) open.clear()
  }
  return [...open.values()]
}

/** The sweep as it was: every harness's log read, then its rest asked, and all of them down in one turn. */
async function before(reg: Inside, now: number, parkMs: number, holdMs: number): Promise<string[]> {
  const due: { id: string; handle: Handle; last: number; park: boolean }[] = []
  const free = (id: string): boolean => !reg.holdsHarness(id) && !reg.starting.has(id) && !reg.pendingApprovals.get(id)?.size && !cardsBefore(reg, id).length
  const sweepable = (id: string, handle: Handle): boolean | 'park' => {
    const status = reg.store.getSession(id)?.status
    if (!free(id)) return false
    return status === 'idle' || (status === 'watching' && handle.quiet?.() === true && !reg.watching.get(id)?.length && 'park')
  }
  const lastOf = (id: string): number => Math.max(reg.lastActivity.get(id) ?? 0, reg.focusBoots.get(id) ?? 0, reg.watchingSince.get(id) ?? 0)
  for (const [id, handle] of reg.handles) {
    const how = sweepable(id, handle)
    if (!how) continue
    const last = lastOf(id)
    if (now - last > (how === 'park' ? parkMs : reg.idleDisposeMsOf(id))) due.push({ id, handle, last, park: how === 'park' })
  }
  if (!due.length) return []
  const scan = due.some(({ handle }) => handle.pid?.() != null) ? await reg.idleScan().catch(() => null) : null
  const freed: string[] = []
  for (const { id, handle, last, park } of due) {
    if (reg.handles.get(id) !== handle || lastOf(id) !== last || sweepable(id, handle) !== (park ? 'park' : true)) continue
    const pid = handle.pid?.() ?? null
    if (scan && pid !== null && listensUnder(scan, pid)) continue
    if (park && (pid === null || !scan || workUnder(scan, pid))) continue
    if (!park && scan && pid !== null && now - last < holdMs && workUnder(scan, pid)) continue
    reg.handles.delete(id)
    if (park) reg.parked.add(id)
    void handle.dispose().catch(() => {})
    freed.push(id)
  }
  if (freed.length) reg.scheduler.schedule()
  return freed
}

/** Numbers from a fixed seed: the same fleet for both sweeps. */
const dice = (seed: number) => {
  let s = seed * 7919 + 17
  const n = (below: number): number => ((s = (s * 48_271) % 2_147_483_647), s % below)
  return { n, one: <T>(of: readonly T[]): T => of[n(of.length)]!, in: (of: number): boolean => n(of) === 0 }
}
type Dice = ReturnType<typeof dice>

/** A made-up log: cards asked, answered and asked again among other rows, and turns that end. */
function someLog(d: Dice, most: number): AgentEvent[] {
  const id = (): string => `c${d.n(4)}`
  return Array.from({ length: d.n(most) }, (_, n) => {
    const e = d.one([
      { type: 'question-request', requestId: id(), questions: [{ question: `q${n}` }] },
      { type: 'approval-request', requestId: id(), tool: 'Bash', n },
      { type: 'question-resolved', requestId: id(), answers: null },
      { type: 'approval-resolved', requestId: id() },
      { type: 'turn-complete' },
      { type: 'status', status: d.one(['running', 'waiting', 'idle', 'watching', 'starting', 'queued', 'paused']) },
      ...Array.from({ length: d.one([4, 40]) }, () => ({ type: 'assistant-text', text: `line ${n}`, delta: false }))
    ])
    return e as unknown as AgentEvent
  })
}

describe.each([['the box (one minute)', '1'], ['a desktop (two minutes)', '0']])('the idle sweep on %s', (_, headless) => {
  let mod: typeof import('./sessions')
  let database: typeof import('./db')
  const opened: (() => Promise<void>)[] = []
  beforeEach(async () => {
    vi.stubEnv('TEMP_CODE_HEADLESS', headless)
    vi.resetModules()
    mod = await import('./sessions')
    database = await import('./db')
  })
  afterEach(async () => {
    for (const close of opened.splice(0)) await close()
    vi.unstubAllEnvs()
  })

  const fleet = (ids: { id: string; status: SessionStatus; provider?: string; log?: AgentEvent[] }[]) => {
    const db = database.openDb(':memory:')
    const store = new database.Store(db)
    for (const { id, status, provider, log } of ids) {
      store.insertSession({
        id, parentId: null, projectId: null, workspaceId: null, threadType: 'chat', planPath: null, provider: provider ?? 'claude', model: 'm', reasoning: 'medium',
        agentType: 'implementer', title: id, cwd: '/tmp', status, pinned: false, archived: false, fast: false, ultrafast: false, context1m: false, busySince: null,
        pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1
      } as unknown as SessionMeta)
      for (const e of log ?? []) store.appendEvent(id, e)
    }
    store.flushEvents()
    const reg = new mod.SessionRegistry(store) as unknown as Inside
    opened.push(async () => {
      reg.handles.clear()
      await reg.close()
      db.close()
    })
    return { reg, store }
  }

  /** One fleet, whole, from its number. */
  const made = (seed: number) => {
    const d = dice(seed)
    const told: string[] = []
    const { IDLE_DISPOSE_MS, WATCH_PARK_MS, WORK_HOLD_MS } = mod
    const threads = Array.from({ length: 1 + d.n(16) }, (_, i) => ({
      id: `t${i}`,
      status: d.one<SessionStatus>(['idle', 'idle', 'idle', 'idle', 'watching', 'watching', 'watching', 'running', 'waiting', 'paused', 'error', 'stopped']),
      provider: d.in(5) ? 'pi' : 'claude',
      // Most logs end as a thread at rest's does; the rest end anywhere, a card open among them.
      log: [...someLog(d, d.one([10, 40])), ...(d.in(4) ? [] : ([{ type: 'turn-complete' }, { type: 'status', status: 'idle' }] as unknown as AgentEvent[]))]
    }))
    const { reg, store } = fleet([...threads, { id: 'wants a slot', status: 'queued' }])
    const scan: Scan = { listeners: [], parents: new Map(), args: new Map(), started: new Map() }
    for (const [i, t] of threads.entries()) {
      const pid = 1_000 + i * 10
      const [hasPid, quiet, holds] = [!d.in(6), d.one([true, true, true, false, undefined]), d.in(12)]
      reg.handles.set(t.id, {
        ...(quiet === undefined ? {} : { quiet: () => quiet }),
        ...(d.in(2) ? { holdsHarness: () => holds } : {}),
        ...(d.in(8) ? {} : { pid: () => (hasPid ? pid : null) }),
        dispose: async () => void told.push(`down ${t.id}`)
      })
      const edge = d.one([IDLE_DISPOSE_MS, IDLE_DISPOSE_MS, WATCH_PARK_MS, WATCH_PARK_MS, 30 * MIN, WORK_HOLD_MS])
      if (!d.in(15)) reg.lastActivity.set(t.id, NOW - edge - d.one([-20_000, -1, 0, 1, 1, 5_000, 40 * MIN]))
      if (d.in(10)) reg.focusBoots.set(t.id, NOW - d.one([1_000, 5 * MIN]))
      if (t.status === 'watching' && d.in(3)) reg.watchingSince.set(t.id, NOW - d.one([1_000, WATCH_PARK_MS, WATCH_PARK_MS + 1, 9 * MIN]))
      if (d.in(6)) reg.watching.set(t.id, d.in(2) ? [] : [{ id: 'task' }])
      if (d.in(14)) reg.starting.set(t.id, Promise.resolve())
      if (d.in(10)) reg.pendingApprovals.set(t.id, new Map(d.in(2) ? [] : [['a', () => {}]]))
      if (d.in(16)) d.one([reg.passActive, reg.passPending, reg.nudging]).set(t.id, {})
      if (d.in(14)) reg.draining.add(t.id)
      if (d.in(10)) reg.queues.set(t.id, d.in(2) ? [] : [{ text: 'next' }])
      if (d.in(10)) reg.pendingReports.set(t.id, [{ held: d.in(2) }])
      if (d.in(10)) store.setSetting(`openCards:${t.id}`, d.one(['[]', '[{"requestId":"kept"}]', 'not json']))
      // A port served below it, a command left running, or only the server it started with.
      const below = d.n(8)
      scan.started!.set(pid, NOW - 60 * MIN)
      if (below < 3) scan.parents.set(pid + 1, pid)
      if (below < 3) scan.started!.set(pid + 1, NOW - (below === 2 ? 60 * MIN - 1_000 : 20 * MIN))
      if (below === 0) scan.listeners.push({ pid: pid + 1, port: 5173, address: '127.0.0.1', command: 'node' })
    }
    const [fails, wakes, how] = [d.in(8), d.in(3) ? d.one(threads).id : null, d.n(4)]
    reg.idleScan = async () => {
      told.push('looked')
      // While the look is out one thread moves: a turn runs, a message waits, its harness is another, or it is gone.
      if (wakes) {
        if (how === 0) reg.lastActivity.set(wakes, NOW)
        if (how === 1) reg.queues.set(wakes, [{ text: 'just now' }])
        if (how === 2) reg.handles.set(wakes, { dispose: async () => void told.push(`other ${wakes}`) })
        if (how === 3) reg.handles.delete(wakes)
      }
      if (fails) throw new Error('no ss')
      return scan
    }
    // The queue hears of the slots once, after the last harness went.
    reg.scheduler.schedule = () => void told.push(`queue, ${reg.handles.size} up`)
    return { reg, told }
  }

  it('puts down, parks and keeps the harnesses it did, in the same order, over made-up fleets', async () => {
    let [down, parked, kept, cards] = [0, 0, 0, 0]
    for (let seed = 1; seed <= FLEETS; seed++) {
      const [old, now] = [made(seed), made(seed)]
      const was = await before(old.reg, NOW, mod.WATCH_PARK_MS, mod.WORK_HOLD_MS)
      const is = await now.reg.sweepIdle(NOW)
      expect({ seed, is, told: now.told, up: [...now.reg.handles.keys()], parked: [...now.reg.parked] }).toEqual({
        seed, is: was, told: old.told, up: [...old.reg.handles.keys()], parked: [...old.reg.parked]
      })
      down += was.length
      parked += old.reg.parked.size
      kept += old.reg.handles.size
      for (const id of old.reg.handles.keys()) cards += cardsBefore(old.reg, id).length ? 1 : 0
      for (const close of opened.splice(0)) await close()
    }
    // The fleets hold enough of each to mean something.
    expect(Math.min(down, parked, kept, cards)).toBeGreaterThan(FLEETS / 12)
  }, 100 * FLEETS + 20_000)

  it('reads no log of a harness that is not due, and the end of one that is', async () => {
    const long = (...end: unknown[]): AgentEvent[] => [...Array.from({ length: 300 }, (_, n) => ({ type: 'assistant-text', text: `line ${n}`, delta: false })), ...end] as unknown as AgentEvent[]
    const rest = [{ type: 'turn-complete' }, { type: 'status', status: 'idle' }]
    const { reg, store } = fleet(Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, status: i % 4 ? 'idle' : 'running', log: long(...rest) })))
    let rows = 0
    const lastEvents = store.lastEvents.bind(store)
    store.lastEvents = (id, n) => {
      const got = lastEvents(id, n)
      rows += got.length
      return got
    }
    for (let i = 0; i < 40; i++) {
      reg.handles.set(`t${i}`, { dispose: async () => {} })
      reg.lastActivity.set(`t${i}`, NOW - (i % 4 ? 5_000 : 60 * MIN))
    }
    expect(await reg.sweepIdle(NOW)).toEqual([])
    expect(rows).toBe(0)
    reg.lastActivity.set('t1', NOW - 60 * MIN)
    expect(await reg.sweepIdle(NOW)).toEqual(['t1'])
    // Asked when it is found due and again when it goes.
    expect(rows).toBeLessThanOrEqual(2 * 16)
  })

  it('puts a fleet down a few a turn of the loop, and what a turn changes counts', async () => {
    const { reg } = fleet(Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, status: 'idle' as const })))
    let turn = 0
    const at: number[] = []
    for (let i = 0; i < 12; i++) {
      reg.lastActivity.set(`t${i}`, NOW - 60 * MIN)
      reg.handles.set(`t${i}`, { dispose: async () => void at.push(turn) })
    }
    const next = (): void => {
      turn++
      // His message to the last one arrives between two turns.
      if (turn === 1) reg.queues.set('t11', [{ text: 'go on' }])
      if (turn < 6) setImmediate(next)
    }
    setImmediate(next)
    expect(await reg.sweepIdle(NOW)).toEqual(Array.from({ length: 11 }, (_, i) => `t${i}`))
    expect(reg.handles.has('t11')).toBe(true)
    for (const t of new Set(at)) expect(at.filter((x) => x === t).length).toBeLessThanOrEqual(mod.SWEEP_A_TURN)
  })

  it('finds the cards the whole tail holds, whatever the log', () => {
    const { reg, store } = fleet(Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, status: 'waiting' as const, log: someLog(dice(i + 1), dice(i + 2).one([12, 17, 30, 600])) })))
    const lastEvents = store.lastEvents.bind(store)
    let [open, whole] = [0, 0]
    for (let i = 0; i < 300; i++) {
      store.lastEvents = (id, n) => (n > 16 && whole++, lastEvents(id, n))
      const found = reg.openCards(`t${i}`)
      store.lastEvents = lastEvents
      expect({ i, found }).toEqual({ i, found: cardsBefore(reg, `t${i}`) })
      open += found.length ? 1 : 0
    }
    // Some held a card, and some logs' last turn began before the first rows read.
    expect(Math.min(open, whole)).toBeGreaterThan(20)
  })
})
