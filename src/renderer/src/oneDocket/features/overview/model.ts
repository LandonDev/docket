import { needsOf, type MasterNeed } from '@shared/mastersRules'
import { SessionStatusSchema } from '@shared/events'
import { activityRoots, batchPass, passCount, section as sidebarSection, working, type Item as ActivityItem } from '../sidebar/scope'
import { boardGroupOf, type BoardGroupId } from '../../../surfaces/threads/master/boardModel'
import { threadKey } from '../../navigation/routes'
import type { ThreadRef, WorkspaceRef } from '../../ports'
import { threadWorkspace, type CodeGroup, type WorkspaceIdentity, type WorkspaceKey } from '../../identity'
import type { ProjectMeta } from '../../../lib/tcserver/types'
import type { HostItem } from '../../../work/outbox/store'
import { withHeldSends } from '../activity/heldSends'
import { clearedReader, type ActivityHost, type ActivityRow, type ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'
import { ONE_WORDS } from '../../words'

/** Overview's two views, and nothing else: what is at work, and what waits on him. It opens on the first. */
export const views = ['Running', 'Needs you'] as const
export type View = (typeof views)[number]
export type Space = { key: WorkspaceKey; name: string; target?: WorkspaceRef }
type Pin = ResultsSnapshot['pins'][number]
export type Item = {
  key: string
  row: ActivityRow
  host?: Pick<ActivityHost, 'state'>
  space: Space
  repo?: string
  /** The repo's group when the thread sits in a tab of another name: its mark goes with its name. */
  mark?: CodeGroup
  held?: number
  /** What its place line names after the workspace: another repo of the tab, else a LifeOS project. Never a code project. */
  project?: string
  master?: string
  /** Listed apart from its batch, in Needs you or a panel he picked: its place line names its master. */
  apart?: true
  pins: Pin[]
  children: Item[]
  pending: ActivityRow['pendingChildren']
  /** A master's count on its progress line, the side column's words (sidebar/scope.ts `passCount`): "2/4 threads"
   *  while a pass runs, the whole count between passes. */
  count: string
  /** The pass now on, counted: its threads at rest with their result, of its threads. Zero of zero with none on. */
  pass: { done: number; total: number }
  /** The threads of the pass now on, by key: the ones a master's block asks times for. Empty with none on. */
  inPass: readonly string[]
  group: ReturnType<typeof sidebarSection>
  /** Something of its family is at work, whatever else it asks of him (sidebar/scope.ts `working`). */
  working: boolean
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
  for (const tab of identity?.tabs ?? []) {
    const row = tab.job ? tab.job.home ?? tab.job.copies[0] : tab.code[0].leader
    spaces.set(tab.key, { key: tab.key, name: tab.label, target: { host: row.environmentId, workspaceId: row.id } })
  }
  function spaceOf(row: ActivityRow): Space | undefined {
    const key = identity && threadWorkspace(identity, row)
    if (identity && !key) return
    if (!row.workspace) return row.scope === 'work' ? { key: 'workChats', name: ONE_WORDS.chats } : { key: 'chats', name: 'Chats' }
    if (key) return spaces.get(key)
    // A caller without an identity snapshot has only native members.
    const { host, workspaceId } = row.workspace
    return { key: row.scope === 'work' ? `job:${host}:${workspaceId}` : `code:${host}:${workspaceId}`,
      name: workspaceId, target: row.workspace }
  }
  const filed = new Map(projects.map(p => [`${p.environmentId}\0${p.workspaceId}\0${p.id}`, p]))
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
    const project = row.project && filed.get(`${row.environmentId}\0${row.project.workspaceId}\0${row.project.projectId}`)
    const group = sidebarSection(source)
    const pass = batchPass(source)
    const item: Item = {
      key,
      row,
      group,
      working: working(source),
      project: repo ?? (project?.lifeosProjectId && project.name !== space.name ? project.name : undefined),
      orphanResult: source.orphanResult,
      unseen: source.unseen,
      unread,
      pending,
      space,
      repo,
      mark,
      held: held.get(key),
      host: hosts.get(row.ref.host),
      master: master?.row.title,
      state: group === 'Needs you' || group === 'Running' || group === 'Waiting' ? group : 'Finished',
      pins: [...(pins.get(key)?.values() ?? [])].sort((a, b) => b.ts - a.ts),
      children: [],
      count: passCount(pass),
      pass: { done: pass.done, total: pass.total },
      inPass: pass.total ? [...pass.ids] : []
    }
    item.children = source.children.map((child) => build(child, item))
    return item
  }
  const items = [...roots.values()].map((root) => build(root))
  return { items, spaces: [...spaces.values()] }
}

type DatasetArgs = Parameters<typeof dataset>
let last: { args: DatasetArgs; result: ReturnType<typeof dataset> } | null = null

/**
 * `dataset` for the window's current snapshots, worked out once for every reader: Overview and the status line
 * (features/footer/StatusLine.tsx) read the same stores, so the second asks for what the first already made. One
 * entry, compared argument by argument: a push of any store makes a new one.
 */
export function sharedDataset(...args: DatasetArgs): ReturnType<typeof dataset> {
  if (last && last.args.length === args.length && last.args.every((arg, i) => arg === args[i])) return last.result
  last = { args, result: dataset(...args) }
  return last.result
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

export function section(item: Item) {
  return item.group ?? 'Finished'
}

/** A batch thread listed apart from its batch names its master on its place line. */
export const alone = (item: Item): Item => (item.master && !item.apart ? { ...item, apart: true } : item)

export type BatchThread = { key: string; ref: ThreadRef; title: string; group: BoardGroupId; item?: Item; status?: string }

/**
 * A master's threads of the pass now on, in the board's own groups (`boardGroupOf`): the ones that need him, then
 * the ones at work in the order their runs began, are drawn; the ones waiting are a count. A thread at rest is on
 * the board alone, and one finished in an earlier pass is in the whole count and nowhere here (batchPass.ts).
 */
export function batchThreads(item: Item): { shown: BatchThread[]; waiting: number } {
  const rows: BatchThread[] = []
  for (const child of item.children) {
    const { row } = child
    const own = boardGroupOf(row, { wait: row.wait?.kind ?? null, blocked: row.needsYou, between: row.job?.between })
    // A master of its own at rest over a batch at work is at work, as one thread.
    const group = own === 'landed' && child.working ? 'working' : own
    if (group === 'landed') continue
    rows.push({ key: child.key, ref: row.ref, title: row.title, group, item: child })
  }
  for (const child of item.pending) {
    const status = SessionStatusSchema.safeParse(child.status)
    const group = boardGroupOf({ status: status.success ? status.data : 'queued' }, { wait: null, blocked: false })
    if (group !== 'landed') rows.push({ key: threadKey(child.ref), ref: child.ref, title: child.title, group, status: child.status })
  }
  // The one that needs him leads; the rest hold the order their runs began in, so no row moves when a finish
  // does. A thread with no row yet has no start: it stands last.
  const rank = (row: BatchThread) => (row.group === 'needs' ? 0 : 1)
  const began = (row: BatchThread) => (row.item ? row.item.row.busySince ?? row.item.row.createdAt ?? 0 : Infinity)
  const shown = rows
    .filter((row) => row.group !== 'waiting')
    .sort((a, b) => rank(a) - rank(b) || began(a) - began(b) || a.key.localeCompare(b.key))
  return { shown, waiting: rows.length - shown.length }
}

/** His picks of a batch as panels under its block, in the order of its rows: a panel stands where its row leads
 *  the eye. A pick whose thread has come to rest keeps its panel, after the ones at work. */
export function pickedOf(master: Item, picks: readonly string[]): Item[] {
  const rows = batchThreads(master).shown
  const at = new Map(rows.map((thread, index) => [thread.key, index]))
  return master.children
    .filter((child) => picks.includes(child.key))
    .sort((a, b) => (at.get(a.key) ?? rows.length) - (at.get(b.key) ?? rows.length))
    .map(alone)
}

/** A master drawn as its board: one whose batch has a thread out, at work, waiting its turn or asking him. With
 *  every thread at rest it is a thread at work like any other, with its own transcript and composer. */
export function leads(item: Item) {
  if (!item.row.isMaster) return false
  const { shown, waiting } = batchThreads(item)
  return shown.length + waiting > 0
}

/** How many of a master's threads at rest a block asks times for, beyond the pass now on. */
export const WATCH_RESTED = 24

/**
 * The threads a master's block asks the host's times for: every thread of the pass now on, and the ones most
 * lately at rest. A thread at rest between its build and its review or landing reads as at work only once its
 * time says so (`job.between`, as its board groups it), and the pass may have closed over it when a sibling
 * landed: so the block asks for the newest at rest too, a fixed few, never the batch's whole history.
 */
export function watched(master: Item): Item[] {
  const pass = new Set(master.inPass)
  const rested = master.children.filter((child) => !pass.has(child.key)).sort((a, b) => b.row.updatedAt - a.row.updatedAt)
  return [...master.children.filter((child) => pass.has(child.key)), ...rested.slice(0, WATCH_RESTED)]
}

export type Place = { space: Space; masters: Item[]; threads: Item[] }

/**
 * Running, by workspace in the tab bar's order: each workspace's masters whose batch is at work, newest made
 * first, then its other threads at work in the order their runs began. The order never follows a finish time
 * or a status, so no block moves under a field he types in.
 */
export function running(items: readonly Item[], spaces: readonly Space[]): Place[] {
  const places = new Map<string, Place>(spaces.map((space) => [space.key, { space, masters: [], threads: [] }]))
  for (const item of items) {
    if (!item.working) continue
    if (!places.has(item.space.key)) places.set(item.space.key, { space: item.space, masters: [], threads: [] })
    const place = places.get(item.space.key)!
    if (leads(item)) place.masters.push(item)
    else place.threads.push(item)
  }
  const began = (item: Item) => item.row.busySince ?? item.row.createdAt ?? 0
  for (const place of places.values()) {
    place.masters.sort((a, b) => (b.row.createdAt ?? 0) - (a.row.createdAt ?? 0) || a.key.localeCompare(b.key))
    place.threads.sort((a, b) => began(a) - began(b) || a.key.localeCompare(b.key))
  }
  return [...places.values()].filter((place) => place.masters.length + place.threads.length > 0)
}

/** The live fields Overview holds at once: panels and masters' composers (live.ts shares the same four with a
 *  peek and the Work docks). */
export const LIVE_MAX = 4

/**
 * Which threads are live, four in all: the fields he types in (`held`: one with focus or words never gives up
 * its slot), then his picks, newest first, then each master's own composer, then the threads at work with no
 * master, in the page's order. A master's key is its composer under its block; any other is a panel. A key names
 * a thread on the page: one that left is dropped. A pick that finds no room waits as a brief.
 */
export function livePanels(picks: readonly string[], places: readonly Place[], held: readonly string[] = []): string[] {
  const loose = places.flatMap((place) => place.threads.map((item) => item.key))
  const masters = places.flatMap((place) => place.masters.map((item) => item.key))
  const batch = places.flatMap((place) => place.masters.flatMap((master) => batchThreads(master).shown.filter((t) => t.item).map((t) => t.key)))
  const known = new Set([...loose, ...masters, ...batch])
  return [...new Set([...held, ...picks, ...masters, ...loose].filter((key) => known.has(key)))].slice(0, LIVE_MAX)
}

export type Need = { item: Item; words?: string }

/**
 * Needs you: every thread that itself waits on him, across every workspace, each once. A thread's own need is
 * what a press of Clear writes for it (its question, its failed or stopped turn, its agents' questions, its
 * held sends). A master is listed too for what its board raised (an item, a failed step) and for a thread of its
 * batch this window holds no row of; a batch thread listed on its own row is not said again by its master.
 * Workspaces keep the tab bar's order, and within one the newest need is first.
 */
export function needing(
  items: readonly Item[],
  spaces: readonly Space[],
  needsOf: (item: Item) => readonly MasterNeed[] | undefined = () => undefined,
  words: (need: MasterNeed) => string = () => ''
): Need[] {
  const listed = new Set<string>()
  const found: Need[] = []
  function walk(item: Item): boolean {
    let below = false
    for (const child of item.children) below = walk(child) || below
    // An item a master raised is said in its own words, beside its question too: Clear drops it for good, so the row
    // names it. A failed or stopped master keeps its own state's words; its Clear counts the item (`clearWords`).
    const own = !!item.held || !!item.row.clear?.some((target) => target.own !== undefined || !!target.sends?.length)
    const raised = needsOf(item)?.find((n) => n.kind !== 'thread' || !listed.has(n.id))
    const queued = item.pending.some((child) => child.status === 'waiting')
    // The side column's own rule for a family that needs him: one that says so and names no thread under it is listed itself.
    const asks = item.row.needsYou || (item.row.status === 'waiting' && !item.row.needCleared) || queued
    if (!own && !raised && !(asks && !below)) return below
    listed.add(item.row.ref.sessionId)
    found.push({ item: alone(item), ...(raised && (!own || (raised.kind === 'item' && item.row.status !== 'error' && item.row.status !== 'stopped')) ? { words: words(raised) } : {}) })
    return true
  }
  for (const item of items) walk(item)
  const order = new Map(spaces.map((space, i) => [space.key as string, i]))
  const at = (need: Need) => order.get(need.item.space.key) ?? order.size
  return found.sort((a, b) => at(a) - at(b) || b.item.row.updatedAt - a.item.row.updatedAt || a.item.key.localeCompare(b.item.key))
}

type Briefs = { masters: readonly { hostId: string; brief: Parameters<typeof needsOf>[0] & { id: string } }[] }

/** What a master's board raised that he has not cleared, read from the window's feed of briefs: the needs `needing`
 *  lists for a master. Overview and the status line read it alike. */
export function masterNeeds(feed: Briefs | undefined, now: number) {
  return (item: Item): readonly MasterNeed[] | undefined => {
    if (!item.row.isMaster) return
    const { host, sessionId } = item.row.ref
    const brief = feed?.masters.find((m) => m.hostId === host && m.brief.id === sessionId)?.brief
    return brief && needsOf(brief, now, clearedReader(item.row.clearedOfMaster))
  }
}

/** The row's computer is in reach: its times and its percent are current. */
export const reachable = ({ host }: Pick<Item, 'host'>) => !!host && host.state !== 'offline' && host.state !== 'stale'

export function liveForecast(item: Item) {
  return reachable(item) && !item.row.heldBy ? item.row.forecast : null
}
