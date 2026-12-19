import { describe, expect, it } from 'vitest'
import type { ThreadEta } from '@shared/contract-eta'
import { earliest, hold, moved, settle, WEAK_RANGE_MAX, spreadOf, threadEta, whyMoved, type Glance, type Shown } from './estimate'
import type { TrackStep } from './track'
import { JOB_RANGE_Z, RANGE_UP_Z, type WorkLeft } from './work'

const MIN = 60_000
const NOW = Date.UTC(2026, 11, 7, 21, 0)

const work = (leftMin: number, more: Partial<WorkLeft> = {}): WorkLeft => ({
  left: leftMin * MIN,
  raw: leftMin * MIN,
  low: leftMin * MIN * 0.6,
  high: leftMin * MIN * 1.8,
  steps: [
    { index: 1, until: leftMin * MIN * 0.4 },
    { index: 2, until: leftMin * MIN * 0.95 }
  ],
  from: 'history',
  samples: 40,
  features: [],
  ...more
})
const steps: TrackStep[] = [
  { name: 'Read', kind: 'read', status: 'completed' },
  { name: 'Building the estimator', kind: 'build', status: 'in_progress', est: { minutes: 25, worked: 0, at: 0 } },
  { name: 'Land', kind: 'land', status: 'pending' }
]

describe('a thread time', () => {
  it('is now plus the work left for a working thread, with each step left in order', () => {
    const eta = threadEta({ now: NOW, status: 'running', work: work(60), steps })!
    expect(eta.at).toBe(NOW + 60 * MIN)
    expect(eta.low).toBeLessThan(eta.at)
    expect(eta.high).toBeGreaterThan(eta.at)
    expect(eta.step).toEqual({ name: 'Building the estimator', at: NOW + 24 * MIN })
    expect(eta.steps).toEqual([
      { name: 'Building the estimator', status: 'in_progress', at: NOW + 24 * MIN, minutes: 25 },
      { name: 'Land', status: 'pending', at: NOW + 57 * MIN }
    ])
    expect(eta.basis).toEqual({ from: 'history', samples: 40 })
  })

  it('widens the far end for a review with no round limit, past any wait, and says by how much', () => {
    const plain = threadEta({ now: NOW, status: 'running', work: work(60), steps })!
    const open = threadEta({ now: NOW, status: 'running', work: work(60, { allowance: 80 * MIN }), steps })!
    expect(open.basis).toEqual({ from: 'history', samples: 40, noLimit: 80 * MIN })
    expect(open.high - plain.high).toBe(80 * MIN)
    expect([open.at, open.low]).toEqual([plain.at, plain.low])
    // The gate's floor does not take it up: four runs ahead push the far end out, and the allowance still goes on top.
    const gate = { gate: { ahead: 20, each: 8 * MIN } }
    const queued = threadEta({ now: NOW, status: 'watching', work: work(5), steps, waits: gate })!
    expect(threadEta({ now: NOW, status: 'watching', work: work(5, { allowance: 80 * MIN }), steps, waits: gate })!.high - queued.high).toBe(80 * MIN)
    // Read back as a spread, the allowance comes off: it is not doubt about the time.
    expect(spreadOf(open, NOW)).toEqual(spreadOf(plain, NOW))
  })

  it('has nothing to say with no work estimate, or for a thread that only rests', () => {
    expect(threadEta({ now: NOW, status: 'running', work: null, steps })).toBeNull()
    for (const status of ['idle', 'done', 'paused', 'error', 'waiting', 'stopped']) expect(threadEta({ now: NOW, status, work: work(60), steps })).toBeNull()
  })

  it('counts the gate queue: the runs ahead and its own cannot be beaten', () => {
    const eta = threadEta({ now: NOW, status: 'watching', work: work(5), steps, waits: { gate: { ahead: 3, each: 8 * MIN } } })!
    expect(eta.at).toBe(NOW + 32 * MIN)
    expect(eta.basis.waits).toEqual([{ kind: 'gate-queue', ms: 24 * MIN, ahead: 3 }])
    // Work longer than the queue stands as it was.
    expect(threadEta({ now: NOW, status: 'watching', work: work(90), steps, waits: { gate: { ahead: 3, each: 8 * MIN } } })!.at).toBe(NOW + 90 * MIN)
  })

  it('keeps what is left of its own check once the check has begun', () => {
    const at = (running: number): number => threadEta({ now: NOW, status: 'watching', work: work(1), steps, waits: { gate: { ahead: 0, each: 8 * MIN, running } } })!.at
    expect(at(0)).toBe(NOW + 8 * MIN)
    expect(at(3 * MIN)).toBe(NOW + 5 * MIN)
    // A check that has outrun its usual length still has a little left.
    expect(at(20 * MIN)).toBe(NOW + 2 * MIN)
    expect(threadEta({ now: NOW, status: 'watching', work: work(1), steps, waits: { gate: { ahead: 0, each: 8 * MIN, running: 0 } } })!.basis.waits).toBeUndefined()
  })

  it('starts a thread stopped on a limit at the reset, and says nothing when the reset is not known', () => {
    const eta = threadEta({ now: NOW, status: 'idle', work: work(30), steps, waits: { limit: { until: NOW + 120 * MIN } } })!
    expect(eta.at).toBe(NOW + 150 * MIN)
    expect(eta.basis.waits).toEqual([{ kind: 'limit', ms: 120 * MIN, until: NOW + 120 * MIN }])
    expect(threadEta({ now: NOW, status: 'idle', work: work(30), steps, waits: { limit: { until: null } } })).toBeNull()
    // A reset already past: it resumes now.
    expect(threadEta({ now: NOW, status: 'error', work: work(30), steps, waits: { limit: { until: NOW - 5 * MIN } } })!.at).toBe(NOW + 30 * MIN)
  })

  it('starts a queued thread when its sibling or slot frees, and says when', () => {
    const eta = threadEta({ now: NOW, status: 'queued', work: work(45, { steps: [] }), steps: [], waits: { start: { at: NOW + 40 * MIN, wait: { kind: 'sibling', ms: 40 * MIN } } } })!
    expect(eta.startAt).toBe(NOW + 40 * MIN)
    expect(eta.at).toBe(NOW + 85 * MIN)
    expect(eta.basis.waits).toEqual([{ kind: 'sibling', ms: 40 * MIN }])
    expect(threadEta({ now: NOW, status: 'queued', work: work(45), steps: [] })).toBeNull()
  })

  it('is no sooner than a subagent the thread has out, and says so only where the time is that one', () => {
    const agents = { count: 2, until: NOW + 90 * MIN, low: NOW + 70 * MIN, high: NOW + 150 * MIN }
    const eta = threadEta({ now: NOW, status: 'running', work: work(60), steps, waits: { agents } })!
    expect(eta.at).toBe(NOW + 90 * MIN)
    expect(eta.high).toBe(NOW + 150 * MIN)
    // No sooner than the near end of the subagent's own range: the thread's own near end was 36 minutes.
    expect(eta.low).toBe(NOW + 70 * MIN)
    expect(eta.basis.agents).toEqual({ count: 2, until: NOW + 90 * MIN })
    // No step ends after the result, and none is moved by the wait.
    expect(eta.steps!.map((s) => s.at)).toEqual([NOW + 24 * MIN, NOW + 57 * MIN])
    // A subagent due before its own work ends is no part of its time.
    const sooner = threadEta({ now: NOW, status: 'running', work: work(60), steps, waits: { agents: { ...agents, until: NOW + 20 * MIN } } })!
    expect(sooner.at).toBe(NOW + 60 * MIN)
    expect(sooner.basis.agents).toBeUndefined()
    // One whose time has passed says nothing.
    expect(threadEta({ now: NOW, status: 'running', work: work(60), steps, waits: { agents: { ...agents, until: NOW - MIN } } })!.at).toBe(NOW + 60 * MIN)
  })

  it('starts what is left of a run at rest behind a subagent when that one is due', () => {
    const agents = { count: 1, until: NOW + 30 * MIN, low: NOW + 20 * MIN, high: NOW + 50 * MIN }
    const eta = threadEta({ now: NOW, status: 'idle', work: work(10), steps, waits: { agents } })!
    expect(eta.at).toBe(NOW + 40 * MIN)
    expect(eta.basis.agents).toEqual({ count: 1, until: NOW + 30 * MIN })
    // At rest with no subagent out it has no time, as before.
    expect(threadEta({ now: NOW, status: 'idle', work: work(10), steps })).toBeNull()
    expect(earliest({ now: NOW, status: 'idle', waits: { agents } })).toBe(NOW + 30 * MIN)
    expect(earliest({ now: NOW, status: 'running', waits: { agents, gate: { ahead: 1, each: 10 * MIN } } })).toBe(NOW + 30 * MIN)
    expect(earliest({ now: NOW, status: 'running', waits: { agents: { ...agents, until: NOW + 5 * MIN }, gate: { ahead: 1, each: 10 * MIN } } })).toBe(NOW + 20 * MIN)
  })

  it('never puts a time in the past, nor a step after the result', () => {
    const eta = threadEta({ now: NOW, status: 'running', work: work(0.1), steps })!
    expect(eta.at).toBeGreaterThan(NOW)
    for (const s of eta.steps!) expect(s.at!).toBeLessThanOrEqual(eta.at)
  })

  it('reads a spread back off a time and its range', () => {
    const s = spreadOf({ at: NOW + 60 * MIN, high: NOW + 180 * MIN }, NOW)
    expect(s.median).toBe(60 * MIN)
    expect(s.sd).toBeCloseTo(Math.log(3) / RANGE_UP_Z, 2)
  })

  it("reads a build job's spread off its 90th point", () => {
    const s = spreadOf({ at: NOW + 60 * MIN, high: NOW + 180 * MIN, job: { now: 'build' } }, NOW)
    expect(s.sd).toBeCloseTo(Math.log(3) / JOB_RANGE_Z, 2)
  })
})

describe('what is shown', () => {
  const eta = (atMin: number, asOf = NOW): ThreadEta => ({ at: NOW + atMin * MIN, low: NOW + atMin * MIN * 0.7, high: NOW + atMin * MIN * 1.6, asOf, basis: { from: 'history', samples: 3 } })

  it('holds a time while the new one is within two minutes or a tenth of what is left', () => {
    expect(hold(NOW + 60 * MIN, NOW + 64 * MIN, NOW)).toBe(NOW + 60 * MIN)
    expect(hold(NOW + 60 * MIN, NOW + 70 * MIN, NOW)).toBe(NOW + 70 * MIN)
    expect(hold(NOW + 10 * MIN, NOW + 11 * MIN, NOW)).toBe(NOW + 10 * MIN)
    expect(hold(NOW + 10 * MIN, NOW + 13 * MIN, NOW)).toBe(NOW + 13 * MIN)
    expect(hold(undefined, NOW + 13 * MIN, NOW)).toBe(NOW + 13 * MIN)
  })

  it('shows a weak job range only while it is at most 90 minutes wide, on a fresh time and on a held one', () => {
    const job = { now: 'build' as const, by: 'own' as const, round: 0, rounds: 0, weak: true, ends: { landing: NOW + 60 * MIN } }
    const narrow = { ...eta(60), low: NOW + 40 * MIN, high: NOW + 80 * MIN, job }
    const wide = { ...eta(60), low: NOW + 30 * MIN, high: NOW + 210 * MIN, job }
    expect(settle(undefined, narrow, 1, NOW)!.eta.job?.weak).toBe(true)
    expect(settle(undefined, wide, 1, NOW)!.eta.job?.weak).toBe(false)
    expect(settle(undefined, { ...narrow, high: narrow.low + WEAK_RANGE_MAX }, 1, NOW)!.eta.job?.weak).toBe(true)
    expect(settle(undefined, { ...narrow, high: narrow.low + WEAK_RANGE_MAX + MIN }, 1, NOW)!.eta.job?.weak).toBe(false)
    // A held time keeps the range it was shown with, and the rule reads that range.
    const first = settle(undefined, wide, 1, NOW)!
    expect(settle(first, { ...narrow, at: NOW + 61 * MIN }, 1, NOW)!.eta.job?.weak).toBe(false)
    // A forecast the host stands behind shows its time however narrow its range.
    expect(settle(undefined, { ...narrow, job: { ...job, weak: false } }, 1, NOW)!.eta.job?.weak).toBe(false)
  })

  it('keeps a held time range unless what the answer rests on changed: the start table giving way to the running answer', () => {
    const first = settle(undefined, eta(60), 1, NOW)!
    const next = { ...eta(61), low: NOW + 5 * MIN, high: NOW + 600 * MIN }
    // A minute off: the time holds, and with it the range it was shown with.
    const held = settle(first, next, 1, NOW)!.eta
    expect([held.at, held.low, held.high]).toEqual([first.eta.at, first.eta.low, first.eta.high])
    // The same hold with a range of another reading: the time stands, the range is the new one's.
    const fresh = settle(first, next, 1, NOW, { freshRange: true })!.eta
    expect([fresh.at, fresh.low, fresh.high]).toEqual([first.eta.at, NOW + 5 * MIN, NOW + 600 * MIN])
  })

  it('never holds a time before the earliest the known waits allow, nor shows quiet work sooner than it did', () => {
    const first = settle(undefined, eta(60), 1, NOW)!
    // Within a tenth, so held; but the merge queue cannot answer before the 65th minute: the fresh time is shown.
    expect(settle(first, eta(65), 1, NOW, { floor: NOW + 65 * MIN })!.eta.at).toBe(NOW + 65 * MIN)
    expect(settle(first, eta(65), 1, NOW, { floor: NOW + 58 * MIN })!.eta.at).toBe(NOW + 60 * MIN)
    // Quiet work: a sooner estimate is not taken, a later one is.
    expect(settle(first, eta(30), 1, NOW, { noSooner: true })!.eta.at).toBe(NOW + 60 * MIN)
    expect(settle(first, eta(90), 1, NOW, { noSooner: true })!.eta.at).toBe(NOW + 90 * MIN)
    expect(settle(first, eta(30), 1, NOW)!.eta.at).toBe(NOW + 30 * MIN)
    // A time held elsewhere (a batch's schedule) is shown as it is given.
    expect(settle(first, eta(62), 1, NOW, { fixed: true })!.eta.at).toBe(NOW + 62 * MIN)
  })

  it('knows the earliest a result can come by its waits: the queue ahead and its own run, a limit, a start', () => {
    expect(earliest({ now: NOW, status: 'running', waits: { gate: { ahead: 4, each: 13 * MIN } } })).toBe(NOW + 65 * MIN)
    expect(earliest({ now: NOW, status: 'running', waits: { gate: { ahead: 0, each: 10 * MIN, running: 4 * MIN } } })).toBe(NOW + 6 * MIN)
    expect(earliest({ now: NOW, status: 'running', waits: {} })).toBe(0)
    expect(earliest({ now: NOW, status: 'idle', waits: { limit: { until: NOW + 90 * MIN } } })).toBe(NOW + 90 * MIN)
    expect(earliest({ now: NOW, status: 'idle', waits: { limit: { until: null } } })).toBe(0)
  })

  it('shows the first estimate as it is, and promises it', () => {
    expect(settle(undefined, eta(60), 1, NOW)).toEqual({ eta: eta(60), run: 1, promise: NOW + 60 * MIN, promisedAt: NOW })
    expect(settle(undefined, null, 1, NOW)).toBeNull()
  })

  it('keeps the time shown over a small change and moves it over a large one', () => {
    const first = settle(undefined, eta(60), 1, NOW)!
    const later = NOW + 5 * MIN
    const small = settle(first, { ...eta(62), asOf: later }, 1, later)!
    expect(small.eta.at).toBe(NOW + 60 * MIN)
    expect(small.eta.asOf).toBe(NOW)
    const big = settle(first, { ...eta(95), asOf: later }, 1, later)!
    expect(big.eta.at).toBe(NOW + 95 * MIN)
    expect(big.promise).toBe(NOW + 95 * MIN)
    expect(big.eta.slip).toBeUndefined()
  })

  it('says late once the promised time has passed: how much later than that promise the new time is, never a time in the past', () => {
    const first = settle(undefined, eta(30), 1, NOW)!
    const t1 = NOW + 50 * MIN
    const late = settle(first, { ...eta(62), asOf: t1 }, 1, t1)!
    // Promised 30 minutes out, now due 62 out: 32 minutes later than planned. Not the 20 the promise is overdue by.
    expect(late.eta.slip).toBe(32 * MIN)
    expect(late.eta.at).toBe(NOW + 62 * MIN)
    expect(late.eta.at).toBeGreaterThan(t1)
    expect(late.promise).toBe(NOW + 30 * MIN)
    // The second time passes too: the slip is still counted from the first promise.
    const t2 = NOW + 80 * MIN
    const later = settle(late, { ...eta(95), asOf: t2 }, 1, t2)!
    expect(later.eta.slip).toBe(65 * MIN)
    expect(later.eta.at).toBe(NOW + 95 * MIN)
  })

  it('goes late on a thread that slips a little at each look: the time shown creeps, the promise does not', () => {
    let shown = settle(undefined, eta(30), 1, NOW)!
    // Every half minute the step in progress is re-read a little further out, as one that runs on is.
    let wentLate = 0
    for (let t = NOW + 30_000; t <= NOW + 45 * MIN; t += 30_000) {
      const fresh = Math.max(NOW + 30 * MIN, t + 4 * MIN)
      shown = settle(shown, { ...eta(0), at: fresh, low: fresh, high: fresh, asOf: t }, 1, t)!
      expect(shown.eta.at).toBeGreaterThan(t)
      if (shown.eta.slip && !wentLate) wentLate = t
    }
    expect(wentLate).toBeGreaterThanOrEqual(NOW + 30 * MIN)
    expect(wentLate).toBeLessThanOrEqual(NOW + 31 * MIN)
    expect(shown.promise).toBe(NOW + 30 * MIN)
    expect(shown.eta.slip).toBe(shown.eta.at - shown.promise)
    expect(shown.eta.slip).toBeGreaterThanOrEqual(17 * MIN)
  })

  it('says the slip the reader sees (the design council, round 7): an 8:45 promise and a 10:00 finish at 9:00 is 1 hr 15 min, not 15', () => {
    const first = settle(undefined, eta(45), 1, NOW)!
    const at9 = NOW + 60 * MIN
    const late = settle(first, { ...eta(120), asOf: at9 }, 1, at9)!
    expect(late.eta.at).toBe(NOW + 120 * MIN)
    expect(late.eta.slip).toBe(75 * MIN)
  })

  it('counts a slip from the plan as last told: a move told before the time passed is the plan from then (Sol, the read of round 7)', () => {
    // 9:00: due 9:15. At 9:05 it moves to 9:30, a move worth a line in the timeline ("Now about 9:30 AM").
    const first = settle(undefined, eta(15), 1, NOW)!
    const told = settle(first, { ...eta(30), asOf: NOW + 5 * MIN }, 1, NOW + 5 * MIN)!
    expect(told.promise).toBe(NOW + 30 * MIN)
    expect(told.eta.slip).toBeUndefined()
    // 9:31: now due 10:00. Thirty minutes later than the 9:30 he was last told, the time the board showed
    // until it passed; not forty-five from a 9:15 the timeline already took back.
    const late = settle(told, { ...eta(60), asOf: NOW + 31 * MIN }, 1, NOW + 31 * MIN)!
    expect(late.eta.slip).toBe(30 * MIN)
    // Once the plan has passed it stands: a further move is counted from it still.
    const later = settle(late, { ...eta(90), asOf: NOW + 50 * MIN }, 1, NOW + 50 * MIN)!
    expect(later.eta.slip).toBe(60 * MIN)
    expect(later.promise).toBe(NOW + 30 * MIN)
  })

  it('keeps task times in order (the design council, round 7): two due 9:15 and 9:16 that both move to 9:17 never read 9:17 then 9:16', () => {
    const steps = (a: number, b: number) => [
      { name: 'Write the rule', status: 'in_progress' as const, at: NOW + a * MIN },
      { name: 'Tests', status: 'pending' as const, at: NOW + b * MIN }
    ]
    const first = settle(undefined, { ...eta(30), steps: steps(15, 16) }, 1, NOW)!
    // A fresh pass puts both at 9:17: the first moves by two minutes, the second by one, which a hold would keep.
    const next = settle(first, { ...eta(30), steps: steps(17, 17) }, 1, NOW)!
    const times = (next.eta as unknown as { steps: { at: number }[] }).steps.map((s) => s.at)
    expect(times).toEqual([NOW + 17 * MIN, NOW + 17 * MIN])
    // And through any run of moves, the list reads in order and none ends after the thread's own time.
    let shown = first
    for (const [a, b, at] of [[14, 20, 30], [19, 20, 30], [22, 23, 24], [10, 11, 12], [13, 13, 13]] as const) {
      shown = settle(shown, { ...eta(at), steps: steps(a, b) }, 1, NOW)!
      const said = (shown.eta as unknown as { steps: { at: number }[] }).steps.map((s) => s.at)
      expect(said[1]).toBeGreaterThanOrEqual(said[0])
      expect(said[1]).toBeLessThanOrEqual(shown.eta.at)
    }
  })

  it('holds a time in its last minute too', () => {
    expect(hold(NOW + 60_000, NOW + 90_000, NOW + 30_000)).toBe(NOW + 60_000)
    expect(hold(NOW + 60_000, NOW + 90_000, NOW + 61_000)).toBe(NOW + 90_000)
  })

  it('moves the far end at once when a round limit is lifted or set, while the time is held', () => {
    const first = settle(undefined, eta(60), 1, NOW)!
    const lifted: ThreadEta = { ...eta(61), high: eta(61).high + 80 * MIN, basis: { from: 'history', samples: 3, noLimit: 80 * MIN } }
    const shown = settle(first, lifted, 1, NOW + MIN)!
    expect(shown.eta.at).toBe(NOW + 60 * MIN)
    expect(shown.eta.high).toBe(lifted.high)
    expect(shown.eta.basis.noLimit).toBe(80 * MIN)
    expect(shown.promise).toBe(first.promise)
    // Set again: the far end comes back in.
    const capped = settle(shown, eta(61), 1, NOW + 2 * MIN)!
    expect(capped.eta.high).toBe(eta(61).high)
    expect(capped.eta.basis.noLimit).toBeUndefined()
  })

  it('starts clean at a new run', () => {
    const first = settle(undefined, eta(30), 1, NOW)!
    const t1 = NOW + 50 * MIN
    const fresh = settle(first, { ...eta(70), asOf: t1 }, 2, t1)!
    expect(fresh.eta.slip).toBeUndefined()
    expect(fresh.promise).toBe(NOW + 70 * MIN)
    expect(settle(first, null, 1, t1)).toBeNull()
  })

  it('holds each step time the same way', () => {
    const withSteps = (a: number, b: number): ThreadEta => ({ ...eta(b), steps: [{ name: 'Build', status: 'in_progress', at: NOW + a * MIN }, { name: 'Land', status: 'pending', at: NOW + b * MIN }] })
    const first = settle(undefined, withSteps(30, 60), 1, NOW) as Shown<ThreadEta>
    const next = settle(first, withSteps(31, 61), 1, NOW + MIN)!
    expect(next.eta.steps!.map((s) => s.at)).toEqual([NOW + 30 * MIN, NOW + 60 * MIN])
    expect(next.eta.step).toEqual({ name: 'Build', at: NOW + 30 * MIN })
    // A step not seen before never ends after the result that is held.
    const grown: ThreadEta = { ...eta(61), steps: [{ name: 'Build', status: 'in_progress', at: NOW + 31 * MIN }, { name: 'Docs', status: 'pending', at: NOW + 61 * MIN }] }
    expect(settle(first, grown, 1, NOW + MIN)!.eta.steps!.map((s) => s.at)).toEqual([NOW + 30 * MIN, NOW + 60 * MIN])
  })
})

describe('a move worth a line', () => {
  it('is a quarter of what was left when it was last told, and ten minutes at least', () => {
    const told = { at: NOW + 60 * MIN, asOf: NOW }
    expect(moved(undefined, { at: NOW + 200 * MIN })).toBe(false)
    expect(moved(told, { at: NOW + 70 * MIN })).toBe(false)
    expect(moved(told, { at: NOW + 76 * MIN })).toBe(true)
    expect(moved(told, { at: NOW + 40 * MIN })).toBe(true)
    // Six minutes on a twenty-minute wait is over a quarter, and still under ten minutes.
    expect(moved({ at: NOW + 20 * MIN, asOf: NOW }, { at: NOW + 26 * MIN })).toBe(false)
    // Four hours out, a twenty-minute move is noise.
    expect(moved({ at: NOW + 240 * MIN, asOf: NOW }, { at: NOW + 260 * MIN })).toBe(false)
  })

  it('is going late, once', () => {
    const told = { at: NOW + 60 * MIN, asOf: NOW }
    expect(moved(told, { at: NOW + 62 * MIN, slip: 12 * MIN })).toBe(true)
    expect(moved({ ...told, late: true }, { at: NOW + 62 * MIN, slip: 14 * MIN })).toBe(false)
  })

  it('names its cause from what changed', () => {
    const g = (over: Partial<Glance> = {}): Glance => ({ limited: false, redGates: 0, redOpen: false, reviewRound: 0, steps: 6, estimatedAt: 0, gateAhead: 0, late: false, step: 'Build', ...over })
    expect(whyMoved(g(), g({ limited: true }), true)).toEqual({ why: 'limit' })
    expect(whyMoved(g(), g({ redGates: 1, redOpen: true }), true)).toEqual({ why: 'gate-failed' })
    expect(whyMoved(g({ reviewRound: 1 }), g({ reviewRound: 2 }), true)).toEqual({ why: 'review-round' })
    expect(whyMoved(g(), g({ estimatedAt: 5 }), false)).toEqual({ why: 'estimate' })
    expect(whyMoved(g(), g({ steps: 9 }), true)).toEqual({ why: 'more-work' })
    expect(whyMoved(g(), g({ steps: 4 }), false)).toEqual({ why: 'less-work' })
    expect(whyMoved(g(), g({ gateAhead: 4 }), true)).toEqual({ why: 'queue' })
    expect(whyMoved(g(), g({ late: true }), true)).toEqual({ why: 'late' })
    expect(whyMoved(g(), g(), true)).toEqual({ why: 'step-late', text: 'Build' })
    expect(whyMoved(g(), g({ step: 'Land' }), false)).toEqual({ why: 'step-early', text: 'Build' })
    expect(whyMoved(undefined, g(), true)).toEqual({ why: 'other' })
  })
})

describe('review and landing after the list', () => {
  const tail = { review: { until: 40 * MIN, rounds: 2, on: false }, land: { from: 40 * MIN, until: 60 * MIN, on: false } }
  /** The work left with the list's two steps ending a fifth and a half of the way in: ahead of the review, as `tailOf` leaves them. */
  const tailed = (leftMin: number, more: Partial<WorkLeft> = {}): WorkLeft =>
    work(leftMin, { steps: [{ index: 1, until: leftMin * MIN * 0.2 }, { index: 2, until: leftMin * MIN * 0.5 }], tail, ...more })

  it('lists the review inside the time and the landing with it', () => {
    const eta = threadEta({ now: NOW, status: 'running', work: tailed(60), steps })!
    expect(eta.at).toBe(NOW + 60 * MIN)
    expect(eta.after).toEqual([
      { kind: 'review', status: 'pending', at: NOW + 40 * MIN, rounds: 2 },
      { kind: 'landing', status: 'pending', at: NOW + 60 * MIN }
    ])
    // A thread in its review says so; one with neither part says nothing.
    expect(threadEta({ now: NOW, status: 'running', work: tailed(60, { tail: { review: { ...tail.review, on: true } } }), steps })!.after).toEqual([{ kind: 'review', status: 'in_progress', at: NOW + 40 * MIN, rounds: 2 }])
    expect(threadEta({ now: NOW, status: 'running', work: work(60), steps })).not.toHaveProperty('after')
    // A review said to end ahead of a task the list still shows ends with that task: it follows the list.
    const late = threadEta({ now: NOW, status: 'running', work: work(60, { tail }), steps })!
    expect(late.steps![1].at).toBe(NOW + 57 * MIN)
    expect(late.after![0].at).toBe(NOW + 57 * MIN)
  })

  it('adds the line at the merge queue for a landing still to come, on top of the work, and names it as a wait', () => {
    const eta = threadEta({ now: NOW, status: 'running', work: tailed(60), steps, waits: { line: { ms: 25 * MIN, ahead: 4 } } })!
    expect(eta.at).toBe(NOW + 85 * MIN)
    expect(eta.basis.waits).toEqual([{ kind: 'gate-queue', ms: 25 * MIN, ahead: 4 }])
    // The review ends where it did; the landing ends with the result, the line in it. The far end moves, the near end stays.
    expect(eta.after).toEqual([
      { kind: 'review', status: 'pending', at: NOW + 40 * MIN, rounds: 2 },
      { kind: 'landing', status: 'pending', at: NOW + 85 * MIN }
    ])
    const plain = threadEta({ now: NOW, status: 'running', work: tailed(60), steps })!
    expect(eta.high - plain.high).toBe(25 * MIN)
    expect(eta.low).toBe(plain.low)
    // Under a minute it is no wait; once its own landing is on the queue the queue's floor counts it, never both.
    expect(threadEta({ now: NOW, status: 'running', work: work(60), steps, waits: { line: { ms: 30_000, ahead: 1 } } })!.at).toBe(NOW + 60 * MIN)
    const own = threadEta({ now: NOW, status: 'running', work: work(5), steps, waits: { gate: { ahead: 2, each: 10 * MIN }, line: { ms: 25 * MIN, ahead: 4 } } })!
    expect(own.at).toBe(NOW + 30 * MIN)
    // A thread stopped on a limit is not in the line.
    expect(threadEta({ now: NOW, status: 'idle', work: work(60), steps, waits: { limit: { until: NOW + 10 * MIN }, line: { ms: 25 * MIN, ahead: 4 } } })!.at).toBe(NOW + 70 * MIN)
  })

  it('holds the review step as it holds a task, and keeps the landing on the result', () => {
    const first = settle(undefined, threadEta({ now: NOW, status: 'running', work: tailed(60), steps }), 1, NOW)!
    // A minute on, the fresh answer is a minute off: the time and the review hold.
    const next = threadEta({ now: NOW + MIN, status: 'running', work: tailed(60, { tail: { review: { ...tail.review, until: 41 * MIN }, land: tail.land } }), steps })
    const held = settle(first, next, 1, NOW + MIN)!
    expect(held.eta.at).toBe(NOW + 60 * MIN)
    expect((held.eta as ThreadEta).after).toEqual([
      { kind: 'review', status: 'pending', at: NOW + 40 * MIN, rounds: 2 },
      { kind: 'landing', status: 'pending', at: NOW + 60 * MIN }
    ])
    // The time moves by enough to show: the landing goes with it, and the review never ends past it.
    const far = settle(held, threadEta({ now: NOW + 2 * MIN, status: 'running', work: tailed(20, { tail: { review: { ...tail.review, until: 15 * MIN }, land: { ...tail.land, until: 20 * MIN } } }), steps }), 1, NOW + 2 * MIN)!
    expect(far.eta.at).toBe(NOW + 22 * MIN)
    expect((far.eta as ThreadEta).after).toEqual([
      { kind: 'review', status: 'pending', at: NOW + 17 * MIN, rounds: 2 },
      { kind: 'landing', status: 'pending', at: NOW + 22 * MIN }
    ])
  })

  it('never says the review ends before the last task shown does, whatever was held', () => {
    // Build and review were due +20 and +40; the fresh answer puts them at +42 and +43. The build's time moves
    // (it is off by more than a hold allows); the review's held +40 would stand ahead of the task it follows.
    const two: TrackStep[] = [{ name: 'Building', kind: 'build', status: 'in_progress' }]
    const was = settle(undefined, threadEta({ now: NOW, status: 'running', work: work(60, { steps: [{ index: 0, until: 20 * MIN }], tail: { review: { until: 40 * MIN, rounds: 1, on: false } } }), steps: two }), 1, NOW)!
    const next = threadEta({ now: NOW, status: 'running', work: work(60, { steps: [{ index: 0, until: 42 * MIN }], tail: { review: { until: 43 * MIN, rounds: 1, on: false } } }), steps: two })
    const held = settle(was, next, 1, NOW)!.eta as ThreadEta
    expect(held.steps![0].at).toBe(NOW + 42 * MIN)
    expect(held.after![0].at!).toBeGreaterThanOrEqual(held.steps![0].at!)
    expect(held.after![0].at!).toBeLessThanOrEqual(held.at)
  })
})
