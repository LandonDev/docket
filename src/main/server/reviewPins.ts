import type { DatabaseSync } from 'node:sqlite'
import type { ReviewPinAnswer, ReviewPinsSnapshot, SetReviewPin } from '@shared/contract-reviewPins'
import { VISIBLE, type Store } from './db'
import { registerMoveModule, tableMoveModule } from './sessionMove'
import type { SessionRegistry } from './sessions'

/** One owner's database, shared by all of that owner's clients. The host part
 * of a reference always comes from this host, including after a move. */
export function createReviewPins(
  db: DatabaseSync,
  host: string,
  store: Store,
  registry: SessionRegistry
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS review_pins (
      session_id TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq > 0),
      ts INTEGER NOT NULL CHECK(ts >= 0), PRIMARY KEY(session_id, seq)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS review_pin_revision (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL);
    INSERT OR IGNORE INTO review_pin_revision VALUES (1, 0);
    CREATE TABLE IF NOT EXISTS review_pin_operations (
      id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, revision INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS review_pin_arrival AFTER UPDATE OF moving_from ON sessions
      WHEN OLD.moving_from IS NOT NULL AND NEW.moving_from IS NULL
        AND EXISTS (SELECT 1 FROM review_pins WHERE session_id = NEW.id)
      BEGIN UPDATE review_pin_revision SET revision = revision + 1; END;
  `)
  const version = db.prepare('SELECT revision FROM review_pin_revision')
  const revision = () => version.get()!.revision as number
  const bump = db.prepare('UPDATE review_pin_revision SET revision = revision + 1')
  const listeners = new Set<() => void>()
  const invalidate = () => {
    for (const listener of listeners) listener()
  }

  // Recovery can release a provisional landing without running a move
  // module's claimed hook. In both cases arrived() publishes the first meta.
  const arriving = new Set(
    db
      .prepare(
        `SELECT p.session_id FROM review_pins p JOIN sessions s
    ON s.id = p.session_id WHERE s.moving_from IS NOT NULL`
      )
      .all()
      .map((r) => String(r.session_id))
  )
  const offMeta = registry.onMeta((meta) => {
    if (arriving.delete(meta.id)) invalidate()
  })
  const module = tableMoveModule('review-pins', 'review_pins')
  const drop = db.prepare('DELETE FROM review_pins WHERE session_id = ?')
  const offMove = registerMoveModule(db, {
    ...module,
    land(h, rows, ctx) {
      module.land!(h, rows, ctx)
      for (const row of rows) arriving.add((row as { session_id: string }).session_id)
    },
    drop(_h, ids) {
      let changed = false
      for (const id of ids) {
        arriving.delete(id)
        if (drop.run(id).changes) changed = true
      }
      if (changed) {
        bump.run()
        // The move owns the transaction. Readers must see its final state.
        queueMicrotask(invalidate)
      }
    }
  })

  const rows = db.prepare(`SELECT p.session_id, p.seq, p.ts,
    (EXISTS (SELECT 1 FROM main.events e WHERE e.session_id=p.session_id AND e.seq=p.seq AND e.ts=p.ts)
    OR EXISTS (SELECT 1 FROM cold.events e WHERE e.session_id=p.session_id AND e.seq=p.seq AND e.ts=p.ts)) AS present
    FROM review_pins p JOIN sessions s ON s.id=p.session_id WHERE ${VISIBLE}
    ORDER BY p.ts DESC, p.session_id, p.seq DESC`)
  function list(): ReviewPinsSnapshot {
    const pins: ReviewPinsSnapshot['pins'] = []
    for (const row of rows.all()) {
      const sessionId = String(row.session_id)
      if (registry.knows(sessionId))
        pins.push({
          ref: { host, sessionId, seq: Number(row.seq) },
          ts: Number(row.ts),
          available: !!row.present
        })
    }
    return { revision: revision(), pins }
  }

  const source = db.prepare(`SELECT moving_to FROM sessions WHERE id = ? AND ${VISIBLE}`)
  const operation = db.prepare(
    'SELECT fingerprint, revision FROM review_pin_operations WHERE id = ?'
  )
  const remember = db.prepare('INSERT INTO review_pin_operations VALUES (?, ?, ?)')
  const save = db.prepare('INSERT OR IGNORE INTO review_pins VALUES (?, ?, ?)')
  const remove = db.prepare('DELETE FROM review_pins WHERE session_id = ? AND seq = ?')
  function set({ ref, saved, expectedRevision, operationId }: SetReviewPin): ReviewPinAnswer {
    const { sessionId, seq } = ref
    const fingerprint = JSON.stringify([ref.host, sessionId, seq, saved, expectedRevision])
    const unavailable = (): ReviewPinAnswer => ({ state: 'unavailable', revision: revision() })
    if (
      ref.host !== host ||
      !registry.knows(sessionId) ||
      source.get(sessionId)?.moving_to !== null
    )
      return unavailable()
    const prior = operation.get(operationId)
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('Review operation already used for another change')
      return { state: 'applied', revision: Number(prior.revision) }
    }
    if (expectedRevision !== revision()) return { state: 'conflict', revision: revision() }
    // eventAt flushes the log before reading a single durable row in either tier.
    const row = saved ? store.eventAt(sessionId, seq) : null
    if (
      saved &&
      (!row ||
        row.ephemeral ||
        !(
          row.event.type === 'turn-complete' ||
          (row.event.type === 'assistant-text' && !row.event.delta && row.event.text.trim())
        ))
    )
      return unavailable()

    // No await between checking the revision and recording the operation.
    db.exec('BEGIN IMMEDIATE')
    let changed: boolean
    let next: number
    try {
      changed = !!(row ? save.run(sessionId, seq, row.ts) : remove.run(sessionId, seq)).changes
      if (changed) bump.run()
      next = revision()
      remember.run(operationId, fingerprint, next)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    if (changed) invalidate()
    return { state: 'applied', revision: next }
  }

  return {
    list,
    set,
    onChange(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      offMeta()
      offMove()
      listeners.clear()
    }
  }
}
