import { memo, type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronRight, PanelRight } from '../../../chrome/icons'
import { Button } from '../../../components/ui/button'
import { DISCLOSURE_CHEVRON } from '../../../components/ui/disclosure'
import { Empty, EmptyTitle, EmptyDescription, EmptyHeader } from '../../../components/ui/empty'
import { ItemButton } from '../../../components/ui/item'
import { cn } from '../../../lib/cn'
import { clockTime } from '../../../lib/duration'
import { aliasKeys } from '../../../lib/linkedRail'
import { useProjects, useWorkspaces } from '../../../lib/tcserver/workspaces'
import { loadHost, useOutbox } from '../../../work/outbox/store'
import { useOutboxWaiting, useWorkHosts } from '../../../lib/workSwitch'
import { registry } from '../../../lib/connection'
import { normalizeProjectPath } from '../../../lib/recents'
import { useLastSeen, useSeenFloor } from '../../../lib/sessionSeen'
import { useMinuteClock } from '../../../lib/turnClock'
import { provisional } from '../../navigation/host'
import { threadKey } from '../../navigation/routes'
import { workspaceRows } from '../../frame/rows'
import type { FramePorts, Store, ThreadRef } from '../../ports'
import type { ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'
import { returnRow, type Identity, type Result } from '../returnControls/sequence'
import { PendingStatus } from '../PendingStatus'
import { sameData } from '../../../lib/keptValue'
import { tallyRender } from '../../../lib/devRenders'
import { saveFinished, showsFinished } from '../activity/reveal'
import { useRowAction } from '../useRowAction'
import { useRowKeys } from '../useRowKeys'
import { Controls } from './Controls'
import { markable, markAllRead } from './markRead'
import { dataset, flatten, groupBy, initial, section, select, views, type Criteria, type Item, type View } from './model'
import { capturePlace, openFromOverview, overviewPosition } from './navigation'
import { Peek } from './Peek'
import { Panel } from './Panel'
import { SpaceGlyph, SpaceLooks } from './Place'
import { keyOf, SideList, usePeekList, type SideRow } from './SideList'
import { previewKeyDown, Thread } from './Thread'
import { bareKey } from '../../../lib/keys'
import { gridTarget } from './form'
import { Results, TileGrid } from './Grid'
import { useGridMotion } from './useGridMotion'
import { useForm } from './useForm'
import './overview.css'

const viewKey = 'docket.overview.view'
function preferred(): View {
  try {
    return views.find((v) => v === localStorage.getItem(viewKey)) ?? views[0]
  } catch {
    return views[0]
  }
}
const absent = () => undefined
const noop = () => absent
function useSnapshot<T>(store: Store<T> | null) {
  return useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? absent)
}

function layouts(view: View, items: Item[], collapsed: string[]) {
  if (view === 'Workspaces')
    return [...groupBy(items, (i) => i.space.key)].map(([id, rows]) => ({
      id,
      label: rows[0].space.name,
      count: rows.length,
      groups: collapsed.includes(id) ? [] : [...groupBy(rows, section)]
    }))
  if (view === 'Catch-up')
    return [...groupBy(items, (i) => (i.state === 'Finished' ? 'Results' : 'In progress'))]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([id, rows]) => ({ id, label: id, count: rows.length, groups: [['', rows] as const] }))
  return [{ id: 'all', label: '', count: items.length, groups: [['', items] as const] }]
}

const pageSize = 100

function containsThread(item: Item, key: string): boolean {
  return item.key === key || item.pending.some((child) => threadKey(child.ref) === key) ||
    item.children.some((child) => containsThread(child, key))
}
const tickDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

function TimelineTicks({ now, scale }: { now: number; scale: number }) {
  const start = now - scale * 40000
  const end = now + scale * 20000
  const dates = new Date(start).toDateString() !== new Date(end).toDateString()
  return (
    <span className="ov-ticks">
      <span>{clockTime(start)}{dates && <small>{tickDate.format(start)}</small>}</span>
      <span>{clockTime(now - scale * 20000)}</span>
      <span>Now</span>
      <span>{clockTime(end)}{dates && <small>{tickDate.format(end)}</small>}</span>
    </span>
  )
}

const ThreadRow = memo(function ThreadRow({ item, open, inspect, ...props }: {
  item: Item
  open: (item: Item) => void
  inspect: (ref: ThreadRef) => void
  now: number
  scale: number
  view: View
  visible: boolean
  active: boolean
}) {
  tallyRender('overviewThread')
  return <Thread {...props} item={item} open={() => open(item)} preview={() => inspect(item.row.ref)} />
}, sameData)

function defaultFilter(scope: string) {
  return showsFinished('overview', scope) ? 'All' : 'Active'
}

export function Overview({ ports }: { ports: FramePorts }) {
  const visible = ports.getRoute().kind === 'overview'
  const activity = useSnapshot(ports.activity) as ActivitySnapshot | undefined
  const results = useSnapshot(ports.results) as ResultsSnapshot | undefined
  const projects = useProjects()
  const hosts = useWorkHosts()
  const count = useOutboxWaiting()
  const { waiting } = useOutbox()
  useEffect(() => {
    if (!visible || !count) return
    for (const env of hosts) if (registry.holds(env)) void loadHost(env)
  }, [visible, hosts, !!count])
  const seen = useLastSeen()
  const floor = useSeenFloor()
  const [view, setView] = useState(preferred)
  const [criteria, setCriteria] = useState<Criteria>(() => ({ ...initial, filter: defaultFilter('') }))
  const [collapsed, fold] = useState<string[]>([])
  const [batchFolds, setBatchFolds] = useState(new Map<string, boolean>())
  const nested = !criteria.query.trim() && criteria.filter !== 'Review later'
  const [scale, resize] = useState(30)
  const [limit, more] = useState(pageSize)
  const [retained, retain] = useState<{ key: string; index: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const keys = useRowKeys(list, '[data-overview-key], .ov-group, .ov-batch[aria-expanded], .ov-more')
  const body = useRef<HTMLDivElement>(null)
  const [focused, focus] = useState<string>()
  const [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    const el = body.current
    if (!el || !visible || view !== 'Inspector') return
    const measure = () => setWide(el.offsetWidth >= 960)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible, view])
  const returning = useRef(false)
  const restored = useRef<{ row: HTMLElement; top: number } | null>(null)
  const pending = useRef(false)
  const openedPage = useRef<Item[]>([])
  const minute = useMinuteClock(visible)
  const now = useMemo(() => minute || Date.now(), [minute])
  const workspaces = useWorkspaces()
  const aliases = useMemo(() => aliasKeys(workspaces), [workspaces])
  // The tab bar's own rows, for every workspace: a place line draws its tab's look.
  const looks = useMemo(() => {
    const tabs = ports.identity?.tabs ?? []
    const paths = new Set(tabs.map(tab =>
      normalizeProjectPath((tab.job ? tab.job.home ?? tab.job.copies[0]! : tab.code[0]!.leader).path)))
    return new Map(ports.identity
      ? workspaceRows(ports.identity, paths, new Set(), new Map(), {}).map(row => [row.key as string, row])
      : [])
  }, [ports.identity])
  const data = useMemo(
    () => (activity ? dataset(activity, ports.identity, results, seen, floor, projects, waiting) : { items: [], spaces: [] }),
    [activity, ports.identity, results, seen, floor, projects, waiting]
  )
  const openKey = ports.openRef && threadKey(ports.openRef)
  const { selected, counts, current, ancestors } = useMemo(() => select(data.items, criteria, now, openKey), [data, criteria, now, openKey])
  const expanded = useMemo(() => {
    const keys = new Set(ancestors)
    for (const [key, show] of batchFolds) {
      if (show) keys.add(key)
      else keys.delete(key)
    }
    return keys
  }, [ancestors, batchFolds])
  // Reading a result can move it below the loaded pages in Activity order.
  // Keep just its root at the old position while it still matches. Never
  // subscribe to the intervening pages or bring back a filtered-out row.
  let page = selected.slice(0, limit)
  // A busy workspace must not push every other workspace off the first page.
  if (view === 'Workspaces' && selected.length > limit) {
    const first = new Map<string, Item>()
    for (const item of selected) if (!first.has(item.space.key)) first.set(item.space.key, item)
    let remaining = limit - first.size
    page = []
    for (const item of selected) {
      if (first.get(item.space.key) !== item) {
        if (remaining <= 0) continue
        remaining -= 1
      }
      page.push(item)
    }
  }
  if (retained && selected.length > limit) {
    const index = selected.findIndex((item) => nested ? containsThread(item, retained.key) : item.key === retained.key)
    if (index >= 0 && !page.includes(selected[index])) page.splice(retained.index, 0, selected[index])
  }
  if (current && !page.includes(current)) page.push(current)
  const columns = layouts(view, page, collapsed)
  if (view === 'Workspaces' && criteria.filter === 'All' && !criteria.query.trim() && !criteria.minutes) {
    const present = new Set(columns.map(c => c.id))
    for (const { key, name } of data.spaces) {
      if (!present.has(key) && (!criteria.scope || criteria.scope === key)) columns.push({ id: key, label: name, count: 0, groups: [] })
    }
  }
  const grouped = columns.flatMap((c) => c.groups.flatMap(([, items]) => items))
  // A port can stay on its initial empty snapshot while the host is unreachable.
  const unavailable = !activity || (!activity.revision && !activity.rows.length)
  const [timedOut, setTimedOut] = useState(false)
  const waitingForActivity = visible && !!ports.activity && unavailable
  useEffect(() => {
    if (!waitingForActivity) {
      setTimedOut(false)
      return
    }
    const timer = setTimeout(() => setTimedOut(true), 5000)
    return () => clearTimeout(timer)
  }, [waitingForActivity])
  const loading = waitingForActivity && !timedOut
  // A folded workspace must keep its disclosure even when few rows remain.
  const layout = useForm(body, visible, view, JSON.stringify([view, criteria, collapsed, loading]),
    grouped, selected.length, collapsed.length > 0)
  const { form, grid, tiles, tiled } = layout
  useGridMotion(list, visible && !ports.previewed, layout.input, JSON.stringify([form,tiles.map(item=>item?.key)]))
  const roots = tiled ? tiles.filter((item): item is Item => !!item) : grouped
  const shown = nested && !tiled ? flatten(roots, expanded) : roots
  const previewKey = ports.previewed && threadKey(ports.previewed)
  const boardOwner = (tiled || view === 'Inspector') && previewKey
    ? roots.find(item => item.children.some(child => child.key === previewKey) ||
        item.pending.some(child => threadKey(child.ref) === previewKey))
    : undefined
  const boardChild = boardOwner?.children.find(child => child.key === previewKey)

  function gridKeys(event: React.KeyboardEvent) {
    if (!tiled || !bareKey(event) || event.nativeEvent.isComposing ||
      !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.ov-hit')]
    const i = buttons.indexOf(event.target as HTMLButtonElement)
    if (i < 0) return
    event.preventDefault()
    buttons[gridTarget(i, buttons.length, grid.cols, event.key)]?.focus()
  }
  // Side rows follow the loaded page. Only opening a full thread needs
  // the ranks across every page, including folded workspaces.
  function visitRows(items: Item[], add: (row: SideRow) => void) {
    for (const item of items) {
      add(item)
      if (!tiled && nested && expanded.has(item.key)) {
        visitRows(item.children, add)
        item.pending.forEach(add)
      } else if (item === boardOwner && !shown.some(row => row.key === previewKey)) {
        const child = boardChild ?? item.pending.find(child => keyOf(child) === previewKey)
        if (child) add(child)
      }
    }
  }
  const rows: SideRow[] = []
  visitRows(roots, row => rows.push(row))
  function rankRows() {
    const positions = new Map<string, number>()
    const rank = (row: SideRow) => positions.set(keyOf(row), positions.size + 1)
    if (tiled) rows.forEach(rank)
    else for (const column of layouts(view, selected, []))
      for (const [, items] of column.groups) visitRows(items, rank)
    return positions
  }
  const peek = usePeekList({
    ports, list, rows, visible, tiled, all: previewKey ? flatten(data.items) : [],
    open: (row, seq) => 'row' in row ? open(row, seq) : openRow(row.ref)
  })
  const explicit = peek.current && 'row' in peek.current ? peek.current : undefined
  const queued = peek.current && !('row' in peek.current) ? peek.current : undefined
  const preview = !peek.current && visible && view === 'Inspector' && wide
    ? shown.find(item => item.key === focused) ?? shown[0] : undefined
  const refs = visible ? shown.map((i) => i.row.ref).filter((r) => !provisional(r.host)) : []
  const refKeys = JSON.stringify(refs.map(threadKey).sort())
  useEffect(() => {
    if (visible) return ports.interest(refs)
  }, [visible, ports.interest, refKeys])

  function rowNodes() {
    return new Map(
      Array.from(list.current?.querySelectorAll<HTMLElement>('[data-overview-key],[data-child-key]') ?? [],
        (node) => [node.dataset.overviewKey ?? node.dataset.childKey!, node])
    )
  }
  function inspect(ref: ThreadRef) {
    restored.current = null
    peek.inspect(ref)
  }
  useLayoutEffect(() => {
    if (!visible) {
      restored.current = null
      returning.current = pending.current
      pending.current = false
      return
    }
    if (!returning.current) return
    returning.current = false
    const position = overviewPosition(ports)
    if (!position || !list.current) return
    const result = position.order[position.index]
    if (result) {
      const key = threadKey(result.thread)
      // The captured order also includes children and follows the visual
      // groups. Use the root position from before grouping for pagination.
      const index = openedPage.current.findIndex((item) => nested ? containsThread(item, key) : item.key === key)
      retain(index < 0 ? null : { key, index })
    }
    openedPage.current = []
    const { offset, scroll } = position
    const container = list.current
    // Resolve after the frame restores focus. Reading a thread can remove
    // its row or replace a queued child during that same layout pass.
    queueMicrotask(() => {
      if (!container.isConnected || container.closest('[hidden]')) return
      const target = returnRow(position, rowNodes())
      container.scrollTop = target
        ? container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - offset
        : scroll
      const row = target ?? container
      restored.current = { row, top: container.scrollTop }
      row.focus({ preventScroll: true })
    })
  }, [visible])

  // Restoring interest can add forecast lines above the row after first paint.
  // Hold its position only until the reader scrolls or moves focus elsewhere.
  useLayoutEffect(() => {
    const kept = restored.current
    const container = list.current
    if (!kept || !container) return
    const focused = document.activeElement
    if (container.scrollTop !== kept.top || (focused !== kept.row && (kept.row.isConnected || focused !== document.body))) {
      restored.current = null
      return
    }
    const position = overviewPosition(ports)
    if (!position) return
    const row = kept.row.isConnected && kept.row !== container ? kept.row : returnRow(position, rowNodes())
    if (row) {
      container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - position.offset
      kept.top = container.scrollTop
    }
    if (kept.row !== (row ?? container)) {
      kept.row = row ?? container
      kept.row.focus({ preventScroll: true })
    }
  }, [data, refKeys])

  function edit(patch: Partial<Criteria>) {
    if (previewKey) peek.discard()
    const next = { ...criteria, ...patch }
    if (patch !== initial && (patch.filter === 'Active' || patch.filter === 'All')) {
      saveFinished('overview', next.scope, patch.filter === 'All')
    } else if (patch.scope !== undefined && (next.filter === 'Active' || next.filter === 'All')) {
      next.filter = defaultFilter(next.scope)
    }
    setCriteria(next)
    retain(null)
    more(pageSize)
    fold([])
    if (list.current) list.current.scrollTop = 0
  }
  function choose(next: View) {
    if (previewKey) peek.discard()
    retain(null)
    setView(next)
    try {
      localStorage.setItem(viewKey, next)
    } catch {
      /* Keep the window choice. */
    }
    if (list.current) list.current.scrollTop = 0
  }
  function anchor(item: Item) {
    if (criteria.filter === 'Review later') return item.pins.find((p) => p.available)?.ref.seq
  }
  function open(item: Item, seq = anchor(item)) {
    if (criteria.filter === 'Review later' && !seq) {
      inspect(item.row.ref)
      return
    }
    openRow(item.row.ref, seq)
  }
  function openRow(target: ThreadRef, seq?: number) {
    const container = list.current
    const nodes = rowNodes()
    const key = threadKey(target)
    const node = nodes.get(key)
    if (!container || !node) return
    // Pending children have no activity row yet. Follow keyboard order so
    // Back can also restore a child that became active while we were away.
    const links = new Map<string, Result>()
    const identities = new Map<string, Identity>()
    for (const item of peek.side) {
      if (!('row' in item)) continue
      const { title, threadType, isMaster, environmentId, provider, model } = item.row
      const workspaceId = item.space.target?.workspaceId
      const identity = { title, threadType, isMaster, environmentId, provider, model, space: item.space.name,
        workspaceId, glyph: workspaceId ? aliases.workspaceId(workspaceId) : undefined }
      identities.set(item.key, identity)
      const event = item.key === key ? seq : anchor(item)
      links.set(item.key, {
        thread: item.row.ref,
        // activityRoots excludes subagents with inherited projects.
        // Batch children keep their own target even in the master’s group.
        target: item.row.project ?? item.row.workspace ?? undefined,
        anchor: event,
        unavailable: criteria.filter === 'Review later' && event === undefined
      })
      if (item === boardOwner || (!tiled && nested && expanded.has(item.key))) {
        for (const child of item.pending) {
          const host = activity?.hosts.find(h => h.host === child.ref.host)
          links.set(threadKey(child.ref), { thread: child.ref })
          identities.set(threadKey(child.ref), { ...identity, title: child.title, threadType: null, isMaster: false,
            environmentId: host?.environmentId ?? child.ref.host, provider: undefined, model: undefined })
        }
      }
    }
    const ranks = rankRows()
    // A result may have left Active while the user was reading it.
    const positions = ranks.has(key) ? ranks : new Map(peek.side.map((row, i) => [keyOf(row), i + 1]))
    const keys = [...links.keys()].filter(id => positions.has(id)).sort((a,b) => positions.get(a)! - positions.get(b)!)
    const order = keys.map(id => links.get(id)!)
    const index = order.findIndex((link) => threadKey(link.thread) === key)
    if (index < 0) return
    openedPage.current = page
    pending.current = true
    openFromOverview(ports, {
      view,
      criteria,
      collapsed,
      expanded: [...expanded],
      scale,
      index,
      order,
      ranks: keys.map(id => positions.get(id)!),
      total: positions.size,
      identities: keys.map(id => identities.get(id)!),
      ...capturePlace(container, node, peek.origin.current)
    })
  }
  const peekItem = useRowAction((item: Item) => inspect(item.row.ref))
  const inspectItem = useRowAction(inspect)
  function thread(item: Item, depth = 0) {
    const total = item.children.length + item.pending.length
    const isOpen = expanded.has(item.key)
    return (
      <div
        key={item.key}
        data-thread-row=""
        className={depth ? 'ov-child' : undefined}
        style={depth ? ({ '--ov-indent': Math.min(depth, 3) * 12 + 'px' } as CSSProperties) : undefined}
      >
        <ThreadRow {...{ item, now, scale, view, visible }} active={preview === item} open={peekItem} inspect={inspectItem} />
        {nested && total > 0 && (
          <>
            <ItemButton
              className="ov-batch"
              aria-expanded={isOpen}
              aria-label={'Threads in ' + item.row.title}
              onClick={() => setBatchFolds(new Map(batchFolds).set(item.key, !isOpen))}
            >
              <ChevronRight aria-hidden className={cn(DISCLOSURE_CHEVRON, isOpen && 'rotate-90')} />
              {item.batch.count}
              {item.batch.all && <span className="ov-all">{item.batch.all}</span>}
            </ItemButton>
            {isOpen && (
              <>
                {item.children.map((child) => thread(child, depth + 1))}
                {item.pending.map((child) => (
                  <div key={threadKey(child.ref)} className="ov-line" data-active={queued === child || undefined}>
                    <ItemButton
                      data-overview-key={threadKey(child.ref)}
                      className="ov-batch min-w-0 flex-1"
                      aria-keyshortcuts="Space"
                      onKeyDown={(event) => previewKeyDown(event, () => inspect(child.ref))}
                      onClick={() => inspect(child.ref)}
                    >
                      <span className="truncate">{child.title}</span>
                      <span className="ml-auto"><PendingStatus status={child.status} /></span>
                    </ItemButton>
                    <Button tabIndex={-1} size="icon-sm" variant="ghost" aria-label={'Preview ' + child.title} onClick={() => inspect(child.ref)}>
                      <PanelRight />
                    </Button>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    )
  }
  const filtered = data.items.length > 0 && !sameData(criteria, initial)
  return (
    <SpaceLooks value={looks}>
    <div className="ov" data-view={view}>
      <Controls {...{ view, choose, criteria, edit, scale, resize }} counts={counts} spaces={data.spaces}
        read={criteria.filter === 'Unread' && selected.some(item => item.unread)
          ? { run: () => markAllRead(selected), held: !selected.some(markable) }
          : undefined} />
      <div className="ov-body" ref={body} {...peek.handlers}>
        <div
          className="ov-list"
          data-form={form}
          data-side={!!peek.current || undefined}
          data-tiles={tiled && !peek.current || undefined}
          onKeyDownCapture={event => {
            peek.onKeyDown(event)
            if (!peek.current && !event.defaultPrevented) gridKeys(event)
          }}
          onFocusCapture={event => {
            if (view === 'Inspector' && !peek.current) focus(event.target.dataset.overviewKey)
          }}
          ref={list}
          tabIndex={-1}
          aria-label="Overview results"
          onScroll={(event) => {
            if (event.currentTarget.scrollTop !== restored.current?.top) restored.current = null
          }}
          {...keys}
        >
          {peek.current ? (
            <SideList rows={peek.side} current={peek.key!} now={now} inspect={inspect} />
          ) : <Results loading={loading}>
          {tiled ? (
            <TileGrid {...{ form, grid, tiles, preview, now, visible }} open={peekItem} inspect={inspectItem} />
          ) : unavailable || (selected.length === 0 && !(view === 'Workspaces' && columns.length)) ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  {unavailable ? 'Activity unavailable' : filtered ? 'No matching threads' : 'No open threads'}
                </EmptyTitle>
                {unavailable && <EmptyDescription>Check the connection to your computers.</EmptyDescription>}
              </EmptyHeader>
              {!unavailable && filtered && (
                <Button size="sm" variant="outline" onClick={() => edit(initial)}>
                  Clear filters
                </Button>
              )}
            </Empty>
          ) : (
            <>
              {view === 'Timeline' && (
                <div className="ov-legend">
                  <span>Elapsed</span>
                  <span>Forecast</span>
                </div>
              )}
              {view === 'Timeline' && (
                <div className="ov-axis-head" aria-hidden>
                  <span>Thread</span>
                  <TimelineTicks now={now} scale={scale} />
                  <span>Finish</span>
                </div>
              )}
              {view === 'Inspector' && (
                <div className="ov-inspector-head" aria-hidden>
                  <span>Workspace</span>
                  <span>Thread</span>
                  <span>Model</span>
                  <span>Finish</span>
                </div>
              )}
              <div className="ov-columns">
                {columns.map(({ id, label, count, groups }) => (
                  <section key={id}>
                    {view === 'Workspaces' ? (
                      <ItemButton
                        className="ov-group"
                        aria-label={label + ' ' + count}
                        aria-expanded={!collapsed.includes(id)}
                        onClick={() => fold(collapsed.includes(id) ? collapsed.filter((k) => k !== id) : [...collapsed, id])}
                      >
                        <SpaceGlyph space={data.spaces.find((space) => space.key === id) ?? { key: 'chats', name: label }} />
                        <span className="truncate">{label}</span>
                        <ChevronRight aria-hidden className={cn(DISCLOSURE_CHEVRON, !collapsed.includes(id) && 'rotate-90')} />
                      </ItemButton>
                    ) : (
                      label && <h3>{label}</h3>
                    )}
                    {!count && !collapsed.includes(id) && <p className="p-2 text-muted-foreground">No open threads</p>}
                    {groups.map(([name, items]) => (
                      <div key={name}>
                        {name && (
                          <h4>
                            {name}
                            <span>{items.length}</span>
                          </h4>
                        )}
                        {items.map((item) => thread(item))}
                      </div>
                    ))}
                  </section>
                ))}
              </div>
              {page.length < selected.length && (
                <Button size="sm" variant="outline" className="ov-more mx-auto my-4 flex" onClick={() => more(limit + pageSize)}>
                  Show more threads
                </Button>
              )}
            </>
          )}
          </Results>}
        </div>
        {peek.current ? (
          <Peek item={explicit} {...{ queued, ports, results }} pointer={peek.slide}
            anchor={explicit && anchor(explicit)}
            unavailable={!!explicit && criteria.filter === 'Review later' && !anchor(explicit)}
            open={seq => explicit ? open(explicit, seq) : openRow(queued!.ref)}
            close={peek.close} focusRow={peek.focusRow} gone={peek.gone} />
        ) : preview && (
          <aside className="ov-inspector-panel ov-cell" data-top="" aria-label="Focused thread" onKeyDownCapture={peek.onKeyDown}>
            <Panel key={preview.key} item={preview} {...{ now, visible }} open={peekItem} inspect={inspectItem} />
          </aside>
        )}
      </div>
    </div>
    </SpaceLooks>
  )
}
