import type { DatabaseSync } from 'node:sqlite'
import type { SessionMeta } from '@shared/events'
import { carriesJob } from '@shared/work/sessionScope'
import { outboxHostOf } from './ctx'
import type { WorkCtx } from '../modules'
import { REQUESTS_TABLE } from './requests'
import { HELD_TABLE } from './store'

/** LifeOS answers for its drafts here once its list came; signed out or off, it holds none this host could send. */
const LIFEOS_UP = ['connecting', 'connected', 'unreachable']

/**
 * Whether the Outbox still holds something for a thread, so the automatic archive leaves it (cold.ts): an item that
 * waits for his press, a failed one he can press again among them, a send he timed or one on its way, and an open
 * request of the thread's. An item that was sent, discarded or went out of date holds nothing. While LifeOS has yet to
 * say what it holds, every thread that carries a job counts as held. `ctx`: null where Work could not start.
 */
export function outboxWaits(db: DatabaseSync, ctx: WorkCtx | null): (thread: SessionMeta) => boolean {
  const ids = new Set<string>()
  const read = (table: string, where: string): void => {
    // A host whose Work never ran has no such table, and nothing in it.
    if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table)) return
    for (const row of db.prepare(`SELECT DISTINCT session_id AS id FROM ${table} WHERE session_id IS NOT NULL AND ${where}`).all() as { id: string }[]) ids.add(row.id)
  }
  read(HELD_TABLE, `state IN ('held', 'live', 'failed', 'scheduled', 'sending')`)
  read(REQUESTS_TABLE, `state = 'open'`)
  const lifeos = ctx && outboxHostOf(ctx)?.outbox.lifeos
  for (const item of lifeos ? lifeos.items() : []) if (item.sessionId) ids.add(item.sessionId)
  const unread = !!lifeos && !lifeos.loaded() && LIFEOS_UP.includes(ctx.lifeos.state?.() ?? 'off')
  return (thread) => ids.has(thread.id) || (unread && carriesJob(thread))
}
