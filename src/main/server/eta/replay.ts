import { whoOf, type Who } from './kinds'
import { SubModel, type Model } from './model'
import { outlook, type Length, type OutlookChild } from './outlook'
import { foldReviewer, foldTrack, isWorking, newTrack, strideOf, workedAt, type Track, type TrackFact } from './track'
import { remainingKey, calibKey, calibrate, fitBlend, landingKey, levelKey, phaseKey, restateKey, ratioKey, runKey, shareSample, START_MIN_MS, startKey, startLength, stepKey, workLeft, type Blend, type BlendRow, type WorkFacts } from './work'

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
  /** the thread, the master whose batch it is in and the sibling it was queued behind: the batch measure reads them */
  id?: string
  masterId?: string | null
  after?: string | null
  model: string
  /** the harness that ran it */
  provider?: string
  /** which words asked it for its minutes (track.ts ESTIMATE_WORDS_VERSION) and from when (a thread retyped to a build is asked then); absent: the first */
  words?: number
  wordsAt?: number
  /** it is a master (kinds.ts `Who.master`) */
  master?: boolean
  /** the reasoning effort it ran at */
  reasoning?: string
  type: string | null
  /** a subagent (scripts/eta-history.ts --subagents): the thread that spawned it, and its role (kinds.ts `agentKind`) */
  parentId?: string | null
  agentType?: string | null
  createdAt: number
  /** each reviewer spawned under it: when, and how long it ran */
  reviews: [number, number][]
  events: [number, { type: string; [k: string]: unknown }][]
}

export const REPLAY_POINTS = [0.25, 0.5, 0.75] as const
/** The start: the answer before a run has worked, what a thread waiting in a batch and the batch's finish are read from. Scored, never judged into the range. */
export const START_POINT = 0
/** The points the blend is fitted on: spread over a run, as the moments someone looks are. */
export const FIT_POINTS = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95] as const
/** The points the percent is judged on: every twentieth of a run, so each stated percent is met as often as a run sits at it. */
export const PERCENT_POINTS = Array.from({ length: 19 }, (_, i) => (i + 1) / 20)
const at = (points: readonly number[], point: number): boolean => points.some((p) => Math.abs(p - point) < 1e-6)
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
  /** where the answer put the end of the run's review and its call to land, in ms of work from the point, where it counted them after the list; and where they truly were (absent: the run had none, or was past it) */
  tail?: { review?: number; land?: number; reviewTruth?: number; landTruth?: number }
}

/** What the model takes from a thread's facts: the samples the live host records as they happen (host.ts). */
export function learn(model: Model, fact: TrackFact, ctx: Who): void {
  if (ctx.tier?.startsWith('persistent/')) return
  if (fact.fact === 'step') {
    model.add(stepKey(fact.kind, ctx, true), Math.max(fact.took, 5_000))
    if (fact.est && fact.estTook !== undefined) model.add(ratioKey(fact.kind, ctx, true), Math.max(fact.estTook, 5_000) / fact.est)
    // A restatement judged at its step's end: what was left then took, over what the thread said was left.
    if (fact.re && fact.est && fact.estTook !== undefined) model.add(restateKey({ ...ctx, words: fact.words }), Math.max(fact.estTook, 5_000) / fact.est)
  } else if (fact.fact === 'run') {
    if (!fact.clean || fact.took < 20_000) return
    if (fact.turned && fact.first && ctx.type === 'implementation' && !ctx.sub) {
      for (const m of fact.milestones ?? []) {
        if (m.worked < fact.took) model.add(remainingKey(m, ctx.family), Math.max(fact.took - m.worked, 5_000))
      }
    }
    const who = { ...ctx, brief: fact.brief, first: fact.first, capped: !!fact.capped }
    if (fact.took >= START_MIN_MS) model.add(startKey(who), fact.took)
    // How its own minutes ran, whole: what the run took over what it first said for its steps.
    if (fact.said) model.add(levelKey({ ...ctx, words: fact.words }), fact.took / fact.said)
    model.add(runKey(who, 0, true), fact.took)
    if (fact.tasks > 0) model.add(runKey(who, fact.tasks, true), fact.took)
    // Its parts (work.ts `phasesLeft`): the work up to its review or its landing, the review up to its landing,
    // the landing to the end; whether it had each, and how many rounds its review ran.
    if (fact.took >= START_MIN_MS) {
      const landAt = fact.landAt !== undefined ? Math.min(fact.landAt, fact.took) : undefined
      const reviewAt = fact.reviewAt !== undefined && fact.reviewAt < (landAt ?? fact.took) ? fact.reviewAt : undefined
      model.add(phaseKey('work', who), Math.max(reviewAt ?? landAt ?? fact.took, 30_000))
      model.add(phaseKey('reviewed', who), shareSample(reviewAt !== undefined))
      model.add(phaseKey('landed', who), shareSample(landAt !== undefined))
      if (reviewAt !== undefined) {
        model.add(phaseKey('review', who), Math.max((landAt ?? fact.took) - reviewAt, 30_000))
        model.add(phaseKey('rounds', who), Math.max(fact.rounds, 1))
      }
      // A call that let go (it waited in line, or a message freed it) left the landing to run with the thread idle or
      // elsewhere: the worked clock has no part of the wait, so the run's land phase is no landing's length.
      if (landAt !== undefined && !fact.letGo) model.add(phaseKey('land', who), Math.max(fact.took - landAt, 10_000))
    }
  } else if (fact.fact === 'round') {
    model.add('review-round', Math.max(fact.took, 30_000))
  } else if (fact.ok) model.add(landingKey(fact.at), Math.max(fact.took, 1_000))
}

export const factsOf = (t: Track, ctx: Who, now: number): WorkFacts => ({
  ...ctx,
  worked: workedAt(t, now),
  ...(t.run?.milestones?.length ? { milestone: t.run.milestones.at(-1) } : {}),
  steps: t.steps,
  brief: t.run?.brief ?? 0,
  // Its run is its first; with none yet, the one it will begin is.
  first: t.run ? t.run.first : t.runs === 0,
  words: t.words,
  steers: t.run?.steers ?? 0,
  landing: !!t.landing,
  ...(t.run?.noLimit ? { noLimit: true } : {}),
  // Its messages name a round limit, or name none: known once it has a run.
  ...(t.run ? { capped: !!t.run.capped } : {}),
  ...(t.run && (t.run.reviewAt !== undefined || t.run.landAt !== undefined || t.run.rounds)
    ? {
        phase: {
          ...(t.run.reviewAt !== undefined ? { review: Math.max(workedAt(t, now) - t.run.reviewAt, 0) } : {}),
          ...(t.landing ? { land: Math.max(workedAt(t, now) - t.landing.worked, 0) } : {}),
          ...(t.run.landAt !== undefined ? { tried: Math.max(workedAt(t, now) - t.run.landAt, 0) } : {}),
          rounds: t.run.rounds
        }
      }
    : {}),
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
/** The words a thread was asked for its minutes with, from the moment the host noted them (host.ts `asked`): its runs before that were asked with the first. */
function askedBy(trace: Trace, t: Track, ts: number): void {
  if (trace.words && ts >= (trace.wordsAt ?? 0)) t.words = trace.words
}

/** A thread's runs, each at its last end (one that came to rest with steps open and was taken up again ends later), and every fact its rows gave. */
export function runsOf(trace: Trace): { ends: RunEnd[]; facts: TrackFact[] } {
  const ends: RunEnd[] = []
  const facts: TrackFact[] = []
  const t = newTrack()
  const revs = [...trace.reviews]
  for (const [ts, e] of trace.events) {
    while (revs.length && revs[0][0] <= ts) foldReviewer(t, revs.shift()![0])
    askedBy(trace, t, ts)
    for (const f of foldTrack(t, e, ts)) {
      facts.push(f)
      if (f.fact !== 'run') continue
      const last = ends[ends.length - 1]
      const parts = { ...(f.reviewAt !== undefined ? { reviewAt: f.reviewAt } : {}), ...(f.landAt !== undefined ? { landAt: f.landAt } : {}) }
      if (last && last.startedAt === f.startedAt) Object.assign(last, { took: f.took, clean: f.clean, endedAt: f.at, ...parts })
      else ends.push({ startedAt: f.startedAt, took: f.took, clean: f.clean, endedAt: f.at, ...parts })
    }
  }
  return { ends, facts }
}

/** A reviewer's spawn on a thread's line of time: no row of the thread's own, so it moves no clock. */
const REVIEWER = { type: 'agent-spawned' } as const

/** A thread's rows and its reviewers' spawns in the order they happened (null: a reviewer was spawned), a spawn ahead of a row of the same instant. */
function timelineOf(trace: Trace): [number, Trace['events'][number][1] | null][] {
  const out: [number, Trace['events'][number][1] | null][] = []
  const revs = [...trace.reviews]
  for (const [ts, e] of trace.events) {
    while (revs.length && revs[0][0] <= ts) out.push([revs.shift()![0], null])
    out.push([ts, e])
  }
  return out
}

export interface RunEnd {
  startedAt: number
  endedAt: number
  took: number
  clean: boolean
  /** the worked clock when its review began and when it first called to land */
  reviewAt?: number
  landAt?: number
}

/** A thread asked at a moment of the wall clock, for a look at its batch (`batchShots`): at work in a run, what it said was left and what was; not yet started, the length the host has for one like it and what its first run took. */
export type WallShot =
  | { id: string; at: number; left: number; low: number; high: number; truth: number }
  | { id: string; at: number; after: string | null; whole: Length | null; total: number }

export function scoreThread(
  trace: Trace,
  table: Model,
  blend: Blend | null,
  points: readonly number[] = REPLAY_POINTS,
  /** moments of the wall clock to ask it at as well, for its batch */
  walls: readonly number[] = [],
  /** Compare the frozen pre-milestone estimate on the very same folds. */
  withoutMilestones = false
): { shots: ReplayShot[]; walls: WallShot[]; endedAt: number; teach: () => void } {
  const ctx = whoOf({ threadType: trace.type, model: trace.model, reasoning: trace.reasoning, masterId: trace.masterId, provider: trace.provider, isMaster: trace.master, parentId: trace.parentId, agentType: trace.agentType })
  // A subagent reads and teaches the table through its own trees, as on the host (model.ts `SubModel`).
  const model = ctx.sub ? new SubModel(table) : table
  // First pass: where each run ended and how long it worked.
  const { ends, facts } = runsOf(trace)
  const shots: ReplayShot[] = []
  const wallShots: WallShot[] = []
  const wallsLeft = [...walls].sort((a, b) => a - b)
  const id = trace.id ?? ''
  const askAt = (at: number, t: Track): void => {
    const first = ends[0]
    if (!t.run) {
      // Not yet started: as the host has it for a thread that waits (host.ts `wholeOf`, a brief of the middle size).
      if (!first || at >= first.startedAt || at < trace.createdAt || first.took < 60_000) return
      const who = { ...ctx, brief: 2_000, first: true }
      const read = model.read(runKey(who, 0))
      wallShots.push({ id, at, after: trace.after ?? null, whole: startLength(who, model) ?? (read ? { median: read.median, sd: read.sd, n: read.n } : null), total: first.took })
      return
    }
    const end = ends.find((r) => r.startedAt === t.run!.startedAt)
    if (!end || end.endedAt <= at || !isWorking(t.status)) return
    const f = factsOf(t, ctx, at)
    const est = workLeft(f, model, blend)
    if (est && end.took - f.worked > 0) wallShots.push({ id, at, left: est.left, low: est.low, high: est.high, truth: end.took - f.worked })
  }
  const t = newTrack()
  const scored = ends.filter((r) => r.clean && r.took >= REPLAY_MIN_MS)
  const pending = new Map<number, number[]>(scored.map((r) => [r.startedAt, points.map((p) => p * r.took)]))
  const totals = new Map(scored.map((r) => [r.startedAt, r.took]))
  const runOf = new Map(scored.map((r) => [r.startedAt, r]))
  const judged: { key: string; raw: number; left: number; worked: number; more?: number; truth: number }[] = []
  // The thread's rows and its reviewers' spawns as one line of time: an answer asked between two rows knows of a
  // reviewer only once it has been spawned (folded ahead of the next row, a quarter-run answer once read a review
  // begun half an hour after it as under way).
  for (const [ts, row] of timelineOf(trace)) {
    const e = row ?? REVIEWER
    while (wallsLeft.length && wallsLeft[0] < ts) askAt(wallsLeft.shift()!, t)
    askedBy(trace, t, ts)
    const targets = t.run ? pending.get(t.run.startedAt) : undefined
    // The worked clock passes a point between two rows: the estimator is asked at that instant, on what it had then.
    while (targets?.length && isWorking(t.status) && t.at && t.worked + strideOf(t, e, ts) >= targets[0]) {
      const target = targets.shift()!
      const now = t.at + (target - t.worked)
      const total = totals.get(t.run!.startedAt)!
      const f = factsOf(t, ctx, now)
      if (withoutMilestones) delete f.milestone
      const est = workLeft(f, model, blend)
      if (!est) continue
      const truth = total - target
      // Where it put the review's end and the call to land, beside where they were: a review ends at the call to land, or with the run.
      const run = runOf.get(t.run!.startedAt)!
      const tail =
        est.tail && (est.tail.review || est.tail.land)
          ? {
              ...(est.tail.review && !est.tail.review.on ? { review: est.tail.review.until, ...(run.reviewAt !== undefined && run.reviewAt >= target ? { reviewTruth: (run.landAt ?? total) - target } : {}) } : {}),
              ...(est.tail.land && !est.tail.land.on ? { land: est.tail.land.from, ...(run.landAt !== undefined && run.landAt >= target ? { landTruth: run.landAt - target } : {}) } : {})
            }
          : undefined
      shots.push({ point: target / total, total, truth, said: est.left, low: est.low, high: est.high, listed: f.steps.length > 0, features: est.features, asks: !!t.run?.asks, ...(tail ? { tail } : {}) })
      if (!est.start && REPLAY_POINTS.some((p) => Math.abs(p - target / total) < 1e-6)) judged.push({ key: calibKey(f), raw: est.raw, left: est.left, worked: f.worked, ...(est.more ? { more: est.more } : {}), truth })
    }
    if (row) foldTrack(t, row, ts)
    else foldReviewer(t, ts)
  }
  return {
    shots,
    walls: wallShots,
    endedAt: trace.events.length ? trace.events[trace.events.length - 1][0] : trace.createdAt,
    teach: () => {
      if (ctx.tier?.startsWith('persistent/')) return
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
  /** how often "done by" held: the share of runs that had ended by the time said */
  held: number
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
      held: at.filter((s) => s.truth <= s.said).length / Math.max(at.length, 1),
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
  opts: {
    blend?: Blend | null
    refit?: number
    /** `starts`: the same thread's answers before its runs had worked (START_POINT); `grid`: those at PERCENT_POINTS, with `percent` */
    onThread?: (i: number, shots: ReplayShot[], blend: Blend | null, starts?: ReplayShot[], grid?: ReplayShot[]) => void
    /** ask at PERCENT_POINTS too, for the percent's measure (`percentRows`) */
    percent?: boolean
    /** the moments each thread is asked at for its batch, by thread id (`batchLooks`) */
    walls?: ReadonlyMap<string, readonly number[]>
    /**
     * Finished subagents, played among the threads in the order all of them began (docs/agents/etas.md
     * "Subagents"). Each reads and teaches the subagents' own trees of the same table, so no answer for a thread
     * is another for their being played: a thread's rows are scored as they were. `subBlend`: the weights their
     * two readings are put together by (null: an even hand), fitted again every `refit` subagents on those before
     * when `subFit`.
     */
    subs?: readonly Trace[]
    subBlend?: Blend | null
    subFit?: boolean
    onSub?: (i: number, shots: ReplayShot[], blend: Blend | null, starts?: ReplayShot[], grid?: ReplayShot[]) => void
  } = {}
): { shots: ReplayShot[]; starts: ReplayShot[]; walls: WallShot[]; rows: BlendRow[]; blend: Blend | null; subRows: BlendRow[]; subBlend: Blend | null } {
  let blend = opts.blend ?? null
  let subBlend = opts.subBlend ?? null
  const subRows: BlendRow[] = []
  const subs = [...(opts.subs ?? [])].sort((a, b) => a.createdAt - b.createdAt)
  let nextSub = 0
  const rows: BlendRow[] = []
  const shots: ReplayShot[] = []
  const starts: ReplayShot[] = []
  const walls: WallShot[] = []
  const ordered = [...traces].sort((a, b) => a.createdAt - b.createdAt)
  // The threads still out, soonest to end first, each holding what it will teach.
  const out: { endedAt: number; teach: () => void; rows: BlendRow[]; sub?: boolean }[] = []
  const settle = (until: number): void => {
    out.sort((a, b) => a.endedAt - b.endedAt)
    while (out.length && out[0].endedAt <= until) {
      const done = out.shift()!
      done.teach()
      ;(done.sub ? subRows : rows).push(...done.rows)
    }
  }
  const asks = [...new Set([...REPLAY_POINTS, ...(opts.refit ? FIT_POINTS : []), ...(opts.percent ? PERCENT_POINTS : [])].map((p) => Math.round(p * 1e6) / 1e6))].sort((a, b) => a - b)
  /** The subagents that began by `until`, each played as a thread is: asked, then held until it has ended. */
  const playSubs = (until: number): void => {
    for (; nextSub < subs.length && subs[nextSub].createdAt <= until; nextSub++) {
      const trace = subs[nextSub]
      settle(trace.createdAt)
      if (opts.subFit && opts.refit && nextSub > 0 && nextSub % opts.refit === 0) subBlend = fitBlend(subRows) ?? subBlend
      const got = scoreThread(trace, model, subBlend, [START_POINT, ...asks])
      const scored = got.shots.filter((s) => at(REPLAY_POINTS, s.point))
      out.push({ endedAt: got.endedAt, teach: got.teach, rows: opts.refit && trace.reasoning !== 'persistent' ? got.shots.filter((s) => at(FIT_POINTS, s.point)).map(rowOf) : [], sub: true })
      opts.onSub?.(nextSub, scored, subBlend, got.shots.filter((s) => s.point === START_POINT), opts.percent ? got.shots.filter((s) => at(PERCENT_POINTS, s.point)) : undefined)
    }
  }
  ordered.forEach((trace, i) => {
    playSubs(trace.createdAt)
    settle(trace.createdAt)
    if (opts.refit && i > 0 && i % opts.refit === 0) blend = fitBlend(rows) ?? blend
    opts.onThread?.(i, [], blend)
    const asked = [...new Set([...REPLAY_POINTS, ...(opts.refit ? FIT_POINTS : []), ...(opts.percent ? PERCENT_POINTS : [])].map((p) => Math.round(p * 1e6) / 1e6))].sort((a, b) => a - b)
    const got = scoreThread(trace, model, blend, [START_POINT, ...asked], opts.walls?.get(trace.id ?? '') ?? [])
    const scored = got.shots.filter((s) => REPLAY_POINTS.some((p) => Math.abs(p - s.point) < 1e-6))
    const began = got.shots.filter((s) => s.point === START_POINT)
    shots.push(...scored)
    starts.push(...began)
    walls.push(...got.walls)
    out.push({ endedAt: got.endedAt, teach: got.teach, rows: opts.refit && trace.reasoning !== 'persistent' ? got.shots.filter((s) => FIT_POINTS.some((p) => Math.abs(p - s.point) < 1e-6)).map(rowOf) : [] })
    opts.onThread?.(i, scored, blend, began, opts.percent ? got.shots.filter((s) => at(PERCENT_POINTS, s.point)) : undefined)
  })
  playSubs(Infinity)
  settle(Infinity)
  return { shots, starts, walls, rows, blend, subRows, subBlend }
}

// ── the batch's finish against the truth ─────────────────────────────

/** How many threads of a batch must be at work at a look for it to be scored. */
const BATCH_MIN = 2

/** How far apart a past batch is looked at, and the most looks one batch gets (spread evenly over it). */
const BATCH_LOOK_MS = 30 * 60_000
const BATCH_LOOKS_MAX = 240

/**
 * The moments past batches are looked at: every half hour from a batch's
 * first run to its last end (fewer, evenly, for one that ran for days),
 * for every master with three threads or more. By thread id: the moments
 * that fall in its own life, which it is asked at (`replay`'s `walls`). A
 * look is scored only where two threads or more were then at work
 * (`batchShots`).
 */
export function batchLooks(traces: readonly Trace[]): Map<string, number[]> {
  const spans = new Map<string, { from: number; to: number; lives: { id: string; from: number; to: number }[] }>()
  for (const trace of traces) {
    if (!trace.id || !trace.masterId) continue
    const { ends } = runsOf(trace)
    if (!ends.length) continue
    const span = spans.get(trace.masterId) ?? { from: Infinity, to: 0, lives: [] }
    const to = Math.max(...ends.map((r) => r.endedAt))
    span.from = Math.min(span.from, ...ends.map((r) => r.startedAt))
    span.to = Math.max(span.to, to)
    span.lives.push({ id: trace.id, from: trace.createdAt, to })
    spans.set(trace.masterId, span)
  }
  const out = new Map<string, number[]>()
  for (const span of spans.values()) {
    if (span.lives.length < 3) continue
    const step = Math.max(BATCH_LOOK_MS, (span.to - span.from) / BATCH_LOOKS_MAX)
    const at: number[] = []
    for (let t = span.from + step; t < span.to; t += step) at.push(Math.round(t))
    for (const life of span.lives) out.set(life.id, at.filter((t) => t >= life.from && t < life.to))
  }
  return out
}

/** One look at a past batch: how many threads it timed, when it said they would all be done (ms from the look, with its range), and when they were. In worked time: a thread's stops for a limit or for him are no part of either. */
export interface BatchShot {
  masterId: string
  at: number
  threads: number
  said: number
  low: number
  high: number
  truth: number
}

/**
 * The batch's finish as the outlook gives it, set against the truth: at
 * each look, the threads then at work (each with the time the estimator
 * gave it) and the threads queued behind one of them go through `finish`
 * (the outlook's own reckoning unless another is tried), and the answer
 * is set beside the moment the last of them ended.
 */
export function batchShots(traces: readonly Trace[], walls: readonly WallShot[], finish: (children: OutlookChild[], now: number) => { at: number; low: number; high: number } | null = outlookFinish): BatchShot[] {
  const masterOf = new Map(traces.flatMap((t) => (t.id && t.masterId ? [[t.id, t.masterId] as const] : [])))
  const looks = new Map<string, WallShot[]>()
  for (const w of walls) {
    const master = masterOf.get(w.id)
    if (!master) continue
    const key = `${master} ${w.at}`
    looks.set(key, [...(looks.get(key) ?? []), w])
  }
  const out: BatchShot[] = []
  for (const [key, all] of looks) {
    const [masterId, at] = [key.slice(0, key.indexOf(' ')), Number(key.slice(key.indexOf(' ') + 1))]
    const working = all.filter((w): w is Extract<WallShot, { truth: number }> => 'truth' in w)
    if (working.length < BATCH_MIN) continue
    // When each truly ended, from the look: a thread at work by what it had left, one queued behind it after that.
    const ends = new Map(working.map((w) => [w.id, w.truth]))
    const waiting = all.filter((w): w is Extract<WallShot, { total: number }> => 'total' in w && !!w.after)
    for (let grew = true; grew; ) {
      grew = false
      for (const w of waiting) {
        if (ends.has(w.id) || !ends.has(w.after!)) continue
        ends.set(w.id, ends.get(w.after!)! + w.total)
        grew = true
      }
    }
    // One queued behind them with no length known leaves the batch with no finish to score.
    if (waiting.some((w) => ends.has(w.id) && !w.whole)) continue
    const children: OutlookChild[] = [
      ...working.map((w) => ({ id: w.id, title: w.id, createdAt: 0, done: false, eta: { at: at + w.left, low: at + w.low, high: at + w.high } })),
      ...waiting.filter((w) => ends.has(w.id)).map((w, i) => ({ id: w.id, title: w.id, createdAt: i + 1, done: false, queued: { after: w.after, whole: w.whole } }))
    ]
    const said = finish(children, at)
    if (!said) continue
    out.push({ masterId, at, threads: children.length, said: said.at - at, low: said.low - at, high: said.high - at, truth: Math.max(...ends.values()) })
  }
  return out
}

/** The finish the outlook gives a batch of these threads and nothing else: with no end step, its last row's own time (the head never says a time no row shows). */
export function outlookFinish(children: OutlookChild[], now: number): { at: number; low: number; high: number } | null {
  return outlook({ now, children, planned: [], steps: [] }).finish ?? null
}

/** How long the end step is that `outlookAllDone` sets behind the threads, and takes off again. */
const END_STEP_MS = 60_000

/**
 * The moment the outlook says every thread is done, which a batch's end
 * steps start from (so a batch with a gate or a release behind its threads
 * finishes that much after it): read off a batch of these threads with one
 * end step of exactly a minute behind them (no spread of its own, so
 * taking it off again leaves the threads' own range).
 */
export function outlookAllDone(children: OutlookChild[], now: number): { at: number; low: number; high: number } | null {
  const finish = outlook({ now, children, planned: [], steps: [{ id: 'end', name: 'end', kind: 'shell', usual: { median: END_STEP_MS, sd: 0, n: 10 } }] }).finish
  return finish ? { at: finish.at - END_STEP_MS, low: finish.low - END_STEP_MS, high: finish.high - END_STEP_MS } : null
}

export interface BatchRow {
  looks: number
  /** the middle miss as a share of what was truly left, and in minutes */
  medianShare: number
  medianMinutes: number
  /** the middle of said/true: under 1 says too early */
  bias: number
  inRange: number
  /** how often the batch was done by the time said */
  held: number
}

export function summarizeBatches(shots: readonly BatchShot[]): BatchRow {
  const miss = shots.map((s) => Math.abs(s.said - s.truth))
  return {
    looks: shots.length,
    medianShare: middle(shots.map((s, i) => miss[i] / Math.max(s.truth, 60_000))),
    medianMinutes: middle(miss) / 60_000,
    bias: middle(shots.map((s) => s.said / Math.max(s.truth, 60_000))),
    inRange: shots.filter((s) => s.truth >= s.low && s.truth <= s.high).length / Math.max(shots.length, 1),
    held: shots.filter((s) => s.truth <= s.said).length / Math.max(shots.length, 1)
  }
}

// ── the percent against the truth ────────────────────────────────────

/** The percent an answer states (shared etaPercent.ts, on the worked clock): the work behind it over that and what it said is left. */
export const statedPercent = (s: Pick<ReplayShot, 'total' | 'truth' | 'said'>): number => (100 * (s.total - s.truth)) / Math.max(s.total - s.truth + s.said, 1)

/** When the percent said about `said` (within `band` points either way): how far through the run it truly was, in percent. */
export interface PercentRow {
  said: number
  looks: number
  /** the true percent: the middle, and the 10th and 90th point */
  truth: number
  low: number
  high: number
  /** the middle distance between the percent said and the true one, in points */
  miss: number
}

/**
 * The reverse of the six cells, which is what a percent promises: of the
 * looks at which the estimator's percent read near each of `marks`, where
 * in its run the thread truly was. `map`: a correction of the stated
 * percent to try (the same looks, the percent after it).
 */
export function percentRows(shots: readonly ReplayShot[], marks: readonly number[] = [10, 25, 50, 75, 90], band = 5, map: (pct: number, shot: ReplayShot) => number = (p) => p): PercentRow[] {
  const looks = shots.map((s) => ({ said: map(statedPercent(s), s), truth: (100 * (s.total - s.truth)) / s.total }))
  return marks.map((mark) => {
    const near = looks.filter((l) => Math.abs(l.said - mark) <= band)
    const truths = near.map((l) => l.truth).sort((a, b) => a - b)
    const pick = (p: number): number => (truths.length ? truths[Math.min(truths.length - 1, Math.floor(p * truths.length))] : NaN)
    return { said: mark, looks: near.length, truth: pick(0.5), low: pick(0.1), high: pick(0.9), miss: middle(near.map((l) => Math.abs(l.said - l.truth))) }
  })
}

/** The middle distance, in points, between the percent said and the true one over every look: one number for a correction to beat. */
export function percentMiss(shots: readonly ReplayShot[], map: (pct: number, shot: ReplayShot) => number = (p) => p): number {
  return middle(shots.map((s) => Math.abs(map(statedPercent(s), s) - (100 * (s.total - s.truth)) / s.total)))
}

// ── the review and the landing as steps: where they were put, against where they were ─────

/** How the steps counted after a list did, over the answers that counted one: how often the run then had that part, and for those that did, the middle of said/true and of the miss as a share of the truth. */
export interface TailRow {
  part: 'review' | 'land'
  /** answers that counted the part, and the share of them whose run then had it */
  counted: number
  had: number
  bias: number
  miss: number
}

export function tailRows(shots: readonly ReplayShot[]): TailRow[] {
  return (['review', 'land'] as const).map((part) => {
    const counted = shots.filter((s) => s.tail?.[part] !== undefined)
    const pairs = counted.flatMap((s) => {
      const truth = part === 'review' ? s.tail!.reviewTruth : s.tail!.landTruth
      return truth !== undefined ? [[s.tail![part]!, Math.max(truth, 60_000)] as const] : []
    })
    return { part, counted: counted.length, had: pairs.length / Math.max(counted.length, 1), bias: middle(pairs.map(([said, truth]) => said / truth)), miss: middle(pairs.map(([said, truth]) => Math.abs(said - truth) / truth)) }
  })
}
