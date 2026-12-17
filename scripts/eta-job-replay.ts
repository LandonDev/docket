/** bun scripts/eta-job-replay.ts [--days 30] [--at ISO] [--db path] [--write] */
import { Database } from 'bun:sqlite'
import { gzipSync } from 'node:zlib'
import { existsSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { jobAccuracy } from '../src/main/server/eta/accuracy'
import { readJobs, recorded, replayJob, savedResult, type JobForecast } from '../src/main/server/eta/jobReplay'

export function option(name: string, fallback: string): string {
  const i = process.argv.indexOf('--' + name)
  return i < 0 ? fallback : process.argv[i + 1]
}

export function readOnly(file = option('db', '/srv/agents/temp-code-data/docket.db')) {
  const uri = (path: string) => pathToFileURL(path).href + '?mode=ro'
  // SQLITE_OPEN_READONLY | SQLITE_OPEN_URI. The URI flag also covers ATTACH.
  const db = new Database(uri(file), 0x01 | 0x40)
  const cold = file.replace(/\.db$/, '-cold.db')
  if (cold !== file && existsSync(cold)) db.prepare('ATTACH DATABASE ? AS cold').run(uri(cold))
  db.exec('PRAGMA query_only=ON')
  return db
}

export function replay(db: Database, at: number, days: number, forecast: JobForecast = recorded) {
  const { traces, ...coverage } = readJobs(db, at - days * 86_400_000, at)
  const results = traces.map((trace) => (forecast === recorded ? savedResult(trace) : replayJob(trace, forecast)))
  return { at, days, jobs: jobAccuracy(results), traces, results, coverage }
}

if (import.meta.main) {
  const db = readOnly()
  const at = Date.parse(option('at', new Date().toISOString()))
  const { traces, results, ...report } = replay(db, at, Number(option('days', '30')))
  db.close()
  if (process.argv.includes('--write')) {
    writeFileSync(new URL('../src/main/server/eta/jobReplay.fixture.json.gz', import.meta.url), gzipSync(JSON.stringify({ at, days: report.days, traces })))
  }
  console.log(JSON.stringify(report, null, 2))
}
