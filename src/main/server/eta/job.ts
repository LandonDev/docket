/** The same stage calculation runs on the host and at each dated replay reading.
 * Only the worked part enters progress. See docs/agents/etas-forecast.md. */
import { leftOf, phiInv, type Model } from './model'
import type { RoundRow } from './rounds'
import { stageOf, stagedOf } from './staged'
import {
  landingKey,
  ownLevel,
  START_MS,
  shareOf,
  shareSample,
  weigh,
  workLeft,
  type WorkFacts,
  type WorkLeft,
  JOB_RANGE_Z
} from './work'

const MIN = 60_000
export type JobRound = Pick<
  RoundRow,
  'by' | 'began_at' | 'ended_at' | 'fixed_at' | 'review_ms' | 'fix_ms' | 'low' | 'gap' | 'passed'
>
type Outcome = Omit<JobRound, 'began_at' | 'ended_at' | 'fixed_at'>
type Who = { type: string; family: string; tier?: string | null; project: string }
type Sample = (key: string, value: number) => void
type By = JobRound['by']
export type Counting = 'all' | 'split'
export interface JobInput {
  now: number
  project: string
  cap?: number
  asks?: boolean
  batch?: { closed: number; reviewed: number; master: number }
  rounds: JobRound[]
  betweenSince?: number
  worked: number
  /** Elapsed work since the start of the active read or fix, when known. */
  elapsed?: number
  turnLeft?: number
}
export interface JobWork extends WorkLeft {
  stage: {
    now: 'build' | 'review' | 'fixes' | 'landing'
    by?: By
    round: number
    rounds: number
    cap?: number
    between?: boolean
    weak: boolean
  }
  build: number
  review: number
  wait: number
  workLeft: number
  phase: string
  key: string
}
const group = (w: Who) => w.type + '/' + w.family
const gapOf = (r: Outcome) => (r.gap == null ? 'none' : r.gap <= 0 ? 'p' : r.gap < 2 ? '1' : '2')
const place = (n: number) => (n === 1 ? 'r1' : 'r2')
const path = (w: Who, by: By, n: number) => by + '/' + place(n) + '/' + group(w)
const channel = (r: Outcome) => (r.low === null ? 'burst-' : 'score-')
const againKey = (by: By, n: number) => by + '/r' + Math.min(6, n)
const local = (path: string, w: Who) => path + '/' + w.project
const odds = (m: Model, k: string, seed: number) => (m.read(k) ? shareOf(m, k) : seed)

/** Duration samples can be taken as soon as a read or its fixes end. */
export function learnRound(
  add: Sample,
  w: Who,
  r: Outcome,
  n: number,
  kind: 'review' | 'fix',
  prefix = ''
) {
  const value = kind === 'review' ? r.review_ms : r.fix_ms
  if (value && value > 0 && (kind === 'review' || r.passed !== 1)) {
    const key =
      'job-' +
      prefix +
      kind +
      '/' +
      path(w, r.by, n) +
      (kind === 'fix' && w.tier ? '/' + w.tier : '')
    add(local(key, w), Math.max(10000, value))
  }
}

/** A follow-up is observable only at job end. Never count an order as a round. */
export function learnSeries(
  add: Sample,
  w: Who,
  rows: Outcome[],
  counting: Counting,
  withLengths = true
) {
  const parts = counting === 'all' ? [''] : ['score-', 'burst-']
  for (const prefix of parts) {
    const rs = prefix ? rows.filter((r) => channel(r) === prefix) : rows
    const key = 'job-' + prefix
    if (prefix && rows.length) {
      add(local(key + 'present/' + rows[0].by, w), shareSample(rs.length > 0))
      const before = rows.find((r) => channel(r) !== prefix)
      if (before)
        add(
          key + 'later/' + before.by,
          shareSample(rows.slice(rows.indexOf(before) + 1).some((r) => channel(r) === prefix))
        )
    }
    rs.forEach((r, i) => {
      if (withLengths)
        for (const k of ['review', 'fix'] as const) learnRound(add, w, r, i + 1, k, prefix)
      const again = shareSample(i + 1 < rs.length)
      add(local(key + 'again/' + againKey(r.by, i + 1), w), again)
      add(key + 'again/gap/' + gapOf(r) + '/' + r.by, again)
      add(
        key + 'fixes/' + r.by + '/' + place(i + 1),
        shareSample(r.passed !== 1 && (r.fix_ms ?? 0) > 0)
      )
    })
  }
}

export function learnJob(add: Sample, w: Who, worked: number, rows: Outcome[], lands: boolean) {
  add('job/' + group(w) + (w.tier ? '/' + w.tier : ''), worked)
  if (!lands) return
  add(local('job-reviewed/' + group(w), w), shareSample(rows.length > 0))
  if (rows.length) {
    add('job-rounds/' + group(w), rows.length)
    add(local('job-master/' + w.type, w), shareSample(rows[0].by === 'master'))
  }
}

export function firstChance(m: Model, w: Who, input: JobInput, listed: boolean) {
  if (input.cap === 0) return 0
  if (input.asks || listed) return 1
  const b = input.batch
  return b && b.closed >= 3
    ? b.reviewed / b.closed
    : odds(m, local('job-reviewed/' + group(w), w), 0.72)
}

export function nextChance(m: Model, w: Who, by: By, n: number, r?: Outcome, prefix = '') {
  const key = 'job-' + prefix + 'again/'
  if (r) {
    if (prefix === 'score-' && r.passed === 1) return 0
    const gap = gapOf(r)
    return odds(m, key + 'gap/' + gap + '/' + by, { p: 0.65, '1': 0.9, '2': 0.86, none: 0.81 }[gap])
  }
  return odds(m, local(key + againKey(by, n), w), by === 'master' ? 0.5 : 0.77)
}

/** Calibration ratios borrow only from the same stage. The parent of
 * calib/job includes every stage and the older turn calibration. */
function correction(m: Model, key: string) {
  const path = key.split('/')
  let log = 0
  for (let i = 3; i <= path.length; i++) {
    const stat = m.get(path.slice(0, i).join('/'))
    if (stat) log += ((stat.mean - log) * stat.n) / (stat.n + 20)
  }
  return Math.max(0.4, Math.min(2.5, Math.exp(log)))
}

/** How many judged readings a level needs before its two sides are believed. */
const SIDE_MIN = 10

/**
 * The range around a reading: the 10th and 90th points of where real
 * finishes fell against readings of its kind (calibrate, work.ts, keeps
 * each miss on its side of the time shown). A side holds its share of the
 * finishes and spreads as a half-normal over its mean distance, so a kind
 * that runs long gets the longer far end. The bucket's own misses when it
 * has enough, else the nearest parent's; with none, the lean's spread on
 * both sides.
 */
export function ends(m: Model, key: string, left: number): { low: number; high: number } {
  const path = key.split('/')
  for (let i = path.length; i >= 2; i--) {
    const at = path.slice(1, i).join('/')
    const up = m.get('calibUp/' + at)
    const down = m.get('calibDown/' + at)
    const n = (up?.n ?? 0) + (down?.n ?? 0)
    if (n < SIDE_MIN) continue
    const side = (stat: typeof up) => {
      const share = (stat?.n ?? 0) / n
      // A tenth of all finishes lies beyond each end; a side holding a tenth or less ends on the time itself.
      if (!stat || share <= 0.1) return 0
      return stat.mean * Math.sqrt(Math.PI / 2) * phiInv(1 - 0.05 / share)
    }
    return { low: left * Math.exp(-side(down)), high: left * Math.exp(side(up)) }
  }
  const spread = m.read(key)?.sd ?? 1
  return { low: left * Math.exp(-JOB_RANGE_Z * spread), high: left * Math.exp(JOB_RANGE_Z * spread) }
}

/** For a sum use the mean, limiting the effect of a few very long waits.
 * For a read in flight use the conditional median. */
function duration(m: Model, key: string, seed: number, said: number, elapsed?: number) {
  const past = m.read(key) ?? { median: seed * MIN, sd: 1, n: 0 }
  const d = said > 0 ? weigh(past, { median: said, sd: 1.2 }) : past
  const ms =
    elapsed === undefined
      ? d.median * Math.exp(Math.min(d.sd * d.sd, 1.5) / 2)
      : leftOf(d.median, d.sd, Math.max(0, elapsed))
  return { ms, n: past.n }
}

/** `betweenSince` is the completed turn, known even before a master sends
 * findings. Never consult a future master return to identify that wait. */
export function forecastJob(
  f: WorkFacts,
  m: Model,
  input: JobInput,
  counting: Counting = 'all'
): JobWork | null {
  const { now, project, cap, batch, betweenSince } = input
  const w = { ...f, project }
  const between = betweenSince !== undefined
  const stages = stageOf(f.steps)
  const buildSteps = f.steps.filter((_, i) => stages[i] === 'build')
  const open = f.steps.map((s, i) => ({
    ...s,
    minutes: s.status === 'completed' ? 0 : s.est?.minutes,
    stage: stages[i]
  }))
  const plan = stagedOf(open)
  const p1 = firstChance(m, w, input, stages.includes('review'))
  // An explicit plan with no review is stronger evidence than sibling
  // frequency. Its existing turn estimate stands until a read begins.
  const request = input.asks || stages.includes('review')
  const unconfirmed =
    !input.rounds.length ||
    input.rounds.every(
      (r) => r.by === 'own' && r.low === null && r.passed === null && r.ended_at !== null
    )
  if (
    !between &&
    ((!input.rounds.length && !p1) ||
      (!request && unconfirmed && (f.steps.length || f.worked >= START_MS)))
  )
    return null
  const rounds = [...input.rounds]
  if (between && !(rounds.at(-1)?.by === 'master' && rounds.at(-1)?.ended_at === null)) {
    rounds.push({
      by: 'master',
      began_at: betweenSince,
      ended_at: null,
      fixed_at: null,
      passed: null,
      low: null,
      gap: null,
      review_ms: null,
      fix_ms: null
    })
  }
  const last = rounds.at(-1)
  const masterShare =
    batch && batch.reviewed >= 3
      ? batch.master / batch.reviewed
      : odds(m, local('job-master/' + f.type, w), 0)
  const reviewer: By = last?.by ?? (masterShare >= 0.5 ? 'master' : 'own')
  const active = open.find((s) => s.status === 'in_progress')?.stage
  const passed = last?.passed === 1 && last.low !== null
  const afterReview =
    stages.includes('review') &&
    open.every((s) => s.stage === 'landing' || s.status === 'completed')
  // A build with no further review task returns to the ordinary
  // landing forecast once all that remains is its merge work.
  if (!between && !last && (active === 'landing' || afterReview)) return null
  const landing =
    !between &&
    (f.landing ||
      active === 'landing' ||
      passed ||
      afterReview ||
      (!last && f.steps.length > 0 && f.steps.every((s) => s.status === 'completed')))
  const building =
    !landing &&
    !last &&
    active !== 'review' &&
    (!f.steps.length || buildSteps.some((s) => s.status !== 'completed'))
  const base = building ? workLeft({ ...f, steps: buildSteps, buildOnly: true }, m) : null
  const build = building ? (base?.left ?? 20 * MIN) : 0
  const level = ownLevel(f, m).ratio * MIN
  const stated = Math.max(1, plan.rounds)
  const land = duration(m, landingKey(now), 2, plan.landing * level, f.phase?.land)
  let review = 0,
    wait = 0,
    expected = rounds.length
  let weak = land.n < 5 || (building && (base?.samples ?? 0) < 5)
  const parts = counting === 'all' ? [''] : ['score-', 'burst-']
  for (const prefix of parts) {
    if (landing && !passed) break
    const rs = prefix ? rounds.filter((r) => channel(r) === prefix) : rounds
    const n = rs.length
    const r = rs.at(-1)
    const key = 'job-' + prefix
    const present = !prefix
      ? 1
      : last
        ? odds(m, key + 'later/' + reviewer, 0.5)
        : odds(m, local(key + 'present/' + reviewer, w), 0.5)
    let chance = r
      ? nextChance(m, w, reviewer, n, r.ended_at === null ? undefined : r, prefix)
      : (last ? 1 : p1) * present
    const durations = new Map<string, { ms: number; wait: number }>()
    function add(k: number, p: number, current?: JobRound) {
      const where = path(w, reviewer, k)
      const cacheKey = where + (k <= Math.max(n, 1) + stated - 1 ? 'listed' : '')
      const cached = !current && durations.get(cacheKey)
      if (cached) {
        review += p * cached.ms
        wait += p * cached.wait
        return
      }
      const elapsed = current
        ? (input.elapsed ?? now - (current.ended_at ?? current.began_at))
        : undefined
      const own = reviewer === 'own'
      const listed = prefix !== 'burst-' && k <= Math.max(n, 1) + stated - 1
      const reading = duration(
        m,
        local(key + 'review/' + where, w),
        6,
        own && listed ? (plan.review * level) / stated : 0,
        elapsed
      )
      const fix = duration(
        m,
        local(key + 'fix/' + where + (f.tier ? '/' + f.tier : ''), w),
        5,
        listed ? (plan.fixes * level) / stated : 0,
        current?.ended_at != null ? elapsed : undefined
      )
      const readMs = current?.ended_at != null ? 0 : reading.ms
      const fails =
        current?.ended_at != null
          ? current.passed === 1 || current.fixed_at !== null
            ? 0
            : 1
          : odds(m, key + 'fixes/' + reviewer + '/' + place(k), 0.75)
      const cost = readMs + fails * fix.ms
      if (!current)
        durations.set(cacheKey, { ms: cost, wait: own ? 0 : readMs })
      review += p * cost
      if (!own) wait += p * readMs
      if (p >= 0.1 && (reading.n < 5 || fix.n < 5)) weak = true
    }
    if (r && r === last) add(n, 1, r)
    // A cap limits scored council passes. Unscored bursts have their own
    // survival curve. Stop when the tail has negligible probability.
    for (let k = n + 1; k <= n + 64 && chance > 0.001; k++) {
      if (prefix === 'score-' && cap !== undefined && k > cap) break
      expected += chance
      add(k, chance)
      chance *= Math.min(0.95, nextChance(m, w, reviewer, k, undefined, prefix))
    }
  }
  // A confirmed council pass ends the central estimate. Keep possible
  // closing reads on the far side only.
  if (passed) {
    review = 0
    wait = 0
    expected = rounds.length
  }
  const stage: JobWork['stage']['now'] = between
    ? 'review'
    : landing
      ? 'landing'
      : building
        ? 'build'
        : last?.ended_at != null && !last.passed && !last.fixed_at
          ? 'fixes'
          : review > 0
            ? 'review'
            : 'landing'
  const bucket =
    stage === 'build'
      ? f.steps.length
        ? 'build-b'
        : 'build-a'
      : stage === 'landing'
        ? 'landing'
        : rounds.length <= 1
          ? 'review-1'
          : 'review-2'
  const key =
    'calib/job/' +
    bucket +
    '/' +
    project +
    '/' +
    (building
      ? stages.includes('review') || input.asks
        ? 'asked'
        : p1 >= 0.5
          ? 'likely'
          : 'unlikely'
      : reviewer)
  const doneSteps = f.steps.filter((s) => s.status === 'completed').length
  const band = f.steps.length ? Math.min(3, Math.floor((4 * doneSteps) / f.steps.length)) : 'bare'
  const phase = 'job-left/' + stage + '/' + (between ? 'between' : band) + '/' + project
  const scale = correction(m, key)
  // The amount of work usually left at this place in a list is a
  // separate observation. It checks a noisy sum without adding another
  // turn's review. Before a list exists only the stage sum speaks.
  const past = m.read(phase)
  const countHere = m.get(phase.split('/').slice(0, 3).join('/'))?.n ?? 0
  const weight =
    !past || band === 'bare' || between || landing ? 0 : (countHere / (countHere + 20)) * 0.5
  const raw = build + review + land.ms
  const predicted = Math.exp(
    (1 - weight) * Math.log(raw * scale) + weight * Math.log(past?.median ?? raw)
  )
  // Condition the job duration on what has already happened. Use the
  // job prior only once a plan or a review supplies a second reading.
  const job = m.read('job/' + group(w))
  const elapsed = input.worked
  const stageLeft =
    job && elapsed > 0 && !landing && !between && f.steps.length && doneSteps * 2 < f.steps.length
      ? weigh(
          { median: predicted, sd: 1 },
          { median: leftOf(job.median, job.sd, elapsed), sd: job.sd }
        ).median
      : predicted
  const openTasks = f.steps.some((s) => s.status !== 'completed')
  const turn = input.turnLeft === undefined ? undefined : Math.max(MIN, input.turnLeft)
  let left = stageLeft
  if (turn !== undefined && reviewer === 'master' && stage === 'fixes' && openTasks) {
    // The master has returned findings. Price the active fix list through
    // landing. Keep a possible later read in the range until it starts.
    left = turn
    wait = 0
    expected = rounds.length
  } else if (turn !== undefined && reviewer === 'own' && f.steps.length && (!passed || openTasks)) {
    // A pass ends review. It can still leave tasks before the merge, so
    // keep the plan as a second reading of the same finish.
    left = weigh({ median: stageLeft, sd: m.read(key)?.sd ?? 1 }, { median: turn, sd: 1 }).median
  }
  const factor = left / raw
  const { low, high } = ends(m, key, left)
  const count = Math.max(rounds.length, Math.round(expected))
  const steps =
    base?.steps.map((s) => ({
      ...s,
      index: f.steps.indexOf(buildSteps[s.index]),
      until: s.until * factor
    })) ?? []
  for (const [index, s] of open.entries())
    if (s.status !== 'completed' && s.stage !== 'build') {
      const group = open.filter((a) => a.stage === s.stage && a.status !== 'completed')
      const part = (group.indexOf(s) + 1) / group.length
      steps.push({
        index,
        until:
          factor * (s.stage === 'review' ? build + part * review : build + review + part * land.ms)
      })
    }
  return {
    left,
    raw,
    low,
    high,
    steps,
    from: base?.from ?? 'history',
    samples: base?.samples ?? Math.round(land.n),
    features: [],
    ratio: base?.ratio,
    build: build * factor,
    review: review * factor,
    wait: wait * factor,
    workLeft: (raw - wait) * factor,
    key,
    phase,
    stage: {
      now: stage,
      by: reviewer,
      round: rounds.length,
      rounds: count,
      cap: cap !== undefined && count <= cap ? cap : undefined,
      between: between || undefined,
      weak
    },
    tail: {
      ...(review && !stages.includes('review')
        ? {
            review: { until: (build + review) * factor, rounds: Math.max(1, count), on: !building }
          }
        : {}),
      ...(!stages.includes('landing')
        ? { land: { from: (build + review) * factor, until: left, on: landing } }
        : {})
    }
  }
}

/** The batch timeline can use the same cause for a move in either direction.
 * Keep the old wire reason until both readers know the extra cause field. */
export function jobCause(
  rounds: JobRound[],
  since: number,
  plan?: { kind: string; at: number; why: string | null } | null
) {
  const i = rounds.findLastIndex(
    (r) => r.ended_at !== null && r.ended_at > since && r.passed !== null
  )
  const r = rounds[i]
  if (plan?.kind === 'restate' && plan.at > since && plan.at > (r?.ended_at ?? 0)) {
    return { kind: 'restated', ...(plan.why ? { why: plan.why } : {}) }
  }
  if (!r) return undefined
  return {
    kind: r.passed ? 'round-passed' : 'round-failed',
    round: i + 1,
    ...(r.low !== null ? { score: r.low } : {})
  }
}
