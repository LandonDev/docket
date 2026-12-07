import { familyOf } from './kinds'
import type { Model } from './model'
import { foldReviewer, foldTrack, isWorking, newTrack, workedAt, type Track, type TrackFact } from './track'
import { calibKey, fitBlend, missOf, ratioKey, runKey, stepKey, workLeft, type Blend, type BlendRow, type WorkFacts } from './work'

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
  ...(t.review?.cap ? { review: { round: t.review.round, cap: t.review.cap, since: Math.max(workedAt(t, now) - t.review.worked, 0) } } : {})
})

/**
 * Play one thread: the estimator's answer at each of `points` of each of
 * its runs, then its samples into the model (and, with `calibrate`, what
 * the answers at REPLAY_POINTS missed by).
 */
export function replayThread(trace: Trace, model: Model, blend: Blend | null, points: readonly number[] = REPLAY_POINTS, calibrate = true): ReplayShot[] {
  const ctx = { type: trace.type ?? 'chat', family: familyOf(trace.model) }
  // First pass: where each run ended and how long it worked.
  const ends: { startedAt: number; took: number }[] = []
  const facts: TrackFact[] = []
  {
    const t = newTrack()
    const revs = [...trace.reviews]
    for (const [ts, e] of trace.events) {
      while (revs.length && revs[0][0] <= ts) foldReviewer(t, revs.shift()![0])
      const startedAt = t.run?.startedAt
      for (const f of foldTrack(t, e, ts)) {
        facts.push(f)
        // A run is done at its last end: one that came to rest with steps open and was taken up again ends later.
        if (f.fact === 'run' && startedAt !== undefined) {
          const last = ends[ends.length - 1]
          if (last && last.startedAt === startedAt) last.took = f.took
          else ends.push({ startedAt, took: f.took })
        }
      }
    }
  }
  const shots: ReplayShot[] = []
  const t = newTrack()
  const revs = [...trace.reviews]
  const pending = new Map<number, number[]>(ends.filter((r) => r.took >= REPLAY_MIN_MS).map((r) => [r.startedAt, points.map((p) => p * r.took)]))
  const totals = new Map(ends.map((r) => [r.startedAt, r.took]))
  const misses: [string, number][] = []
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
      shots.push({ point: target / total, total, truth, said: est.left, low: est.low, high: est.high, listed: f.steps.length > 0, features: est.features })
      if (calibrate && REPLAY_POINTS.some((p) => Math.abs(p - target / total) < 1e-6)) misses.push([calibKey(f), missOf(est.raw, truth)])
    }
    foldTrack(t, e, ts)
  }
  for (const [key, miss] of misses) model.add(key, Math.exp(miss))
  for (const f of facts) learn(model, f, ctx)
  return shots
}

export const rowOf = (shot: ReplayShot): BlendRow => ({ listed: shot.listed, features: shot.features, truth: shot.truth })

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
      bias: middle(at.map((s) => s.said / Math.max(s.truth, 1)))
    }
  })
}

/**
 * Play every trace in the order the threads ran. The blend is fitted again
 * every `refit` threads on the points of the threads before, so no answer
 * rests on a thread that had not yet finished. Returns the scored shots,
 * the rows the blend was fitted on, and the blend at the end.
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
  ordered.forEach((trace, i) => {
    if (opts.refit && i > 0 && i % opts.refit === 0) blend = fitBlend(rows) ?? blend
    opts.onThread?.(i, [], blend)
    const got = replayThread(trace, model, blend, opts.refit ? [...new Set([...REPLAY_POINTS, ...FIT_POINTS])].sort((a, b) => a - b) : REPLAY_POINTS)
    const scored = got.filter((s) => REPLAY_POINTS.some((p) => Math.abs(p - s.point) < 1e-6))
    shots.push(...scored)
    if (opts.refit) rows.push(...got.filter((s) => FIT_POINTS.some((p) => Math.abs(p - s.point) < 1e-6)).map(rowOf))
    opts.onThread?.(i, scored, blend)
  })
  return { shots, rows, blend }
}
