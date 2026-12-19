/** The fixed-cohort replay. Fit on jobs closed before the last week.
 * A held-out sibling can inform a live batch share only after it closes. */
import { settle, type Shown } from './estimate'
import { percentOf } from '@shared/etaPercent'
import { forecastJob, learnJob, learnSeries, type Counting, type JobRound } from './job'
import { replayJob, type JobTrace } from './jobReplay'
import { Model, type Stats } from './model'
import seed from './seed.json'
import { calibrate, START_MS } from './work'

export interface Trial {
  at: number
  days: number
  traces: JobTrace[]
  training: {
    type: string
    family: string
    tier: string | null
    project: string
    rounds: Omit<JobRound, 'began_at' | 'ended_at' | 'fixed_at'>[]
  }[]
}
export const cutoff = (trial: Trial) => trial.at - 7 * 86400000
export function fitJobs(trial: Trial, counting: Counting) {
  const m = new Model()
  const add = m.add.bind(m)
  for (const w of trial.training) learnSeries(add, w, w.rounds, counting)
  for (const t of trial.traces) {
    const j = t.job
    if (j.scope !== 'lands' || j.ended_at! > cutoff(trial)) continue
    learnJob(add, { ...j, project: t.project! }, j.worked, t.rounds!, true)
  }
  // Take the first reading per stage in each quarter of the job, as on the host.
  const past = { ...trial, traces: trial.traces.filter((t) => t.job.ended_at! <= cutoff(trial)) }
  trialResults(past, counting, m.dump(), false, m)
  // The range's two sides judge readings as the host shows them, the lean
  // already applied: a second pass on the leaned model keeps only its sides.
  const leaned = Object.fromEntries(
    Object.entries(m.dump()).filter(([k]) => /^(job|calib\/job)/.test(k))
  )
  const sides = new Model()
  const keep = (key: string, value: number) => {
    if (/^calib(Up|Down)\//.test(key)) sides.add(key, value)
  }
  trialResults(past, counting, leaned, false, { add: keep } as Model)
  return {
    ...leaned,
    ...Object.fromEntries(Object.entries(sides.dump()).filter(([k]) => /^calib(Up|Down)\/job/.test(k)))
  }
}

export function visibleRounds(rs: JobRound[], now: number) {
  return rs
    .filter(
      (r) => r.began_at <= now && (r.by !== 'master' || (r.ended_at !== null && r.ended_at <= now))
    )
    .map((r) => {
      if (r.ended_at === null || r.ended_at > now)
        return {
          ...r,
          ended_at: null,
          fixed_at: null,
          low: null,
          gap: null,
          passed: null,
          review_ms: null,
          fix_ms: null
        }
      return r.fixed_at === null || r.fixed_at > now ? { ...r, fixed_at: null, fix_ms: null } : r
    })
}

export function trialResults(
  trial: Trial,
  counting: Counting,
  stats = fitJobs(trial, counting),
  remove = false,
  train?: Model
) {
  const turns: Stats = seed.stats
  const m = new Model({ ...turns, ...stats })
  const groups = Map.groupBy(
    trial.traces.filter((t) => t.job.scope === 'lands'),
    (t) => t.job.master_id
  )
  return trial.traces.map((t) => {
    const j = t.job
    if (j.scope !== 'lands') return replayJob(t)
    let started = false
    let before: Shown | undefined
    const times = new Set([
      j.started_at + START_MS,
      ...(t.inputs ?? []).map((r) => r.at),
      ...t.rounds!.flatMap((r) =>
        r.by === 'own' ? [r.began_at, r.ended_at, r.fixed_at] : [r.ended_at]
      )
    ])
    const ticks = [...times].flatMap((at) =>
      at ? [{ at, kind: 'tick' as const, started: 0, worked: null, pct: null, eta: null }] : []
    )
    const rows = [...t.rows, ...ticks].sort((a, b) => a.at - b.at)
    const seen = new Map<string, number>()
    return replayJob({ ...t, rows }, (s) => {
      if (s.left === null && !(s.between && started)) return null
      started = true
      const prior = groups.get(j.master_id)!.filter((a) => a.job.ended_at! < s.at)
      const batch = {
        closed: prior.length,
        reviewed: prior.filter((a) => a.rounds!.length).length,
        master: prior.filter((a) => a.rounds![0]?.by === 'master').length
      }
      const state = t.inputs?.findLast((a) => a.at <= s.at)
      const rounds = visibleRounds(t.rounds!, s.at)
      const facts = {
        type: s.type,
        family: s.family,
        words: t.words,
        tier: s.tier ?? undefined,
        harness: j.harness ?? undefined,
        first: s.turn === 1,
        batch: true,
        steps: state?.steps ?? [],
        worked: s.worked,
        brief: 0,
        steers: 0,
        landing: !!state?.landing && !s.between,
        lands: true
      }
      const work = forecastJob(
        facts,
        m,
        {
          project: t.project!,
          now: s.at,
          worked: s.worked,
          rounds,
          batch,
          turnLeft: s.left ?? undefined,
          asks: state?.asks,
          cap: t.cap,
          betweenSince: s.between ? s.betweenSince : undefined
        },
        counting
      )
      // The host keeps its turn reading where a review is unlikely. The
      // recorded time already includes that turn's actual waits and fit.
      if (!work) {
        if (s.left === null) return null
        const total = s.worked + s.left
        return {
          left: s.left,
          percent: percentOf({ worked: s.worked, total, rate: 0 }, s.at, s.at),
          total
        }
      }
      if (train) {
        const bucket = work.key.split('/')[2]
        const mark = Math.floor((4 * (s.at - j.started_at)) / (j.ended_at! - j.started_at))
        if (seen.get(bucket) !== mark) {
          seen.set(bucket, mark)
          train.add(work.phase, j.ended_at! - s.at)
          calibrate(
            train.add.bind(train),
            work.key,
            { ...work, worked: s.worked },
            j.ended_at! - s.at
          )
        }
      }
      const raw = work.left - (remove ? work.review : 0)
      const minute = (time: number) => Math.round(time / 60000) * 60000
      const at = Math.max(minute(s.at) + 60000, minute(s.at + raw))
      before = settle(
        before,
        {
          at,
          asOf: s.at,
          low: minute(s.at + work.low),
          high: minute(s.at + work.high),
          basis: { from: work.from, samples: work.samples }
        },
        j.started_at,
        s.at
      )!
      const left = before.eta.at - s.at
      const progress = {
        worked: s.worked,
        total: s.worked + (remove ? raw : work.workLeft),
        rate: 0
      }
      return {
        left,
        percent: percentOf(progress, s.at, s.at),
        total: progress.total,
        low: before.eta.low - s.at,
        high: before.eta.high - s.at
      }
    })
  })
}
