import { needsHim, sendWords } from '@shared/work/outboxCount'
import { sessionStore } from '../../../lib/tcserver/store'
import type { SessionMeta } from '../../../lib/tcserver/types'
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

/**
 * What the window knows of a writer that has no row, an archived agent: the threads above it, nearest first,
 * and the sends he cleared on it. The need line of an open thread reads the same chain (`writtenUnder`).
 */
export type Lineage = {
  above(sessionId: string): readonly string[]
  cleared(sessionId: string): readonly string[] | undefined
}
/** What `storeLineage` reads of a meta that may have no row: the activity store tells its readers when one of these moves. */
export const LINEAGE_FIELDS = ['parentId', 'clearedNeed'] as const satisfies readonly (keyof SessionMeta)[]
const storeLineage: Lineage = {
  above: (id) => sessionStore.ancestorsOf(id).slice(1),
  cleared: (id) => sessionStore.metaOf(id)?.clearedNeed?.sends
}

/** A held item's name in a thread's cleared record: where it is held and its id there. */
export const sendId = (item: Pick<HostItem, 'ref'>) => `${item.ref.at}:${item.ref.id}`

const EMPTY_HELD = new Map<string, number>()
type HeldResult = { activity: ActivitySnapshot; held: Map<string, number> }
let lastHeld: {
  activity: ActivitySnapshot
  identity: WorkspaceIdentity | undefined
  waiting: readonly HostItem[]
  metas: readonly unknown[]
  result: HeldResult
} | null = null

// Match against all writers before a workspace filter can hide a duplicate ID.
export function withHeldSends(
  activity: ActivitySnapshot,
  identity: WorkspaceIdentity | undefined,
  waiting: readonly HostItem[] = readWaiting(),
  lineage: Lineage = storeLineage
): HeldResult {
  if (!waiting.length) return { activity, held: EMPTY_HELD }
  const storeMetas = lineage === storeLineage ? sessionStore.metasNamed() : null
  if (
    storeMetas &&
    lastHeld &&
    lastHeld.activity === activity &&
    lastHeld.identity === identity &&
    lastHeld.waiting === waiting &&
    lastHeld.metas === storeMetas
  ) {
    return lastHeld.result
  }
  const activeWaiting: HostItem[] = []
  for (const item of waiting) {
    if (item.sessionId && needsHim(item)) activeWaiting.push(item)
  }
  if (!activeWaiting.length) {
    const res: HeldResult = { activity, held: EMPTY_HELD }
    if (storeMetas) lastHeld = { activity, identity, waiting, metas: storeMetas, result: res }
    return res
  }
  // Collect only the session IDs referenced by actionable waiting sends so we skip
  // computing threadKey/threadWorkspace for thousands of unrelated rows on every tick.
  const directIds = new Set<string>()
  for (const item of activeWaiting) directIds.add(item.sessionId!)
  // Older sends can lack a sector. Only follow the writer across
  // computers when the session ID identifies a single thread.
  const writers = new Map<string, string | null>()
  function remember(key: string, writer: string) {
    writers.set(key, !writers.has(key) || writers.get(key) === writer ? writer : null)
  }
  const cleared = new Map<string, readonly string[]>()
  const refs = new Map<string, ThreadRef>()
  const rowByKey = new Map<string, ActivitySnapshot['rows'][number]>()
  const indexRow = (row: ActivitySnapshot['rows'][number]) => {
    const writer = threadKey(row.ref)
    if (refs.has(writer)) return
    refs.set(writer, row.ref)
    rowByKey.set(writer, row)
    if (row.clearedSends) cleared.set(writer, row.clearedSends)
    const project = identity && threadWorkspace(identity, row)
    remember(`\0${row.ref.sessionId}`, writer)
    if (project) remember(`${project}\0${row.ref.sessionId}`, writer)
  }
  for (const row of activity.rows) {
    if (!directIds.has(row.ref.sessionId)) continue
    indexRow(row)
  }
  // Resolve each waiting item's host, project, and exact writer key first. Only skip
  // ancestor indexing when `refs.has(own)` is true (matching the exact listed check below).
  const resolved = activeWaiting.map((item) => {
    const host = identity?.wireHost(item.environmentId) ?? item.environmentId
    const job = item.workspaceId && identity?.groupFor({ host, workspaceId: item.workspaceId })
    const project = item.sector ? 'job:' + item.sector : job && job.kind === 'job' ? job.key : null
    const own = writers.get(`${project ?? ''}\0${item.sessionId}`) ?? threadKey({ host, sessionId: item.sessionId! })
    return { item, host, project, own }
  })
  let ancestorIds: Set<string> | null = null
  const aboveCache = new Map<string, readonly string[]>()
  for (const { item, own } of resolved) {
    if (refs.has(own)) continue
    const sid = item.sessionId!
    const above = aboveCache.get(sid) ?? lineage.above(sid)
    aboveCache.set(sid, above)
    for (const id of above) {
      if (!directIds.has(id)) {
        ancestorIds ??= new Set()
        ancestorIds.add(id)
      }
    }
  }
  if (ancestorIds) {
    for (const row of activity.rows) {
      if (ancestorIds.has(row.ref.sessionId)) indexRow(row)
    }
  }
  const held = new Map<string, number>()
  const items = new Map<string, HostItem[]>()
  const writerOf = new Map<HostItem, ThreadRef>()
  for (const { item, host, project, own } of resolved) {
    const listed = refs.has(own)
    if ((listed ? cleared.get(own) : lineage.cleared(item.sessionId!))?.includes(sendId(item))) continue
    // An archived writer has no row: its send is said on the nearest thread above it that has one, so the row
    // and the opened thread's line count the same items. A clear is still written on the writer's own record.
    const up = listed
      ? undefined
      : (aboveCache.get(item.sessionId!) ?? lineage.above(item.sessionId!))
          .map((id) => writers.get(`${project ?? ''}\0${id}`) ?? writers.get(`\0${id}`))
          .find((at) => !!at && refs.has(at))
    const key = up ?? own
    held.set(key, (held.get(key) ?? 0) + 1)
    items.set(key, [...(items.get(key) ?? []), item])
    writerOf.set(item, refs.get(own) ?? { host, sessionId: item.sessionId! })
  }
  if (!held.size) {
    const res: HeldResult = { activity, held }
    if (storeMetas) lastHeld = { activity, identity, waiting, metas: storeMetas, result: res }
    return res
  }
  // A send an agent wrote is its thread's to answer, as the host's head lists it: each
  // writer's items count for every parent above it, so the row he opens says them.
  // Only walk/index parents if any matched writer actually has a parent row.
  const family = new Map(items)
  const affectedSessionIds = new Set<string>()
  let hasParentedWriter = false
  for (const writer of items.keys()) {
    const row = rowByKey.get(writer)
    if (row) {
      affectedSessionIds.add(row.ref.sessionId)
      if (row.parent) hasParentedWriter = true
    }
  }
  if (hasParentedWriter) {
    const parents = new Map<string, { key: string; sessionId: string } | null>()
    for (const row of activity.rows) {
      parents.set(threadKey(row.ref), row.parent ? { key: threadKey(row.parent), sessionId: row.parent.sessionId } : null)
    }
    for (const [writer, own] of items) {
      const seen = new Set([writer])
      for (let at = parents.get(writer); at && !seen.has(at.key); at = parents.get(at.key)) {
        seen.add(at.key)
        affectedSessionIds.add(at.sessionId)
        family.set(at.key, [...(family.get(at.key) ?? []), ...own])
        held.set(at.key, (held.get(at.key) ?? 0) + own.length)
      }
    }
  }
  let rows: ActivitySnapshot['rows'] = activity.rows
  for (let i = 0; i < activity.rows.length; i++) {
    const row = activity.rows[i]!
    if (!affectedSessionIds.has(row.ref.sessionId)) continue
    const own = family.get(threadKey(row.ref))
    if (!own) continue
    if (rows === activity.rows) rows = activity.rows.slice()
    // Clear writes each send on the thread that wrote it: the record is that thread's host's.
    const sends = new Map<string, { ref: ThreadRef; sends: string[] }>()
    for (const item of own) {
      const ref = writerOf.get(item)!
      const key = threadKey(ref)
      sends.set(key, { ref, sends: [...(sends.get(key)?.sends ?? []), sendId(item)] })
    }
    ;(rows as ActivitySnapshot['rows'][number][])[i] = {
      ...row,
      needsYou: true,
      actionPending: true,
      heldNeed: sendWords(own)?.words,
      clear: [...(row.clear ?? []), ...sends.values()]
    }
  }
  const res: HeldResult = { activity: rows === activity.rows ? activity : { ...activity, rows }, held }
  if (storeMetas) lastHeld = { activity, identity, waiting, metas: storeMetas, result: res }
  return res
}
