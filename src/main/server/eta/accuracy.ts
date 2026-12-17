import type { EtaAccuracy, EtaJobScore } from '@shared/contract-eta'
import { checkpoints, type JobResult } from './jobReplay'

export interface Finish { id: string; first: number; firstAt: number; half: number; last: number; finish: number }
interface Identity { session_id: string; started_at: number; ended_at: number }
export interface RunRow extends Identity { family: string; tier: string | null; type: string }
export interface Reading extends Identity { said: number; truth: number; sub: number }
export interface Observation extends Identity {
  at: number; eta: number | null; batch: number; shown: number | null; worked: number | null; total: number | null
}
type Scope = EtaAccuracy['scope']
type Guess = { said: number; truth: number; displayed: boolean }
interface Group {
  scope: Scope
  tier?: string
  family?: string
  times: Finish[]
  samples: Map<number, Guess[]>
}

export const median = (values: number[]): number => {
  values.sort((a, b) => a - b)
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
}
const score = (times: Finish[], at: 'first' | 'half' | 'last') => {
  const errors = times.map(t => (t[at] - t.finish) / 60_000)
  return {
    miss: median(errors.map(Math.abs)),
    withinTen: errors.filter(x => Math.abs(x) <= 10).length / errors.length,
    onTime: errors.filter(x => x >= 0).length / errors.length
  }
}

const key = (r: Identity): string => JSON.stringify([r.session_id, r.started_at, r.ended_at])

/** Historical board forecasts match an end, never the nearest run. A
 * display sample replaces the legacy series for that run, including gaps. */
export function accuracy(ended: Finish[], runs: RunRow[], readings: Reading[], observations: Observation[]): EtaAccuracy[] {
  const groups = new Map<string, Group>()
  function group(scope: Scope, r?: RunRow): Group {
    const id = JSON.stringify([scope, r?.family, r?.tier])
    const g = groups.get(id) ?? { scope, ...(r?.tier ? { tier: r.tier, family: r.family } : {}), times: [], samples: new Map<number, Guess[]>() }
    groups.set(id, g)
    return g
  }
  function sets(r?: RunRow, sub = false): Group[] {
    const scope = sub || r?.type.startsWith('agent-') ? 'agents' : r?.tier?.startsWith('persistent/') ? 'persistent' : 'threads'
    return r?.tier ? [group(scope), group(scope, r)] : [group(scope)]
  }
  const byEnd = new Map(runs.map(r => [JSON.stringify([r.session_id, r.ended_at]), r]))
  const byRun = new Map(runs.map(r => [key(r), r]))
  for (const t of ended) {
    group('board').times.push(t)
    const r = byEnd.get(JSON.stringify([t.id, t.finish]))
    if (r) for (const g of sets(r)) g.times.push(t)
  }

  const samples = new Map<string, { groups: Group[]; guesses: Guess[] }>()
  const times = new Map<string, Observation[]>()
  for (const o of observations) {
    const id = key(o)
    const r = byRun.get(id)
    if (!o.batch && !r) continue
    if ((o.batch || r?.type.startsWith('agent-')) && o.eta !== null && o.eta > o.at && o.at <= o.ended_at) {
      if (!times.has(id)) times.set(id, [])
      times.get(id)!.push(o)
    }
    // Parallel batch work has no known final active-time denominator.
    if (o.batch || !o.total || o.total < 300_000) continue
    if (!samples.has(id)) samples.set(id, { groups: sets(r), guesses: [] })
    if (o.shown !== null && o.worked !== null && o.worked > 0 && o.worked <= o.total) {
      samples.get(id)!.guesses.push({ said: o.shown, truth: 100 * o.worked / o.total, displayed: true })
    }
  }
  for (const [id, rows] of times) {
    rows.sort((a, b) => a.at - b.at)
    const first = rows[0]
    const halfway = (first.at + first.ended_at) / 2
    const half = rows.filter(o => o.at <= halfway).at(-1)!
    for (const g of first.batch ? [group('batches')] : sets(byRun.get(id), true)) {
      g.times.push({ id, first: first.eta!, firstAt: first.at, half: half.eta!, last: rows.at(-1)!.eta!, finish: first.ended_at })
    }
  }
  const observed = new Set(samples.keys())
  for (const p of readings) {
    const id = key(p)
    if (observed.has(id)) continue
    if (!samples.has(id)) samples.set(id, { groups: sets(byRun.get(id), !!p.sub), guesses: [] })
    samples.get(id)!.guesses.push({ said: p.said, truth: p.truth, displayed: false })
  }
  for (const { groups, guesses } of samples.values()) {
    for (const point of [25, 50, 75]) {
      let best: Guess | undefined
      for (const s of guesses) {
        const distance = Math.abs(s.truth - point)
        if (distance <= 10 && (!best || distance < Math.abs(best.truth - point))) best = s
      }
      if (best) for (const g of groups) {
        if (!g.samples.has(point)) g.samples.set(point, [])
        g.samples.get(point)!.push(best)
      }
    }
  }
  return [...groups.values()].flatMap(({ times, samples, ...label }) => {
    const marks = [...samples].sort(([a], [b]) => a - b).map(([point, xs]) => ({
      point, runs: xs.length, displayed: xs.filter(x => x.displayed).length, miss: median(xs.map(x => Math.abs(x.said - x.truth)))
    }))
    if (Math.max(times.length, ...marks.map(m => m.runs)) < (label.tier ? 5 : 1)) return []
    return [{
      ...label, finishes: times.length, marks,
      ...(times.length ? { first: score(times, 'first'), half: score(times, 'half'), last: score(times, 'last') } : {})
    }]
  })
}

/** Give each job one vote per checkpoint. A missing historical opening
 * cannot be scored. Silence within an observed job can and must be. */
export function jobAccuracy(results: JobResult[]): EtaJobScore[] {
  type Label = Pick<EtaJobScore, 'scope' | 'family' | 'tier' | 'by' | 'rounds' | 'turns'>
  const groups = new Map<string, { label: Label; data: JobResult[] }>()
  function add(label: Label, item: JobResult) {
    const key = JSON.stringify(label)
    if (!groups.has(key)) groups.set(key, { label, data: [] })
    groups.get(key)!.data.push(item)
  }
  for (const item of results) {
    const { job, reviews } = item
    if (!job.closed || job.end === 'given-up' || item.source === 'none') continue
    const { scope, family, tier } = job
    add({ scope }, item)
    add({ scope, family, ...(tier ? { tier } : {}) }, item)
    if (scope === 'lands' || scope === 'batch') {
      if (reviews) add({ scope, by: [...new Set(reviews)].sort().join('+') || 'none', rounds: reviews.length }, item)
      else add({ scope, turns: job.runs }, item)
    }
  }
  const rows: EtaJobScore[] = []
  for (const { label, data } of groups.values()) {
    if (Object.keys(label).length > 1 && data.length < 5) continue
    const row: EtaJobScore = { ...label, jobs: data.length }
    for (const key of checkpoints) {
      const errors = data.map(d => (d.forecasts[key] - d.job.ended_at!) / 60_000)
      row[key] = {
        miss: median(errors.map(Math.abs)),
        withinTen: errors.filter(x => Math.abs(x) <= 10).length / errors.length,
        onTime: errors.filter(x => x >= 0).length / errors.length
      }
    }
    const duration = (d: JobResult) => d.job.ended_at! - d.job.started_at
    row.ratio = median(data.map(d => {
      const at = d.record.first_at ?? d.job.started_at
      return (d.forecasts.first - at) / (d.job.ended_at! - at)
    }))
    row.silent = data.reduce((sum,d) => sum + d.record.silent, 0) / data.reduce((sum,d) => sum + duration(d), 0)
    row.marks = [25,50,75].flatMap(point => {
      const samples = data.flatMap(d => d.progress.filter(m => m.point === point).map(m => m.miss))
      return samples.length ? [{ point, jobs: samples.length, miss: median(samples) }] : []
    })
    row.percent = row.marks.find(m => m.point === 50)?.miss
    rows.push(row)
  }
  return rows.sort((a,b) => Number(Object.keys(a).some(k => ['family','turns','by'].includes(k))) -
    Number(Object.keys(b).some(k => ['family','turns','by'].includes(k))) || b.jobs - a.jobs)
}
