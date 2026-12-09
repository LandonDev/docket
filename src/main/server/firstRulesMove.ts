import { MoveRefused, type MoveModule } from './sessionMove'

/**
 * The first message's rules his Stop left owed to a thread (`sessions.owes_first`, sessions.ts) move with it. The row
 * carries the column to a host that has it; this module names the obligation in the manifest too, so a host from
 * before it refuses the move ("this host cannot take the thread's first-rules rows") rather than drop it in silence.
 */
export function firstRulesMoveModule(): MoveModule {
  return {
    id: 'first-rules',
    rows: (host, ids) => {
      const q = host.db.prepare(`SELECT owes_first FROM sessions WHERE id = ?`)
      return ids.filter((id) => (q.get(id) as { owes_first?: number } | undefined)?.owes_first === 1).map((id) => ({ session_id: id }))
    },
    land(host, rows, ctx) {
      const put = host.db.prepare(`UPDATE sessions SET owes_first = 1 WHERE id = ?`)
      for (const raw of rows) {
        const id = (raw as { session_id?: unknown } | null)?.session_id
        if (typeof id !== 'string' || !ctx.ids.includes(id)) throw new MoveRefused("the thread's first-rules rows are not this move's")
        put.run(id)
      }
    }
  }
}
