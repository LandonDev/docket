import type { DatabaseSync } from 'node:sqlite'
import type { ThreadEta } from '@shared/contract-eta'
import { percentOf } from '@shared/etaPercent'
import type { WorkFacts, WorkLeft } from './work'

/** Samples of the result the host sends, separate from calibration. Keep
 * points without an ETA too. A restart leaves the earlier samples intact.
 * No titles, prompts, task names or wait targets enter this table. */
export class Observations {
  private readonly last = new Map<string, { at: number; state: string }>()
  private readonly insert

  constructor(private db: DatabaseSync, private boot: number, private failed: (err: unknown) => void) {
    db.exec(`CREATE TABLE IF NOT EXISTS eta_observations (
      id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, started_at INTEGER NOT NULL, batch INTEGER NOT NULL,
      at INTEGER NOT NULL, boot INTEGER NOT NULL, worked INTEGER, eta INTEGER, shown INTEGER, floor INTEGER,
      context TEXT NOT NULL, ended_at INTEGER, total INTEGER);
      CREATE INDEX IF NOT EXISTS eta_obs_run ON eta_observations(session_id, batch, started_at, ended_at);
      CREATE INDEX IF NOT EXISTS eta_obs_end ON eta_observations(ended_at)`)
    this.insert = db.prepare(`INSERT INTO eta_observations
      (session_id, started_at, batch, at, boot, worked, eta, shown, floor, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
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
    try {
      this.db.prepare(`UPDATE eta_observations SET ended_at=?, total=? WHERE session_id=? AND batch=0 AND started_at>=? AND ended_at IS NULL AND at<=?`)
        .run(at, total, id, start, at)
    } catch (err) {
      this.failed(err)
    }
  }

  finish(id: string, start: number | null, at: number, total: number | null): void {
    this.last.delete(start === null ? 'batch:' + id : id)
    try {
      this.db.prepare(`UPDATE eta_observations SET ended_at=?, total=? WHERE session_id=? AND batch=? AND started_at=? AND ended_at IS NULL AND at<=?`)
        .run(at, total, id, Number(start === null), start ?? 0, at)
    } catch (err) {
      this.failed(err)
    }
  }

  forget(id: string): void {
    this.last.delete(id)
    this.last.delete('batch:' + id)
  }
}
