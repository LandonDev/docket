import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BatchStep } from '@shared/contract-batch'
import type { ThreadEta } from '@shared/contract-eta'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { setForecastClock } from './bound'
import { Etas, type EtasDeps, type FarState } from './host'

/**
 * One flush looks at every batch marked with no turn of the loop between them, and works each thread out once for
 * all of them (`Once`). Held here: on random hosts it says and keeps what working each out anew for every batch
 * does, and the work does not grow with the batches.
 */

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 7, 21, 0)
const clock = { now: T0 }
/** The forecast's own clock (bound.ts), which only `Fleet.cost` moves. */
const spent = { ms: 0 }

beforeEach(() => {
  clock.now = T0
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
  setForecastClock(() => spent.ms)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setForecastClock(null)
})

function rng(seed: number): () => number {
  let a = seed * 2_654_435_761
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

interface Fleet {
  metas: Map<string, SessionMeta>
  stored: Map<string, EventRow[]>
  live: Set<string>
  cap: number
  closed: boolean
  steps: Map<string, BatchStep[]>
  each: Map<string, string[]>
  landed: Map<string, number>
  held: Map<string, number>
  gate: { label: string; owner?: string; running?: number }[]
  resets: number | null
  deploy: number | 'installed' | null
  far: { id: string; master: string; title: string; status: string; down?: boolean; due: number }[]
  branch: 'ahead' | 'landed' | 'missing'
  /** what one thread timed, or one length worked out, takes on the forecast's clock */
  cost: number
  /** what happens once the next flush has begun to tell its rows */
  midway: (() => void) | null
}

const open = (f: Fleet, id: string): boolean => !!f.metas.get(id)?.isMaster && [...f.metas.values()].some((m) => m.masterId === id && !m.archived && m.status !== 'done')

/** One engine over the fleet, with everything it says. `alone`: nothing is shared in a flush. */
function engine(f: Fleet, alone: boolean) {
  const db = new DatabaseSync(':memory:')
  const said: unknown[] = []
  const rows: ((row: EventRow) => void)[] = []
  const changes: ((meta: SessionMeta) => void)[] = []
  const gone: ((ids: string[]) => void)[] = []
  const deps: EtasDeps = {
    db,
    now: () => clock.now,
    load: () => 20,
    meta: (id) => f.metas.get(id) ?? null,
    children: (id) => [...f.metas.values()].filter((m) => m.masterId === id && !m.parentId && !m.archived),
    agents: (id) => [...f.metas.values()].filter((m) => m.parentId === id),
    row: (id) => f.metas.get(id) ?? null,
    readRows: async (id) => f.stored.get(id) ?? [],
    onEvent: (l) => (rows.push(l), () => undefined),
    onMeta: (l) => (changes.push(l), () => undefined),
    onRemoved: (l) => (gone.push(l), () => undefined),
    landable: (t) => ((spent.ms += f.cost), t.threadType === 'implementation'),
    gateAhead: (id) => (f.gate.some((g) => g.owner === id) ? f.gate.findIndex((g) => g.owner === id) : null),
    gateAheadRuns: (id) => f.gate.slice(0, Math.max(f.gate.findIndex((g) => g.owner === id), 0)),
    gateRunning: (id) => f.gate.find((g) => g.owner === id)?.running ?? null,
    gateLine: () => f.gate,
    slots: () => ({ cap: f.cap, running: f.live.size, live: f.live }),
    afterMet: (m) => !m.after || !f.metas.get(m.after) || f.metas.get(m.after)!.status === 'done',
    line: () => ({ queued: [...f.metas.values()].filter((m) => m.status === 'queued' && !m.archived), closed: f.closed }),
    lands: (_, t) => (f.metas.get(t.id)?.threadType === 'chat' ? null : (f.landed.get(t.id) ?? 0)),
    landingLeft: () => [],
    steps: (id) => f.steps.get(id) ?? [],
    eachLanding: (id) => f.each.get(id) ?? [],
    openMasters: () => [...f.metas.values()].filter((m) => open(f, m.id)).map((m) => m.id),
    batchOpen: (id) => open(f, id),
    subOpen: (m) => open(f, m.id),
    mergeOwed: (id) => f.held.get(id) ?? null,
    branchState: async () => f.branch,
    farKnown: (id) => f.far.filter((x) => x.master === id).map(({ id, title, status, down }) => ({ id, title, status, lander: true, landed: 0, ...(down ? { down } : {}) })),
    farTimes: async (id) => {
      const mine = f.far.filter((x) => x.master === id && !x.down)
      const times: Record<string, ThreadEta> = {}
      const states: Record<string, FarState> = {}
      for (const x of mine) {
        if (x.status === 'running') times[x.id] = { at: x.due, low: x.due - MIN, high: x.due + 9 * MIN, asOf: clock.now, basis: { from: 'history', samples: 5 } }
        states[x.id] = { status: x.status, turn: 1 }
      }
      return { times, states, answered: ['far'], stating: ['far'] }
    },
    opensAt: () => f.resets,
    localDeploy: () => f.deploy,
    fact: (id, entry) => void said.push(['fact', id, entry]),
    whisper: (id, line) => void said.push(['whisper', id, line]),
    zone: () => 'America/Chicago'
  }
  const etas = new Etas(deps)
  // What a restart has cost here: a deploy due inside a thread's work puts its time off by it.
  etas.model.add('wait/restart', 12 * MIN, 5)
  if (alone) Object.defineProperty(etas, 'once', { get: () => null, set: () => undefined })
  etas.attach()
  etas.onBatch((id, eta, rev) => said.push(['batch', id, structuredClone(eta), rev]))
  etas.onFinish((id, eta) => said.push(['finish', id, structuredClone(eta)]))
  // A board reads its rows as they are told, inside the flush (boardDigest.ts).
  etas.onThreads((ids, together) => {
    said.push(['rows', ids, !!together])
    if (!together) return
    const midway = f.midway
    f.midway = null
    midway?.()
    for (const id of ids) if (f.metas.has(id)) said.push(['row', id, structuredClone(etas.eta(f.metas.get(id)!)), structuredClone(etas.agentTimes(f.metas.get(id)!))])
  })
  const kept = etas as unknown as Record<string, Map<string, unknown>>
  return {
    etas,
    db,
    said,
    row: (r: EventRow) => rows.forEach((l) => l(r)),
    change: (m: SessionMeta) => changes.forEach((l) => l(m)),
    remove: (id: string) => gone.forEach((l) => l([id])),
    /** All it holds of what it showed, and all it wrote. */
    state: () => ({
      ...Object.fromEntries(['shown', 'progress', 'percents', 'finishes', 'shots', 'landedTurn', 'looks', 'told'].map((k) => [k, structuredClone(k === 'looks' ? [...kept[k]].map(([id, v]) => [id, (v as { batch: unknown }).batch]) : [...kept[k]].sort(([a], [b]) => (a < b ? -1 : 1)))])),
      startShown: [...kept.startShown.keys()].sort(),
      lineShown: [...kept.lineShown.keys()].sort(),
      model: etas.model.dump(),
      tables: ['eta_observations', 'eta_history', 'eta_jobs', 'eta_rounds', 'eta_waits', 'eta_landed', 'eta_samples', 'eta_runs'].map((t) => db.prepare(`SELECT * FROM ${t}`).all())
    }),
    close: () => {
      etas.dispose()
      db.close()
    }
  }
}

type Host = ReturnType<typeof engine>

/** The events of a turn are told once they are all in, and what other hosts say after them. */
const settled = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setImmediate(r))
    vi.advanceTimersByTime(200)
  }
}
const step = (id: string, kind: string, status: BatchStep['status'] = 'pending'): BatchStep => ({ id, name: id, kind: kind as BatchStep['kind'], status, detail: '', at: null, log: [] })

/** A random host, and a random thing that happens on it: the same for the same seed. */
function world(seed: number, alone: boolean) {
  const rand = rng(seed)
  const chance = (p: number): boolean => rand() < p
  const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1))
  const pick = <T>(xs: readonly T[]): T | undefined => xs[Math.floor(rand() * xs.length)]
  const f: Fleet = {
    metas: new Map(), stored: new Map(), live: new Set(), cap: 0, closed: chance(0.15), steps: new Map(), each: new Map(), landed: new Map(), held: new Map(), gate: [],
    resets: chance(0.7) ? T0 + int(5, 200) * MIN : null, deploy: chance(0.5) ? 'installed' : chance(0.2) ? T0 : null, far: [], branch: pick(['ahead', 'landed', 'missing'] as const)!, cost: 0, midway: null
  }
  const host = engine(f, alone)
  const seqs = new Map<string, number>()
  let calls = 0
  const row = (sessionId: string, event: Record<string, unknown>): void => {
    const seq = (seqs.get(sessionId) ?? 0) + 1
    seqs.set(sessionId, seq)
    const r = { sessionId, seq, ts: clock.now, event: event as AgentEvent }
    f.stored.set(sessionId, [...(f.stored.get(sessionId) ?? []), r])
    host.row(r)
  }
  const set = (id: string, over: Partial<SessionMeta>): void => {
    const m = { ...f.metas.get(id)!, ...over } as SessionMeta
    f.metas.set(id, m)
    host.change(m)
  }
  const make = (id: string, over: Partial<SessionMeta>): void => void f.metas.set(id, { id, parentId: null, title: `Thread ${id}`, status: 'running', threadType: 'implementation', model: pick(['claude-opus-5-5', 'claude-fable-5-2', 'gpt-6.2-sol']), provider: 'claude', archived: false, createdAt: T0 + calls++, ...over } as unknown as SessionMeta)
  const task = (id: string, input: Record<string, unknown>): void => row(id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input })
  const begin = (id: string): void => {
    f.live.add(id)
    row(id, { type: 'user-text', text: 'x'.repeat(int(300, 3_000)) })
    row(id, { type: 'status', status: 'running' })
    if (!chance(0.7)) return
    for (const [i, name] of ['Build it', 'Prove it', 'Land with merge_branch'].entries()) {
      row(id, { type: 'tool-call', callId: `t${calls}`, name: 'TaskCreate', input: { subject: `${name} ${calls}${chance(0.7) ? ` (${int(3, 180)}m)` : ''}` } })
      row(id, { type: 'tool-result', callId: `t${calls++}`, output: `Task #${i + 1} created` })
    }
    task(id, { taskId: '1', status: 'in_progress' })
  }
  const batch = (id: string, over: Partial<SessionMeta> = {}): void => {
    make(id, { isMaster: true, threadType: 'chat', status: 'watching', ...over })
    f.steps.set(id, [...(chance(0.4) ? [step('land', 'land')] : []), ...(chance(0.4) ? [step('phone', 'shell')] : []), step('tests', 'gate'), ...(chance(0.6) ? [step('ship', 'release')] : []), ...(chance(0.5) ? [step('box', 'deploy')] : [])])
    if (chance(0.5)) f.each.set(id, ['phone'])
    if (chance(0.3)) f.held.set(id, int(0, 2))
    for (const n of Array.from({ length: chance(0.3) ? int(1, 2) : 0 }, (_, n) => n)) f.far.push({ id: `far:${id}${n}`, master: id, title: `Far ${id}${n}`, status: chance(0.7) ? 'running' : 'idle', due: T0 + int(5, 200) * MIN, ...(chance(0.2) ? { down: true } : {}) })
  }
  const masters = Array.from({ length: int(2, 6) }, (_, i) => `m${i}`)
  // Some are under another, and one pair in ten under each other.
  const ring = chance(0.1)
  for (const [i, id] of masters.entries()) batch(id, ring && i < 2 ? { masterId: masters[1 - i] } : i && chance(0.3) ? { masterId: pick(masters.slice(0, i)) } : {})
  const threads = Array.from({ length: int(5, 18) }, (_, i) => `t${i}`)
  for (const id of threads) {
    const queued = chance(0.3)
    make(id, { ...(chance(0.9) ? { masterId: pick(masters) } : {}), threadType: chance(0.8) ? 'implementation' : 'chat', ...(queued ? { status: 'queued', ...(chance(0.6) ? { after: pick(threads) } : {}) } : {}) } as Partial<SessionMeta>)
  }
  // Two batches that wait for each other: a thread of each still to start waits for one of the other's.
  if (chance(0.5)) {
    const n = threads.length
    threads.push(`t${n}`, `t${n + 1}`, `t${n + 2}`, `t${n + 3}`)
    for (const i of [0, 1]) {
      make(`t${n + i}`, { masterId: masters[i] })
      make(`t${n + 2 + i}`, { masterId: masters[i], status: 'queued', after: `t${n + 1 - i}` })
    }
  }
  for (const id of threads) {
    const m = f.metas.get(id)!
    if (m.status !== 'queued') begin(id)
    else if (m.after === id) f.metas.set(id, { ...m, after: null } as SessionMeta)
    if (chance(0.2)) make(`${id}s`, { parentId: id, status: m.status === 'queued' ? 'idle' : 'running', threadType: 'chat' })
    if (f.metas.get(`${id}s`)?.status === 'running') begin(`${id}s`)
  }
  f.cap = Math.max(f.live.size + int(-2, 3), 1)
  const of = (...status: string[]): string[] => threads.filter((id) => f.metas.has(id) && !f.metas.get(id)!.archived && status.includes(f.metas.get(id)!.status))
  const rest = (id: string, over: Partial<SessionMeta> = {}): void => {
    row(id, { type: 'turn-complete' })
    row(id, { type: 'status', status: 'idle' })
    if (chance(0.6)) f.live.delete(id)
    set(id, { status: 'idle', ...over })
  }
  const land = (id: string): void => {
    f.landed.set(id, clock.now)
    host.etas.landed(id, clock.now - int(1, 9) * MIN)
  }
  const passes: [string, () => void] = ['the clock moves', () => void (clock.now += pick([5_000, 20_000, MIN, 7 * MIN, 45 * MIN])!)]
  const acts: [string, () => void][] = [
    ['a task ends', () => { const id = pick(of('running')); if (id) { task(id, { taskId: '1', status: 'completed' }); task(id, { taskId: '2', status: 'in_progress' }) } }],
    ['new minutes', () => { const id = pick(of('running')); if (id) task(id, { taskId: '2', subject: `Prove it again (${pick([3, 40, 600])}m)` }) }],
    ['a turn ends', () => { const id = pick(of('running')); if (id) { if (chance(0.4)) land(id); rest(id) } }],
    ['a limit', () => { const id = pick(of('running')); if (id) { row(id, { type: 'status', status: 'idle' }); if (chance(0.8)) f.live.delete(id); set(id, { status: 'idle', failure: { kind: pick(['rate_limited', 'quota']), limit: { window: 'session', resetsAt: T0 + int(1, 300) * MIN } } } as unknown as Partial<SessionMeta>) } }],
    ['sent back', () => { const id = pick(of('idle')); if (id) { begin(id); set(id, { status: 'running', failure: null } as Partial<SessionMeta>) } }],
    ['a start', () => { const id = pick(of('queued')); if (id) { begin(id); set(id, { status: 'running' }) } }],
    ['queued again', () => { const id = pick(of('idle')); if (id) { f.live.delete(id); set(id, { status: 'queued', failure: null } as Partial<SessionMeta>) } }],
    ['a question to him', () => { const id = pick(of('running')); if (id) { row(id, { type: 'status', status: 'waiting' }); set(id, { status: 'waiting' }) } }],
    ['done', () => { const id = pick(of('idle')); if (id) { f.live.delete(id); set(id, { status: 'done' }) } }],
    ['archived', () => { const id = pick(of('idle', 'done')); if (id) { f.live.delete(id); set(id, { archived: true }) } }],
    ['the merge queue', () => { f.gate = of('running').filter(() => chance(0.3)).map((owner, i) => ({ label: 'land', owner, ...(i ? {} : { running: int(1, 90) * 1_000 }) })); host.etas.waitsChanged() }],
    ['a run of it ends', () => { host.etas.gateRan(int(10, 400) * 1_000, { label: 'land' }) }],
    ['a landing', () => { const id = pick(of('running')); if (id) land(id) }],
    ['the line', () => { f.closed = !f.closed; host.etas.waitsChanged() }],
    ['a plan', () => { const id = pick(masters)!; const list = Array.from({ length: int(0, 3) }, (_, i) => ({ title: `Planned ${i}`, ...(chance(0.6) ? { minutes: int(5, 200) } : {}), ...(i && chance(0.5) ? { after: [`Planned ${i - 1}`] } : {}) })); host.etas.planThreads(f.metas.get(id)!, { threads: list }) }],
    ['a far thread', () => { const x = pick(f.far); if (x) { x.due = clock.now + int(5, 200) * MIN; x.status = chance(0.6) ? 'running' : 'idle'; x.down = chance(0.2); host.etas.waitsChanged(x.master) } }],
    ['a batch opens', () => {
      if (masters.length > 9) return
      const [m, a, b] = [`m${masters.length}`, `t${threads.length}`, `t${threads.length + 1}`]
      masters.push(m)
      threads.push(a, b)
      batch(m)
      make(a, { masterId: m })
      make(b, { masterId: m, status: 'queued', after: chance(0.5) ? a : pick(threads.slice(0, -2)) })
      begin(a)
      for (const id of [m, a, b]) host.change(f.metas.get(id)!)
    }],
    ['a batch ends', () => {
      const m = pick(masters.filter((id) => open(f, id)))
      if (!m) return
      for (const id of threads) if (f.metas.get(id)?.masterId === m && !f.metas.get(id)!.archived) { f.live.delete(id); set(id, { status: 'done' }) }
      host.etas.batchFinished(m, clock.now)
      host.etas.waitsChanged(m)
    }],
    ['a thread changes batch', () => { const id = pick(of('running', 'queued', 'idle')); if (id) set(id, { masterId: pick(masters) } as Partial<SessionMeta>) }],
    ['a thread is deleted', () => { const id = pick(of('running', 'queued', 'idle')); if (id) { f.live.delete(id); f.metas.delete(id); f.stored.delete(id); host.remove(id) } }],
    ['a deploy', () => void (f.deploy = f.deploy === 'installed' ? clock.now : 'installed')]
  ]
  const act = (): string => {
    const [name, run] = chance(0.15) ? passes : chance(0.05) ? (['the half-minute look', () => host.etas.tick()] as const) : pick(acts)!
    // Half of them land inside the flush, after its first batch has told its rows.
    if (run !== passes[1] && chance(0.5)) f.midway = run
    else run()
    return `${name}${f.midway ? ' midway' : ''}`
  }
  return { f, host, act }
}

/** One host's life, and after each thing that happens every open batch marked at once, as a length learned or a move of the merge queue marks them: what was told, and what is held after it. */
async function life(seed: number, alone: boolean, acts: number) {
  clock.now = T0
  spent.ms = 0
  const { f, host, act } = world(seed, alone)
  const out: { did: string; said: unknown[]; state: unknown }[] = []
  for (let i = 0; i < acts; i++) {
    const did = act()
    await settled()
    host.etas.waitsChanged()
    await settled()
    f.midway?.()
    f.midway = null
    await settled()
    out.push({ did, said: host.said.splice(0), state: host.state() })
  }
  host.close()
  return out
}

/** An empty host with a cap of 16, and a thread put on it. */
const bare = (): Fleet => ({ metas: new Map(), stored: new Map(), live: new Set(), cap: 16, closed: false, steps: new Map(), each: new Map(), landed: new Map(), held: new Map(), gate: [], resets: null, deploy: 'installed', far: [], branch: 'ahead', cost: 0, midway: null })
const put = (f: Fleet, id: string, over: Partial<SessionMeta>): void => void f.metas.set(id, { id, parentId: null, title: id, status: 'running', threadType: 'implementation', model: 'claude-opus-5-5', provider: 'claude', archived: false, createdAt: T0, ...over } as unknown as SessionMeta)

/** A thread at work on one task of its own minutes. */
const works = (host: Host, id: string, minutes: number): void => {
  const events = [{ type: 'user-text', text: 'x' }, { type: 'status', status: 'running' }, { type: 'tool-call', callId: 'a', name: 'TaskCreate', input: { subject: `Build it (${minutes}m)` } }, { type: 'tool-result', callId: 'a', output: 'Task #1 created' }, { type: 'tool-call', callId: 'b', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } }]
  for (const [i, event] of events.entries()) host.row({ sessionId: id, seq: i + 1, ts: clock.now, event: event as unknown as AgentEvent })
}
const says = (host: Host, id: string, seq: number, event: Record<string, unknown>): void => host.row({ sessionId: id, seq, ts: clock.now, event: event as unknown as AgentEvent })

describe('the batches of one flush', () => {
  it('are told, and leave behind, what working each thread out anew for every batch gives', async () => {
    // The last holds a thread at rest behind a subagent, asked for by two batches of a flush (`behindAgents`).
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 80]) {
      const alone = await life(seed, true, 20)
      const shared = await life(seed, false, 20)
      for (const [i, was] of alone.entries()) {
        if (JSON.stringify(shared[i]) !== JSON.stringify(was)) expect(shared[i], `seed ${seed}: ${alone.slice(0, i + 1).map((o) => o.did).join(', ')}`).toEqual(was)
      }
    }
  }, 60_000)

  const midways: [string, (h: Host, f: Fleet) => void, boolean][] = [
    ['its minutes', (h: Host) => says(h, 't0', 6, { type: 'tool-call', callId: 'n', name: 'TaskUpdate', input: { taskId: '1', subject: 'Build it (900m)' } }), false],
    ['its landing', (h: Host) => h.etas.landed('t0'), false],
    // Its job is closed by then, so nothing is learned from this one: only the turn it is noted in moves (`noteLanding`).
    ['a second landing of its', (h: Host) => h.etas.landed('t0'), true],
    ['its place in the archive', (h: Host, f: Fleet) => { f.metas.set('t0', { ...f.metas.get('t0')!, archived: true }); h.change(f.metas.get('t0')!) }, false]
  ]
  it.each(midways)('follow a thread that holds the slot when %s move between two of them', (_, moves, later) => {
    const [alone, shared] = [true, false].map((each) => {
      clock.now = T0
      const f = { ...bare(), cap: 1, live: new Set(['t0']) }
      const host = engine(f, each)
      for (const m of ['m0', 'm1']) put(f, m, { isMaster: true, status: 'watching', threadType: 'chat' })
      put(f, 't0', { masterId: 'm0' })
      put(f, 't1', { masterId: 'm1', status: 'queued' })
      host.row({ sessionId: 't1', seq: 1, ts: T0, event: { type: 'user-text', text: 'x' } as AgentEvent })
      works(host, 't0', 30)
      clock.now += MIN
      if (later) {
        // Sent on into a second turn, where a landing asked for in the first goes through.
        for (const [i, event] of [{ type: 'turn-complete' }, { type: 'status', status: 'idle' }, { type: 'user-text', text: 'x' }, { type: 'status', status: 'running' }].entries()) says(host, 't0', 6 + i, event)
        host.etas.landed('t0', T0)
      }
      host.etas.board('m0')
      const before = structuredClone(host.etas.board('m1').threads.get('t1'))
      const inner = host.etas as unknown as { dirty: Set<string>; flushLooks(): void }
      inner.dirty = new Set(['m0', 'm1'])
      f.midway = () => moves(host, f)
      inner.flushLooks()
      expect(f.midway).toBeNull()
      const after = structuredClone(host.etas.board('m1').threads.get('t1'))
      host.close()
      return { before, after }
    })
    expect(alone.after).not.toEqual(alone.before)
    expect(shared).toEqual(alone)
  })

  // One queued to go on, or stopped at a limit, starts when a slot frees, by the times the threads that hold one were last shown (`limitOf`).
  // Here the first batch asks for it before it has timed the holder anew, and the second after. One queued is placed by the
  // scheduler's line in what waits for it, so its own answer shows in the finish its status row carries (`finishAt`).
  it.each<[string, Partial<SessionMeta>]>([
    ['queued to go on', { status: 'queued' }],
    ['stopped at a limit', { status: 'error', failure: { kind: 'rate_limited', limit: { window: 'session', resetsAt: T0 } } } as unknown as Partial<SessionMeta>]
  ])('ask again for a thread that waits for a slot, %s', (_, over) => {
    const [alone, shared] = [true, false].map((each) => {
      clock.now = T0
      const f = { ...bare(), cap: 1, live: new Set(['holder']) }
      const host = engine(f, each)
      for (const m of ['m0', 'm1', 'm2']) put(f, m, { isMaster: true, status: 'watching', threadType: 'chat' })
      put(f, 'first', { masterId: 'm0', status: 'queued', after: 'waits' })
      put(f, 'holder', { masterId: 'm0' })
      put(f, 'waits', { masterId: 'm1' })
      put(f, 'second', { masterId: 'm2', status: 'queued', after: 'waits' })
      for (const id of ['first', 'second']) says(host, id, 1, { type: 'user-text', text: 'x' })
      works(host, 'holder', 30)
      works(host, 'waits', 120)
      clock.now += MIN
      says(host, 'waits', 6, { type: 'status', status: over.status })
      put(f, 'waits', { masterId: 'm1', ...over })
      host.etas.board('m0')
      const before = structuredClone(host.etas.board('m2').threads.get('second'))
      says(host, 'holder', 6, { type: 'tool-call', callId: 'n', name: 'TaskUpdate', input: { taskId: '1', subject: 'Build it (900m)' } })
      const inner = host.etas as unknown as { dirty: Set<string>; flushLooks(): void }
      inner.dirty = new Set(['m0', 'm2'])
      host.said.length = 0
      inner.flushLooks()
      const said = host.said.splice(0)
      const finish = host.etas.finishAt('waits')
      const after = structuredClone(host.etas.board('m2').threads.get('second'))
      host.close()
      return { before, after, said, finish }
    })
    expect(alone.before).toBeTruthy()
    expect(alone.finish).toBeTruthy()
    expect(alone.after).not.toEqual(alone.before)
    expect(shared).toEqual(alone)
  })

  // A forecast past its time gives its batch none (bound.ts). What a batch worked out before it ran out stands for the
  // next, so fewer run out than did, and what the others say is what they say with all the time they need.
  it.each([20, 45, 90])('run out of time in no batch that did not before, and answer alike in the rest: %i ms a thread', (cost) => {
    const answers = (alone: boolean, each: number) => {
      clock.now = T0
      spent.ms = 0
      const f = { ...bare(), cap: 24, deploy: null }
      const host = engine(f, alone)
      const ids = Array.from({ length: 6 }, (_, i) => `m${i}`)
      for (const m of ids) put(f, m, { isMaster: true, status: 'watching', threadType: 'chat' })
      for (let i = 0; i < 30; i++) {
        put(f, `t${i}`, { masterId: `m${i % 6}`, ...(i < 24 ? {} : { status: 'queued' }) } as Partial<SessionMeta>)
        if (i < 24) f.live.add(`t${i}`)
        host.row({ sessionId: `t${i}`, seq: 1, ts: clock.now, event: { type: 'user-text', text: 'x'.repeat(300 + 40 * i) } as AgentEvent })
        if (i < 24) host.row({ sessionId: `t${i}`, seq: 2, ts: clock.now, event: { type: 'status', status: 'running' } as AgentEvent })
      }
      clock.now += 5 * MIN
      f.cost = each
      const inner = host.etas as unknown as { dirty: Set<string>; flushLooks(): void; looks: Map<string, { look: { times: Map<string, unknown> }; batch: unknown }> }
      inner.dirty = new Set(ids)
      inner.flushLooks()
      // A batch that ran out keeps no look.
      const out = ids.map((m) => structuredClone({ times: inner.looks.get(m)?.look.times ?? new Map<string, unknown>(), batch: inner.looks.get(m)?.batch }))
      host.close()
      return out
    }
    const [alone, shared, whole] = [answers(true, cost), answers(false, cost), answers(true, 0)]
    const blank = (a: { times: Map<string, unknown> }): boolean => [...a.times.values()].every((eta) => !eta)
    expect(whole.filter(blank)).toEqual([])
    expect(shared.filter(blank).length).toBeLessThanOrEqual(alone.filter(blank).length)
    for (const [i, was] of alone.entries()) {
      if (!blank(was)) expect(shared[i]).toEqual(was)
      if (!blank(shared[i])) expect(shared[i]).toEqual(whole[i])
    }
    expect([alone, shared].map((a) => a.filter(blank).length)).toEqual({ 20: [0, 0], 45: [6, 0], 90: [6, 0] }[cost])
  })

  // A look that ran out of time says nothing of a batch that is looked at again: what it showed stands till then.
  it.each([90, 110, 130])('go out with no blank for one that is looked at once more: %i ms a thread', (cost) => {
    const f = { ...bare(), cap: 12, deploy: null }
    const host = engine(f, false)
    const ids = ['m0', 'm1', 'm2']
    for (const [i, m] of ids.entries()) {
      put(f, m, { isMaster: true, status: 'watching', threadType: 'chat' })
      // Each waits for a slot, so each batch asks for every thread that holds one.
      put(f, `q${i}`, { masterId: m, status: 'queued' })
      says(host, `q${i}`, 1, { type: 'user-text', text: 'x' })
    }
    for (let i = 0; i < 12; i++) {
      put(f, `t${i}`, { masterId: `m${i % 3}` })
      f.live.add(`t${i}`)
      works(host, `t${i}`, 30 + i)
    }
    for (const m of ids) expect(host.etas.batchEta(m).finish).toBeTruthy()
    clock.now += MIN
    for (let i = 0; i < 12; i++) says(host, `t${i}`, 6, { type: 'tool-call', callId: 'n', name: 'TaskUpdate', input: { taskId: '1', subject: `Build it (${90 + i}m)` } })
    // Every board has a row waiting, which leaves as the first batch is told (boardDigest.ts `flush`).
    const sent: string[] = []
    const say = (m: string, what: string): void => void sent.push(`${m} ${what}${host.etas.batchEta(m).finish ? '' : ' BLANK'}`)
    let first = true
    host.etas.onThreads((_, together) => {
      if (!together || !first) return
      first = false
      for (const m of ids.slice(1)) host.etas.withForecast(m, () => say(m, 'rows'))
    })
    host.etas.onBatch((m) => say(m, 'head'))
    f.cost = cost
    const inner = host.etas as unknown as { dirty: Set<string>; flushLooks(): void }
    inner.dirty = new Set(ids)
    inner.flushLooks()
    host.close()
    expect(sent.filter((x) => x.endsWith('BLANK'))).toEqual([])
    expect([...sent].sort()).toEqual(['m0 head', 'm1 head', 'm1 rows', 'm2 head', 'm2 rows'])
  })

  it('leave a batch under one that ran out of time the finish it showed', () => {
    const f = { ...bare(), deploy: null }
    const host = engine(f, false)
    put(f, 'm0', { isMaster: true, status: 'watching', threadType: 'chat' })
    put(f, 'm1', { isMaster: true, status: 'watching', threadType: 'chat', masterId: 'm0' })
    for (let i = 0; i < 8; i++) {
      put(f, `t${i}`, { masterId: 'm1' })
      f.live.add(`t${i}`)
      works(host, `t${i}`, 30 + i)
    }
    for (const m of ['m1', 'm0']) host.etas.batchEta(m)
    const shown = structuredClone(host.etas.finishShown('m1'))
    expect(shown).toBeTruthy()
    clock.now += MIN
    // A second times one of them: the time of the batch above is out before this one's finish is found.
    f.cost = 1_200
    const inner = host.etas as unknown as { dirty: Set<string>; flushLooks(): void }
    inner.dirty = new Set(['m0'])
    inner.flushLooks()
    const [above, under] = ['m0', 'm1'].map((m) => structuredClone(host.etas.finishShown(m)))
    host.close()
    expect(under).toEqual(shown)
    expect(above?.at).toBe(shown!.at)
  })

  it('work each thread out once, however many batches are looked at', () => {
    const counts = [1, 8].map((batches) => {
      clock.now = T0
      const f = bare()
      const host = engine(f, false)
      for (let b = 0; b < batches; b++) {
        put(f, `m${b}`, { isMaster: true, status: 'watching', threadType: 'chat' })
        f.steps.set(`m${b}`, [step('ship', 'release')])
      }
      for (let i = 0; i < 24; i++) {
        const id = `t${i}`
        put(f, id, { masterId: `m${i % batches}`, ...(i < 16 ? {} : { status: 'queued' }) } as Partial<SessionMeta>)
        if (i < 16) f.live.add(id)
        host.row({ sessionId: id, seq: 1, ts: clock.now, event: { type: 'user-text', text: 'x'.repeat(900) } as AgentEvent })
        if (i < 16) host.row({ sessionId: id, seq: 2, ts: clock.now, event: { type: 'status', status: 'running' } as AgentEvent })
      }
      clock.now += 5 * MIN
      const inner = host.etas as unknown as { dirty: Set<string>; flushLooks(): void; timeNow(m: SessionMeta): unknown; lengthNow(m: SessionMeta, t: unknown): unknown }
      const times = vi.spyOn(inner, 'timeNow')
      const lengths = vi.spyOn(inner, 'lengthNow')
      const prepared = vi.spyOn(host.db, 'prepare')
      const flush = (): number[] => {
        for (let b = 0; b < batches; b++) inner.dirty.add(`m${b}`)
        for (const s of [times, lengths, prepared]) s.mockClear()
        inner.flushLooks()
        return [times.mock.calls.length, lengths.mock.calls.length]
      }
      flush()
      const again = flush()
      // No statement is compiled for a thread, only the two each batch's own look makes.
      expect(prepared.mock.calls.length).toBeLessThanOrEqual(2 * batches)
      // Nothing is kept past the flush: the next works them all out again.
      clock.now += MIN
      expect(flush()).toEqual(again)
      host.close()
      return again
    })
    expect(counts).toEqual([[16, 8], [16, 8]])
  })
})
