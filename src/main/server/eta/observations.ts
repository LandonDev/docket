import type { DatabaseSync } from 'node:sqlite'
import type { ThreadEta } from '@shared/contract-eta'
import { percentOf } from '@shared/etaPercent'
import type { Observation } from './accuracy'
import type { ReadDb } from './jobs'
import type { WorkFacts, WorkLeft } from './work'

/** Rows given their end in one write. A run can hold thousands, each a page of its own beside its two indexes. */
const STEP = 100

/**
 * The open rows owed an end, with it filled in: their run has ended, and the end is still being written down them.
 * Nearly always none, for the price of one empty table. The one place that knows: whoever reads `eta_observations`
 * for a run's end, or for one still open, asks here too.
 */
export function owed(db: ReadDb, sessionId?: string): Owed[] {
  try {
    return db
      .prepare(`SELECT o.id, o.session_id, o.started_at, o.at, o.eta, o.batch, o.shown, o.worked, e.at AS ended_at, e.total, MIN(e.id)
        FROM eta_ends e CROSS JOIN eta_observations o ON o.session_id=e.session_id AND o.batch=e.batch AND o.started_at=e.started_at AND o.ended_at IS NULL AND o.at<=e.at
        ${sessionId === undefined ? '' : 'WHERE e.session_id=?'} GROUP BY o.id ORDER BY o.id`)
      .all(...(sessionId === undefined ? [] : [sessionId])) as Owed[]
  } catch (err) {
    // A file from before the table, read by a command.
    if (/no such table/i.test(String(err))) return []
    throw err
  }
}
type Owed = Observation & { id: number }

type End = { id: number; session_id: string; batch: number; started_at: number; at: number; total: number | null }

/** Samples of the result the host sends, separate from calibration. Keep
 * points without an ETA too. A restart leaves the earlier samples intact.
 * No titles, prompts, task names or wait targets enter this table. */
export class Observations {
  private readonly last = new Map<string, { at: number; state: string }>()
  private readonly insert
  private stamping = false

  constructor(private db: DatabaseSync, private boot: number, private failed: (err: unknown) => void, private pause: () => Promise<void>) {
    db.exec(`CREATE TABLE IF NOT EXISTS eta_observations (
      id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, started_at INTEGER NOT NULL, batch INTEGER NOT NULL,
      at INTEGER NOT NULL, boot INTEGER NOT NULL, worked INTEGER, eta INTEGER, shown INTEGER, floor INTEGER,
      context TEXT NOT NULL, ended_at INTEGER, total INTEGER);
      CREATE INDEX IF NOT EXISTS eta_obs_run ON eta_observations(session_id, batch, started_at, ended_at);
      CREATE INDEX IF NOT EXISTS eta_obs_end ON eta_observations(ended_at);
      CREATE TABLE IF NOT EXISTS eta_ends (
        id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, batch INTEGER NOT NULL, started_at INTEGER NOT NULL, at INTEGER NOT NULL, total INTEGER)`)
    this.insert = db.prepare(`INSERT INTO eta_observations
      (session_id, started_at, batch, at, boot, worked, eta, shown, floor, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    void this.stamp()
  }

  sample(id: string, start: number | null, now: number, eta: ThreadEta | null, status: string, facts?: WorkFacts, work?: WorkLeft | null): void {
    const batch = start === null
    const key = batch ? 'batch:' + id : id
    const p = eta?.progress
    const waits = eta?.basis.waits
    const mark = facts?.milestone
    const state = [start, status, eta?.at, eta?.finishing, p?.floor, !!p, !!eta?.basis.agents, waits?.map(w => w.kind), mark?.kind, mark?.round].join('|')
    const prev = this.last.get(key)
    if (prev && now >= prev.at && now - prev.at < 30_000 && state === prev.state) return
    const worked = facts ? Math.round(facts.worked) : null
    const shown = p && eta ? percentOf(p, eta.asOf, now) : null
    try {
      this.insert.run(id, start ?? 0, Number(batch), now, this.boot, worked, eta?.at ?? null, shown, p?.floor ?? null,
        JSON.stringify({
          status, tier: facts?.tier, from: eta?.basis.from, raw: work?.raw, left: work?.left,
          waits, agents: eta?.basis.agents, finishing: eta?.finishing, phase: mark, capped: facts?.capped,
          noLimit: facts?.noLimit, rounds: facts?.phase?.rounds, excluded: start !== null && worked !== null ? now - start - worked : undefined,
          progress: p, asOf: eta?.asOf
        }))
      this.last.set(key, { at: now, state })
    } catch (err) {
      this.failed(err)
    }
  }

  /** Retain run clocks for replay, but judge every turn at the same acceptance. */
  finishJob(id: string, start: number, at: number, total: number): void {
    this.last.delete(id)
    this.end(id, 0, start, Number.MAX_SAFE_INTEGER, at, total)
  }

  finish(id: string, start: number | null, at: number, total: number | null): void {
    this.last.delete(start === null ? 'batch:' + id : id)
    this.end(id, Number(start === null), start ?? 0, start ?? 0, at, total)
  }

  /** A run of few rows is stamped now. The end of a longer one, or of one whose earlier end is still being written
   *  down, is kept in `eta_ends`, which `stamp` works off. */
  private end(id: string, batch: number, from: number, to: number, at: number, total: number | null): void {
    const run = 'session_id=? AND batch=? AND started_at BETWEEN ? AND ?'
    const open = `${run} AND ended_at IS NULL`
    try {
      const { long } = this.db
        .prepare(`SELECT EXISTS (SELECT 1 FROM eta_ends WHERE ${run}) OR (SELECT COUNT(*) FROM (SELECT 1 FROM eta_observations WHERE ${open} AND at<=? LIMIT ${STEP + 1})) > ${STEP} AS long`)
        .get(id, batch, from, to, id, batch, from, to, at) as { long: number }
      if (!long) this.db.prepare(`UPDATE eta_observations SET ended_at=?, total=? WHERE ${open} AND at<=?`).run(at, total, id, batch, from, to, at)
      else {
        this.db.prepare(`INSERT INTO eta_ends (session_id, batch, started_at, at, total) SELECT DISTINCT session_id, batch, started_at, ?, ? FROM eta_observations WHERE ${open}`).run(at, total, id, batch, from, to)
        void this.stamp()
      }
    } catch (err) {
      this.failed(err)
    }
  }

  /** Writes the ends still kept down their rows, the oldest end first and one whole before the next, a turn of the
   *  loop between two writes. A start goes on with what the last process left. */
  async stamp(): Promise<void> {
    if (this.stamping) return
    this.stamping = true
    try {
      for (let e; (e = this.db.prepare('SELECT * FROM eta_ends ORDER BY id LIMIT 1').get() as End | undefined); ) {
        await this.pause()
        if (!this.db.isOpen) return
        this.db.exec('BEGIN')
        try {
          const { changes } = this.db
            .prepare(`UPDATE eta_observations SET ended_at=?, total=? WHERE id IN (
              SELECT id FROM eta_observations WHERE session_id=? AND batch=? AND started_at=? AND ended_at IS NULL AND at<=? LIMIT ${STEP})`)
            .run(e.at, e.total, e.session_id, e.batch, e.started_at, e.at)
          if (Number(changes) < STEP) this.db.prepare('DELETE FROM eta_ends WHERE id=?').run(e.id)
          this.db.exec('COMMIT')
        } catch (err) {
          this.db.exec('ROLLBACK')
          throw err
        }
      }
    } catch (err) {
      this.failed(err)
    } finally {
      this.stamping = false
    }
  }

  forget(id: string): void {
    this.last.delete(id)
    this.last.delete('batch:' + id)
  }
}
