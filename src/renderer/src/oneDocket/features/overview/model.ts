import { rowUnread } from '../../../lib/sidebarRows'
import { unreadCanShow } from '../../../lib/threadStripModel'
import { modelLabel } from '../../../lib/threads/agents'
import { refKey, threadKey } from '../../navigation/routes'
import type { CatalogSnapshot, WorkspaceRef } from '../../ports'
import type { ActivityHost, ActivityRow, ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'

export const views = ['Workspaces', 'Catch-up', 'Inspector', 'Timeline'] as const
export type View = (typeof views)[number]
export const filters = ['All', 'Running', 'Unread', 'Review later', 'Waiting', 'Needs me', 'Finished'] as const
export type Filter = (typeof filters)[number]
export type Sort = 'Activity' | 'Newest' | 'Oldest'
export type Criteria = { query: string; scope: string; filter: Filter; minutes: number; sort: Sort }
export const initial: Criteria = { query: '', scope: '', filter: 'All', minutes: 0, sort: 'Activity' }
type Space = { key: string; name: string; target?: WorkspaceRef }
type Pin = ResultsSnapshot['pins'][number]
export type Item = {
  key: string
  row: ActivityRow
  host?: ActivityHost
  space: Space
  linked?: Space
  project?: string
  master?: string
  pins: Pin[]
  state: 'Needs me' | 'Running' | 'Waiting' | 'Finished'
  unread: boolean
}

export function dataset(
  activity: ActivitySnapshot,
  catalog: CatalogSnapshot | undefined,
  results: ResultsSnapshot | undefined,
  seen: Record<string, number>,
  floor: number
) {
  const spaces = new Map<string, Space>()
  for (const group of [...(catalog?.repos ?? []), ...(catalog?.workspaces ?? [])]) {
    for (const target of group.copies) {
      spaces.set(refKey(target), { key: JSON.stringify(group.key), name: group.label, target })
    }
  }
  function spaceOf(target: WorkspaceRef): Space {
    return spaces.get(refKey(target)) ?? { key: JSON.stringify(['native', refKey(target)]), name: target.workspaceId, target }
  }
  const projects = new Map<string, string>()
  for (const project of catalog?.projects ?? []) {
    if ('label' in project && typeof project.label === 'string')
      for (const copy of project.copies) projects.set(JSON.stringify([refKey(copy), copy.projectId]), project.label)
  }
  const pins = new Map<string, Map<number, Pin>>()
  for (const pin of results?.pins ?? []) {
    const key = threadKey(pin.ref)
    if (!pins.has(key)) pins.set(key, new Map())
    pins.get(key)!.set(pin.ref.seq, pin)
  }
  const hosts = new Map(activity.hosts.map((h) => [h.host, h]))
  const rows = new Map(activity.rows.map((row) => [threadKey(row.ref), row]))
  const items: Item[] = []
  const options = new Map<string, Space>()
  for (const [key, row] of rows) {
    if (row.parentId) continue
    const space = row.workspace
      ? spaceOf(row.workspace)
      : row.scope === 'work'
        ? { key: 'work', name: 'Work Chats' }
        : { key: 'global', name: 'Chats' }
    const linked = row.linkFrom ? spaceOf(row.linkFrom) : undefined
    options.set(space.key, space)
    if (linked) options.set(linked.key, linked)
    const host = hosts.get(row.ref.host)
    const unread = unreadCanShow(row) && row.updatedAt > (seen[row.ref.sessionId] ?? row.readAt ?? floor)
    const state =
      row.needsYou || row.status === 'waiting'
        ? 'Needs me'
        : row.wait || ['queued', 'paused', 'stopped', 'error'].includes(row.status)
          ? 'Waiting'
          : ['running', 'starting', 'watching'].includes(row.status) || row.forecast || row.pendingChildren.length
            ? 'Running'
            : 'Finished'
    items.push({
      key,
      row,
      host,
      space,
      linked,
      state,
      unread: rowUnread({ ...row, unread }),
      master: row.master ? rows.get(threadKey(row.master))?.title : undefined,
      project: row.project ? projects.get(JSON.stringify([refKey(row.project), row.project.projectId])) : undefined,
      pins: [...(pins.get(key)?.values() ?? [])].sort((a, b) => b.ts - a.ts)
    })
  }
  return { items, spaces: [...options.values()] }
}

function matches(item: Item, terms: string[]) {
  const { row, host, space, linked, project, master } = item
  const text = [
    row.title,
    row.currentTask,
    row.latestStep,
    project,
    space.name,
    linked?.name,
    master,
    host?.name,
    row.ref.host,
    row.provider,
    row.model,
    modelLabel(row.provider, row.model),
    row.reasoning,
    row.threadType
  ]
    .join(' ')
    .toLowerCase()
  return terms.every((term) => text.includes(term))
}
export function section(item: Item) {
  return item.state === 'Finished' && item.unread ? 'Unread' : item.state
}
const order = ['Needs me', 'Running', 'Unread', 'Waiting', 'Finished']
export function select(items: Item[], criteria: Criteria, now: number) {
  const { scope, filter, minutes, sort } = criteria
  const terms = criteria.query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const counts = Object.fromEntries(filters.map((f) => [f, 0])) as Record<Filter, number>
  const selected: Item[] = []
  for (const item of items) {
    if (scope && item.space.key !== scope && item.linked?.key !== scope) continue
    if (terms.length && !matches(item, terms)) continue
    if (minutes && item.state === 'Finished' && item.row.updatedAt < now - minutes * 60000) continue
    counts.All++
    counts[item.state]++
    if (item.unread) counts.Unread++
    if (item.pins.length) counts['Review later']++
    if (
      filter === 'All' ||
      filter === item.state ||
      (filter === 'Unread' && item.unread) ||
      (filter === 'Review later' && item.pins.length)
    )
      selected.push(item)
  }
  selected.sort((a, b) => {
    const rank = sort === 'Activity' ? order.indexOf(section(a)) - order.indexOf(section(b)) : 0
    return rank || (sort === 'Oldest' ? 1 : -1) * (a.row.updatedAt - b.row.updatedAt) || a.key.localeCompare(b.key)
  })
  return { selected, counts }
}

export function groupBy(items: Item[], key: (item: Item) => string) {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const id = key(item)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(item)
  }
  return groups
}

export function liveForecast({ row, host }: Item) {
  return host && host.state !== 'offline' && host.state !== 'stale' && !row.heldBy ? row.forecast : null
}

/** Keep the same third of the axis for the future, even when an estimate expires. */
export function timeline(item: Item, now: number, minutes: number) {
  const span = minutes * 60000
  const elapsed = item.row.activeElapsed
  const eta = liveForecast(item)
  const end = item.state === 'Running' && eta ? eta.at : now
  return {
    elapsed: elapsed == null ? 0 : Math.min(2 / 3, Math.max(0, elapsed / span)),
    forecast: Math.min(1 / 3, Math.max(0, (end - now) / span)),
    completed: Math.min(2 / 3, Math.max(0, 2 / 3 - (now - item.row.updatedAt) / span))
  }
}
