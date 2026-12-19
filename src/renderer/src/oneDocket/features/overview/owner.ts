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
