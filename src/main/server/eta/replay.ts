import { familyOf } from './kinds'
import type { Model } from './model'
import { foldReviewer, foldTrack, isWorking, newTrack, workedAt, type Track, type TrackFact } from './track'
import { calibKey, calibrate, fitBlend, ratioKey, runKey, stepKey, workLeft, type Blend, type BlendRow, type WorkFacts } from './work'

/**
 * The measure (docs/agents/etas.md "How far off it is"): finished threads
 * are played again in the order they ran, and at a quarter, half and three
 * quarters of each one's working time the estimator is asked what is left,
 * knowing only what it had learned from the threads before. The answer is
 * set against what was truly left. Then the thread's own samples are
 * learned and the next thread is played: what the host does live.
 *
 * It measures the work left (worked time): the waits a live estimate adds
 * are read off the host, not guessed, and history holds no estimates of a
 * thread's own, so this is the floor a thread that names no minutes gets.
 */

/** One finished thread as scripts/eta-history.ts reads it. */
export interface Trace {
  model: string
  type: string | null
  createdAt: number
  /** each reviewer spawned under it: when, and how long it ran */
  reviews: [number, number][]
  events: [number, { type: string; [k: string]: unknown }][]
}

export const REPLAY_POINTS = [0.25, 0.5, 0.75] as const
/** The points the blend is fitted on: spread over a run, as the moments someone looks are. */
export const FIT_POINTS = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95] as const
/** A run shorter than this is not scored: nobody waits on a time for it. */
export const REPLAY_MIN_MS = 5 * 60_000

export interface ReplayShot {
  point: number
  /** ms the run worked in all, what was truly left at the point, and what the estimator said */
  total: number
  truth: number
  said: number
  low: number
  high: number
  listed: boolean
  features: number[]
  /** the run's messages asked for a review */
  asks: boolean
}

/** What the model takes from a thread's facts: the samples the live host records as they happen (host.ts). */
export function learn(model: Model, fact: TrackFact, ctx: { type: string; family: string }): void {
  if (fact.fact === 'step') {
    model.add(stepKey(fact.kind, ctx.family), Math.max(fact.took, 5_000))
    if (fact.est && fact.estTook !== undefined) model.add(ratioKey(fact.kind, ctx.family), Math.max(fact.estTook, 5_000) / fact.est)
  } else if (fact.fact === 'run') {
    if (!fact.clean || fact.took < 20_000) return
    const who = { type: ctx.type, family: ctx.family, brief: fact.brief }
    model.add(runKey(who, 0), fact.took)
    if (fact.tasks > 0) model.add(runKey(who, fact.tasks), fact.took)
  } else if (fact.fact === 'round') {
    model.add('review-round', Math.max(fact.took, 30_000))
  } else if (fact.ok) model.add('landing', Math.max(fact.took, 1_000))
}

export const factsOf = (t: Track, ctx: { type: string; family: string }, now: number): WorkFacts => ({
  type: ctx.type,
  family: ctx.family,
  worked: workedAt(t, now),
  steps: t.steps,
  brief: t.run?.brief ?? 0,
  steers: t.run?.steers ?? 0,
  landing: !!t.landing,
  ...(t.run?.noLimit ? { noLimit: true } : {}),
  ...(t.review?.cap ? { review: { round: t.review.round, cap: t.review.cap, since: Math.max(workedAt(t, now) - t.review.worked, 0) } } : {})
})

/**
 * Play one thread against the model as it stands: the estimator's answer
 * at each of `points` of each of its runs that came to a clean end (every
 * step done: a run given up with steps open has no result to be right
 * about). Nothing is learned here: `teach` puts the thread's samples, and
 * what its answers at REPLAY_POINTS missed by, into the model, and is
 * called once the thread has ended (`replay`), since nothing of a thread
 * is known before then.
 */
export function scoreThread(
  trace: Trace,
  model: Model,
  blend: Blend | null,
  points: readonly number[] = REPLAY_POINTS
): { shots: ReplayShot[]; endedAt: number; teach: () => void } {
  const ctx = { type: trace.type ?? 'chat', family: familyOf(trace.model) }
  // First pass: where each run ended and how long it worked.
  const ends: { startedAt: number; took: number; clean: boolean }[] = []
  const facts: TrackFact[] = []
  {
    const t = newTrack()
    const revs = [...trace.reviews]
    for (const [ts, e] of trace.events) {
      while (revs.length && revs[0][0] <= ts) foldReviewer(t, revs.shift()![0])
      for (const f of foldTrack(t, e, ts)) {
        facts.push(f)
        // A run is done at its last end: one that came to rest with steps open and was taken up again ends later.
        if (f.fact !== 'run') continue
        const last = ends[ends.length - 1]
        if (last && last.startedAt === f.startedAt) Object.assign(last, { took: f.took, clean: f.clean })
        else ends.push({ startedAt: f.startedAt, took: f.took, clean: f.clean })
      }
    }
  }
  const shots: ReplayShot[] = []
  const t = newTrack()
  const revs = [...trace.reviews]
  const scored = ends.filter((r) => r.clean && r.took >= REPLAY_MIN_MS)
  const pending = new Map<number, number[]>(scored.map((r) => [r.startedAt, points.map((p) => p * r.took)]))
  const totals = new Map(scored.map((r) => [r.startedAt, r.took]))
  const judged: { key: string; raw: number; left: number; worked: number; more?: number; truth: number }[] = []
  for (const [ts, e] of trace.events) {
    while (revs.length && revs[0][0] <= ts) foldReviewer(t, revs.shift()![0])
    const targets = t.run ? pending.get(t.run.startedAt) : undefined
    // The worked clock passes a point between two rows: the estimator is asked at that instant, on what it had then.
    while (targets?.length && isWorking(t.status) && t.at && t.worked + (ts - t.at) >= targets[0]) {
      const target = targets.shift()!
      const now = t.at + (target - t.worked)
      const total = totals.get(t.run!.startedAt)!
      const f = factsOf(t, ctx, now)
      const est = workLeft(f, model, blend)
      if (!est) continue
      const truth = total - target
      shots.push({ point: target / total, total, truth, said: est.left, low: est.low, high: est.high, listed: f.steps.length > 0, features: est.features, asks: !!t.run?.asks })
      if (REPLAY_POINTS.some((p) => Math.abs(p - target / total) < 1e-6)) judged.push({ key: calibKey(f), raw: est.raw, left: est.left, worked: f.worked, ...(est.more ? { more: est.more } : {}), truth })
    }
    foldTrack(t, e, ts)
  }
  return {
    shots,
    endedAt: trace.events.length ? trace.events[trace.events.length - 1][0] : trace.createdAt,
    teach: () => {
      // Each mark of each run counts alike.
      for (const j of judged) calibrate((key, value) => model.add(key, value), j.key, j, j.truth)
      for (const f of facts) learn(model, f, ctx)
    }
  }
}

export const rowOf = (shot: ReplayShot): BlendRow => ({ listed: shot.listed, features: shot.features, truth: shot.truth })

/** How much a run counts for when runs are counted by their length, as he meets them at a look at a random moment: its length, eight hours at most. Only the measures below use it: nothing is fitted by it. */
const byLength = (total: number): number => Math.min(total, 8 * 3_600_000)

export interface ReplayRow {
  point: number
  runs: number
  /** the middle miss as a share of the run's whole working time, and in minutes */
  medianShare: number
  medianMinutes: number
  /** the share of answers within a quarter of the run's length of the truth */
  within25: number
  /** the share of truths inside the range the answer gave */
  inRange: number
  /** the middle of said/truth: under 1 says too early */
  bias: number
  /** the same share and middle with each run counted by its length, as he meets them */
  inRangeByLength: number
  biasByLength: number
  /** the range's middle width: its far end over its near end, and the minutes between them */
  widthFactor: number
  widthMinutes: number
}

/** The three marks of every run taken together, each counted by its run's length: what a look at a random moment meets, as far as three marks tell it. */
export interface MomentRow {
  looks: number
  medianShare: number
  medianMinutes: number
  /** the middle factor the answer is off by, either way: 2 is double or half */
  factor: number
  inRange: number
  bias: number
}

/** The middle of values that each count for a weight. */
function weighedMiddle(pairs: readonly [number, number][]): number {
  const s = [...pairs].sort((a, b) => a[0] - b[0])
  const total = s.reduce((sum, p) => sum + p[1], 0)
  let run = 0
  for (const [value, weight] of s) {
    run += weight
    if (run >= total / 2) return value
  }
  return NaN
}

export function momentOf(shots: readonly ReplayShot[]): MomentRow {
  const w = (s: ReplayShot): number => byLength(s.total)
  const all = shots.reduce((sum, s) => sum + w(s), 0)
  return {
    looks: shots.length,
    medianShare: weighedMiddle(shots.map((s) => [Math.abs(s.said - s.truth) / s.total, w(s)])),
    medianMinutes: weighedMiddle(shots.map((s) => [Math.abs(s.said - s.truth), w(s)])) / 60_000,
    factor: Math.exp(weighedMiddle(shots.map((s) => [Math.abs(Math.log(Math.max(s.said, 30_000) / Math.max(s.truth, 30_000))), w(s)]))),
    inRange: shots.filter((s) => s.truth >= s.low && s.truth <= s.high).reduce((sum, s) => sum + w(s), 0) / Math.max(all, 1e-9),
    bias: weighedMiddle(shots.map((s) => [s.said / Math.max(s.truth, 1), w(s)]))
  }
}

const middle = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN
}

export function summarize(shots: readonly ReplayShot[], points: readonly number[] = REPLAY_POINTS): ReplayRow[] {
  return points.map((point) => {
    const at = shots.filter((s) => Math.abs(s.point - point) < 1e-6)
    const miss = at.map((s) => Math.abs(s.said - s.truth))
    return {
      point,
      runs: at.length,
      medianShare: middle(at.map((s, i) => miss[i] / s.total)),
      medianMinutes: middle(miss) / 60_000,
      within25: at.filter((s, i) => miss[i] <= 0.25 * s.total).length / Math.max(at.length, 1),
      inRange: at.filter((s) => s.truth >= s.low && s.truth <= s.high).length / Math.max(at.length, 1),
      bias: middle(at.map((s) => s.said / Math.max(s.truth, 1))),
      inRangeByLength: at.filter((s) => s.truth >= s.low && s.truth <= s.high).reduce((sum, s) => sum + byLength(s.total), 0) / Math.max(at.reduce((sum, s) => sum + byLength(s.total), 0), 1e-9),
      biasByLength: weighedMiddle(at.map((s) => [s.said / Math.max(s.truth, 1), byLength(s.total)])),
      widthFactor: middle(at.map((s) => s.high / Math.max(s.low, 1))),
      widthMinutes: middle(at.map((s) => (s.high - s.low) / 60_000))
    }
  })
}

/**
 * Play every trace in the order the threads began. A thread teaches the
 * model, and gives the blend its fit rows, only once it has ended: a
 * thread that began before another and ended after it is not known to
 * the other's answers. The blend is fitted again every `refit` threads on
 * the rows in hand. Returns the scored shots, the rows the blend was
 * fitted on, and the blend at the end.
 */
export function replay(
  traces: readonly Trace[],
  model: Model,
  opts: { blend?: Blend | null; refit?: number; onThread?: (i: number, shots: ReplayShot[], blend: Blend | null) => void } = {}
): { shots: ReplayShot[]; rows: BlendRow[]; blend: Blend | null } {
  let blend = opts.blend ?? null
  const rows: BlendRow[] = []
  const shots: ReplayShot[] = []
  const ordered = [...traces].sort((a, b) => a.createdAt - b.createdAt)
  // The threads still out, soonest to end first, each holding what it will teach.
  const out: { endedAt: number; teach: () => void; rows: BlendRow[] }[] = []
  const settle = (until: number): void => {
    out.sort((a, b) => a.endedAt - b.endedAt)
    while (out.length && out[0].endedAt <= until) {
      const done = out.shift()!
      done.teach()
      rows.push(...done.rows)
    }
  }
  ordered.forEach((trace, i) => {
    settle(trace.createdAt)
    if (opts.refit && i > 0 && i % opts.refit === 0) blend = fitBlend(rows) ?? blend
    opts.onThread?.(i, [], blend)
    const got = scoreThread(trace, model, blend, opts.refit ? [...new Set([...REPLAY_POINTS, ...FIT_POINTS])].sort((a, b) => a - b) : REPLAY_POINTS)
    const scored = got.shots.filter((s) => REPLAY_POINTS.some((p) => Math.abs(p - s.point) < 1e-6))
    shots.push(...scored)
    out.push({ endedAt: got.endedAt, teach: got.teach, rows: opts.refit ? got.shots.filter((s) => FIT_POINTS.some((p) => Math.abs(p - s.point) < 1e-6)).map(rowOf) : [] })
    opts.onThread?.(i, scored, blend)
  })
  settle(Infinity)
  return { shots, rows, blend }
}
