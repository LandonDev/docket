import { MoveRefused, tableMoveModule, type MoveModule } from './sessionMove'
/**
 * A thread that moves to another host takes its stop with it (sessionMove.ts move modules): the row, his or spent
 * as it was, the night's tries of its tree (`limit_resumes` by the moved root) and when he last wrote to each thread
 * (`limit_heard`). It lands his: the destination never resumes a moved thread by itself, since a Stop pressed on the
 * old host's view may not have reached it; his Continue there does. A host from before this module refuses
 * the move ("this host cannot take the thread's usage-limit rows"), so no stop is left behind or doubled.
 */
export function limitMoveModule(): MoveModule {
  const stops = tableMoveModule('usage-limit', 'limit_stops')
  const heard = tableMoveModule('usage-limit-heard', 'limit_heard')
  type Carried = { table: 'stops' | 'heard' | 'tries'; row: Record<string, string | number | null> }
  return {
    id: 'usage-limit',
    rows: (host, ids) => [
      ...(stops.rows?.(host, ids) ?? []).map((row) => ({ table: 'stops', row })),
      ...(heard.rows?.(host, ids) ?? []).map((row) => ({ table: 'heard', row })),
      ...ids.flatMap((id) =>
        (host.db.prepare(`SELECT root_id, at, session_id, sent FROM limit_resumes WHERE root_id = ?`).all(id) as Record<string, string | number | null>[]).map((row) => ({ table: 'tries', row }))
      )
    ],
    land(host, rows, ctx) {
      const carried = rows as Carried[]
      if (!carried.every((c) => c && typeof c === 'object' && ['stops', 'heard', 'tries'].includes(c.table))) throw new MoveRefused("the thread's usage-limit rows are not this move's")
      // A stop lands his: across a move the host cannot see a Stop through to the thread's new home (a Stop may still
      // be on its way to the old one), so the new host never resumes it by itself; his Continue does (`arrived`).
      stops.land?.(host, carried.filter((c) => c.table === 'stops').map((c) => ({ ...c.row, told: 2 })), ctx)
      heard.land?.(host, carried.filter((c) => c.table === 'heard').map((c) => c.row), ctx)
      const put = host.db.prepare(`INSERT INTO limit_resumes (root_id, at, session_id, sent) VALUES (?, ?, ?, ?)`)
      for (const { row } of carried.filter((c) => c.table === 'tries')) {
        const sessionId = row.session_id ?? null
        if (!ctx.ids.includes(String(row.root_id)) || typeof row.at !== 'number' || (sessionId !== null && !ctx.ids.includes(String(sessionId))))
          throw new MoveRefused("the thread's usage-limit rows are not this move's")
        put.run(String(row.root_id), row.at, sessionId === null ? null : String(sessionId), row.sent === 0 ? 0 : 1)
      }
    },
    drop(host, ids) {
      stops.drop?.(host, ids)
      heard.drop?.(host, ids)
      const st = host.db.prepare(`DELETE FROM limit_resumes WHERE root_id = ?`)
      for (const id of ids) st.run(id)
    }
  }
}
