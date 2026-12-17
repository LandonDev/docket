/**
 * bun scripts/eta-jobs.ts [--at ISO] [--db path] [--write]
 * The fixed cutoff lets a later reader repeat the comparison as long as
 * the source rows survive. --write replaces the two baseline files.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { option, readOnly, replay } from './eta-job-replay'
import { etaReport } from '../src/main/server/eta/report'
import { jobMarks, jobName } from '../src/shared/etaReportWords'
import type { EtaJobScore } from '../src/shared/contract-eta'

const at = Date.parse(option('at', '2026-12-17T19:10:00Z'))
const db = readOnly()
db.exec('BEGIN')
const day = 86_400_000
const lines = [
  '# Expected times through acceptance',
  '',
  'Run the following command from the Docket checkout to reproduce all figures in this file. Omit `--write` to print them without replacing either file.',
  '',
  '```sh',
  `.temp-code/bin/heavy bun scripts/eta-jobs.ts --db /srv/agents/temp-code-data/docket.db --at ${new Date(at).toISOString()} --write`,
  '```',
  '',
  'Both database files open with `mode=ro`. Docket keeps all timing tables in the main file. Later runs can differ when the host prunes old rows, updates a resumed run or archives a thread.',
  '',
  'Each job counts once per row. A build ends at its first recorded landing or hold. A forecast gap counts as done at that instant. Each time cell gives the median absolute miss in minutes, the share within ten minutes and the share done by forecast. The ratio compares the first forecast with actual time left. Silence is the share of elapsed time without a forecast. Progress shows median absolute error in points at 25%, 50% and 75% of elapsed time, with sample counts.',
  ''
]
function row(g: EtaJobScore) {
  const scores = jobMarks.map((k) => {
    const x = g[k]!
    return `${x.miss.toFixed(1)} / ${Math.round(x.withinTen * 100)}% / ${Math.round(x.onTime * 100)}%`
  })
  const pct = [25, 50, 75].map((p) => {
    const mark = g.marks?.find((m) => m.point === p)
    return mark ? `${mark.miss.toFixed(1)} (${mark.jobs})` : '—'
  })
  return '| ' + [jobName(g), g.jobs, ...scores, g.ratio!.toFixed(2), Math.round(g.silent! * 100) + '%', pct.join(' / ')].join(' | ') + ' |'
}

for (const days of [7, 30]) {
  const { jobs, results, coverage } = replay(db, at, days)
  const report = etaReport(db, at, days)
  if (JSON.stringify(report.jobs ?? []) !== JSON.stringify(jobs)) throw new Error('The job report and replay differ')
  const { open, abandoned, untimed } = coverage
  const count = (source: string) => results.filter((r) => r.source === source).length
  const builds = results.filter((r) => r.job.scope === 'lands')
  lines.push(
    `## ${days} days`,
    '',
    `Of ${results.length} completed jobs, ${count('history')} have an opening board forecast and ${count('observations')} use display samples. The other ${count('none')} lack both in the opening run and drop out of the scores. Of ${builds.length} accepted builds, ${builds.filter((r) => r.source === 'none').length} lack both. ${open} build jobs remain open and ${abandoned} ended without acceptance. ${untimed} ${untimed === 1 ? 'thread has' : 'threads have'} a landing turn with no timestamped landing. Those turn numbers never stand in for times.`,
    '',
    '| Jobs | Count | First | 25% | Halfway | 75% | Last | Ratio | Silence | Progress |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...jobs.map(row),
    ''
  )
  if (days === 30 && process.argv.includes('--write')) {
    writeFileSync(new URL('../src/main/server/eta/baseline.json', import.meta.url), JSON.stringify({ at, days, jobs }, null, 2) + '\n')
  }
}

const coverage = db.query(`SELECT min(started_at) AS runs,(SELECT min(at) FROM eta_observations) AS samples FROM eta_runs`).get() as {
  runs: number
  samples: number
}
lines.push(
  '## Coverage and turn comparison',
  '',
  `The first retained run began ${new Date(coverage.runs).toISOString()}. Display samples start ${new Date(coverage.samples).toISOString()}. The 30-day window includes only the records that still exist.`,
  '',
  'The unchanged turn report for the two days before the cutoff follows. Repeat it with the same database and cutoff as above using `bun scripts/eta-report.ts --days 2 --at ' +
    new Date(at).toISOString() +
    '`.',
  ''
)
for (const x of etaReport(db, at, 2).accuracy ?? []) {
  if (x.family || !['board', 'batches'].includes(x.scope)) continue
  lines.push(
    `- ${x.scope === 'board' ? 'Board turns' : 'Whole batches'} · ${x.finishes} finishes · ${[x.first, x.half, x.last].map((g) => g!.miss.toFixed(1)).join(' / ')} min at first, halfway and last.`
  )
}
lines.push('')
// Keep the old examples separate. The earlier study used a thread's last
// turn, which can be hours after the first landing and can change again.
const master = '674cced4-8fbd-42a8-b18c-4b29cfa6b9be'
const cohorts = db
  .query(
    `WITH morning AS (
  SELECT r.ended_at FROM eta_runs r JOIN sessions s ON s.id=r.session_id
  WHERE s.master_id=? AND r.type='implementation' AND r.clean=1 AND r.started_at>=unixepoch('2026-12-17 12:00:00')*1000
  ORDER BY r.ended_at LIMIT 31
), threads AS (
  SELECT session_id, MIN(started_at) AS start, MAX(ended_at) AS finish, COUNT(*) AS turns, SUM(rounds) AS rounds
  FROM eta_runs r JOIN sessions s ON s.id=r.session_id
  WHERE master_id=? AND r.type='implementation' AND r.ended_at<=(SELECT max(ended_at) FROM morning)
    AND (r.started_at<unixepoch('2026-12-17 12:00:00')*1000 OR r.clean=1) GROUP BY session_id HAVING max(first)=1
) SELECT t.*,
  (SELECT MIN(at) FROM batch_timeline WHERE session_id=t.session_id AND kind='landed' AND at>=t.start AND at<=?) AS land,
  (SELECT eta-at FROM eta_history WHERE session_id=t.session_id AND kind='first' AND at BETWEEN t.start AND t.start+300000 ORDER BY at LIMIT 1) AS board,
  (SELECT eta-at FROM eta_history WHERE session_id=t.session_id AND kind='first' AND at<=? ORDER BY at LIMIT 1) AS retained,
  (SELECT eta-at FROM eta_observations WHERE session_id=t.session_id AND started_at=t.start AND eta>at AND at<=t.start+300000 ORDER BY at DESC LIMIT 1) AS five
  FROM threads t ORDER BY start`
  )
  .all(master, master, at, at) as {
  start: number
  finish: number
  turns: number
  rounds: number
  land: number | null
  board: number | null
  retained: number | null
  five: number | null
}[]
function median(values: (number | null)[]) {
  const xs = values.filter((n): n is number => n !== null).sort((a, b) => a - b)
  if (!xs.length) return '—'
  return ((xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 120_000).toFixed(1)
}
const midnight = Date.parse('2026-12-17T00:00:00-06:00')
const today = cohorts.filter((t) => t.start >= midnight && t.turns > 1 && !t.rounds && t.start >= Date.parse('2026-12-17T12:00:00Z'))
const yesterday = cohorts.filter((t) => t.start >= midnight - day && t.start < midnight && t.turns === 1 && t.board !== null && t.land)
lines.push(
  '## Check against the planning examples',
  '',
  'Master `' +
    master +
    '`. All figures below are medians in minutes. December 17 uses the multi-turn builds among the first 31 clean build turns after 06:00 Central, the size of the planning sample. Later turns do not change that comparison. Landing times come from the full snapshot. December 16 uses single-turn builds with a landing and a board forecast in the first five minutes. The older turn record supplies the reviewer burst flag only for this comparison.',
  '',
  '| Cohort | Threads | Earliest board time still kept | Time left five minutes in | Start to first landing | Start to last turn end |',
  '| --- | ---: | ---: | ---: | ---: | ---: |'
)
for (const [name, rows] of [
  ['December 17 returns', today],
  ['December 16 own review', yesterday.filter((t) => t.rounds)],
  ['December 16 without review', yesterday.filter((t) => !t.rounds)]
] as const) {
  lines.push(
    '| ' +
      [
        name,
        rows.length,
        median(rows.map((t) => t.retained)),
        median(rows.map((t) => t.five)),
        median(rows.map((t) => (t.land === null ? null : t.land - t.start))),
        median(rows.map((t) => t.finish - t.start))
      ].join(' | ') +
      ' |'
  )
}
lines.push(
  '',
  'The planning figures describe the database before later returns and further pruning. The earliest surviving board time may belong to a later turn. These comparison columns never enter the job scores.',
  ''
)
db.exec('ROLLBACK')
db.close()
const text = lines.join('\n') + '\n'
if (process.argv.includes('--write')) {
  const git = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim()
  const dir = join(git, '..', '.temp-code', 'reports', 'eta', new Date(at).toISOString().slice(0, 10))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'baseline.md'), text)
}
console.log(text)
