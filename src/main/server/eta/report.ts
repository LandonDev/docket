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

import type { EtaReport, EtaReportOwn } from '@shared/contract-eta'

/** The part of a SQLite handle this reads through: node:sqlite's and bun:sqlite's both have it. */
export interface ReportDb {
  prepare(sql: string): { all(...params: (string | number)[]): unknown[] }
}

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
  const runs = rows<{ family: string; harness: string | null; words: number; worked: number; said: number | null; level: number | null; type: string; first: number; clean: number }>(
    db,
    `SELECT family, harness, words, worked, said, level, type, first, clean FROM eta_runs WHERE ended_at >= ? AND ended_at <= ?`,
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
  const ended: { first: number; firstAt: number; last: number; finish: number }[] = []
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
      if (open && before.length && before[0].at === open.firstAt && r.at >= since && r.at <= now) ended.push({ first: open.first, firstAt: open.firstAt, last: before.reduce((a, b) => (b.at >= a.at ? b : a)).eta, finish: r.at })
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

  const boots = rows<{ at: number }>(db, `SELECT at FROM eta_boots WHERE at >= ? AND at <= ? ORDER BY at`, since, now)
  const kept = rows<{ at: number }>(db, `SELECT MIN(at) AS at FROM eta_boots`)[0]?.at
  const span = kept ? (now - Math.max(kept, since)) / DAY : 0
  return { days, own, board, bootsPerDay: span >= 1 ? boots.length / span : null }
}
