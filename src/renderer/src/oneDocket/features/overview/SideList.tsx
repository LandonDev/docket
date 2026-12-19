import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useMetaById } from '../../../lib/threads/agents'
import { bareKey } from '../../../lib/keys'
import { ItemButton } from '../../../components/ui/item'
import { StatusMark } from '../../../components/ui/status'
import { threadKey } from '../../navigation/routes'
import type { FramePorts, ThreadRef } from '../../ports'
import { PendingStatus } from '../PendingStatus'
import { estimatedPercent } from '../activity/progress'
import { reachable, type Item } from './model'
import { capturePlace } from './navigation'
import { detail, facts, useMasterNeed } from './facts'
import { Timing, Title } from './Thread'

export type SideRow = Item | Item['pending'][number]
export function refOf(row: SideRow) {
  return 'row' in row ? row.row.ref : row.ref
}

export function peekKey(key: string, focus: 'list' | 'side' | 'peek', tiles: boolean) {
  if (focus === 'peek') return key === 'Escape' ? 'focus' : null
  if (key === 'Escape') return focus === 'side' ? 'close' : null
  if (key === ' ') return focus === 'side' ? 'close' : 'peek'
  if (key === 'Enter') return 'open'
  if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key) ||
    (tiles && (key === 'ArrowLeft' || key === 'ArrowRight'))) return focus === 'side' ? 'follow' : 'move'
  return null
}

export function keyOf(row: SideRow) {
  return threadKey(refOf(row))
}

export type PeekPlace = {
  row: SideRow
  order: string[]
  index: number
}

// Use the neighbours from the last list the reader saw. The next push
// may also have sorted the list or inserted a new result at the front.
export function neighbour(place: PeekPlace, rows: SideRow[]) {
  const available = new Map(rows.map(row => [keyOf(row), row]))
  available.delete(keyOf(place.row))
  for (const direction of [1, -1]) {
    for (let i = place.index + direction; place.order[i]; i += direction) {
      const row = available.get(place.order[i])
      if (row) return row
    }
  }
  return available.values().next().value
}

// Match the old position even when a push takes this thread out of
// the active filter. A queued row can become a real conversation here.
export function keepPlace(rows: SideRow[], place: PeekPlace, current: SideRow) {
  const rest = rows.filter(row => keyOf(row) !== keyOf(place.row))
  rest.splice(place.index, 0, current)
  return rest
}

function Summary({ item, now }: { item: Item; now: number }) {
  const { row } = item
  const { mark, shown, reason, busy, status } = facts(item, useMasterNeed(item, now, true))
  const explained = !!(row.heldBy || row.wait)
  const line = explained ? detail(item) : busy || status || item.state
  const percent = estimatedPercent(row, reachable(item))
  return (
    <>
      <Title item={item} />
      <span className="ov-side-detail">
        {mark && shown ? <StatusMark {...shown} detail={reason} /> :
          <span className="truncate">{line}</span>}
        {!mark && <Timing item={item} now={now} compact showNoEstimate={!explained} />}
      </span>
      {percent != null && <span className="ov-side-bar" aria-hidden><span style={{ width: percent + '%' }} /></span>}
    </>
  )
}

export function SideList({ rows, current, now, inspect }: {
  rows: SideRow[]
  current: string
  now: number
  inspect: (ref: ThreadRef) => void
}) {
  return rows.map(row => {
    const ref = refOf(row)
    const key = threadKey(ref)
    return (
      <ItemButton key={key} className="ov-side" data-overview-key={key}
        aria-current={key === current || undefined} aria-keyshortcuts="Space Enter" onClick={() => inspect(ref)}>
        {'row' in row ? <Summary item={row} now={now} /> :
          <><span className="truncate">{row.title}</span><PendingStatus status={row.status} /></>}
      </ItemButton>
    )
  })
}

// Chromium can send the second click to a completely different element
// after the first one changes the layout. Keep the native click count, so
// there is no timer on a single press and no second action under the mouse.
export function usePeekPress(current: string | null, open: (key: string) => void) {
  const first = useRef<string | undefined>(undefined)
  const pointer = useRef(false)
  function hit(e: React.MouseEvent) {
    const button = (e.target as Element).closest<HTMLElement>('[data-overview-key],[data-child-key]')
    return button?.dataset.overviewKey ?? button?.dataset.childKey
  }
  function onClickCapture(e: React.MouseEvent) {
    pointer.current = e.detail > 0
    const key = first.current
    first.current = e.detail === 1 ? hit(e) : undefined
    if (e.detail === 2 && key && key === current) {
      e.preventDefault()
      e.stopPropagation()
      open(key)
    }
  }
  function onMouseDownCapture(e: React.MouseEvent) {
    if (e.detail === 2 && current && first.current === current) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  function onKeyDownCapture() {
    first.current = undefined
    pointer.current = false
  }
  return { pointer, handlers: { onClickCapture, onMouseDownCapture, onKeyDownCapture } }
}

type Origin = { key: string; offset: number; scroll: number }

// Kept out of the hook: the list's node comes in through a ref the hook is handed.
function scrollTo(node: HTMLElement, top: number) {
  node.scrollTop = top
}

export function usePeekList({
  ports, list, rows, all, visible, tiled, open
}: {
  ports: FramePorts
  list: RefObject<HTMLDivElement | null>
  rows: SideRow[]
  all: Item[]
  visible: boolean
  tiled: boolean
  open: (row: SideRow, seq?: number) => void
}) {
  const key = visible && ports.previewed ? threadKey(ports.previewed) : null
  const origin = useRef<Origin | null>(null)
  const missing = useRef(new Set<string>())
  const [place, remember] = useState<PeekPlace>()
  const [slide, setSlide] = useState(false)
  const press = usePeekPress(key, openKey)
  const selected = place && keyOf(place.row) === key ? place : undefined
  const meta = useMetaById(key ? ports.previewed!.sessionId : null)
  let current = key ? rows.find(r => keyOf(r) === key) : undefined
  if (key && !current && selected) {
    current = all.find(i => i.key === key)
    const previous = selected.row
    if (!current && 'row' in previous && (previous.host?.state !== 'online' ||
      (meta?.archived && meta.environmentId === previous.row.environmentId))) current = previous
  }
  const side = selected && current ? keepPlace(rows, selected, current) : rows

  function button(id: string) {
    return Array.from(list.current?.querySelectorAll<HTMLElement>('[data-overview-key],[data-child-key]') ?? [])
      .find(el => (el.dataset.overviewKey ?? el.dataset.childKey) === id)
  }
  function inspect(ref: ThreadRef) {
    const container = list.current
    if (!container) return
    const next = threadKey(ref)
    // A mini-board child can be pressed before it has a side row.
    let order = side
    let index = side.findIndex(row => keyOf(row) === next)
    if (index < 0) {
      for (const [i, parent] of side.entries()) {
        if (!('row' in parent)) continue
        const child = [...parent.children, ...parent.pending].find(row => keyOf(row) === next)
        if (!child) continue
        index = i + 1
        order = [...side.slice(0, index), child, ...side.slice(index)]
        break
      }
      if (index < 0) return
    }
    if (!key) {
      const node = button(next)
      origin.current = {
        key: next, ...capturePlace(container, node ?? container)
      }
      setSlide(press.pointer.current)
    } else setSlide(false)
    remember({ row: order[index], index, order: order.map(keyOf) })
    ports.preview(ref)
  }
  function openKey(id: string) {
    const row = side.find(row => keyOf(row) === id)
    if (row) open(row)
  }
  function close() {
    ports.preview(null)
  }
  function discard() {
    origin.current = null
    close()
  }
  function gone() {
    // Activity can lag behind session removal. Never bounce between
    // two stale rows while waiting for the next activity snapshot.
    if (key) missing.current.add(key)
    const next = selected && neighbour(selected, rows.filter(row => !missing.current.has(keyOf(row))))
    if (next) inspect(refOf(next))
    else close()
  }
  function focusRow() {
    const node = key && button(key)
    if (!node) return
    node.focus({ preventScroll: true })
    node.scrollIntoView?.({ block: 'nearest' })
  }
  useLayoutEffect(() => {
    if (key && !current) gone()
  }, [key, !!current])
  useLayoutEffect(() => {
    if (key) {
      focusRow()
      return
    }
    const previous = origin.current
    origin.current = null
    if (place) remember(undefined)
    const target = (id: string) => missing.current.has(id) ? undefined : button(id)
    const row = (place && target(keyOf(place.row))) ?? (previous && target(previous.key)) ?? list.current
    missing.current.clear()
    if (!visible || !previous || !list.current || !row) return
    const container = list.current
    const viewport = container.getBoundingClientRect()
    const bounds = row.getBoundingClientRect()
    const shift = container.scrollTop - previous.scroll
    const inView = bounds.top + shift >= viewport.top && bounds.bottom + shift <= viewport.bottom
    row.focus({ preventScroll: true })
    if (row === container || !viewport.height || inView) scrollTo(container, previous.scroll)
    else row.scrollIntoView?.({ block: 'nearest' })
  }, [key, visible])

  function onKeyDown(event: React.KeyboardEvent) {
    if (!bareKey(event) || event.nativeEvent.isComposing || event.defaultPrevented) return
    const target = event.target as HTMLElement
    const id = target.dataset.overviewKey ?? target.dataset.childKey
    if (!id) return
    const action = peekKey(event.key, key ? 'side' : 'list', tiled)
    if (!action || action === 'move') return
    event.preventDefault()
    if (action === 'follow') {
      const i = side.findIndex(row => keyOf(row) === id)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? side.length - 1 :
        i + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1)
      if (side[next]) inspect(refOf(side[next]))
    } else if (!event.repeat) {
      if (action === 'open') openKey(id)
      if (action === 'close') close()
      if (action === 'peek') {
        const row = side.find(row => keyOf(row) === id)
        if (row) inspect(refOf(row))
      }
    }
  }
  return { current, side, key, slide, origin, inspect, close, discard, focusRow, gone, onKeyDown, handlers: press.handlers }
}
