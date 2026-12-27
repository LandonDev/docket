/**
 * How good the times are, from what the host kept (docs/agents/etas.md
 * "The report"): threads' own minutes against what their runs took, by
 * model (`eta_runs`, written at each run's end: host.ts `learned`), and
 * the board's times against when threads finished (`eta_history`: the
 * time first said, the time last said, the finish). Numbers only: no
 * title, no word of a thread; the reader says them (src/shared/
 * etaReportWords.ts). Pure over a database handle, so the host's read
 * (`eta.report`), the command (scripts/eta-report.ts, read only) and a
 * test read the same thing.
 */

import { drift } from './drift'
import baseline from './baseline.json'
import { readJobs, savedResult } from './jobReplay'
import { owed } from './observations'
import { accuracy, jobAccuracy, type RunRow, type Finish, type Reading, type Observation } from './accuracy'
import type { EtaReport, EtaReportOwn, EtaReportRestate } from '@shared/contract-eta'

/** The part of a SQLite handle this reads through: node:sqlite's and bun:sqlite's both have it. */
export interface ReportDb {
  prepare(sql: string): { all(...params: (string | number)[]): unknown[] }
}

/** The percents the report reads back (said about each, within ten points either way). */
const PERCENT_MARKS = [25, 50, 75] as const
const PERCENT_BAND = 10
const DAY = 24 * 3_600_000
const MIN = 60_000

/** A point of a sorted list, and a share of a list: null for an empty one (the wire carries no NaN). */
const point = (sorted: readonly number[], p: number): number | null => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null)
const share = (xs: readonly boolean[]): number | null => (xs.length ? xs.filter(Boolean).length / xs.length : null)

/** A read that answers nothing where the table is not there yet (a host from before it kept the record). Any other fault is the caller's to hear: a busy or damaged file is not "nothing kept". */
function rows<T>(db: ReportDb, sql: string, ...params: (string | number)[]): T[] {
  try {
    return db.prepare(sql).all(...params) as T[]
  } catch (err) {
    if (/no such table/i.test(String((err as Error)?.message ?? err))) return []
    throw err
  }
}

export function etaReport(db: ReportDb, now: number, days = 7): EtaReport {
  const since = now - days * DAY
  const runs = rows<RunRow & { family: string; harness: string | null; words: number; worked: number; said: number | null; level: number | null; type: string; first: number; clean: number }>(
    db,
    `SELECT session_id, started_at, ended_at, tier, family, harness, words, worked, said, level, type, first, clean FROM eta_runs WHERE ended_at >= ? AND ended_at <= ?`,
    since,
    now
  )
  const groups = new Map<string, typeof runs>()
  for (const r of runs) {
    // What the report is of: the work a build's first message asks for, when it came to a clean end and someone waited on it.
    if (r.type !== 'implementation' || !r.first || !r.clean || r.worked < 5 * MIN) continue
    const key = `${r.family}\u0000${r.harness ?? ''}\u0000${r.words}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const own: EtaReportOwn[] = [...groups.entries()]
    .map(([key, of]) => {
      const [family, harness, words] = key.split('\u0000')
      const gave = of.filter((r) => r.said !== null && r.said > 0)
      const ratios = gave.map((r) => r.worked / r.said!).sort((a, b) => a - b)
      return {
        family,
        harness,
        words: Number(words),
        builds: of.length,
        gave: gave.length,
        ratio: point(ratios, 0.5),
        low: point(ratios, 0.1),
        high: point(ratios, 0.9),
        within: share(ratios.map((x) => x >= 0.5 && x <= 2)),
        corrected: share(gave.map((r) => r.worked / (r.said! * (r.level ?? 1))).map((x) => x >= 0.5 && x <= 2))
      }
    })
    .sort((a, b) => b.builds - a.builds)

  // The board: each thread's kept times in order, a run from its first time said to its finish.
  const told = rows<{ session_id: string; at: number; kind: string; eta: number | null }>(db, `SELECT session_id, at, kind, eta FROM eta_history ORDER BY session_id, id`)
  const ended: Finish[] = []
  let open: { id: string; first: number; firstAt: number; said: { eta: number; at: number }[] } | null = null
  for (const r of told) {
    if (open && open.id !== r.session_id) open = null
    // A time already past when it was said is no promise to score: the run is judged from the next one said.
    if (r.kind === 'first' && r.eta !== null) open = r.eta > r.at ? { id: r.session_id, first: r.eta, firstAt: r.at, said: [{ eta: r.eta, at: r.at }] } : null
    else if (r.kind === 'move' && r.eta !== null && open) {
      if (r.eta > r.at) open.said.push({ eta: r.eta, at: r.at })
    } else if (r.kind === 'move' && r.eta !== null && r.eta > r.at) open = { id: r.session_id, first: r.eta, firstAt: r.at, said: [{ eta: r.eta, at: r.at }] }
    else if (r.kind === 'finish') {
      // Only a time said before the finish is set beside it: the last one said is the newest of those.
      const before = open?.said.filter((s) => s.at <= r.at) ?? []
      if (open && before.length && before[0].at === open.firstAt && r.at >= since && r.at <= now) {
        const halfway = (open.firstAt + r.at) / 2
        const last = (rows: typeof before): number => rows.reduce((a, b) => b.at >= a.at ? b : a).eta
        ended.push({ id: open.id, first: open.first, firstAt: open.firstAt, half: last(before.filter(s => s.at <= halfway)), last: last(before), finish: r.at })
      }
      open = null
    }
  }
  const allowed = ended
  const board = ended.length
    ? {
        runs: ended.length,
        heldFirst: share(ended.map((e) => e.finish <= e.first)) ?? 0,
        heldLast: share(ended.map((e) => e.finish <= e.last)) ?? 0,
        ratio: point(allowed.map((e) => (e.finish - e.firstAt) / (e.first - e.firstAt)).sort((a, b) => a - b), 0.5)
      }
    : null

  // Minutes kept true: the asks that went out, the builds that restated, and each restatement of a run that
  // ended in the window set beside that end (when the host reckoned its work would end, just before the
  // restatement and just after: the work left alone, no wait and nothing held, so not the time on the board).
  const asks = rows<{ family: string; harness: string | null; answered: number }>(db, `SELECT family, harness, answered_at IS NOT NULL AS answered FROM eta_asks WHERE at >= ? AND at <= ?`, since, now)
  // The restatements of the runs that ended in the window, whenever in the run they were said (a build that
  // restated eight days ago and ended six days ago restated), each made before that end.
  const said = rows<{ session_id: string; run_started: number; family: string; harness: string | null; before_eta: number | null; after_eta: number | null; ended_at: number; clean: number }>(
    db,
    `SELECT s.session_id, s.run_started, s.family, s.harness, s.before_eta, s.after_eta, r.ended_at, r.clean
       FROM eta_restates s JOIN eta_runs r ON r.session_id = s.session_id AND r.started_at = s.run_started
      WHERE r.ended_at >= ? AND r.ended_at <= ? AND s.at <= r.ended_at`,
    since,
    now
  )
  const built = rows<{ session_id: string; started_at: number; family: string; harness: string | null }>(
    db,
    `SELECT session_id, started_at, family, harness FROM eta_runs WHERE ended_at >= ? AND ended_at <= ? AND type = 'implementation' AND first = 1 AND clean = 1 AND worked >= ?`,
    since,
    now,
    5 * MIN
  )
  const whoKey = (r: { family: string; harness: string | null }): string => `${r.family}\u0000${r.harness ?? ''}`
  const restatedRuns = new Set(said.map((s) => `${s.session_id}\u0000${s.run_started}`))
  const restate: EtaReportRestate[] = [...new Set([...asks, ...said, ...built].map(whoKey))]
    .map((key) => {
      const [family, harness] = key.split('\u0000')
      const mine = <T extends { family: string; harness: string | null }>(xs: T[]): T[] => xs.filter((x) => whoKey(x) === key)
      const judged = mine(said).filter((s) => s.clean === 1 && s.before_eta !== null && s.after_eta !== null)
      const miss = (pick: (s: (typeof judged)[number]) => number): number | null => point(judged.map((s) => Math.abs(pick(s) - s.ended_at)).sort((a, b) => a - b), 0.5)
      const builds = mine(built)
      return {
        family,
        harness,
        asked: mine(asks).length,
        answered: mine(asks).filter((a) => a.answered).length,
        builds: builds.length,
        restated: builds.filter((b) => restatedRuns.has(`${b.session_id}\u0000${b.started_at}`)).length,
        judged: judged.length,
        before: miss((s) => s.before_eta!),
        after: miss((s) => s.after_eta!)
      }
    })
    .filter((r) => r.asked > 0 || r.restated > 0 || r.judged > 0)
    .sort((a, b) => b.asked - a.asked || b.builds - a.builds)

  const boots = rows<{ at: number }>(db, `SELECT at FROM eta_boots WHERE at >= ? AND at <= ? ORDER BY at`, since, now)
  const kept = rows<{ at: number }>(db, `SELECT MIN(at) AS at FROM eta_boots`)[0]?.at
  const span = kept ? (now - Math.max(kept, since)) / DAY : 0
  // The percent: each look at which a run was said one, beside where the run truly was.
  const readings = rows<Reading>(db, `SELECT session_id, started_at, ended_at, said, truth, ${subColumn(db) ? 'sub' : '0 AS sub'} FROM eta_percent WHERE ended_at BETWEEN ? AND ? ORDER BY id`, since, now)
  const observations = rows<Observation>(db, `SELECT session_id, started_at, ended_at, at, eta, batch, shown, worked, total FROM eta_observations WHERE ended_at BETWEEN ? AND ? ORDER BY id`, since, now)
  observations.push(...owed(db).filter((o) => o.ended_at >= since && o.ended_at <= now))
  const scores = accuracy(ended, runs, readings, observations)
  const persistent = new Set(runs.filter(r => r.tier?.startsWith('persistent/')).map(r => `${r.session_id}:${r.started_at}`))
  const looks = readings.filter(r => !r.sub && !persistent.has(`${r.session_id}:${r.started_at}`))
  const percent = {
    // A run is a thread and when it began: two of one thread may end at one recorded instant.
    runs: new Set(looks.map((l) => `${l.session_id}\u0000${l.started_at}`)).size,
    looks: looks.length,
    miss: point(looks.map((l) => Math.abs(l.said - l.truth)).sort((a, b) => a - b), 0.5),
    marks: PERCENT_MARKS.map((said) => {
      const near = looks.filter((l) => Math.abs(l.said - said) <= PERCENT_BAND).map((l) => l.truth).sort((a, b) => a - b)
      return { said, looks: near.length, truth: point(near, 0.5), low: point(near, 0.1), high: point(near, 0.9) }
    })
  }

  // A host from before it kept a record says nothing of it, which is not "none".
  const has = (...tables: string[]): boolean => rows<{ n: number }>(db, `SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN (${tables.map(() => '?').join(', ')})`, ...tables)[0]?.n === tables.length
  // Same first plans and event causes as planShares, across wording versions.
  const plans = has('eta_plans', 'eta_runs', 'eta_asks') ? rows<NonNullable<EtaReport['plans']>[number]>(db, `
    SELECT family, SUM(plans) AS plans, SUM(staged) AS staged, SUM(asks) AS asks, SUM(answered) AS answered
    FROM (
      SELECT p.family, 1 AS plans, p.review_min + p.fix_min + p.land_min > 0 AS staged, 0 AS asks, 0 AS answered
      FROM eta_plans p JOIN eta_runs r ON r.session_id = p.session_id AND r.started_at = p.run_started
      WHERE p.at BETWEEN ? AND ? AND p.kind = 'first' AND r.batch = 1 AND r.type = 'implementation'
      UNION ALL
      SELECT family, 0, 0, 1, answered_at IS NOT NULL FROM eta_asks
      WHERE at BETWEEN ? AND ? AND why IN ('findings', 'scope', 'resumed')
    ) GROUP BY family ORDER BY family`, since, now, since, now) : []
  const results = readJobs(db, days === 7 ? since - 7 * DAY : since, now, true).traces.map(savedResult)
  const jobs = jobAccuracy(results.filter(r => r.job.ended_at! >= since))
  const flags = days === 7 ? drift(results.filter(r => r.source !== 'none').map(({ job, record }) => ({
    family: job.family, tier: job.tier, ended_at: job.ended_at, first_eta: record.first_eta
  })), now) : []
  return { days, own, board, ...(plans.length ? { plans } : {}), ...(flags.length ? { drift: flags } : {}), ...(jobs.length ? { jobs, baseline } : {}), ...(scores.length ? { accuracy: scores } : {}), bootsPerDay: span >= 1 ? boots.length / span : null, ...(has('eta_asks', 'eta_restates') ? { restate } : {}), ...(has('eta_percent') ? { percent } : {}) }
}

/** Whether the percent's table says which looks were a subagent's (host.ts adds the column): the report is of root threads. */
function subColumn(db: ReportDb): boolean {
  try {
    return (db.prepare(`SELECT count(*) AS n FROM pragma_table_info('eta_percent') WHERE name = 'sub'`).all() as { n: number }[])[0]?.n === 1
  } catch {
    return false
  }
}
