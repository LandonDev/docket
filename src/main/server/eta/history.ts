import type { DatabaseSync } from 'node:sqlite'
import { PAST_MOVES_MAX, type EtaMoveWhy, type EtaPast, type EtaPastMove } from '@shared/contract-eta'
import type { Told } from './estimate'

/**
 * What was said of a batch thread's finish, kept beside what came true
 * (docs/agents/etas.md "The history of a thread's times"): the time first
 * said, each told move, and when its run ended. One row each, written as it
 * happens on the host that runs the thread, so it is there after a restart;
 * the open run's plan (the time as last told) is read back from it, so a
 * move across a restart is still a move.
 *
 * A run is the rows from a `first` to the next `finish`. A thread taken up
 * again after it finished starts another.
 */

type Kind = 'first' | 'move' | 'finish'
interface Row {
  at: number
  kind: Kind
  eta: number | null
  was: number | null
  why: string | null
  step: string | null
  on_step: string | null
  late: number
  pct: number | null
}

/** The most rows kept in memory for a table that will not take them. */
const OWED_MAX = 500

/** How long a history is kept after its last row. */
const KEPT_MS = 90 * 24 * 60 * 60_000

export class EtaHistory {
  /** the open run's plan by thread: the time as last told; null with no run open */
  private readonly plans = new Map<string, Told | null>()
  private readonly pasts = new Map<string, EtaPast | null>()
  /** rows a write could not put down (a busy file), oldest first: written at the next chance, in order, ahead of any later row of their thread */
  private owed: { sessionId: string; at: number; kind: Kind; o: Parameters<EtaHistory['insert']>[3] }[] = []
  /** threads whose owed rows were given up (the table would take none for too long): what the table holds of them is put away at the next chance, so no run reads with another's rows */
  private readonly torn = new Set<string>()

  constructor(
    private readonly db: DatabaseSync,
    private readonly failed: (err: unknown) => void = () => undefined
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS eta_history (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, eta INTEGER, was INTEGER, why TEXT, step TEXT, on_step TEXT, late INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS eta_history_session ON eta_history(session_id, id);
    `)
    // The percent a time was said with (2026-12-08): a table from before it gains the column, and its rows say none.
    const has = (): boolean => (db.prepare(`SELECT name FROM pragma_table_info('eta_history')`).all() as { name: string }[]).some((c) => c.name === 'pct')
    if (!has()) {
      try {
        db.exec(`ALTER TABLE eta_history ADD COLUMN pct INTEGER`)
      } catch (err) {
        // Another process that opened the same file added it between the look and the change: then it is there.
        if (!has()) throw err
      }
    }
  }

  private rows(sessionId: string): Row[] {
    return this.db.prepare(`SELECT at, kind, eta, was, why, step, on_step, late, pct FROM eta_history WHERE session_id = ? ORDER BY id`).all(sessionId) as unknown as Row[]
  }

  private insert(sessionId: string, at: number, kind: Kind, o: { eta?: number; was?: number; why?: string; step?: string; on?: string; late?: boolean; pct?: number } = {}): void {
    this.db
      .prepare(`INSERT INTO eta_history (session_id, at, kind, eta, was, why, step, on_step, late, pct) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(sessionId, at, kind, o.eta ?? null, o.was ?? null, o.why ?? null, o.step ?? null, o.on ?? null, o.late ? 1 : 0, o.pct ?? null)
  }

  private write(sessionId: string, at: number, kind: Kind, o: Parameters<EtaHistory['insert']>[3] = {}): void {
    this.pasts.delete(sessionId)
    // A row that could not be put down is owed: it, and every later row, goes down in order at the next chance
    // (the next write, the half-minute `retry`), so the table never holds a move ahead of the one before it, and
    // the plan in memory, which the master was told from, is the plan a restart reads back.
    this.owed.push({ sessionId, at, kind, o })
    this.retry()
  }

  /** Puts down the rows still owed, oldest first, stopping at the first that will not go. */
  retry(): void {
    try {
      for (const id of [...this.torn]) {
        this.db.prepare(`DELETE FROM eta_history WHERE session_id = ?`).run(id)
        this.torn.delete(id)
        this.pasts.delete(id)
      }
      while (this.owed.length) {
        const row = this.owed[0]
        this.insert(row.sessionId, row.at, row.kind, row.o)
        // The runs before the last one go as a new one starts: a thread keeps its open run and the one before it.
        if (row.kind === 'first') {
          this.db
            .prepare(`DELETE FROM eta_history WHERE session_id = ?1 AND id < (SELECT MAX(id) FROM eta_history WHERE session_id = ?1 AND kind = 'first' AND id < (SELECT MAX(id) FROM eta_history WHERE session_id = ?1 AND kind = 'first'))`)
            .run(row.sessionId)
        }
        this.owed.shift()
        this.pasts.delete(row.sessionId)
      }
    } catch (err) {
      this.failed(err)
      // Not for ever: a table that takes no rows costs those threads their history, whole (a part of one would
      // read as another run's), never the host's memory.
      if (this.owed.length > OWED_MAX) {
        for (const row of this.owed) this.torn.add(row.sessionId)
        this.owed = []
      }
    }
  }

  /** The open run's time as last told; null with no run open (none begun, or the last one finished). */
  plan(sessionId: string): Told | null {
    const held = this.plans.get(sessionId)
    if (held !== undefined) return held
    let plan: Told | null = null
    try {
      const last = this.db.prepare(`SELECT at, kind, eta, late FROM eta_history WHERE session_id = ? ORDER BY id DESC LIMIT 1`).get(sessionId) as unknown as Pick<Row, 'at' | 'kind' | 'eta' | 'late'> | undefined
      if (last && last.kind !== 'finish' && last.eta !== null) plan = { at: last.eta, asOf: last.at, late: !!last.late }
    } catch (err) {
      this.failed(err)
    }
    this.plans.set(sessionId, plan)
    return plan
  }

  /** A time is said for a thread with no run open: its run's first. `pct`: the percent done it was said with, where one was. */
  first(sessionId: string, at: number, eta: number, late: boolean, on?: string, pct?: number): void {
    this.plans.set(sessionId, { at: eta, asOf: at, late })
    this.write(sessionId, at, 'first', { eta, late, on, pct })
  }

  /** A told move of the open run's time. */
  move(sessionId: string, at: number, was: number, eta: number, why: EtaMoveWhy, late: boolean, step?: string, on?: string, pct?: number): void {
    this.plans.set(sessionId, { at: eta, asOf: at, late })
    this.write(sessionId, at, 'move', { eta, was, why, late, step, on, pct })
  }

  /**
   * The thread's run ended: the open run's finish. With no run open (no time was said in it) nothing is added,
   * but for a thread with no row at all: one finish marks that its times are kept and none was ever said.
   */
  finish(sessionId: string, at: number): void {
    const open = this.plan(sessionId)
    this.plans.set(sessionId, null)
    if (open || !this.has(sessionId)) this.write(sessionId, at, 'finish')
  }

  private has(sessionId: string): boolean {
    if (this.owed.some((row) => row.sessionId === sessionId)) return true
    try {
      return !!this.db.prepare(`SELECT 1 FROM eta_history WHERE session_id = ? LIMIT 1`).get(sessionId)
    } catch {
      return true
    }
  }

  /**
   * How the thread's times went, for a thread at rest: the last run a time was said for, from the time first said
   * to that run's end (a later turn that ended with no time said leaves it standing: it is that work's account).
   * `kept` alone where no time was ever said, or the run is still open (stopped mid-turn). Null where nothing was
   * ever kept for the thread.
   */
  past(sessionId: string): EtaPast | null {
    const held = this.pasts.get(sessionId)
    if (held !== undefined) return held
    let past: EtaPast | null = null
    // A row still owed is not in the table, and a torn history is on its way out: kept, and nothing said of it yet.
    if (this.torn.has(sessionId) || this.owed.some((row) => row.sessionId === sessionId)) return { kept: true, moves: [] }
    try {
      const rows = this.rows(sessionId)
      if (rows.length) {
        past = { kept: true, moves: [] }
        const from = rows.findLastIndex((r) => r.kind === 'first' && r.eta !== null)
        const end = from < 0 ? -1 : rows.findIndex((r, i) => i > from && r.kind === 'finish')
        if (end > 0) {
          const first = rows[from]
          const moves = rows.slice(from + 1, end).filter((r) => r.kind === 'move' && r.eta !== null && r.was !== null)
          const shown = moves.slice(-PAST_MOVES_MAX)
          past = {
            kept: true,
            first: { at: first.at, eta: first.eta!, ...(first.on_step ? { on: first.on_step } : {}), ...(first.pct !== null ? { percent: first.pct } : {}) },
            moves: shown.map((r): EtaPastMove => ({ at: r.at, was: r.was!, eta: r.eta!, why: (r.why ?? 'other') as EtaMoveWhy, ...(r.step ? { step: r.step } : {}), ...(r.on_step ? { on: r.on_step } : {}), ...(r.pct !== null ? { percent: r.pct } : {}) })),
            ...(moves.length > shown.length ? { more: moves.length - shown.length } : {}),
            finish: rows[end].at
          }
        }
      }
    } catch (err) {
      this.failed(err)
    }
    this.pasts.set(sessionId, past)
    return past
  }

  forget(sessionIds: readonly string[]): void {
    this.owed = this.owed.filter((row) => !sessionIds.includes(row.sessionId))
    for (const id of sessionIds) {
      this.plans.delete(id)
      this.pasts.delete(id)
      try {
        this.db.prepare(`DELETE FROM eta_history WHERE session_id = ?`).run(id)
      } catch (err) {
        this.failed(err)
      }
    }
  }

  /** Histories whose last row is older than the keep go, at boot. */
  prune(now: number): void {
    this.db.prepare(`DELETE FROM eta_history WHERE session_id IN (SELECT session_id FROM eta_history GROUP BY session_id HAVING MAX(at) < ?)`).run(now - KEPT_MS)
    this.plans.clear()
    this.pasts.clear()
  }
}
