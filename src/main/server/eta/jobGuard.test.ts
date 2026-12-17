import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import type { EtaJobScore } from '@shared/contract-eta'
import { jobAccuracy } from './accuracy'
import baseline from './baseline.json'
import { recorded, replayJob, type JobForecast, type JobTrace } from './jobReplay'

const fixture: { at: number; days: number; traces: JobTrace[] } = JSON.parse(
  gunzipSync(readFileSync(new URL('./jobReplay.fixture.json.gz', import.meta.url))).toString()
)
const date = new Date(fixture.at).toISOString().slice(0, 10)
const scopeOnly = (s: EtaJobScore) => s.family === undefined && s.turns === undefined && s.by === undefined
const cells = ['first', 'quarter', 'half', 'threeQuarter', 'percent'] as const

function regressions(before: EtaJobScore[], after: EtaJobScore[]) {
  const failures: string[] = []
  for (const row of before.filter(scopeOnly)) {
    const next = after.find(s => scopeOnly(s) && s.scope === row.scope)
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

// Until the whole-job forecast ships, replay exactly what the host showed.
const forecast: JobForecast = recorded

it(`guards job misses over ${fixture.days} days ending ${date}`, () => {
  if (Date.now() - fixture.at > 45 * 86_400_000) console.warn(`Refresh the job fixture from ${date} (docs/agents/etas-jobs.md#check-job-forecasts)`)
  expect(fixture.days).toBe(30)
  expect(fixture.at).toBe(baseline.at)
  const jobs = jobAccuracy(fixture.traces.map(trace => replayJob(trace, forecast)))
  expect(regressions(baseline.jobs, jobs)).toEqual([])
  if (process.env.UPDATE_JOB_BASELINE === '1') {
    writeFileSync(new URL('./baseline.json', import.meta.url), JSON.stringify({ at: fixture.at, days: fixture.days, jobs }, null, 2) + '\n')
  }
})

it('allows half a point or minute and rejects a larger miss or lost measurement', () => {
  const score = (miss: number) => ({ scope: 'lands', jobs: 10, percent: miss, half: { miss, withinTen: 1, onTime: 1 } })
  expect(regressions([score(1)], [score(1.5)])).toEqual([])
  expect(regressions([score(1)], [score(1.51)])).toHaveLength(2)
  expect(regressions([score(1)], [{ scope: 'lands', jobs: 10 }])).toHaveLength(2)
})
