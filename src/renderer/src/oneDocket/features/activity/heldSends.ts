import { needsHim } from '@shared/work/outboxCount'
import { sendWords } from '@shared/work/threadRecord'
import type { HostItem } from '../../../work/outbox/store'
import { threadWorkspace, type WorkspaceIdentity } from '../../identity'
import { threadKey } from '../../navigation/routes'
import type { ActivitySnapshot, ThreadRef } from './activity'

// The frame imports sidebar scope before the Work features load. Let the
// Overview entry supply its live reader without starting another store.
let readWaiting: () => readonly HostItem[] = () => []
export function registerWaiting(read: () => readonly HostItem[]) {
  readWaiting = read
}

/** A held item's name in a thread's cleared record: where it is held and its id there. */
export const sendId = (item: Pick<HostItem, 'ref'>) => `${item.ref.at}:${item.ref.id}`

// Match against all writers before a workspace filter can hide a duplicate ID.
export function withHeldSends(
  activity: ActivitySnapshot,
  identity: WorkspaceIdentity | undefined,
  waiting: readonly HostItem[] = readWaiting()
) {
  // Older sends can lack a sector. Only follow the writer across
  // computers when the session ID identifies a single thread.
  const writers = new Map<string, string | null>()
  function remember(key: string, writer: string) {
    writers.set(key, !writers.has(key) || writers.get(key) === writer ? writer : null)
  }
  if (waiting.length) for (const row of activity.rows) {
    const writer = threadKey(row.ref)
    const project = identity && threadWorkspace(identity, row)
    remember(JSON.stringify([null, row.ref.sessionId]), writer)
    if (project) remember(JSON.stringify([project, row.ref.sessionId]), writer)
  }
  // A send he cleared by hand stays in the Outbox and leaves its thread's row (`needCleared.send`).
  const cleared = new Map<string, readonly string[]>()
  for (const row of activity.rows) if (row.clearedSends) cleared.set(threadKey(row.ref), row.clearedSends)
  const held = new Map<string, number>()
  const items = new Map<string, HostItem[]>()
  const writerOf = new Map<HostItem, ThreadRef>()
  const refs = new Map(activity.rows.map((row) => [threadKey(row.ref), row.ref]))
  for (const item of waiting) {
    if (!item.sessionId || !needsHim(item)) continue
    const host = identity?.wireHost(item.environmentId) ?? item.environmentId
    const job = item.workspaceId && identity?.groupFor({ host, workspaceId: item.workspaceId })
    const project = item.sector ? 'job:' + item.sector : job && job.kind === 'job' ? job.key : null
    const key = writers.get(JSON.stringify([project, item.sessionId])) ?? threadKey({ host, sessionId: item.sessionId })
    if (cleared.get(key)?.includes(sendId(item))) continue
    held.set(key, (held.get(key) ?? 0) + 1)
    items.set(key, [...(items.get(key) ?? []), item])
    writerOf.set(item, refs.get(key) ?? { host, sessionId: item.sessionId })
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
    if (!own) return row
    // Clear writes each send on the thread that wrote it: the record is that thread's host's.
    const sends = new Map<string, { ref: ThreadRef; sends: string[] }>()
    for (const item of own) {
      const ref = writerOf.get(item)!
      const key = threadKey(ref)
      sends.set(key, { ref, sends: [...(sends.get(key)?.sends ?? []), sendId(item)] })
    }
    return {
      ...row,
      needsYou: true,
      actionPending: true,
      heldNeed: sendWords(own)?.words,
      clear: [...(row.clear ?? []), ...sends.values()]
    }
  })
  return { activity: { ...activity, rows }, held }
}
