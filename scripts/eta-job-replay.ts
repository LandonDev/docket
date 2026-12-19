/** bun scripts/eta-job-replay.ts [--days 30] [--at ISO] [--db path] [--write] */
import { Database } from 'bun:sqlite'
import { gzipSync, gunzipSync } from 'node:zlib'
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { jobAccuracy } from '../src/main/server/eta/accuracy'
import {
  rangeScore,
  readJobs,
  recorded,
  replayJob,
  savedResult,
  type JobForecast
} from '../src/main/server/eta/jobReplay'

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
  const results = traces.map((trace) =>
    forecast === recorded ? savedResult(trace) : replayJob(trace, forecast)
  )
  return { at, days, jobs: jobAccuracy(results), traces, results, coverage }
}

if (import.meta.main && process.argv.includes('--ranges')) {
  // The range at each mark of a batch build: how often it held the real finish, and its two ends over the time.
  const { trialResults, fitJobs, cutoff } = await import('../src/main/server/eta/jobTrial')
  const trial: import('../src/main/server/eta/jobTrial').Trial = JSON.parse(
    gunzipSync(readFileSync(new URL('../src/main/server/eta/jobReplay.fixture.json.gz', import.meta.url))).toString()
  )
  const seed = option('seed', 'fit') // `committed` (or any other value) scores jobSeed.json
  const stats = seed === 'fit' ? fitJobs(trial, 'all') : (await import('../src/main/server/eta/jobSeed.json')).default
  const results = trialResults(trial, 'all', stats).filter((r) => r.job.scope === 'lands')
  console.log('| Builds | Period | Mark | Jobs | Held | high/left | low/left | truth/left |')
  console.log('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |')
  for (const period of ['full', 'fit', 'week'] as const) {
    const a = results.filter((d) => period === 'full' || (period === 'week') === d.job.ended_at! > cutoff(trial))
    for (const [label, data] of [['all', a], ['reviewed', a.filter((x) => x.reviews?.length)]] as const)
      for (const [mark, c] of Object.entries(rangeScore(data)))
        console.log(`| ${label} | ${period} | ${mark} | ${c.jobs} | ${(100 * c.held).toFixed(0)}% | ${c.high.toFixed(2)} | ${c.low.toFixed(2)} | ${c.truth.toFixed(2)} |`)
  }
} else if (import.meta.main && process.argv.includes('--compare')) {
  const { trialResults, fitJobs, cutoff } = await import('../src/main/server/eta/jobTrial')
  const trial: import('../src/main/server/eta/jobTrial').Trial = JSON.parse(
    gunzipSync(
      readFileSync(new URL('../src/main/server/eta/jobReplay.fixture.json.gz', import.meta.url))
    ).toString()
  )
  const db = readOnly()
  const master = '674cced4-8fbd-42a8-b18c-4b29cfa6b9be'
  const examples = db
    .prepare(
      `WITH morning AS (
    SELECT r.ended_at FROM eta_runs r JOIN sessions s ON s.id=r.session_id
    WHERE s.master_id=? AND r.type='implementation' AND r.clean=1 AND r.started_at>=unixepoch('2026-12-17 12:00:00')*1000
    ORDER BY r.ended_at LIMIT 31)
    SELECT session_id, title, min(started_at) AS start,max(ended_at) AS finish,
    (SELECT eta-at FROM eta_history WHERE session_id=s.id AND kind='first' AND at<=? ORDER BY at LIMIT 1) AS retained
    FROM eta_runs r JOIN sessions s ON s.id=r.session_id
    WHERE master_id=? AND r.type='implementation' AND r.ended_at<=(SELECT max(ended_at) FROM morning)
    AND r.clean=1 GROUP BY session_id HAVING max(first)=1 AND count(*)>1 AND sum(rounds)=0 AND min(started_at)>=unixepoch('2026-12-17 12:00:00')*1000`
    )
    .all(master, trial.at, master) as {
    session_id: string
    title: string
    start: number
    finish: number
    retained: number | null
  }[]
  for (const kind of ['recorded', 'all', 'split'] as const) {
    const stats = kind === 'recorded' ? null : fitJobs(trial, kind)
    if (stats) {
      if (option('seed', '') === kind)
        writeFileSync(
          new URL('../src/main/server/eta/jobSeed.json', import.meta.url),
          JSON.stringify(stats) + '\n'
        )
      console.log(
        kind,
        Object.entries(stats)
          .filter(([k]) =>
            /^job-(score-|burst-)?again\/(gap\/[^/]+|(?:own|master)\/r[12])$/.test(k)
          )
          .map(([k, v]) => k + '=' + v.mean)
          .join(' ')
      )
    }
    const result =
      kind === 'recorded'
        ? trial.traces.map((t) => replayJob(t))
        : trialResults(trial, kind, stats!)
    for (const period of ['fit', 'week', 'full']) {
      const a = result.filter(
        (d) =>
          d.job.scope === 'lands' &&
          (period === 'full' || (period === 'week') === d.job.ended_at! > cutoff(trial))
      )
      for (const [label, data] of [
        ['all', a],
        ['review', a.filter((x) => x.reviews?.length)],
        ['none', a.filter((x) => !x.reviews?.length)]
      ] as const) {
        const s = jobAccuracy(data)[0]
        console.log(
          kind,
          period,
          label,
          s.jobs,
          ...[
            s.first?.miss,
            s.quarter?.miss,
            s.half?.miss,
            s.threeQuarter?.miss,
            s.last?.miss,
            s.ratio,
            s.percent
          ].map((v) => v?.toFixed(2))
        )
      }
    }
    for (const example of examples) {
      const d = result.find(
        (item) =>
          item.job.session_id === example.session_id && item.job.started_at === example.start
      )
      console.log(
        kind,
        example.title,
        ...[
          example.retained,
          d?.record.first_at ? d.forecasts.first - d.record.first_at : null,
          d ? d.job.ended_at! - example.start : null,
          example.finish - example.start
        ].map((ms) => ms == null ? 'missing' : (ms / 60000).toFixed(1))
      )
    }
  }
  db.close()
} else if (import.meta.main) {
  const db = readOnly()
  const at = Date.parse(option('at', new Date().toISOString()))
  const { traces, results, ...report } = replay(db, at, Number(option('days', '30')))
  db.close()
  if (process.argv.includes('--write')) {
    writeFileSync(
      new URL('../src/main/server/eta/jobReplay.fixture.json.gz', import.meta.url),
      gzipSync(JSON.stringify({ at, days: report.days, traces }))
    )
  }
  console.log(JSON.stringify(report, null, 2))
}
