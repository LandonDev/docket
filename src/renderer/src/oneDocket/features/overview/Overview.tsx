import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { needWords, needsOf } from '@shared/mastersRules'
import { Loaded } from '../../../components/bones'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../../components/ui/empty'
import { Tabs, TabsList, TabsTrigger } from '../../../components/ui/tabs'
import { aliasKeys } from '../../../lib/linkedRail'
import { masterFeed } from '../../../lib/masters'
import { useProjects, useWorkspaces } from '../../../lib/tcserver/workspaces'
import { loadHost, useOutbox } from '../../../work/outbox/store'
import { useOutboxWaiting, useWorkHosts } from '../../../lib/workSwitch'
import { registry } from '../../../lib/connection'
import { normalizeProjectPath } from '../../../lib/recents'
import { useLastSeen, useSeenFloor } from '../../../lib/sessionSeen'
import { useMinuteClock } from '../../../lib/turnClock'
import { provisional } from '../../navigation/host'
import { threadKey } from '../../navigation/routes'
import { threadsAtWork } from '../../identity'
import { draftField } from '../../../lib/composerDrafts'
import { inWorkspaceOrder, tabOrder, workspaceRows } from '../../frame/rows'
import type { FramePorts, Store, ThreadRef } from '../../ports'
import type { ActivitySnapshot } from '../activity/activity'
import type { ResultsSnapshot } from '../results/entry'
import { workspaceLayout } from '../layout'
import { returnRow, type Identity, type Result } from '../returnControls/sequence'
import { useRowAction } from '../useRowAction'
import { useRowKeys } from '../useRowKeys'
import { Batch } from './Batch'
import { alone, batchThreads, dataset, flatten, LIVE_MAX, livePanels, needing, running, views, watched, type Item, type Need, type Place, type View } from './model'
import { capturePlace, openFromOverview, overviewPosition } from './navigation'
import { NeedRow } from './Need'
import { Panel } from './Panel'
import { Peek } from './Peek'
import { SpaceGlyph, SpaceLooks } from './Place'
import { SideList, usePeekList, type SideRow } from './SideList'
import { Tile, type TileProps } from './Tile'
import './overview.css'

const absent = () => undefined
const noop = () => absent
function useSnapshot<T>(store: Store<T> | null) {
  return useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? absent)
}

// Skullet measures real briefs. These rows never enter the activity store.
const sample = ['Preparing a report', 'Review the changes', 'Check the latest result'].map(
  (title, i) =>
    ({
      key: String(i),
      row: { title, threadType: 'chat', status: 'running', latestStep: 'Reading the project notes' } as Item['row'],
      state: 'Running',
      group: 'Running',
      working: true,
      space: { key: 'chats', name: 'Workspace' },
      pins: [],
      children: [],
      pending: [],
      count: '',
      pass: { done: 0, total: 0 },
      inPass: [],
      orphanResult: false,
      unseen: false,
      unread: false,
      host: { state: 'online' }
    }) satisfies Item
)
const nothing = () => {}

/** A master's brief as this window's feed holds it: its board's needs and its newest status line. */
function briefOf(feed: ReturnType<typeof masterFeed.getSnapshot> | undefined, item: Item) {
  const { host, sessionId } = item.row.ref
  return feed?.masters.find((m) => m.hostId === host && m.brief.id === sessionId)?.brief
}

/** The threads of one place: the live ones as panels with their transcript and composer, then the rest as briefs a press makes live. */
function Panels({ items, live, ...props }: Omit<TileProps, 'item' | 'open'> & {
  items: readonly Item[]
  live: readonly string[]
  /** Open a live panel's thread whole. */
  open: (item: Item) => void
  /** Make a brief a live panel. */
  pick: (item: Item) => void
}) {
  const { open, pick, ...rest } = props
  const shown = items.filter((item) => live.includes(item.key))
  const briefs = items.filter((item) => !live.includes(item.key))
  return (
    <>
      {shown.length > 0 && (
        <div className="ov-panels" data-live={shown.length}>
          {shown.map((item) => (
            <div className="ov-cell" key={item.key} data-live-key={item.key} data-live-id={item.row.ref.sessionId}>
              <Panel {...rest} item={item} open={open} />
            </div>
          ))}
        </div>
      )}
      {briefs.length > 0 && (
        <div className="ov-panels">
          {briefs.map((item) => (
            <div className="ov-cell" key={item.key}>
              <Tile {...rest} item={item} open={pick} />
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function Heading({ space }: { space: Item['space'] }) {
  return (
    <h3 className="ov-workspace">
      <SpaceGlyph space={space} />
      <span className="truncate">{space.name}</span>
    </h3>
  )
}

/**
 * Overview: what is at work and what waits on him, across every workspace,
 * and nothing else (docs/agents/one-docket.md "Overview"). Running lists each
 * workspace's masters as their boards read and its other threads at work as
 * panels, four of them live with the thread's own composer. Needs you lists
 * every thread that waits on him with its act and Clear. It opens on Running.
 */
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
  const [view, setView] = useState<View>(views[0])
  // The threads he made live panels, newest pick first.
  const [picks, setPicks] = useState<string[]>([])
  // The live fields he types in: one with focus or words keeps its slot against a new pick.
  const [held, setHeld] = useState<string[]>([])
  const list = useRef<HTMLDivElement>(null)
  const keys = useRowKeys(list, '[data-overview-key]')
  const returning = useRef(false)
  const restored = useRef<{ row: HTMLElement; top: number } | null>(null)
  const pending = useRef(false)
  const minute = useMinuteClock(visible)
  const now = useMemo(() => minute || Date.now(), [minute])
  const workspaces = useWorkspaces()
  const aliases = useMemo(() => aliasKeys(workspaces), [workspaces])
  // The tab bar's own rows, for every workspace: a heading draws its tab's look.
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
  // A master's own needs are its board's to say: the brief the Masters page reads.
  const feed = useSyncExternalStore(visible ? masterFeed.subscribe : noop, masterFeed.getSnapshot)
  // Workspaces read in the order he gave the tabs; one he has not placed keeps the catalog's.
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot)
  const spaces = useMemo(
    () => inWorkspaceOrder(tabOrder(layout.order ?? [], data.spaces.map((space) => space.key)), data.spaces, (space) => space.key),
    [data, layout.order]
  )
  const places = useMemo(() => running(data.items, spaces), [data, spaces])
  const needs = useMemo(() => needing(data.items, spaces, (item) => {
    if (!item.row.isMaster) return
    const brief = briefOf(feed, item)
    const cleared = item.row.clearedOfMaster
    return brief && needsOf(brief, now, cleared && { ask: cleared.ask, thread: (t) => cleared.threads.includes(t.id), failure: cleared.failure })
  }, needWords), [data, spaces, feed, now])
  // A master's head says a need only when the need is its own row's.
  const ownNeed = useMemo(() => new Map(needs.map((need) => [need.item.key, need])), [needs])
  const live = useMemo(() => livePanels(picks, places, held), [picks, places, held])
  // Running counts threads at work, the tabs' counts summed (identity `threadsAtWork`), never the blocks on the
  // page: the top row's button says the same number.
  const atWork = useMemo(() => threadsAtWork(ports.identity, data.items), [ports.identity, data])
  const counts: Record<View, number> = { Running: atWork, 'Needs you': needs.length }
  const listed: Record<View, number> = { Running: places.length, 'Needs you': needs.length }

  // The page's order, for the peek's list, the keys and a thread's Previous and Next.
  const rows: SideRow[] = []
  if (view === 'Running') {
    for (const place of places) {
      for (const master of place.masters) {
        rows.push(master)
        for (const thread of batchThreads(master).shown)
          rows.push(thread.item ?? master.pending.find((child) => threadKey(child.ref) === thread.key)!)
      }
      rows.push(...place.threads)
    }
  } else rows.push(...needs.map((need) => need.item))
  const previewKey = ports.previewed && threadKey(ports.previewed)
  const peek = usePeekList({
    ports, list, rows, visible, tiled: false, all: previewKey ? flatten(data.items) : [],
    open: (row) => openRow('row' in row ? row.row.ref : row.ref)
  })
  const explicit = peek.current && 'row' in peek.current ? peek.current : undefined
  const queued = peek.current && !('row' in peek.current) ? peek.current : undefined
  // A master's block groups its threads as its board does, by where each one's job stands (review, landing): it
  // asks times for the threads of the pass and the newest at rest, drawn or not, or one in review would never
  // read as at work.
  const pass = view === 'Running' ? places.flatMap((place) => place.masters.flatMap(watched)) : []
  const wanted = new Map([...rows.map((row) => ('row' in row ? row.row.ref : row.ref)), ...pass.map((item) => item.row.ref)].map((r) => [threadKey(r), r]))
  const refs = visible ? [...wanted.values()].filter((r) => !provisional(r.host)) : []
  const refKeys = JSON.stringify(refs.map(threadKey).sort())
  useEffect(() => {
    if (visible) return ports.interest(refs)
  }, [visible, ports.interest, refKeys])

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

  function rowNodes() {
    return new Map(
      Array.from(list.current?.querySelectorAll<HTMLElement>('[data-overview-key]') ?? [],
        (node) => [node.dataset.overviewKey!, node])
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
    // A fresh visit opens on Running; a return from a thread it opened keeps the view it left.
    if (!returning.current) {
      setView(views[0])
      return
    }
    returning.current = false
    const position = overviewPosition(ports)
    if (!position || !list.current) return
    const { offset, scroll } = position
    const container = list.current
    // Resolve after the frame restores focus. Reading a thread can remove
    // its row during that same layout pass.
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

  function choose(next: View) {
    if (previewKey) peek.discard()
    setView(next)
    if (list.current) list.current.scrollTop = 0
  }
  function openRow(target: ThreadRef) {
    const container = list.current
    const key = threadKey(target)
    const node = rowNodes().get(key)
    if (!container || !node) return
    // A queued thread has no activity row yet. Follow the page's order so
    // Back can also restore one that became active while he was away.
    const links = new Map<string, Result>()
    const identities = new Map<string, Identity>()
    let owner: Identity | undefined
    for (const row of peek.side) {
      if (!('row' in row)) {
        const host = activity?.hosts.find(h => h.host === row.ref.host)
        links.set(threadKey(row.ref), { thread: row.ref })
        if (owner) identities.set(threadKey(row.ref), { ...owner, title: row.title, threadType: null, isMaster: false,
          environmentId: host?.environmentId ?? row.ref.host, provider: undefined, model: undefined })
        continue
      }
      const { title, threadType, isMaster, environmentId, provider, model } = row.row
      const workspaceId = row.space.target?.workspaceId
      const identity = { title, threadType, isMaster, environmentId, provider, model, space: row.space.name,
        workspaceId, glyph: workspaceId ? aliases.workspaceId(workspaceId) : undefined }
      if (isMaster) owner = identity
      identities.set(row.key, identity)
      // A batch thread keeps its own target even under its master.
      links.set(row.key, { thread: row.row.ref, target: row.row.project ?? row.row.workspace ?? undefined })
    }
    const order = [...links.keys()].filter(id => identities.has(id))
    const index = order.indexOf(key)
    if (index < 0) return
    pending.current = true
    openFromOverview(ports, {
      view,
      index,
      order: order.map(id => links.get(id)!),
      ranks: order.map((_, i) => i + 1),
      total: order.length,
      identities: order.map(id => identities.get(id)!),
      ...capturePlace(container, node, peek.origin.current)
    })
  }
  const openItem = useRowAction((item: Item) => openRow(item.row.ref))
  const openNeed = useRowAction((need: Need) => openRow(need.item.row.ref))
  const inspectRef = useRowAction(inspect)
  // A press on a thread of a batch, or on a brief, makes it a live panel; a second press on a batch's thread puts it away.
  const pick = useRowAction((key: string) =>
    setPicks(picks.includes(key) ? picks.filter((k) => k !== key) : [key, ...picks].slice(0, LIVE_MAX)))
  // A composer he is in, or one that holds words, keeps its live slot: a new pick waits as a brief.
  function fieldOf(target: EventTarget) {
    const box = target instanceof Element ? target.closest('.ov-composer') : null
    const cell = box?.closest<HTMLElement>('[data-live-key]')
    return box && cell ? { box, key: cell.dataset.liveKey!, id: cell.dataset.liveId! } : null
  }
  function hold(event: React.FocusEvent) {
    const field = fieldOf(event.target)
    if (field && !held.includes(field.key)) setHeld([...held, field.key])
  }
  function release(event: React.FocusEvent) {
    const field = fieldOf(event.target)
    if (!field || (event.relatedTarget instanceof Node && field.box.contains(event.relatedTarget))) return
    const words = !!field.box.querySelector('[data-composer-input]')?.textContent?.trim() || !!draftField(field.id)?.hasChips()
    if (!words && held.includes(field.key)) setHeld(held.filter((key) => key !== field.key))
  }
  const pickItem = useRowAction((item: Item) => pick(item.key))
  const tile = { now, visible, inspect: inspectRef }

  function placeOf(place: Place) {
    return (
      <section key={place.space.key} className="ov-section">
        <Heading space={place.space} />
        {place.masters.map((master) => {
          // His picks of the batch stand under its block: live while a slot is free, else as briefs.
          const shown = master.children.filter((child) => picks.includes(child.key)).map(alone)
          return (
            <Fragment key={master.key}>
              <Batch item={master} own={ownNeed.get(master.key)} line={briefOf(feed, master)?.line} now={now} visible={visible}
                picked={picks} bar={live.includes(master.key)} open={openItem} pick={pick} inspect={inspectRef} />
              <Panels {...tile} items={shown} live={live} open={openItem} pick={pickItem} />
            </Fragment>
          )
        })}
        <Panels {...tile} items={place.threads} live={live} open={openItem} pick={pickItem} />
      </section>
    )
  }
  function needsOfPlaces() {
    const sections: { space: Item['space']; needs: Need[] }[] = []
    for (const need of needs) {
      const last = sections[sections.length - 1]
      if (last?.space.key === need.item.space.key) last.needs.push(need)
      else sections.push({ space: need.item.space, needs: [need] })
    }
    return sections.map(({ space, needs }) => (
      <section key={space.key} className="ov-section">
        <Heading space={space} />
        {needs.map((need) => <NeedRow key={need.item.key} need={need} open={openNeed} inspect={inspectRef} />)}
      </section>
    ))
  }
  const empty = unavailable || listed[view] === 0
  return (
    <SpaceLooks value={looks}>
    <div className="ov" data-view={view}>
      <header className="ov-header">
        <h2 className="sr-only">Overview</h2>
        <Tabs value={view} onValueChange={(next) => choose(next as View)}>
          <TabsList aria-label="Overview">
            {views.map((name) => (
              <TabsTrigger key={name} value={name} className="flex-none px-2.5">
                {name}
                {counts[name] > 0 && <span className="ov-count">{counts[name]}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </header>
      <div className="ov-body" {...peek.handlers}>
        <div
          className="ov-list"
          data-side={!!peek.current || undefined}
          onKeyDownCapture={peek.onKeyDown}
          onFocusCapture={hold}
          onBlurCapture={release}
          ref={list}
          tabIndex={-1}
          role="tabpanel"
          aria-label={view}
          onScroll={(event) => {
            if (event.currentTarget.scrollTop !== restored.current?.top) restored.current = null
          }}
          {...keys}
        >
          {peek.current ? (
            <SideList rows={peek.side} current={peek.key!} now={now} inspect={inspect} />
          ) : (
            <Loaded data={loading ? undefined : true} sample={false} label="Loading threads">
              {(ready) => !ready ? (
                <section className="ov-section">
                  <Panels items={sample} live={[]} now={0} visible={false} open={nothing} pick={nothing} inspect={nothing} />
                </section>
              ) : empty ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>
                      {unavailable ? 'Activity unavailable' : view === 'Running' ? 'Nothing running' : 'Nothing needs you'}
                    </EmptyTitle>
                    {unavailable && <EmptyDescription>Check the connection to your computers.</EmptyDescription>}
                  </EmptyHeader>
                </Empty>
              ) : view === 'Running' ? places.map(placeOf) : needsOfPlaces()}
            </Loaded>
          )}
        </div>
        {peek.current && (
          <Peek item={explicit} {...{ queued, ports, results }} pointer={peek.slide}
            open={() => openRow(explicit ? explicit.row.ref : queued!.ref)}
            close={peek.close} focusRow={peek.focusRow} gone={peek.gone} />
        )}
      </div>
    </div>
    </SpaceLooks>
  )
}
