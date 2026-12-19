import { markSessionsSeen } from '../../../lib/sessionSeen'
import { sessionStore } from '../../../lib/tcserver/store'
import type { Item } from './model'

/** The thread's record on the host the row names, or nothing when this window holds another thread of that id. */
export function owner({ row }: Pick<Item, 'row'>) {
  const { sessionId, host } = row.ref
  const meta = sessionStore.metaOf(sessionId)
  const current = sessionStore.get(sessionId)
  if (meta?.environmentId !== row.environmentId || sessionStore.hostIdOf(row.environmentId) !== host ||
    (current && (current.id !== sessionId || current.environmentId !== row.environmentId))) return
  return meta
}

type Listed = Pick<Item, 'row' | 'unread' | 'host'> & { children?: readonly Listed[] }

/** Can Mark all read reach this row: unread, on a computer in reach. */
export function markable(item: Pick<Item, 'unread' | 'host'>) {
  return item.unread && item.host?.state === 'online'
}

/**
 * What Mark all read takes of the rows a list shows: each unread thread on a
 * computer in reach whose record still carries the update the row was drawn
 * from. A thread that moved since it was listed is left unread. `at` is the
 * newest of those updates; the host keeps each thread's own (lib/readMarks.ts).
 * A master's mark may be one it holds for a thread of its batch (`hushed`),
 * so the unread threads under a listed row are taken with it.
 */
export function unreadToMark(items: readonly Listed[]) {
  const ids = new Set<string>()
  let at = 0
  const take = (item: Listed) => {
    if (markable(item) && owner(item)?.updatedAt === item.row.updatedAt) {
      ids.add(item.row.ref.sessionId)
      at = Math.max(at, item.row.updatedAt)
    }
    item.children?.forEach(take)
  }
  items.forEach(take)
  return { ids: [...ids], at }
}

/** One press: one write of the read marks, for the rows the list shows. */
export function markAllRead(items: readonly Listed[]) {
  const { ids, at } = unreadToMark(items)
  if (ids.length) markSessionsSeen(ids, at)
  return ids.length
}
