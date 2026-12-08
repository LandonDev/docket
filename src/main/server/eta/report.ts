/**
 * How good the times are, from what the host kept (docs/agents/etas.md
 * "The report"): threads' own minutes against what their runs took, by
 * model (`eta_runs`, written at each run's end: host.ts `learned`), and
 * the board's times against when threads finished (`eta_history`: the
 * time first said, the time last said, the finish). Numbers only: no
 * title, no word of a thread. Pure over a database handle, so the command
 * (scripts/eta-report.ts, read only) and a test read the same thing.
 */

/** The part of a SQLite handle this reads through: node:sqlite's and bun:sqlite's both have it. */
export interface ReportDb {
  prepare(sql: string): { all(...params: (string | number)[]): unknown[] }
}

/** One model's own minutes over the window: the runs that gave minutes for every step, set against what they took. */
export interface OwnRow {
  family: string
  harness: string
  /** which words asked for the minutes (track.ts ESTIMATE_WORDS_VERSION) */
  words: number
  /** first runs of builds of five minutes or more that came to a clean end, and how many of them gave minutes */
  builds: number
  gave: number
  /** what a run took over what its thread said: the middle, and the 10th and 90th point */
  ratio: number
  low: number
  high: number
  /** the share within twice as said either way, as said and after the host's level as it stood at the run's end */
  within: number
  corrected: number
}

export interface EtaReport {
  days: number
  own: OwnRow[]
  /** the runs whose times the board kept and that finished in the window (a thread taken up again is two); null with none */
  board: {
    runs: number
    /** the share done by the time first said, and by the time last said before the end */
    heldFirst: number
    heldLast: number
    /** what a thread took from the first time said, over what that time allowed: the middle */
    ratio: number
  } | null
  /** how often the host started, a day (`eta_boots`); null where nothing was kept over a day or more */
  bootsPerDay: number | null
}

const DAY = 24 * 3_600_000
const MIN = 60_000

const point = (sorted: readonly number[], p: number): number => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN)
const share = (xs: readonly boolean[]): number => (xs.length ? xs.filter(Boolean).length / xs.length : NaN)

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
  const own: OwnRow[] = [...groups.entries()]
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
        heldFirst: share(ended.map((e) => e.finish <= e.first)),
        heldLast: share(ended.map((e) => e.finish <= e.last)),
        ratio: point(allowed.map((e) => (e.finish - e.firstAt) / (e.first - e.firstAt)).sort((a, b) => a - b), 0.5)
      }
    : null

  const boots = rows<{ at: number }>(db, `SELECT at FROM eta_boots WHERE at >= ? AND at <= ? ORDER BY at`, since, now)
  const kept = rows<{ at: number }>(db, `SELECT MIN(at) AS at FROM eta_boots`)[0]?.at
  const span = kept ? (now - Math.max(kept, since)) / DAY : 0
  return { days, own, board, bootsPerDay: span >= 1 ? boots.length / span : null }
}

const FAMILY: Record<string, string> = { opus: 'Opus', fable: 'Fable', gpt: 'GPT', sonnet: 'Sonnet', muse: 'Muse' }
const HARNESS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', muse: 'Muse Code' }
const times = (x: number): string => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2))
const inTen = (x: number): string => `${Math.round(x * 10)} times in 10`
/** Which sentence asked for the minutes (track.ts ESTIMATE_WORDS_VERSION): a level is one wording's. */
const wording = (words: number): string => (words <= 1 ? 'asked with the first wording' : words === 2 ? 'asked with the wording of 2026-12-07' : `asked with wording ${words}`)

/** The report as the lines he reads: one a model, the board's, the restarts. Says so where nothing was kept. */
export function reportWords(r: EtaReport): string[] {
  const span = `the last ${r.days} days`
  const lines: string[] = []
  const gave = r.own.filter((o) => o.gave > 0)
  if (!gave.length) lines.push(`Threads' own minutes, ${span}: no build that gave minutes for every step has finished.`)
  for (const o of gave) {
    const who = `${FAMILY[o.family] ?? o.family}${o.harness ? ` on ${HARNESS[o.harness] ?? o.harness}` : ''}`
    const long =
      o.ratio >= 0.95 && o.ratio <= 1.05
        ? `ran as said (a run took ${times(o.ratio)} times what its thread said`
        : o.ratio < 1
          ? `ran ${times(1 / o.ratio)} times long (a run took ${times(o.ratio)} of what its thread said`
          : `ran ${times(o.ratio)} times short (a run took ${times(o.ratio)} times what its thread said`
    lines.push(
      `Threads' own minutes, ${span}: ${who} ${long}, ${times(o.low)} to ${times(o.high)} for 8 in 10; ${o.gave} run${o.gave === 1 ? '' : 's'}). Within twice as said ${inTen(o.within)}; ${inTen(o.corrected)} after the host's correction. ${o.gave} of ${o.builds} builds gave minutes (${wording(o.words)}).`
    )
  }
  for (const o of r.own.filter((x) => x.gave === 0)) lines.push(`${FAMILY[o.family] ?? o.family}${o.harness ? ` on ${HARNESS[o.harness] ?? o.harness}` : ''}: none of ${o.builds} builds gave minutes for every step (${wording(o.words)}).`)
  if (r.board) lines.push(`The board's times, ${span}: ${r.board.runs} finished run${r.board.runs === 1 ? '' : 's'}. Done by the time first said ${inTen(r.board.heldFirst)}, by the time last said ${inTen(r.board.heldLast)}${Number.isFinite(r.board.ratio) ? `; in the middle a run took ${times(r.board.ratio)} times what the first time allowed` : ''}.`)
  else lines.push(`The board's times, ${span}: no run with a kept time has finished.`)
  if (r.bootsPerDay !== null) lines.push(`The host started ${times(r.bootsPerDay)} times a day.`)
  return lines
}
