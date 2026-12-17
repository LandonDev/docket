import type { DatabaseSync } from 'node:sqlite'
import { whoOf } from './kinds'
import { stagedOf, type Staged } from './staged'
import type { Track } from './track'

/**
 * Each plan a thread said, as numbers (docs/agents/etas-briefs.md "The record"): its first staged list, each
 * restatement with why, the minutes a parent gave a subagent, a master's `plan_threads` call. One row each time,
 * on the host that runs the thread. The next brief reads how a model's stated minutes ran from here and from
 * `eta_runs`; the forecast reads a thread's newest plan (`latest`). No title, task name or status text is kept:
 * a restatement's reason is its class alone.
 */
export type PlanKind = 'first' | 'restate' | 'parent' | 'master'

/** Why a thread restated, read from the status it posted as it did. */
export type PlanWhy = 'scope' | 'harder' | 'findings' | 'blocked' | 'other'

export interface PlanRow {
  id: number
  sessionId: string
  runStarted: number
  at: number
  kind: PlanKind
  buildMin: number
  reviewMin: number
  fixMin: number
  landMin: number
  rounds: number
  tasks: number
  why: PlanWhy | null
  /** the id of the event ask (`eta_asks`) it answered */
  asked: number | null
  words: number
  family: string
  harness: string | null
}

const WHYS: [PlanWhy, RegExp][] = [
  ['blocked', /\b(block\w*|wait\w*|queue\w*|stuck|stall\w*|held|on hold|rate limit\w*|usage limit\w*)\b/i],
  ['findings', /\b(findings?|review\w*|round \d+|council|sol[- ]loop|feedback|sent back|returned)\b/i],
  ['scope', /\b(scope|added|adds|also|extra|grew|grows|grown|expand\w*|more work|new (task|ask|request|instruction|requirement)s?)\b/i],
  ['harder', /\b(hard\w*|slow\w*|longer|fail\w*|broke\w*|bugs?|flak\w+|red|retr\w+|again|unexpected\w*|turns out|deeper|bigger|redo\w*|rewrit\w+)\b/i]
]

/** The class of a restatement's reason; `other` for words that name none, null for no words. */
export function whyOf(text: string | null | undefined): PlanWhy | null {
  if (!text?.trim()) return null
  for (const [why, re] of WHYS) if (re.test(text)) return why
  return 'other'
}

/** A status counts as a restatement's reason when posted within this of it, either side. */
export const WHY_PAIR_MS = 2 * 60_000

/** The reason beside a restatement at `at`: the class of the status posted within two minutes of it. */
export const whyAt = (post: { line: string; at: number } | null | undefined, at: number): PlanWhy | null =>
  post && Math.abs(post.at - at) <= WHY_PAIR_MS ? whyOf(post.line) : null

const KEPT_MS = 90 * 24 * 60 * 60_000
const PRUNE_EVERY = 256

interface Raw {
  id: number
  session_id: string
  run_started: number
  at: number
  kind: PlanKind
  build_min: number
  review_min: number
  fix_min: number
  land_min: number
  rounds: number
  tasks: number
  why: PlanWhy | null
  asked: number | null
  words: number
  family: string
  harness: string | null
}

const row = (r: Raw): PlanRow => ({
  id: r.id,
  sessionId: r.session_id,
  runStarted: r.run_started,
  at: r.at,
  kind: r.kind,
  buildMin: r.build_min,
  reviewMin: r.review_min,
  fixMin: r.fix_min,
  landMin: r.land_min,
  rounds: r.rounds,
  tasks: r.tasks,
  why: r.why,
  asked: r.asked,
  words: r.words,
  family: r.family,
  harness: r.harness
})

const COLUMNS = 'id, session_id, run_started, at, kind, build_min, review_min, fix_min, land_min, rounds, tasks, why, asked, words, family, harness'

export class Plans {
  private inserts = 0

  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS eta_plans (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, run_started INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL,
        build_min REAL NOT NULL, review_min REAL NOT NULL, fix_min REAL NOT NULL, land_min REAL NOT NULL, rounds INTEGER NOT NULL, tasks INTEGER NOT NULL,
        why TEXT, asked INTEGER, words INTEGER NOT NULL, family TEXT NOT NULL, harness TEXT);
      CREATE INDEX IF NOT EXISTS eta_plans_session ON eta_plans(session_id, at);
      CREATE INDEX IF NOT EXISTS eta_plans_at ON eta_plans(at);
    `)
  }

  /**
   * A plan was said: the track's list as it stands (each task's minutes now), or `o.staged` where there is no
   * list (a parent's minutes for a subagent, a master's planned threads). Returns the row's id; null when the
   * plan gives no minutes at all or the table would not take it.
   */
  said(
    meta: Parameters<typeof whoOf>[0] & { id: string },
    track: Pick<Track, 'steps' | 'run' | 'words'> | null,
    at: number,
    kind: PlanKind,
    o: { why?: PlanWhy | null; asked?: number | null; staged?: Staged } = {}
  ): number | null {
    const s = o.staged ?? stagedOf((track?.steps ?? []).map((t) => ({ name: t.name, kind: t.kind, minutes: t.est?.minutes ?? null })))
    if (s.build + s.review + s.fixes + s.landing <= 0) return null
    const who = whoOf(meta)
    try {
      // A first list given a task at a time is one plan: the run's row takes the minutes as they stand.
      const run = track?.run?.startedAt ?? 0
      const first = kind === 'first' ? (this.db.prepare(`SELECT id FROM eta_plans WHERE session_id = ? AND run_started = ? AND kind = 'first'`).get(meta.id, run) as { id: number } | undefined) : undefined
      if (first) {
        this.db
          .prepare(`UPDATE eta_plans SET build_min = ?, review_min = ?, fix_min = ?, land_min = ?, rounds = ?, tasks = ?, asked = COALESCE(asked, ?) WHERE id = ?`)
          .run(s.build, s.review, s.fixes, s.landing, s.rounds, s.tasks, o.asked ?? null, first.id)
        return first.id
      }
      const id = Number(
        this.db
          .prepare(`INSERT INTO eta_plans (session_id, run_started, at, kind, build_min, review_min, fix_min, land_min, rounds, tasks, why, asked, words, family, harness) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(meta.id, track?.run?.startedAt ?? 0, at, kind, s.build, s.review, s.fixes, s.landing, s.rounds, s.tasks, o.why ?? null, o.asked ?? null, track?.words ?? 1, who.family, who.harness ?? null).lastInsertRowid
      )
      if (++this.inserts % PRUNE_EVERY === 0) this.prune(at)
      return id
    } catch {
      // A plan not kept changes no time: the table is a record.
      return null
    }
  }

  /** The newest plan a thread said itself (its first list or a restatement). */
  latest(sessionId: string): PlanRow | null {
    const r = this.db.prepare(`SELECT ${COLUMNS} FROM eta_plans WHERE session_id = ? AND kind IN ('first', 'restate') ORDER BY at DESC, id DESC LIMIT 1`).get(sessionId) as unknown as Raw | undefined
    return r ? row(r) : null
  }

  /** Every plan row of a thread said from `from` up to `to`, oldest first. */
  of(sessionId: string, from: number, to: number): PlanRow[] {
    return (this.db.prepare(`SELECT ${COLUMNS} FROM eta_plans WHERE session_id = ? AND at >= ? AND at <= ? ORDER BY at, id`).all(sessionId, from, to) as unknown as Raw[]).map(row)
  }

  /** Rows older than ninety days go, and those of threads that are gone (where this database holds the threads). */
  prune(now: number): void {
    try {
      this.db.prepare(`DELETE FROM eta_plans WHERE at < ?`).run(now - KEPT_MS)
      if (this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'`).get()) this.db.exec(`DELETE FROM eta_plans WHERE session_id NOT IN (SELECT id FROM sessions)`)
    } catch {
      // Tried again at the next count.
    }
  }
}

const stores = new WeakMap<DatabaseSync, Plans>()

/** The plans kept in `db`: one store a database, its table made at first use. */
export function plansFor(db: DatabaseSync): Plans {
  let p = stores.get(db)
  if (!p) stores.set(db, (p = new Plans(db)))
  return p
}

/** A count out of a whole. */
export interface Share {
  n: number
  of: number
}

/** What the briefs are judged by (scripts/eta-plans.ts), per model family and version of the words. */
export interface PlanShares {
  family: string
  words: number
  /** first runs of builds that ended with minutes said */
  minutes: Share
  /** batch builds whose first plan named a review round, its fixes or the landing */
  staged: Share
  /** asks about an event (findings, new instructions, a long stop) answered with minutes */
  events: Share
  /** how its said minutes ran: the middle of took over said, and the runs behind it */
  level: number | null
  runs: number
}

interface Reader {
  prepare(sql: string): { all(...params: (string | number)[]): unknown[] }
}

/** The shares over the `days` before `now`, from `eta_runs`, `eta_plans` and `eta_asks`: numbers alone. A table not yet made counts nothing. */
export function planShares(db: Reader, now: number, days: number): PlanShares[] {
  const from = now - days * 24 * 60 * 60_000
  const all = <T>(sql: string): T[] => {
    try {
      return db.prepare(sql).all(from) as T[]
    } catch {
      return []
    }
  }
  const out = new Map<string, PlanShares>()
  const at = (family: string, words: number): PlanShares => {
    const key = `${family}/${words}`
    let row = out.get(key)
    if (!row) out.set(key, (row = { family, words, minutes: { n: 0, of: 0 }, staged: { n: 0, of: 0 }, events: { n: 0, of: 0 }, level: null, runs: 0 }))
    return row
  }
  const levels = new Map<PlanShares, number[]>()
  for (const r of all<{ family: string; words: number; said: number | null; level: number | null }>(`SELECT family, words, said, level FROM eta_runs WHERE ended_at >= ? AND type = 'implementation' AND first = 1`)) {
    const row = at(r.family, r.words)
    row.minutes.of++
    if (r.said) row.minutes.n++
    if (r.level && r.level > 0) levels.set(row, [...(levels.get(row) ?? []), r.level])
  }
  for (const [row, list] of levels) {
    list.sort((a, b) => a - b)
    row.level = list[Math.floor(list.length / 2)]
    row.runs = list.length
  }
  for (const r of all<{ family: string; words: number; staged: number }>(
    `SELECT p.family AS family, p.words AS words, (p.review_min + p.fix_min + p.land_min > 0) AS staged FROM eta_plans p JOIN eta_runs r ON r.session_id = p.session_id AND r.started_at = p.run_started
     WHERE p.at >= ? AND p.kind = 'first' AND r.batch = 1 AND r.type = 'implementation'`
  )) {
    const row = at(r.family, r.words)
    row.staged.of++
    if (r.staged) row.staged.n++
  }
  for (const r of all<{ family: string; words: number; answered: number }>(`SELECT family, words, answered_at IS NOT NULL AS answered FROM eta_asks WHERE at >= ? AND why IN ('findings', 'scope', 'resumed')`)) {
    const row = at(r.family, r.words)
    row.events.of++
    if (r.answered) row.events.n++
  }
  return [...out.values()].sort((a, b) => a.family.localeCompare(b.family) || a.words - b.words)
}
