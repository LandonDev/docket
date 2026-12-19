import { needsHim } from '@shared/work/outboxCount'
import { sendWords } from '@shared/work/threadRecord'
import type { HostItem } from '../../../work/outbox/store'
import type { WorkspaceIdentity } from '../../identity'
import { threadKey } from '../../navigation/routes'
import type { ActivitySnapshot } from './activity'

// The frame imports sidebar scope before the Work features load. Let the
// Overview entry supply its live reader without starting another store.
let readWaiting: () => readonly HostItem[] = () => []
export function registerWaiting(read: () => readonly HostItem[]) {
  readWaiting = read
}

// A send counts for its writer's row on the computer whose Outbox lists it, and for no row of another
// computer: the line above the composer keeps the same rule (`writtenUnder`), so a row never says a
// need its open thread cannot show.
export function withHeldSends(
  activity: ActivitySnapshot,
  identity: WorkspaceIdentity | undefined,
  waiting: readonly HostItem[] = readWaiting()
) {
  const held = new Map<string, number>()
  const items = new Map<string, HostItem[]>()
  for (const item of waiting) {
    if (!item.sessionId || !needsHim(item)) continue
    const key = threadKey({ host: identity?.wireHost(item.environmentId) ?? item.environmentId, sessionId: item.sessionId })
    held.set(key, (held.get(key) ?? 0) + 1)
    items.set(key, [...(items.get(key) ?? []), item])
  }
  if (!held.size) return { activity, held }
  // A send an agent wrote is its thread's to answer, as the host's head lists it: each
  // writer's items count for every parent above it, so the row he opens says them.
  const parents = new Map(activity.rows.map((row) => [threadKey(row.ref), row.parent && threadKey(row.parent)]))
  const family = new Map(items)
  for (const [writer, own] of items) {
    const seen = new Set([writer])
    for (let at = parents.get(writer); at && !seen.has(at); at = parents.get(at)) {
      seen.add(at)
      family.set(at, [...(family.get(at) ?? []), ...own])
      held.set(at, (held.get(at) ?? 0) + own.length)
    }
  }
  const rows = activity.rows.map((row) => {
    const own = family.get(threadKey(row.ref))
    return own ? { ...row, needsYou: true, actionPending: true, heldNeed: sendWords(own)?.words } : row
  })
  return { activity: { ...activity, rows }, held }
}
