import { activityRoots, section as sidebarSection, finished, type Item as ActivityItem } from '../sidebar/scope'
import { modelLabel } from '../../../lib/threads/agents'
import { threadKey } from '../../navigation/routes'
import type { WorkspaceRef } from '../../ports'
import { threadWorkspace, type WorkspaceIdentity, type WorkspaceKey } from '../../identity'
import type { ProjectMeta } from '../../../lib/tcserver/types'
import type { HostItem } from '../../../work/outbox/store'
import { needsHim } from '@shared/work/outboxCount'
import type { ActivityHost, ActivityRow, ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'

export const views = ['Workspaces', 'Catch-up', 'Inspector', 'Timeline'] as const
export type View = (typeof views)[number]
export const filters = ['All', 'Running', 'Unread', 'Review later', 'Waiting', 'Needs you', 'Finished'] as const
export type Filter = (typeof filters)[number]
export type Sort = 'Activity' | 'Newest' | 'Oldest'
export type Criteria = { query: string; scope: string; filter: Filter; minutes: number; sort: Sort }
export const initial: Criteria = { query: '', scope: '', filter: 'All', minutes: 0, sort: 'Activity' }
type Space = { key: WorkspaceKey; name: string; target?: WorkspaceRef }
type Pin = ResultsSnapshot['pins'][number]
export type Item = {
  key: string
  row: ActivityRow
  host?: ActivityHost
  space: Space
  repo?: string
  held?: number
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
  identity: WorkspaceIdentity | undefined,
  results: ResultsSnapshot | undefined,
  seen: Record<string, number>,
  floor: number,
  projects: readonly ProjectMeta[] = [],
  waiting: readonly HostItem[] = []
) {
  const spaces = new Map<WorkspaceKey, Space>()
  for (const tab of identity?.tabs ?? []) {
    const row = tab.job ? tab.job.home ?? tab.job.copies[0] : tab.code[0].leader
    spaces.set(tab.key, { key: tab.key, name: tab.label, target: { host: row.environmentId, workspaceId: row.id } })
  }
  function spaceOf(row: ActivityRow): Space | undefined {
    const key = identity && threadWorkspace(identity, row)
    if (identity && !key) return
    if (!row.workspace) return row.scope === 'work' ? { key: 'workChats', name: 'Work Chats' } : { key: 'chats', name: 'Chats' }
    if (key) return spaces.get(key)
    // A caller without an identity snapshot has only native members.
    const { host, workspaceId } = row.workspace
    return { key: row.scope === 'work' ? `job:${host}:${workspaceId}` : `code:${host}:${workspaceId}`,
      name: workspaceId, target: row.workspace }
  }
  const labels = new Map(projects.map(p => [JSON.stringify([p.environmentId, p.workspaceId, p.id]), p.name]))
  // Older sends can lack a sector. Only follow the writer across
  // computers when the session ID identifies a single thread.
  const writers = new Map<string, string | null>()
  function remember(key: string, writer: string) {
    writers.set(key, !writers.has(key) || writers.get(key) === writer ? writer : null)
  }
  if (waiting.length) for (const row of activity.rows) {
    const writer = threadKey(row.ref)
    const project = spaceOf(row)?.key
    remember(JSON.stringify([null, row.ref.sessionId]), writer)
    if (project) remember(JSON.stringify([project, row.ref.sessionId]), writer)
  }
  const held = new Map<string, number>()
  for (const item of waiting) {
    if (!item.sessionId || !needsHim(item)) continue
    const host = identity?.wireHost(item.environmentId) ?? item.environmentId
    const job = item.workspaceId && identity?.groupFor({ host, workspaceId: item.workspaceId })
    const project = item.sector ? 'job:' + item.sector : job && job.kind === 'job' ? job.key : null
    const key = writers.get(JSON.stringify([project, item.sessionId])) ?? threadKey({ host, sessionId: item.sessionId })
    held.set(key, (held.get(key) ?? 0) + 1)
  }
  const pins = new Map<string, Map<number, Pin>>()
  for (const pin of results?.pins ?? []) {
    const key = threadKey(pin.ref)
    if (!pins.has(key)) pins.set(key, new Map())
    pins.get(key)!.set(pin.ref.seq, pin)
  }
  const hosts = new Map(activity.hosts.map((h) => [h.host, h]))
  const rows = held.size ? activity.rows.map(row => held.has(threadKey(row.ref)) ? { ...row, needsYou: true } : row) : activity.rows
  const roots = activityRoots(undefined, { ...activity, rows }, results, seen, floor, row => !!spaceOf(row))

  function build(source: ActivityItem, master?: Item): Item {
    const { row, unread, pending } = source
    const key = threadKey(row.ref)
    const space = master?.space ?? spaceOf(row)!
    spaces.set(space.key, space)
    const native = row.workspace && identity?.groupFor(row.workspace)
    const repo = native?.kind === 'code' && native.key !== space.key ? native.label : undefined
    const project = row.project && labels.get(JSON.stringify([row.environmentId, row.project.workspaceId, row.project.projectId]))
    const group = sidebarSection(source)
    const item: Item = {
      key,
      row,
      group,
      project: project && project !== space.name ? project : repo,
      unread,
      pending,
      space,
      repo,
      held: held.get(key),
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
  return { items, spaces: [...spaces.values()] }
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
  const { row, space, repo, project, master } = item
  const text = [
    row.title,
    row.currentTask,
    row.latestStep,
    project,
    space.name,
    repo,
    master,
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
    if (scope && item.space.key !== scope) continue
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
