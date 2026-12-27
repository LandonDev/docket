import type { JobRound } from './job'
import type { TrackStep } from './track'
import { owed } from './observations'
import { hasTable, pastJobs, settleJobs, type JobRow, type JobRun, type ReadDb } from './jobs'

type Window = Pick<JobRun, 'started_at' | 'ended_at' | 'worked' | 'turned'>
interface Sample {
  at: number
  eta: number | null
  pct: number | null
  worked: number | null
  kind: 'first' | 'move' | 'finish' | 'sample' | 'tick'
  started: number
}
export interface JobTrace {
  job: JobRow
  runs: Window[]
  rows: Sample[]
  project?: string
  cap?: number
  words?: number
  rounds?: JobRound[]
  inputs?: { at: number; asks: boolean; landing: boolean; steps: TrackStep[] }[]
  reviews?: string[]
}

/** Only evidence available by this instant goes to the forecaster. All
 * lengths and timestamps are in ms. A null reading means nothing shown. */
export interface JobState {
  sessionId: string
  scope: string
  family: string
  type: string
  tier: string | null
  startedAt: number
  at: number
  turn: number
  between: boolean
  betweenSince?: number
  worked: number
  left: number | null
  percent: number | null
}
/** `low` and `high` are the range's two ends as time left from the reading, when the forecaster has a range. */
export type JobForecast = (state: JobState) => { left: number; percent: number | null; total?: number; low?: number; high?: number } | null
export const recorded: JobForecast = (state) => (state.left === null ? null : { left: state.left, percent: state.percent })

function read<T extends { session_id: string }>(db: ReadDb, table: string, projection: string, ids: string[], suffix = '') {
  const groups = new Map<string, T[]>()
  if (!hasTable(db, table)) return groups
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400)
    const rows = db.prepare(`SELECT session_id, ${projection} FROM ${table} WHERE session_id IN (${part.map(() => '?')}) ${suffix}`).all(...part) as T[]
    for (const row of rows) {
      let list = groups.get(row.session_id)
      if (!list) groups.set(row.session_id, (list = []))
      list.push(row)
    }
  }
  return groups
}

/** One read per table per block. Keep only times, counts and classes. */
export function jobTraces(db: ReadDb, jobs: JobRow[], runs?: JobRun[], useSaved = false): JobTrace[] {
  const ids = [...new Set(jobs.filter((j) => !useSaved || !j.source).map((j) => j.session_id))]
  const allIds = useSaved ? [...new Set(jobs.map((j) => j.session_id))] : ids
  const turns = runs
    ? Map.groupBy(runs, (r) => r.session_id)
    : read<Window & { session_id: string }>(db, 'eta_runs', 'started_at, ended_at, worked, clean AS turned', ids, 'ORDER BY started_at')
  type Row = Sample & { session_id: string; id?: number; batch?: number; ended_at?: number }
  const history = read<Row>(db, 'eta_history', 'at, eta, pct, kind, NULL AS worked, 0 AS started', ids, 'ORDER BY id')
  const observations = read<Row>(
    db,
    'eta_observations',
    "id, at, eta, shown AS pct, worked, 'sample' AS kind, started_at AS started, batch, ended_at",
    ids,
    'ORDER BY id'
  )
  const ends = new Map(owed(db).map((o) => [o.id, o.ended_at]))
  const rounds = read<{ session_id: string; at: number; by: string }>(db, 'eta_rounds', 'began_at AS at, "by"', allIds, "AND how!='order' ORDER BY began_at")
  const reviewed = hasTable(db, 'eta_rounds')
  return jobs.map((job) => {
    const id = job.session_id
    const end = job.ended_at ?? Infinity
    const inside = (at: number) => at >= job.started_at && at <= end
    const spans = (turns.get(id) ?? [])
      .filter((r) => inside(r.started_at))
      .map((r) => ({
        started_at: r.started_at,
        ended_at: Math.min(r.ended_at, end),
        worked: Math.min(r.worked, end - r.started_at),
        turned: !!r.turned
      }))
    // A landing often arrives before the closing turn has an eta_runs row.
    if (job.recent !== undefined && job.contribution !== undefined && inside(job.recent) && !spans.some((r) => r.started_at === job.recent)) {
      spans.push({ started_at: job.recent, ended_at: end, worked: job.contribution, turned: false })
    }
    const rows: Sample[] = []
    if (job.scope !== 'master') for (const r of history.get(id) ?? []) if (inside(r.at)) rows.push(r)
    for (const r of observations.get(id) ?? []) {
      if (!inside(r.at) || !!r.batch !== (job.scope === 'master')) continue
      if (r.batch ? (r.ended_at ?? ends.get(r.id!)) !== end : !inside(r.started)) continue
      rows.push(r)
    }
    rows.sort((a, b) => a.at - b.at)
    const reviews = reviewed ? (rounds.get(id) ?? []).filter((r) => inside(r.at)).map((r) => r.by) : undefined
    return { job, rows, runs: spans, reviews }
  })
}

export function readJobs(db: ReadDb, since: number, now: number, useSaved = false) {
  if (!hasTable(db, 'eta_jobs')) {
    if (!['sessions', 'eta_runs', 'eta_landed'].every((t) => hasTable(db, t))) return { traces: [], untimed: 0, open: 0, abandoned: 0 }
    const { jobs, runs, untimed } = pastJobs(db, since - 30 * 86_400_000, now)
    return select(jobs, untimed, runs)
  }
  if (useSaved) settleJobs(db, now)
  const jobs = db.prepare('SELECT * FROM eta_jobs WHERE ended_at BETWEEN ? AND ? OR closed=0').all(since, now) as JobRow[]
  return select(jobs, 0)

  function select(jobs: JobRow[], untimed: number, runs?: JobRun[]) {
    let open = 0,
      abandoned = 0
    const scored = jobs.filter((j) => {
      if (!j.closed && j.scope === 'batch' && j.ended_at !== null && j.ended_at + 86_400_000 <= now) j.closed = 1
      if (!j.closed || j.ended_at === null) {
        if (j.scope === 'lands') open++
        return false
      }
      if (j.ended_at < since || j.ended_at > now) return false
      if (j.end === 'given-up') {
        abandoned++
        return false
      }
      return j.ended_at > j.started_at
    })
    return { traces: jobTraces(db, scored, runs, useSaved), untimed, open, abandoned }
  }
}

export const checkpoints = ['first', 'quarter', 'half', 'threeQuarter', 'last'] as const
export type Checkpoint = (typeof checkpoints)[number]
export interface JobResult {
  job: JobRow
  record: Pick<JobRow, 'first_eta' | 'first_at' | 'last_eta' | 'half_eta' | 'silent'>
  source: 'history' | 'observations' | 'none'
  forecasts: Record<Checkpoint, number>
  progress: { point: number; miss: number }[]
  reviews?: string[]
  /** The range shown at each mark, as time left from its reading (`left` the time itself), and the real time left. */
  ranges?: Partial<Record<RangeMark, { left: number; low: number; high: number; truth: number }>>
}

export const rangeMarks = ['first', 'quarter', 'half', 'threeQuarter'] as const
export type RangeMark = (typeof rangeMarks)[number]
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN
}

/** How often the real finish fell inside the range at each mark, and the middle of `high / left` and `low / left`. */
export function rangeScore(results: JobResult[]) {
  return Object.fromEntries(
    rangeMarks.map((mark) => {
      const rs = results.flatMap((r) => (r.ranges?.[mark] ? [r.ranges[mark]!] : []))
      const span = (r: { left: number }) => Math.max(r.left, 60_000)
      return [
        mark,
        {
          jobs: rs.length,
          held: rs.length ? rs.filter((r) => r.low <= r.truth && r.truth <= r.high).length / rs.length : NaN,
          high: median(rs.map((r) => r.high / span(r))),
          low: median(rs.map((r) => r.low / span(r))),
          truth: median(rs.map((r) => r.truth / span(r)))
        }
      ]
    })
  ) as Record<RangeMark, { jobs: number; held: number; high: number; low: number; truth: number }>
}

/** The host trims eta_observations by count. A closed job keeps its
 * checkpoint answers and point errors even after the raw samples go. */
export function savedResult(trace: JobTrace): JobResult {
  const { job, reviews } = trace
  if (!job.source) return replayJob(trace)
  const { first_at, first_eta, half_eta, last_eta, silent } = job
  return {
    job,
    reviews,
    source: job.source,
    record: { first_at, first_eta, half_eta, last_eta, silent },
    forecasts: {
      first: first_eta ?? job.started_at,
      quarter: job.quarter_eta!,
      half: half_eta!,
      threeQuarter: job.three_quarter_eta!,
      last: last_eta ?? job.started_at
    },
    progress: ([25, 50, 75] as const).flatMap((point) => {
      const miss = job[`miss_${point}`]
      return miss == null ? [] : [{ point, miss }]
    })
  }
}

/** Replay changes in what the person saw. A turn finish clears the time.
 * At a silent checkpoint score 'done now'. Never borrow a later turn's
 * first forecast for an earlier turn whose record was lost. */
export function replayJob(trace: JobTrace, forecast: JobForecast = recorded): JobResult {
  const { job, rows, reviews } = trace
  const start = job.started_at
  const end = job.ended_at!
  const span = end - start
  const runs = job.scope === 'master' || !trace.runs.length ? [{ started_at: start, ended_at: end, worked: job.worked, turned: true }] : trace.runs
  const states: JobState[] = []
  const clocks: { at: number; worked: number }[] = []
  let prior = 0
  let source: JobResult['source'] = 'none'
  for (const [i, run] of runs.entries()) {
    const from = run.started_at,
      to = Math.min(end, run.ended_at)
    clocks.push({ at: from, worked: prior })
    const points = rows.filter((r) => r.at >= from && r.at <= to && (r.kind !== 'sample' || !r.started || r.started === from))
    const boardAt = points.find((r) => r.kind === 'first' && r.eta !== null)?.at
    const sampleAt = points.find((r) => r.kind === 'sample' && r.eta !== null)?.at
    // A resumed run may have lost its opening board rows to the old two-run limit.
    const board = boardAt !== undefined && (sampleAt === undefined || boardAt <= sampleAt + 30_000)
    if (!i) source = board ? 'history' : points.some((r) => r.eta !== null) ? 'observations' : 'none'
    const base = {
      sessionId: job.session_id,
      scope: job.scope,
      family: job.family,
      type: job.type,
      tier: job.tier,
      startedAt: start,
      turn: i + 1,
      between: false
    }
    let eta: number | null = null,
      percent: number | null = null
    let time = from,
      value = 0
    states.push({ ...base, at: from, worked: prior, left: null, percent })
    for (const r of points) {
      if (r.worked !== null) {
        time = r.at
        value = r.worked
        clocks.push({ at: time, worked: prior + value })
      }
      if (r.kind === 'tick') {
        if (eta === null) continue
      } else if (r.kind !== 'sample' || !board || r.eta === null) eta = r.eta
      else if (eta === null && boardAt !== undefined && r.at >= boardAt) eta = r.eta
      if (r.pct !== null || r.kind === 'finish') percent = r.pct
      states.push({
        ...base,
        at: r.at,
        worked: prior + (r.worked ?? Math.min(r.at - from, value + r.at - time)),
        left: eta === null ? null : Math.max(0, eta - r.at),
        percent
      })
    }
    prior += run.worked
    clocks.push({ at: to, worked: prior })
    if (to < end) {
      states.push({ ...base, at: to, worked: prior, between: run.turned, betweenSince: to, left: null, percent: null })
      // New hosts keep reporting while the master reads. An older host
      // left this interval blank. Never borrow the next turn's first row.
      const next = runs[i + 1]?.started_at ?? end
      for (const r of rows) {
        if (r.at <= to || r.at >= next || r.kind !== 'sample' || r.started !== from) continue
        states.push({ ...base, at: r.at, worked: prior, between: run.turned, betweenSince: to, left: r.eta === null ? null : Math.max(0, r.eta - r.at), percent: r.pct })
      }
    }
  }
  const said = states.map((s) => ({ ...s, guess: forecast(s) }))
  const readings = said.filter((s) => s.guess !== null && s.at < end)
  const first = readings[0]
  const last = readings.at(-1)
  const record = {
    first_eta: first ? first.at + first.guess!.left : null,
    first_at: first?.at ?? null,
    last_eta: last ? last.at + last.guess!.left : null,
    half_eta: null as number | null,
    silent: said.reduce((ms, s, i) => ms + (s.guess === null ? (said[i + 1]?.at ?? end) - s.at : 0), 0)
  }
  const progress: JobResult['progress'] = []
  const ranges: NonNullable<JobResult['ranges']> = {}
  const range = (name: RangeMark, s: (typeof said)[number] | undefined) => {
    const g = s?.guess
    if (g?.low !== undefined && g.high !== undefined) ranges[name] = { left: g.left, low: g.low, high: g.high, truth: end - s!.at }
  }
  range('first', first)
  function mark(point: number): number {
    const at = start + (span * point) / 100
    const index = said.findLastIndex((s) => s.at <= at)
    const s = said[index]
    const guess = s?.guess
    if (point !== 100) range(point === 25 ? 'quarter' : point === 50 ? 'half' : 'threeQuarter', s)
    if (guess?.percent != null && job.worked && job.scope !== 'master') {
      const index = clocks.findLastIndex((c) => c.at <= at)
      const a = clocks[index],
        b = clocks[index + 1]
      const worked = b ? a.worked + ((b.worked - a.worked) * (at - a.at)) / (b.at - a.at) : a.worked
      const pct = guess.total && !s.between ? Math.min(99, Math.floor((100 * (s.worked + at - s.at)) / guess.total)) : guess.percent
      progress.push({ point, miss: Math.abs(pct - Math.min(100, (100 * worked) / job.worked)) })
    }
    return guess ? Math.max(at, s.at + guess.left) : at
  }
  const forecasts = { first: record.first_eta ?? start, quarter: mark(25), half: mark(50), threeQuarter: mark(75), last: record.last_eta ?? start }
  record.half_eta = forecasts.half
  return { job, record, source, forecasts, progress, reviews, ...(Object.keys(ranges).length ? { ranges } : {}) }
}
