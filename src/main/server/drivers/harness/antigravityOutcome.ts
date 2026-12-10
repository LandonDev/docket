import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * How a turn really ended, from agy's own record of it. `agy acp` reports an
 * upstream failure (a 503, a 401, a limit with its reset time) as a chat
 * message and `end_turn`: nothing on the ACP stream says the turn failed, or
 * when a limit lifts. agy keeps each session's steps in a SQLite file of its
 * own, `<profile>/<app-data>/conversations/<session id>.db`, and ends a failed
 * turn there with an error step whose text names the cause. T3 Code reads
 * that step (AntigravityTurnOutcome.ts at 29426f3); so does this.
 *
 * The one file read in agy's folder, and the limits of that read: opened
 * read-only, only when it is a plain file (never through a link), only the
 * step table, only the last step this turn's prompt added, at most 16 KiB of
 * its text. Never the token file, a setting, or another session's log.
 */

/** CORTEX_STEP_TYPE_ERROR_MESSAGE in agy's trajectory. */
const ERROR_STEP = 17
/** The error's words lead the payload; a Go stack trace follows. */
const MAX_PAYLOAD_BYTES = 16_384
const NATIVE_ID = /^[\w-]+$/

/** The session's log under its profile's app-data folder, or null for an id that is no file name. */
export function sessionLogPath(appDataDir: string, sessionId: string): string | null {
  return NATIVE_ID.test(sessionId) ? join(appDataDir, 'conversations', `${sessionId}.db`) : null
}

function read<T>(file: string, query: (db: DatabaseSync) => T): T | null {
  try {
    if (!lstatSync(file).isFile()) return null
  } catch {
    return null
  }
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    // A log agy holds locked reads as no answer: the turn's end never waits on agy's writer.
    db.exec('PRAGMA busy_timeout = 0')
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'steps'").get()) return null
    return query(db)
  } catch {
    return null
  } finally {
    try {
      db?.close()
    } catch {
      // a handle that never opened
    }
  }
}

/** The last step's index before a prompt goes out: -1 for a session with no log yet, null when the log cannot be read. */
export function lastStepIndex(file: string): number | null {
  try {
    lstatSync(file)
  } catch {
    return -1
  }
  return read(file, (db) => {
    const idx = (db.prepare('SELECT max(idx) AS idx FROM steps').get() as { idx?: unknown } | undefined)?.idx
    return typeof idx === 'number' ? idx : -1
  })
}

/** The text of the turn's last step when that step is an error and the prompt added it (`idx > after`); null otherwise. */
export function errorStepAfter(file: string, after: number): string | null {
  return read(file, (db) => {
    const row = db.prepare('SELECT step_type AS type, substr(step_payload, 1, ?) AS payload FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1').get(MAX_PAYLOAD_BYTES, after) as
      | { type?: unknown; payload?: unknown }
      | undefined
    if (row?.type !== ERROR_STEP) return null
    const payload = row.payload
    if (typeof payload === 'string') return payload
    return payload instanceof Uint8Array ? new TextDecoder().decode(payload) : ''
  })
}
