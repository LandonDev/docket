import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BatchStep } from '@shared/contract-batch'
import type { BatchEta, ThreadEta } from '@shared/contract-eta'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { Etas, type FarState } from './host'

/**
 * The estimator against what is owed (docs/agents/etas.md "The oracle"; the
 * design council's round 8). invariants.test.ts holds one forecast to
 * itself: the head is the latest row, a list reads in order. A forecast
 * that leaves work out passes every one of those rules. This test keeps its
 * own account of the work, as the batch engine and the other hosts have it,
 * and sets the forecast the host published against that account:
 *
 *   - a two-level batch: a sub-master whose own batch has threads still out;
 *   - a batch that lands all at once, with branches held for the end;
 *   - a thread on another host whose host knows more than this host's
 *     record of it (sent back to work, or finished, since the record);
 *   - threads that landed and may be in a later turn (the checks after a
 *     landing are owed again), where the turn is known and where it is not.
 *
 * The rules are the ruling's: a finish may rest only on work the forecast
 * can see whole. For every piece of work the world says is owed, the
 * published finish is no earlier than that work's own time, or there is no
 * finish; a merge or a check that is owed is a row before the finish, or
 * there is no finish; nothing that waits for a thread starts before it.
 */

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 7, 15, 0)

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A thread as the world knows it: whether its work is finished, which turn it is in and which it landed in. */
interface Truth {
  id: string
  title: string
  /** 'm' for the batch's own, 's' for one under the sub-master */
  under: 'm' | 's'
  lands: boolean
  finished: boolean
  turn: number
  landedTurn: number | null
}

/** A thread on another host: what its host has (the truth), and what this host recorded of it. */
interface Far {
  id: string
  title: string
  record: string
  status: string
  due: number | null
  turn: number
  landedTurn: number | null
  landedAt: number
  lands: boolean
}

/** As a host says a time: to the minute. */
const minute = (at: number): number => Math.round(at / MIN) * MIN

const step = (id: string, kind: string, status: BatchStep['status']): BatchStep => ({ id, name: id, kind: kind as BatchStep['kind'], status, detail: '', at: null, log: [] })

function world(seed: number) {
  const rand = rng(seed)
  const chance = (p: number): boolean => rand() < p
  const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1))
  const pick = <T>(xs: readonly T[]): T | undefined => xs[Math.floor(rand() * xs.length)]
  const clock = { now: T0 }
  const metas = new Map<string, SessionMeta>()
  const truths = new Map<string, Truth>()
  const stored = new Map<string, EventRow[]>()
  const seqs = new Map<string, number>()
  const rowListeners: ((row: EventRow) => void)[] = []
  const metaListeners: ((meta: SessionMeta) => void)[] = []
  /** How the batch lands: as its threads finish, with a check after each landing, or all at once at the end. */
  const allAtOnce = chance(0.4)
  const checks = !allAtOnce && chance(0.7)
  const endStep = chance(0.6)
  /** Whether the other host says where its threads stand and which turn they landed in (an older build says neither). */
  const farSays = chance(0.75)
  const held = new Set<string>()
  let passRan = false
  const landedAt = new Map<string, number>()
  const far: Far[] = []
  /** What the other host last answered: the times and states this host has to go on. */
  let heard: { times: Record<string, ThreadEta>; states: Record<string, FarState> } = { times: {}, states: {} }
  let calls = 0
  /** Whether the other host has answered at all: before it has, nothing is known of its threads but the record. */
  let answeredOnce = false

  const done = (t: Truth): boolean => t.finished
  const under = (who: 'm' | 's'): Truth[] => [...truths.values()].filter((t) => t.under === who && !metas.get(t.id)?.archived)
  const subOpen = (): boolean => metas.has('s') && under('s').some((t) => !done(t))
  /** The world's own word on the merge: a batch that lands all at once owes one while a branch is held, or a
   *  thread that works toward one is still out, here or (by what its own host last said, not this host's record)
   *  on another host. The engine's count, which the host is given, is the branches held and no more. */
  const mergeOwed = (): boolean => allAtOnce && (held.size > 0 || under('m').some((t) => t.lands && !done(t) && t.id !== 's') || far.some((f) => f.lands && (heard.states[f.id]?.status === 'running' || (heard.times[f.id]?.at ?? 0) > clock.now)))

  const etas = new Etas({
    db: new DatabaseSync(':memory:'),
    meta: (id) => metas.get(id) ?? null,
    children: (masterId) => [...metas.values()].filter((m) => m.masterId === masterId && !m.parentId),
    readRows: async (id) => stored.get(id) ?? [],
    onEvent: (l) => {
      rowListeners.push(l)
      return () => undefined
    },
    onMeta: (l) => {
      metaListeners.push(l)
      return () => undefined
    },
    // As the engine reads "it has its result": finished, and for a sub-master its own batch too.
    done: (meta) => (truths.get(meta.id)?.finished ?? false) && !(meta.id === 's' && subOpen()),
    subOpen: (meta) => meta.id === 's' && subOpen(),
    openMasters: () => ['m', ...(subOpen() ? ['s'] : [])],
    batchOpen: (id) => id === 'm' || (id === 's' && subOpen()),
    steps: (masterId) =>
      masterId === 'm' ? [...(allAtOnce ? [step('land', 'land', passRan ? 'passed' : held.size ? 'running' : 'pending')] : []), ...(checks ? [step('phone', 'shell', 'passed')] : []), ...(endStep ? [step('tests', 'gate', 'pending')] : [])] : [],
    eachLanding: (masterId) => (masterId === 'm' && checks ? ['phone'] : []),
    landingLeft: () => [],
    lands: (masterId, t) => (masterId === 'm' && checks && truths.get(t.id)?.lands ? (landedAt.get(t.id) ?? 0) : null),
    mergeOwed: (masterId) => (masterId === 'm' && allAtOnce ? held.size : null),
    farKnown: (masterId) => (masterId === 'm' ? far.map((f) => ({ id: f.id, title: f.title, status: f.record, lander: f.lands, landed: checks && f.lands ? f.landedAt : null })) : []),
    farTimes: async () => {
      const times: Record<string, ThreadEta> = {}
      const states: Record<string, FarState> = {}
      for (const f of far) {
        if (f.status === 'running' && f.due !== null) times[f.id] = { at: f.due, low: f.due - 5 * MIN, high: f.due + 20 * MIN, asOf: clock.now, basis: { from: 'history', samples: 5 } }
        if (farSays) states[f.id] = { status: f.status, turn: f.turn, ...(f.landedTurn !== null ? { landed: f.landedTurn } : {}) }
      }
      heard = { times, states }
      answeredOnce = true
      return { times, answered: ['mac'], ...(farSays ? { states } : {}) }
    },
    fact: () => undefined,
    whisper: () => undefined,
    zone: () => 'America/Chicago',
    now: () => clock.now
  })
  etas.attach()

  const meta = (id: string, over: Partial<SessionMeta>): void => void metas.set(id, { id, parentId: null, title: id, status: 'idle', threadType: 'implementation', model: 'claude-opus-5-5', provider: 'claude', archived: false, createdAt: clock.now + calls++, ...over } as unknown as SessionMeta)
  const set = (id: string, over: Partial<SessionMeta>): void => {
    const m = { ...metas.get(id)!, ...over } as SessionMeta
    metas.set(id, m)
    for (const l of metaListeners) l(m)
  }
  const row = (sessionId: string, event: Record<string, unknown>): void => {
    const seq = (seqs.get(sessionId) ?? 0) + 1
    seqs.set(sessionId, seq)
    const r = { sessionId, seq, ts: clock.now, event: event as AgentEvent }
    stored.set(sessionId, [...(stored.get(sessionId) ?? []), r])
    for (const l of rowListeners) l(r)
  }
  /** A turn begins: a message, and one task it says how long it will take. */
  const begin = (id: string): void => {
    const t = truths.get(id)!
    t.finished = false
    t.turn++
    row(id, { type: 'user-text', text: 'x'.repeat(int(300, 3_000)) })
    row(id, { type: 'status', status: 'running' })
    row(id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskCreate', input: { subject: `Slice ${t.turn} (${int(3, 180)}m)` } })
    row(id, { type: 'tool-result', callId: `c${calls - 1}`, output: `Task #${t.turn} created` })
    row(id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input: { taskId: String(t.turn), status: 'in_progress' } })
    set(id, { status: 'running' })
  }
  /** Its turn ends with its work done. */
  const end = (id: string): void => {
    const t = truths.get(id)!
    row(id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input: { taskId: String(t.turn), status: 'completed' } })
    row(id, { type: 'turn-complete' })
    row(id, { type: 'status', status: 'idle' })
    t.finished = true
    set(id, { status: 'idle' })
  }
  const join = (who: 'm' | 's', lands: boolean): void => {
    const id = `${who === 'm' ? 't' : 'u'}${truths.size}`
    meta(id, { masterId: who, title: `Thread ${id}`, threadType: lands ? 'implementation' : 'chat' })
    truths.set(id, { id, title: `Thread ${id}`, under: who, lands, finished: false, turn: 0, landedTurn: null })
    // New work under the batch opens its end again, as the engine does.
    if (who === 'm') passRan = false
    begin(id)
  }

  meta('m', { isMaster: true, threadType: 'chat', status: 'watching', title: 'Batch' })
  join('m', true)
  // The seeded shapes: each world starts in one or more of them.
  if (chance(0.6)) {
    meta('s', { masterId: 'm', isMaster: true, title: 'The phone half', threadType: 'implementation' })
    truths.set('s', { id: 's', title: 'The phone half', under: 'm', lands: false, finished: false, turn: 0, landedTurn: null })
    begin('s')
    join('s', true)
  }
  if (chance(0.6)) {
    const due = minute(clock.now + int(5, 120) * MIN)
    far.push({ id: 'mac:f0', title: 'Remote proof', record: chance(0.5) ? 'idle' : 'running', status: 'running', due, turn: 0, landedTurn: null, landedAt: 0, lands: true })
  }

  const working = (who: 'm' | 's'): Truth[] => under(who).filter((t) => !done(t) && metas.get(t.id)?.status === 'running' && t.id !== 's')
  const events: [number, string, () => void][] = [
    [10, 'the clock moves', () => void (clock.now += pick([20_000, MIN, 4 * MIN, 15 * MIN, 50 * MIN])!)],
    [
      6,
      "a thread's turn ends with its work done",
      () => {
        const t = pick([...working('m'), ...working('s')])
        if (!t) return
        // What its merge_branch did: held for the end, or landed (the turn is noted as it lands, as index.ts does).
        if (t.under === 'm' && t.lands && allAtOnce) held.add(t.id)
        if (t.under === 'm' && t.lands && checks && chance(0.85)) {
          t.landedTurn = t.turn
          landedAt.set(t.id, clock.now)
          // A landing from before turns were noted is kept by the engine alone.
          if (chance(0.85)) etas.landed(t.id)
          else t.landedTurn = -1
          etas.waitsChanged('m')
        }
        end(t.id)
      }
    ],
    [
      5,
      'a thread at rest is sent back to work',
      () => {
        const t = pick([...under('m'), ...under('s')].filter((x) => done(x) && x.id !== 's'))
        if (!t) return
        passRan = false
        begin(t.id)
      }
    ],
    [
      3,
      'a thread asks him, or is answered',
      () => {
        const t = pick([...under('m'), ...under('s')].filter((x) => !done(x) && x.id !== 's'))
        if (!t) return
        const to = metas.get(t.id)!.status === 'running' ? 'waiting' : 'running'
        row(t.id, { type: 'status', status: to })
        set(t.id, { status: to })
      }
    ],
    [3, 'a thread joins', () => void (truths.size < 9 && join(metas.has('s') && chance(0.5) ? 's' : 'm', chance(0.8)))],
    [
      3,
      "the sub-master's own turn ends, or it is sent a message",
      () => {
        if (!metas.has('s')) return
        if (truths.get('s')!.finished) begin('s')
        else end('s')
      }
    ],
    [
      6,
      'the other host does something its record here does not show yet',
      () => {
        const f = pick(far)
        if (!f) return
        const what = int(0, 3)
        if (what === 0 || f.status !== 'running') {
          // Sent back to work on its own host.
          f.status = 'running'
          f.turn++
          f.due = minute(clock.now + int(5, 150) * MIN)
        } else if (what === 1) {
          // It lands (its host notes the turn, where it does), then finishes.
          f.landedTurn = farSays ? f.turn : null
          f.landedAt = clock.now
          f.status = 'idle'
          f.due = null
        } else if (what === 2) {
          f.status = 'idle'
          f.due = null
        } else f.due = minute(clock.now + int(5, 150) * MIN)
      }
    ],
    [
      4,
      "this host's record of the other host's thread catches up",
      () => {
        const f = pick(far)
        if (!f || f.record === f.status) return
        f.record = f.status
        etas.waitsChanged('m')
      }
    ],
    [
      3,
      'the master states its plan',
      () => {
        const names = [...under('m').map((t) => t.title), ...far.map((f) => f.title)]
        const after = pick(names)
        etas.planThreads(metas.get('m')!, { threads: chance(0.25) ? [] : [{ title: 'Release notes', minutes: pick([5, 30, 120])!, type: 'chat', ...(after && chance(0.8) ? { after: [after] } : {}) }] })
      }
    ],
    [
      2,
      'every thread has its result and the held branches are merged',
      () => {
        if (!allAtOnce || !held.size || under('m').some((t) => !done(t)) || far.some((f) => f.status === 'running')) return
        held.clear()
        passRan = true
        etas.waitsChanged('m')
      }
    ]
  ]
  const total = events.reduce((sum, [weight]) => sum + weight, 0)
  const play = (): string => {
    let at = rand() * total
    for (const [weight, name, run] of events) {
      if ((at -= weight) < 0) {
        run()
        return name
      }
    }
    return ''
  }
  return { etas, clock, metas, truths, far, play, under, done, subOpen, mergeOwed, checks, farSays, heard: () => heard, answered: () => answeredOnce }
}

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1_100)
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

const mins = (at: number, now: number): string => `${Math.round((at - now) / MIN)} min`

/** The published forecast of `m` against the world's account of what is owed. Returns the first rule broken, in words. */
function owed(w: ReturnType<typeof world>, batch: BatchEta, rows: Map<string, ThreadEta | null>): string | null {
  const now = w.clock.now
  const finish = batch.finish?.at
  /** A thread's own time, as its own row says it (its own board's, for one under the sub-master). */
  const own = (id: string): number | undefined => {
    const meta = w.metas.get(id)
    return (meta && w.etas.eta(meta)?.at) ?? undefined
  }

  // 1. The batch's own threads still out: the finish is no earlier than each one's time, and there is none while one has none.
  for (const t of w.under('m')) {
    if (w.done(t) || t.id === 's') continue
    const at = rows.get(t.id)?.at
    if (finish !== undefined && at === undefined) return `a finish stands while ${t.title}, still out, has no time`
    if (finish !== undefined && finish < at!) return `the finish is ${mins(finish, now)} out and ${t.title} is due ${mins(at!, now)} out`
  }

  // 2. The sub-master's batch is required work: its row and the finish above are no earlier than any thread under it.
  if (w.subOpen()) {
    const row = rows.get('s')?.at
    for (const t of w.under('s')) {
      if (w.done(t)) continue
      const at = own(t.id)
      if (at === undefined) {
        if (row !== undefined) return `the sub-master has a time while ${t.title}, under it and still out, has none`
        if (finish !== undefined) return `a finish stands while ${t.title}, under the sub-master and still out, has no time`
        continue
      }
      if (row !== undefined && row < at) return `the sub-master's row is ${mins(row, now)} out and ${t.title} under it is due ${mins(at, now)} out`
      if (finish !== undefined && finish < at) return `the finish is ${mins(finish, now)} out and ${t.title}, under the sub-master, is due ${mins(at, now)} out`
    }
  }

  // 3. A thread on another host, by what its own host last said: at work with a time, the finish is no earlier; at
  //    work with none, or said to be at work while this host's record says otherwise and its host gives no state,
  //    there is no finish.
  const heard = w.heard()
  // Before its host has said anything, a thread on another host is known by this host's record alone: no finish rests on that.
  if (w.far.length && !w.answered() && finish !== undefined) return `a finish stands before the other host has answered for ${w.far[0].title}`
  for (const f of w.far) {
    const said = heard.times[f.id]
    const state = heard.states[f.id]
    if (said && said.at > now) {
      if (finish !== undefined && finish < said.at) return `the finish is ${mins(finish, now)} out and ${f.title}, on another host, is due ${mins(said.at, now)} out`
      // Nothing that waits for it starts before it.
      for (const c of batch.coming) if (c.kind === 'planned' && c.after?.includes(f.title) && c.startAt !== undefined && c.startAt < said.at - MIN) return `${c.title} starts ${mins(c.startAt, now)} out and ${f.title}, which it waits for on another host, is due ${mins(said.at, now)} out`
    } else if (state?.status === 'running' && finish !== undefined) return `a finish stands while ${f.title}, at work on another host, has no time`
  }

  // 4. A batch that lands all at once still owes its merge: it is a row before the end, or there is no finish.
  if (w.mergeOwed() && finish !== undefined) {
    const merge = batch.coming.find((c) => c.stepKind === 'land')
    if (!merge?.eta) return 'a finish stands with a merge owed and no row for it'
    if (finish < merge.eta.at) return `the finish is ${mins(finish, now)} out, before the merge is done (${mins(merge.eta.at, now)} out)`
    for (const t of w.under('m')) {
      const at = w.done(t) ? undefined : rows.get(t.id)?.at
      if (at !== undefined && merge.startAt! < at) return `the merge starts ${mins(merge.startAt!, now)} out, before ${t.title} is done (${mins(at, now)} out)`
    }
    for (const c of batch.coming) if (c.kind === 'step' && c !== merge && !c.landing && c.startAt !== undefined && c.startAt < merge.eta.at) return `${c.title} starts ${mins(c.startAt, now)} out, before the merge is done (${mins(merge.eta.at, now)} out)`
  }

  // 5. The checks after a landing: a thread still out whose landing is to come owes a run. Where the world says
  //    it owes one, the finish is later than its merge and the run is a row, or there is no finish.
  if (w.checks) {
    const owes: { title: string; at: number | undefined }[] = []
    for (const t of w.under('m')) if (t.lands && !w.done(t) && t.id !== 's' && (t.landedTurn === null || t.turn > t.landedTurn)) owes.push({ title: t.title, at: rows.get(t.id)?.at })
    for (const f of w.far) {
      const said = heard.times[f.id]
      // By what its host last said: at work, and never landed or in a later turn than its landing.
      if (f.lands && said && said.at > now && (f.landedAt === 0 || f.landedTurn === null || f.turn > f.landedTurn)) owes.push({ title: f.title, at: said.at })
    }
    if (owes.length && finish !== undefined) {
      const run = batch.coming.filter((c) => c.landing && c.eta)
      if (!run.length) return `a finish stands while ${owes[0].title} owes the checks after its landing, and no row says so`
      for (const o of owes) {
        if (o.at === undefined) continue
        if (finish <= o.at) return `the finish is ${mins(finish, now)} out, no later than the landing of ${o.title} (${mins(o.at, now)} out) whose checks are owed`
      }
    }
  }
  return null
}

describe('the estimator against what is owed', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('never publishes a finish that leaves owed work out: a sub-master batch, a held merge, another host ahead of its record, a second landing', async () => {
    const faults: string[] = []
    vi.useFakeTimers()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (let seed = Number(process.env.ETA_SEED ?? process.env.ETA_FROM ?? 1); seed <= Number(process.env.ETA_SEED ?? process.env.ETA_TO ?? 120) && faults.length < 5; seed++) {
      const w = world(seed)
      let published: BatchEta | undefined
      w.etas.onBatch((masterId, eta) => void (masterId === 'm' && (published = eta)))
      for (let step = 0; step < 60; step++) {
        const event = w.play()
        // A board read in the same breath, before the host has looked or the other host has been asked again: what
        // the host knows is what it last heard, and the rules hold for that too (no answer, no finish).
        const early = (w.etas.batch('m'), w.etas.board('m'))
        let fault: string | null = owed(w, early.batch, early.threads)
        if (fault) fault = `${fault} (read before the host's next look)`
        // The host's own half-minute look, which reads the other host, and the answer to it.
        w.etas.tick()
        await flush()
        const read = (w.etas.batch('m'), w.etas.board('m'))
        const sansAsOf = (key: string, value: unknown): unknown => (key === 'asOf' ? undefined : value)
        // What was published is what the rules are held to: a read that says more than the board was told is itself a fault.
        if (!fault && published && JSON.stringify(published, sansAsOf) !== JSON.stringify(read.batch, sansAsOf)) fault = 'the board was told one forecast and a read gives another'
        fault ??= owed(w, published ?? read.batch, read.threads)
        const internal = warned.mock.calls.find((call) => String(call[0]).startsWith('[eta]'))
        if (!fault && internal) fault = `the host threw: ${String(internal[0])}`
        if (fault) {
          if (process.env.ETA_DEBUG) console.log('ORACLE', JSON.stringify({ now: w.clock.now, batch: read.batch, rows: [...read.threads], truths: [...w.truths.values()], far: w.far, heard: w.heard(), metas: [...w.metas.values()].map((m) => [m.id, m.masterId, m.status]) }))
          faults.push(`seed ${seed}, event ${step} (${event}): ${fault}`)
          break
        }
      }
      w.etas.dispose()
      warned.mockClear()
    }
    expect(faults).toEqual([])
  }, 600_000)
})
