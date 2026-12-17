import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { WorkspaceGlyph, workspaceLook } from '../../../chrome/WorkspaceGlyph'
import { ChevronRight, MessageMultiple } from '../../../chrome/icons'
import { Button } from '../../../components/ui/button'
import { DISCLOSURE_CHEVRON } from '../../../components/ui/disclosure'
import { Empty, EmptyTitle, EmptyDescription, EmptyHeader } from '../../../components/ui/empty'
import { ItemButton } from '../../../components/ui/item'
import { cn } from '../../../lib/cn'
import { clockTime } from '../../../lib/duration'
import { aliasKeys } from '../../../lib/linkedRail'
import { useWorkspaces } from '../../../lib/tcserver/workspaces'
import { useLastSeen, useSeenFloor } from '../../../lib/sessionSeen'
import { useMinuteClock } from '../../../lib/turnClock'
import { provisional } from '../../navigation/native'
import { threadKey } from '../../navigation/routes'
import type { FramePorts, Store, ThreadRef } from '../../ports'
import type { ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'
import { Controls } from './Controls'
import { dataset, flatten, groupBy, initial, section, select, views, type Criteria, type Item, type View } from './model'
import { openFromOverview, overviewPosition } from './navigation'
import { Preview } from './Preview'
import { Thread } from './Thread'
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
export function Overview({ ports }: { ports: FramePorts }) {
  const visible = ports.getRoute().kind === 'overview'
  const activity = useSnapshot(ports.activity) as ActivitySnapshot | undefined
  const results = useSnapshot(ports.results) as ResultsSnapshot | undefined
  const catalog = useSnapshot(ports.catalog)
  const seen = useLastSeen()
  const floor = useSeenFloor()
  const [view, setView] = useState(preferred)
  const [criteria, setCriteria] = useState(initial)
  const [collapsed, fold] = useState<string[]>([])
  const [expanded, expand] = useState(new Set<string>())
  const nested = !criteria.query.trim() && criteria.filter !== 'Review later'
  const [scale, resize] = useState(30)
  const [limit, more] = useState(pageSize)
  const list = useRef<HTMLDivElement>(null)
  const lastPreview = useRef<string | null>(null)
  const returning = useRef(false)
  const pending = useRef(false)
  const now = useMinuteClock(visible) || Date.now()
  const workspaces = useWorkspaces()
  const aliases = useMemo(() => aliasKeys(workspaces), [workspaces])
  const data = useMemo(
    () => (activity ? dataset(activity, catalog, results, seen, floor) : { items: [], spaces: [] }),
    [activity, catalog, results, seen, floor]
  )
  const { selected, counts } = useMemo(() => select(data.items, criteria, now), [data, criteria, Math.floor(now / 60000)])
  const columns = layouts(view, selected.slice(0, limit), collapsed)
  const roots = columns.flatMap((c) => c.groups.flatMap(([, items]) => items))
  const shown = nested ? flatten(roots, expanded) : roots
  const previewKey = ports.previewed && threadKey(ports.previewed)
  const explicit = previewKey && shown.find((i) => i.key === previewKey)
  const preview = explicit || (view === 'Inspector' ? shown[0] : undefined)
  const refs = visible ? shown.map((i) => i.row.ref).filter((r) => !provisional(r.host)) : []
  const refKeys = JSON.stringify(refs.map(threadKey).sort())
  useEffect(() => {
    if (visible) return ports.interest(refs)
  }, [visible, ports.interest, refKeys])

  function rowNodes() {
    return new Map(
      Array.from(list.current?.querySelectorAll<HTMLElement>('[data-overview-key]') ?? [], (node) => [node.dataset.overviewKey!, node])
    )
  }
  useLayoutEffect(() => {
    if (!visible) {
      returning.current = pending.current
      pending.current = false
      lastPreview.current = null
      return
    }
    if (previewKey && !explicit) ports.preview(null)
    if (previewKey !== lastPreview.current) {
      if (explicit) list.current?.parentElement?.querySelector<HTMLElement>('[data-thread-preview] button')?.focus({ preventScroll: true })
      else if (lastPreview.current) (rowNodes().get(lastPreview.current) ?? list.current)?.focus({ preventScroll: true })
      lastPreview.current = previewKey
    }
    if (!returning.current) return
    returning.current = false
    const position = overviewPosition(ports)
    if (!position || !list.current) return
    const nodes = rowNodes()
    const { order, index, offset, scroll } = position
    const nearest = [...order.slice(index), ...order.slice(0, index).reverse()].find((t) => nodes.has(threadKey(t.thread)))
    const target = nearest && nodes.get(threadKey(nearest.thread))
    const container = list.current
    container.scrollTop = target
      ? container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - offset
      : scroll
    // The frame restores its own focus during layout. Prefer a surviving row
    // once both the cover and the native pane have settled.
    queueMicrotask(() => {
      if (container.isConnected && !container.closest('[hidden]')) (target ?? container).focus({ preventScroll: true })
    })
  }, [visible, previewKey, !!explicit])

  function edit(patch: Partial<Criteria>) {
    if (previewKey) ports.preview(null)
    setCriteria({ ...criteria, ...patch })
    more(pageSize)
    fold([])
    if (list.current) list.current.scrollTop = 0
  }
  function choose(next: View) {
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
      ports.preview(item.row.ref)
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
    const links = new Map<string, { thread: ThreadRef; anchor?: number }>()
    for (const item of shown) {
      links.set(item.key, { thread: item.row.ref, anchor: item.key === key ? seq : anchor(item) })
      if (nested && expanded.has(item.key)) {
        for (const child of item.pending) links.set(threadKey(child.ref), { thread: child.ref })
      }
    }
    const order = [...nodes.keys()].map((id) => links.get(id)!)
    pending.current = true
    openFromOverview(ports, {
      view,
      criteria,
      collapsed,
      expanded: [...expanded],
      scale,
      index: [...nodes.keys()].indexOf(key),
      order,
      offset: node.getBoundingClientRect().top - container.getBoundingClientRect().top,
      scroll: container.scrollTop
    })
  }
  function glyph(id: string) {
    const workspaceId = data.spaces.find((space) => space.key === id)?.target?.workspaceId
    if (!workspaceId) return <MessageMultiple aria-hidden />
    const key = aliases.workspaceId(workspaceId)
    return <WorkspaceGlyph {...workspaceLook(key)} projectKey={key} workspaceId={workspaceId} />
  }
  function thread(item: Item, depth = 0) {
    const total = item.children.length + item.pending.length
    const isOpen = expanded.has(item.key)
    return (
      <div
        key={item.key}
        className={depth ? 'ov-child' : undefined}
        style={depth ? ({ '--ov-indent': Math.min(depth, 3) * 10 + 'px' } as CSSProperties) : undefined}
      >
        <Thread
          {...{ item, now, scale, view }}
          active={preview === item}
          open={() => open(item)}
          preview={() => ports.preview(item.row.ref)}
        />
        {nested && total > 0 && (
          <>
            <ItemButton
              className="ov-batch"
              aria-expanded={isOpen}
              aria-label={'Threads in ' + item.row.title}
              onClick={() => {
                const next = new Set(expanded)
                if (isOpen) next.delete(item.key)
                else next.add(item.key)
                expand(next)
              }}
            >
              <ChevronRight aria-hidden className={cn(DISCLOSURE_CHEVRON, isOpen && 'rotate-90')} />
              {item.complete} of {total} {total === 1 ? 'thread' : 'threads'}
            </ItemButton>
            {isOpen && (
              <>
                {item.children.map((child) => thread(child, depth + 1))}
                {item.pending.map((child) => (
                  <ItemButton
                    key={threadKey(child.ref)}
                    data-overview-key={threadKey(child.ref)}
                    className="ov-batch"
                    onClick={() => openRow(child.ref)}
                  >
                    <span className="truncate">{child.title}</span>
                    <span className="ml-auto">{child.status}</span>
                  </ItemButton>
                ))}
              </>
            )}
          </>
        )}
      </div>
    )
  }
  return (
    <div className="ov" data-view={view}>
      <Controls {...{ view, choose, criteria, edit, counts, scale, resize }} spaces={data.spaces} />
      <div className="ov-body">
        <div
          className="ov-list"
          ref={list}
          tabIndex={-1}
          aria-label="Overview results"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            const rows = [...rowNodes().values()]
            const index = rows.indexOf(event.target as HTMLElement)
            if (index < 0) return
            event.preventDefault()
            rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
          }}
        >
          {selected.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  {!activity ? 'Activity unavailable' : data.items.length ? 'No matching threads' : 'No open threads'}
                </EmptyTitle>
                {!activity && <EmptyDescription>Check the connection to your computers.</EmptyDescription>}
              </EmptyHeader>
              {data.items.length > 0 && (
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
                  <span className="ov-ticks">
                    <span>{clockTime(now - scale * 40000)}</span>
                    <span>{clockTime(now - scale * 20000)}</span>
                    <span>Now</span>
                    <span>{clockTime(now + scale * 20000)}</span>
                  </span>
                  <span>Finish</span>
                </div>
              )}
              {view === 'Inspector' && (
                <div className="ov-inspector-head" aria-hidden>
                  <span>Workspace</span>
                  <span>Thread</span>
                  <span>Model</span>
                  <span>Host</span>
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
                        {glyph(id)}
                        <span className="truncate">{label}</span>
                        <ChevronRight aria-hidden className={cn(DISCLOSURE_CHEVRON, !collapsed.includes(id) && 'rotate-90')} />
                      </ItemButton>
                    ) : (
                      label && <h3>{label}</h3>
                    )}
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
              {limit < selected.length && (
                <Button size="sm" variant="outline" className="mx-auto my-4 flex" onClick={() => more(limit + pageSize)}>
                  Show more threads
                </Button>
              )}
            </>
          )}
        </div>
        {visible && preview && (
          <Preview
            key={preview.key}
            item={preview}
            {...{ ports, results, now }}
            explicit={!!explicit}
            open={(seq) => open(preview, seq)}
            unavailable={criteria.filter === 'Review later' && !anchor(preview)}
          />
        )}
      </div>
    </div>
  )
}
