import { activityRoots, batchPass, passWords, section as sidebarSection, type Item as ActivityItem } from '../sidebar/scope'
import { modelLabel } from '../../../lib/threads/agents'
import { threadKey } from '../../navigation/routes'
import type { WorkspaceRef } from '../../ports'
import { threadWorkspace, type CodeGroup, type WorkspaceIdentity, type WorkspaceKey, type WorkspaceTab } from '../../identity'
import type { ProjectMeta } from '../../../lib/tcserver/types'
import type { HostItem } from '../../../work/outbox/store'
import { visibleByDefault } from '../activity/membership'
import { withHeldSends } from '../activity/heldSends'
import { elapsedAt, type ActivityHost, type ActivityRow, type ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'

export const views = ['Workspaces', 'Catch-up', 'Inspector', 'Timeline'] as const
export type View = (typeof views)[number]
export const filters = ['Active', 'All', 'Running', 'Unread', 'Review later', 'Waiting', 'Needs you', 'Finished'] as const
export type Filter = (typeof filters)[number]
export type Sort = 'Activity' | 'Newest' | 'Oldest'
export type Criteria = { query: string; scope: string; filter: Filter; minutes: number; sort: Sort }
export const initial: Criteria = { query: '', scope: '', filter: 'Active', minutes: 0, sort: 'Activity' }
type Space = { key: WorkspaceKey; name: string; target?: WorkspaceRef }
type Pin = ResultsSnapshot['pins'][number]
export type Item = {
  key: string
  row: ActivityRow
  host?: Pick<ActivityHost, 'state'>
  space: Space
  repo?: string
  /** The repo's group when the thread sits in a tab of another name: its mark goes with its name. */
  mark?: CodeGroup
  /** The tab the mark is drawn in, the thread's space: its projects share out the colours. */
  markTab?: WorkspaceTab
  held?: number
  /** What its place line names after the workspace: another repo of the tab, else a LifeOS project. Never a code project. */
  project?: string
  /** Its project's name, code or LifeOS: the search finds by it, and no row draws a code one. */
  filed?: string
  master?: string
  /** Listed apart from its batch, by a search or a save: its place line names its master. */
  apart?: true
  pins: Pin[]
  children: Item[]
  pending: ActivityRow['pendingChildren']
  /** What its batch row says: the pass while one runs, the whole count at rest (sidebar/scope.ts `passWords`). */
  batch: ReturnType<typeof passWords>
  /** Its threads at rest since before the pass now on: no part of what the mini board counts. Empty with no pass on. */
  earlier: readonly string[]
  group: ReturnType<typeof sidebarSection>
  state: 'Needs you' | 'Running' | 'Waiting' | 'Finished'
  orphanResult: boolean
  unseen: boolean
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
  const tabs = new Map(identity?.tabs.map(tab => [tab.key as string, tab]))
  const holds = (tab: WorkspaceTab | undefined, key: string) => !!tab && (tab.key === key || tab.code.some(code => code.key === key))
  // A master's child may run in a repo its master's tab does not hold: its
  // mark then takes the colour of the tab that does, as that side column shows it.
  function markTab(key: string, space: string) {
    const own = tabs.get(space)
    return holds(own, key) ? own : identity?.tabs.find(tab => holds(tab, key)) ?? own
  }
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
  const filed = new Map(projects.map(p => [JSON.stringify([p.environmentId, p.workspaceId, p.id]), p]))
  const { activity: marked, held } = withHeldSends(activity, identity, waiting)
  const pins = new Map<string, Map<number, Pin>>()
  for (const pin of results?.pins ?? []) {
    const key = threadKey(pin.ref)
    if (!pins.has(key)) pins.set(key, new Map())
    pins.get(key)!.set(pin.ref.seq, pin)
  }
  const hosts = new Map(activity.hosts.map((h) => [h.host, { state: h.state }]))
  const roots = activityRoots(undefined, marked, results, seen, floor, row => !!spaceOf(row))

  function build(source: ActivityItem, master?: Item): Item {
    const { row, unread, pending } = source
    const key = threadKey(row.ref)
    const space = master?.space ?? spaceOf(row)!
    spaces.set(space.key, space)
    const native = row.workspace && identity?.groupFor(row.workspace)
    const mark = native?.kind === 'code' && native.key !== space.key ? native : undefined
    const repo = mark?.label
    const project = row.project && filed.get(JSON.stringify([row.environmentId, row.project.workspaceId, row.project.projectId]))
    const group = sidebarSection(source)
    const pass = batchPass(source)
    const item: Item = {
      key,
      row,
      group,
      project: repo ?? (project?.lifeosProjectId && project.name !== space.name ? project.name : undefined),
      filed: project?.name,
      orphanResult: source.orphanResult,
      unseen: source.unseen,
      unread,
      pending,
      space,
      repo,
      mark,
      markTab: mark && markTab(mark.key, space.key),
      held: held.get(key),
      host: hosts.get(row.ref.host),
      master: master?.row.title,
      state: group === 'Needs you' || group === 'Running' || group === 'Waiting' ? group : 'Finished',
      pins: [...(pins.get(key)?.values() ?? [])].sort((a, b) => b.ts - a.ts),
      children: [],
      batch: passWords(pass),
      earlier: pass.total ? source.children.map((child) => threadKey(child.row.ref)).filter((id) => !pass.ids.has(id)) : []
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
  const { row, space, repo, project, filed, master } = item
  const text = [
    row.title,
    row.currentTask,
    row.latestStep,
    project,
    filed,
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
// A list holds a batch thread of its own only when a search or a save found it there.
const alone = (item: Item): Item => (item.master ? { ...item, apart: true } : item)
export function select(items: Item[], criteria: Criteria, now: number, openKey?: string) {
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
      if (filter === 'Review later') selected.push(alone(owner))
    }
    if (minutes && item.state === 'Finished' && item.row.updatedAt < now - minutes * 60000) continue
    // A title or model search reaches settled rows without changing the saved filter.
    const active = terms.length > 0 || visibleByDefault(item, openKey)
    if (active) counts.Active++
    counts.All++
    counts[item.state]++
    if (item.unread) counts.Unread++
    if ((filter === 'Active' && active) || filter === 'All' || filter === item.state || (filter === 'Unread' && item.unread)) selected.push(alone(item))
  }
  selected.sort((a, b) => {
    const rank = sort === 'Activity' ? order.indexOf(section(a)) - order.indexOf(section(b)) : 0
    const stamp = (i: Item) => (filter === 'Review later' ? i.pins[0].ts : i.row.updatedAt)
    return rank || (sort === 'Oldest' ? 1 : -1) * (stamp(a) - stamp(b)) || a.key.localeCompare(b.key)
  })
  // Include the open thread even on a later page or under a folded master.
  const ancestors = new Set<string>()
  function containsOpen(item: Item): boolean {
    if (item.key === openKey) return true
    if (!item.children.some(containsOpen)) return false
    ancestors.add(item.key)
    return true
  }
  const current = openKey && filter === 'Active' && !terms.length ? selected.find(containsOpen) : undefined
  return { selected, counts, current, ancestors }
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
  const elapsed = elapsedAt(item.row, now)
  const eta = liveForecast(item)
  const end = item.state === 'Running' && eta ? eta.at : now
  return {
    elapsed: elapsed == null ? 0 : Math.min(2 / 3, Math.max(0, elapsed / span)),
    forecast: Math.min(1 / 3, Math.max(0, (end - now) / span)),
    completed: Math.min(2 / 3, Math.max(0, 2 / 3 - (now - item.row.updatedAt) / span))
  }
}
