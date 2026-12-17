import { activityRoots, section as sidebarSection, finished, type Item as ActivityItem } from '../sidebar/scope'
import { modelLabel } from '../../../lib/threads/agents'
import { refKey, threadKey } from '../../navigation/routes'
import type { CatalogSnapshot, WorkspaceRef } from '../../ports'
import type { ActivityHost, ActivityRow, ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'

export const views = ['Workspaces', 'Catch-up', 'Inspector', 'Timeline'] as const
export type View = (typeof views)[number]
export const filters = ['All', 'Running', 'Unread', 'Review later', 'Waiting', 'Needs you', 'Finished'] as const
export type Filter = (typeof filters)[number]
export type Sort = 'Activity' | 'Newest' | 'Oldest'
export type Criteria = { query: string; scope: string; filter: Filter; minutes: number; sort: Sort }
export const initial: Criteria = { query: '', scope: '', filter: 'All', minutes: 0, sort: 'Activity' }
type Space = { computer?: string; key: string; name: string; target?: WorkspaceRef }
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
  children: Item[]
  pending: ActivityRow['pendingChildren']
  complete: number
  group: ReturnType<typeof sidebarSection>
  state: 'Needs you' | 'Running' | 'Waiting' | 'Finished'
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
    if (group.archived) continue
    for (const target of group.copies) {
      spaces.set(refKey(target), { key: JSON.stringify(group.key), name: group.label, target })
    }
  }
  function spaceOf(target: WorkspaceRef): Space {
    return spaces.get(refKey(target)) ?? { key: JSON.stringify(['native', refKey(target)]), name: target.workspaceId, target }
  }
  const pins = new Map<string, Map<number, Pin>>()
  for (const pin of results?.pins ?? []) {
    const key = threadKey(pin.ref)
    if (!pins.has(key)) pins.set(key, new Map())
    pins.get(key)!.set(pin.ref.seq, pin)
  }
  const hosts = new Map(activity.hosts.map((h) => [h.host, h]))
  const roots = activityRoots(catalog, activity, results, seen, floor)
  const options = new Map<string, Space>()
  function build(source: ActivityItem, master?: Item): Item {
    const { row, unread, pending, project } = source
    const key = threadKey(row.ref)
    const space =
      master?.space ??
      (row.workspace
        ? spaceOf(row.workspace)
        : row.scope === 'work'
          ? { key: 'work', name: 'Work Chats' }
          : { key: 'global', name: 'Chats' })
    const linked = master ? master.linked : row.linkFrom ? spaceOf(row.linkFrom) : undefined
    options.set(space.key, space)
    if (linked) options.set(linked.key, linked)
    const group = sidebarSection(source)
    const item: Item = {
      key,
      row,
      group,
      project,
      unread,
      pending,
      space,
      linked,
      host: hosts.get(row.ref.host),
      master: master?.row.title,
      state: group === 'Needs you' || group === 'Running' || group === 'Waiting' ? group : 'Finished',
      pins: [...(pins.get(key)?.values() ?? [])].sort((a, b) => b.ts - a.ts),
      children: [],
      complete: source.children.filter(finished).length
    }
    item.children = source.children.map((child) => build(child, item))
    return item
  }
  const items = [...roots.values()].map((root) => build(root))
  const names = new Map<string, number>()
  for (const space of options.values()) names.set(space.name, (names.get(space.name) ?? 0) + 1)
  for (const space of options.values()) {
    if (space.target && names.get(space.name)! > 1) space.computer = hosts.get(space.target.host)?.name ?? space.target.host
  }
  return { items, spaces: [...options.values()] }
}

export function flatten(items: Item[], expanded?: Set<string>): Item[] {
  const rows: Item[] = []
  function add(item: Item) {
    rows.push(item)
    if (!expanded || expanded.has(item.key)) item.children.forEach(add)
  }
  items.forEach(add)
  return rows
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
  return item.group ?? 'Finished'
}
const order = ['Needs you', 'Running', 'Unread', 'Waiting', 'Review later', 'Finished']
export function select(items: Item[], criteria: Criteria, now: number) {
  const { scope, filter, minutes, sort } = criteria
  const terms = criteria.query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const counts = Object.fromEntries(filters.map((f) => [f, 0])) as Record<Filter, number>
  const selected: Item[] = []
  // Unfiltered lists count a batch once. Search and saved links must reach
  // the actual child directly, including a child on a different computer.
  const candidates = terms.length ? flatten(items) : items
  for (const item of candidates) {
    if (scope && item.space.key !== scope && item.linked?.key !== scope) continue
    if (terms.length && !matches(item, terms)) continue
    const saved = terms.length ? [item] : flatten([item])
    for (const owner of saved) {
      if (!owner.pins.length || (minutes && owner.pins[0].ts < now - minutes * 60000)) continue
      counts['Review later']++
      if (filter === 'Review later') selected.push(owner)
    }
    if (minutes && item.state === 'Finished' && item.row.updatedAt < now - minutes * 60000) continue
    counts.All++
    counts[item.state]++
    if (item.unread) counts.Unread++
    if (filter === 'All' || filter === item.state || (filter === 'Unread' && item.unread)) selected.push(item)
  }
  selected.sort((a, b) => {
    const rank = sort === 'Activity' ? order.indexOf(section(a)) - order.indexOf(section(b)) : 0
    const stamp = (i: Item) => (filter === 'Review later' ? i.pins[0].ts : i.row.updatedAt)
    return rank || (sort === 'Oldest' ? 1 : -1) * (stamp(a) - stamp(b)) || a.key.localeCompare(b.key)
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
