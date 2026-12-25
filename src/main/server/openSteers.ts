import type { DatabaseSync } from 'node:sqlite'
import type { SqlParam } from './dbWorkers'

/**
 * The steers no harness has said it read, found without reading whole logs (sessions.ts `settleSteersAtBoot`).
 *
 * A point is kept in `settings`: the steers open once every row up to its anchors was looked at. Boot starts from it
 * and reads only the rows stored since, off the end of `events`. SQLite gives a new row the highest rowid plus one, so
 * while an anchor row is still where the point saw it, every row stored after it lies past it, whoever wrote it: this
 * build, an older one, an unarchive, a move from another computer. Nothing is written as a steer is stamped, and a
 * point is written behind the work: a crash leaves an older one, and boot reads more rows. With no anchor in place (its
 * thread archived, the file rebuilt), or no point yet, boot reads each recent thread's log whole.
 */
const POINT = 'steers.point'
/** How many threads' newest rows a point holds on to: it stands while one of them is in place. */
const ANCHORS = 32
/** A point further behind than this many row numbers (two busy days of a large host) is left aside at boot: an older
 *  build ran for long in between, and the recent logs are the shorter read. The worker still goes on from it. */
const FAR_BEHIND = 2_000_000
/** Rows a slice of the read behind a point looks at, so no other read waits long for the worker. */
const STEER_SLICE = 50_000
/** The first point is made this long after the host listens: the threads a boot wakes have the disk to themselves till then. */
export const STEER_POINT_AFTER_MS = 5 * 60_000
/** The longest rest between two slices (db.ts `keepSteerPoint`). */
export const STEER_REST_MAX_MS = 5_000

export interface Stamp { session: string; steer: string; seq: number; state: string }
interface Point { anchors: [rowid: number, session: string, seq: number][]; open: Stamp[] }
type Read = (sql: string, params: SqlParam[]) => Promise<Stamp[]>

/** A steer's row, whatever the order of its keys. Nearly every row starts with its type, and is told by its first characters; any
 *  other is parsed. */
const IS_STEER = `(substr(payload, 1, 15) = '{"type":"steer"' OR (substr(payload, 1, 9) <> '{"type":"' AND json_extract(payload, '$.type') = 'steer'))`
const stamps = (table: string, where: string): string =>
  `SELECT session_id AS session, seq, json_extract(payload, '$.steerId') AS steer, json_extract(payload, '$.state') AS state
     FROM ${table} WHERE ${where} AND ${IS_STEER}`

const isOpen = ({ state }: { state: string }): boolean => state === 'sent' || state === 'queued'

/** Each steer's newest stamp, whatever order the rows come in. */
class Newest {
  private readonly byKey = new Map<string, Stamp>()
  constructor(from: Iterable<Stamp> = []) {
    this.add(from)
  }
  add(rows: Iterable<Stamp>): void {
    for (const { session, steer, seq, state } of rows) {
      const key = `${session} ${steer}`
      if (seq >= (this.byKey.get(key)?.seq ?? 0)) this.byKey.set(key, { session, steer, seq, state })
    }
  }
  open(): Stamp[] {
    return [...this.byKey.values()].filter(isOpen)
  }
}

/** The kept point and the rowid its reader goes on from, or null when it no longer stands. */
function standing(db: DatabaseSync): { from: number; open: Stamp[] } | null {
  const kept = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(POINT) as { value: string } | undefined
  if (!kept) return null
  let point: Point
  try {
    point = JSON.parse(kept.value) as Point
  } catch {
    return null
  }
  const there = db.prepare(`SELECT 1 FROM events WHERE rowid = ? AND session_id = ? AND seq = ?`)
  const anchor = point.anchors.find((a) => there.get(...a))
  return anchor ? { from: anchor[0], open: point.open } : null
}

/** The open steers of these threads, by thread, in the order sent. `isCold`: its log is in the cold file, which no point covers. */
export function readOpenSteers(db: DatabaseSync, ids: readonly string[], isCold: (id: string) => boolean, farBehind = FAR_BEHIND): Map<string, string[]> {
  const kept = standing(db)
  const top = (db.prepare(`SELECT MAX(rowid) AS top FROM events`).get() as { top: number | null }).top ?? 0
  const point = kept && top - kept.from <= farBehind ? kept : null
  const newest = new Newest(point?.open)
  const all = (sql: string, param: SqlParam): Stamp[] => db.prepare(sql).all(param) as unknown as Stamp[]
  if (point) newest.add(all(stamps('events', 'rowid > ?'), point.from))
  for (const id of ids) if (!point || isCold(id)) newest.add(all(stamps(isCold(id) ? 'cold.events' : 'events', 'session_id = ?'), id))
  const wanted = new Set(ids)
  const open = new Map<string, string[]>()
  const last = db.prepare(`SELECT state FROM (${stamps('events', 'session_id = ? AND seq >= ?')}) WHERE steer = ? ORDER BY seq DESC LIMIT 1`)
  for (const s of newest.open().sort((a, b) => a.seq - b.seq)) {
    if (!wanted.has(s.session)) continue
    // The log has the last word: an unarchive cut into can store a steer's first stamp again, past a point that saw its last.
    const stamp = isCold(s.session) ? s : (last.get(s.session, s.seq, s.steer) as { state: string } | undefined)
    if (!stamp || !isOpen(stamp)) continue
    open.set(s.session, [...(open.get(s.session) ?? []), s.steer])
  }
  return open
}

/** Move the point up to the rows stored now, read on the worker from the last point (from the first row when none stands). */
export async function keepSteerPoint(db: DatabaseSync, read: Read, slice = STEER_SLICE): Promise<void> {
  const last = standing(db)
  // The anchors are taken before anything is read: a row stored from here on lies past them, and the next reader sees it.
  const newestRow = db.prepare(`SELECT rowid, seq FROM events WHERE session_id = ? ORDER BY seq DESC LIMIT 1`)
  const threads = db.prepare(`SELECT id FROM sessions WHERE archived = 0 ORDER BY updated_at DESC LIMIT ${ANCHORS}`).all() as { id: string }[]
  const anchors = threads
    .flatMap(({ id }): Point['anchors'] => {
      const row = newestRow.get(id) as { rowid: number; seq: number } | undefined
      return row ? [[row.rowid, id, row.seq]] : []
    })
    .sort((a, b) => b[0] - a[0])
  if (!anchors.length) return
  const top = anchors[0]![0]
  const newest = new Newest(last?.open)
  for (let from = last?.from ?? 0; from < top; from += slice) newest.add(await read(stamps('events', 'rowid > ? AND rowid <= ?'), [from, from + slice]))
  const point: Point = { anchors, open: newest.open() }
  db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(POINT, JSON.stringify(point))
}
