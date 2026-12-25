import type { DatabaseSync } from 'node:sqlite'

const MB = 1024 * 1024
export const FILE_BYTES = 25 * MB
export const CALL_BYTES = 100 * MB
export const PAGE_BYTES = 2 * MB
/** A stored page: the publisher's 25 MB (htmlRender.ts) and what the host adds around it. */
export const STORED_PAGE_BYTES = 28 * MB
export const DAILY_BYTES = 500 * MB

const day = () => new Date().toISOString().slice(0, 10)
const full = () => new Error('This thread has filed its 500 MB for today. Try again tomorrow.')
export function checkDaily(db: DatabaseSync, session: string, bytes: number) {
  const used = db.prepare('SELECT bytes FROM resource_daily WHERE session=? AND day=?').get(session, day())
  if (Number(used?.bytes ?? 0) + bytes > DAILY_BYTES) throw full()
}
export function reserveDaily(db: DatabaseSync, session: string, bytes: number) {
  const today = day()
  if (bytes > DAILY_BYTES) throw full()
  // Atomic across simultaneous calls and independent of file renames, Trash and thread deletion.
  const result = db
    .prepare(
      `INSERT INTO resource_daily(session,day,bytes) VALUES(?,?,?)
    ON CONFLICT(session,day) DO UPDATE SET bytes=bytes+excluded.bytes WHERE bytes+excluded.bytes<=?`
    )
    .run(session, today, bytes, DAILY_BYTES)
  if (!result.changes) throw full()
}
