import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import type { EtaJobScore } from '@shared/contract-eta'
import { jobAccuracy } from './accuracy'
import baseline from './baseline.json'
import jobSeed from './jobSeed.json'
import { rangeMarks, rangeScore, replayJob, type JobResult } from './jobReplay'
import { trialResults, type Trial } from './jobTrial'

const fixture: Trial = JSON.parse(
  gunzipSync(readFileSync(new URL('./jobReplay.fixture.json.gz', import.meta.url))).toString()
)
const date = new Date(fixture.at).toISOString().slice(0, 10)
const scopeOnly = (s: EtaJobScore) =>
  s.family === undefined && s.turns === undefined && s.by === undefined
const cells = ['first', 'quarter', 'half', 'threeQuarter', 'last', 'percent'] as const

const reviewedScope = 'lands-reviewed'

function reviewedBuilds(results: JobResult[]): EtaJobScore {
  const [builds] = jobAccuracy(results.filter((r) => r.job.scope === 'lands' && r.reviews?.length))
  if (!builds) throw new Error('No reviewed builds in the job replay')
  return { ...builds, scope: reviewedScope }
}

function regressions(before: EtaJobScore[], after: EtaJobScore[]) {
  const failures: string[] = []
  for (const row of before.filter(scopeOnly)) {
    const next = after.find((s) => scopeOnly(s) && s.scope === row.scope)
    if (!next || next.jobs !== row.jobs) failures.push(`${row.scope} job count changed`)
    for (const key of cells) {
      const was = key === 'percent' ? row.percent : row[key]?.miss
      const now = key === 'percent' ? next?.percent : next?.[key]?.miss
      if (was !== undefined && (now === undefined || !Number.isFinite(now) || now > was + 0.5)) {
        failures.push(`${row.scope} ${key}: ${was.toFixed(2)} → ${now?.toFixed(2) ?? 'missing'}`)
      }
    }
  }
  return failures
}

it(`guards job misses over ${fixture.days} days ending ${date}`, () => {
  if (Date.now() - fixture.at > 45 * 86_400_000)
    console.warn(
      `Refresh the job fixture from ${date} (docs/agents/etas-jobs.md#check-job-forecasts)`
    )
  expect(fixture.days).toBe(30)
  expect(fixture.at).toBe(baseline.at)
  const results = trialResults(fixture, 'all', jobSeed, process.env.ETA_REMOVE_ROUNDS === '1')
  expect(baseline.jobs.some((row) => row.scope === reviewedScope)).toBe(true)
  const reviewed = reviewedBuilds(results)
  const jobs = [...jobAccuracy(results), reviewed]
  // Never lose the recorded board's late accuracy even over several baseline updates.
  const board = reviewedBuilds(fixture.traces.map((t) => replayJob(t)))
  for (const key of ['threeQuarter', 'last'] as const) {
    expect(reviewed[key]!.miss, key).toBeLessThanOrEqual(board[key]!.miss)
  }
  expect(regressions(baseline.jobs, jobs)).toEqual([])
  if (process.env.UPDATE_JOB_BASELINE === '1') {
    writeFileSync(
      new URL('./baseline.json', import.meta.url),
      JSON.stringify({ at: fixture.at, days: fixture.days, jobs }, null, 2) + '\n'
    )
  }
})

it('allows half a point or minute and rejects a larger miss or lost measurement', () => {
  const score = (miss: number) => ({
    scope: 'lands',
    jobs: 10,
    percent: miss,
    half: { miss, withinTen: 1, onTime: 1 }
  })
  expect(regressions([score(1)], [score(1.5)])).toEqual([])
  expect(regressions([score(1)], [score(1.51)])).toHaveLength(2)
  expect(regressions([score(1)], [{ scope: 'lands', jobs: 10 }])).toHaveLength(2)
})

it('catches a late loss on reviewed builds even when the total holds', () => {
  const total = { scope: 'lands', jobs: 10 }
  const score = (miss: number) => ({ miss, withinTen: 1, onTime: 1 })
  const reviewed = { scope: reviewedScope, jobs: 6, threeQuarter: score(10), last: score(9) }
  const worse = { ...reviewed, threeQuarter: score(12), last: score(10) }
  expect(regressions([total, reviewed], [total, worse])).toEqual([
    'lands-reviewed threeQuarter: 10.00 → 12.00',
    'lands-reviewed last: 9.00 → 10.00'
  ])
})

/** Every range cell of the fixture's builds that misses its bounds: held the real finish 70–92% of the time, far end at most 3.5 times the time left (4 at the first reading, 3.3 at the half mark). */
export function rangeFailures(results: JobResult[]) {
  const lands = results.filter((r) => r.job.scope === 'lands')
  const failures: string[] = []
  if (rangeScore(lands).first.jobs < 30) failures.push('no ranges measured')
  for (const [label, rs] of [['all', lands], ['reviewed', lands.filter((r) => r.reviews?.length)]] as const) {
    const score = rangeScore(rs)
    for (const mark of rangeMarks) {
      const c = score[mark]
      if (c.jobs < 30) continue
      if (c.held < 0.7 || c.held > 0.92) failures.push(`${label} ${mark} held ${(100 * c.held).toFixed(0)}%`)
      if (c.high > { first: 4, quarter: 3.5, half: 3.3, threeQuarter: 3.5 }[mark]) failures.push(`${label} ${mark} high/left ${c.high.toFixed(2)}`)
    }
  }
  return failures
}

it('keeps each build range narrow and true at every mark', () => {
  expect(rangeFailures(trialResults(fixture, 'all', jobSeed))).toEqual([])
})
