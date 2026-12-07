import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@renderer/lib/cn'
import { PAGE, type Shown } from '../board'
import { heatShade, heatStep, step, stretchMark, stroke, strokeMark, tap, type Brush, type Key, type Mark, type Pos } from '../paint'

/**
 * The grid, paint the week (the plan's pick, §2.1 and "The paint"; docs/DESIGN.md
 * "The public meeting pages"). One grid, a column a day, a tile a slot. A tap
 * sets one tile; a finger held 140ms, or a mouse drag, sweeps a rectangle
 * across days, the first tile deciding add or erase for the whole stroke. A
 * plain swipe still scrolls the page: `touch-action: pan-y`, and `touchmove`
 * is cancelled only once a paint has begun. The pointer is captured; a second
 * finger is ignored. No transition on a tile under the finger; the first tile
 * of a held finger's paint dips once, with a short buzz where the phone has one.
 *
 * For keys and readers it is a `grid` with one tab stop: arrows move, Space or
 * Enter sets, Shift with an arrow stretches from where Shift went down, each
 * tile a pressed-or-not button named in full. Everyone's answers draw on the
 * same tiles as the neutral ramp, and a press names who is free there.
 */

/** How long a finger rests before it paints rather than scrolls. */
export const HOLD_MS = 140
/** How far a finger may drift and still be resting. */
const SLOP_PX = 10

export type Heat = { free: Uint16Array; maybe: Uint16Array; of: number }

type Stroke = { pid: number; touch: boolean; painting: boolean; anchor: Pos; base: string; mark: Mark; x: number; y: number; timer: ReturnType<typeof setTimeout> | null; i: number }

const WORD: Record<Mark, string> = { '0': 'not free', '1': 'free', '2': 'if needed' }

export function PaintGrid({
  shown,
  cells,
  off,
  brush,
  heat,
  readOnly = false,
  page,
  onPage,
  onPaint,
  picked,
  onPick,
  marked,
  span,
  label
}: {
  shown: Shown
  cells: string
  /** cells he is busy in, which he does not offer */
  off: (i: number) => boolean
  brush: Brush
  /** everyone's answers: drawn as the ramp, and a press picks a cell instead of painting it */
  heat?: Heat | null
  readOnly?: boolean
  page: number
  onPage: (page: number) => void
  /** the visitor's cells as a stroke paints them; `done` once the stroke is over */
  onPaint: (cells: string, done: boolean) => void
  picked?: number | null
  onPick?: (i: number) => void
  /** cells ringed as the time he picked */
  marked?: ReadonlySet<number>
  /** columns the template holds: a paged poll keeps a week's seven on every page, so its columns never change width */
  span?: number
  label: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const live = useRef<Stroke | null>(null)
  const shift = useRef<{ anchor: Pos; base: string; mark: Mark } | null>(null)
  const [painting, setPainting] = useState(false)
  const [dip, setDip] = useState<number | null>(null)
  const firstOnPage = () => {
    for (let r = 0; r < shown.rows; r++) for (let c = page * PAGE; c < Math.min(shown.cols, page * PAGE + PAGE); c++) if (shown.at(c, r) >= 0) return { col: c, row: r }
    return { col: 0, row: 0 }
  }
  const [focus, setFocus] = useState<Pos>(firstOnPage)
  const wantFocus = useRef(false)
  const still = readOnly || !!heat
  const paintable = (i: number) => !off(i)

  // The roving stop stays on the page shown: a page turned by its arrows takes it to its first cell.
  const c0 = page * PAGE
  const c1 = Math.min(shown.cols, c0 + PAGE)
  useEffect(() => {
    if (focus.col < c0 || focus.col >= c1) setFocus(firstOnPage())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, shown])
  useEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    root.current?.querySelector<HTMLButtonElement>(`[data-pos="${focus.col}:${focus.row}"]`)?.focus()
  }, [focus, page])

  // A finger that has begun to paint keeps the page still; one that has not scrolls it.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const hold = (e: TouchEvent) => {
      if (live.current?.painting) e.preventDefault()
    }
    el.addEventListener('touchmove', hold, { passive: false })
    return () => el.removeEventListener('touchmove', hold)
  }, [])
  useEffect(() => () => void (live.current?.timer && clearTimeout(live.current.timer)), [])

  const tileAt = (x: number, y: number): HTMLElement | null => {
    const el = document.elementFromPoint(x, y)
    const tile = el instanceof Element ? el.closest<HTMLElement>('[data-i]') : null
    return tile && root.current?.contains(tile) ? tile : null
  }
  const posOf = (tile: HTMLElement): Pos => {
    const [col, row] = tile.dataset.pos!.split(':').map(Number)
    return { col: col!, row: row! }
  }

  const begin = (s: Stroke, tile: HTMLElement | null) => {
    s.painting = true
    setPainting(true)
    if (s.touch) {
      setDip(s.i)
      navigator.vibrate?.(8)
    }
    try {
      root.current?.setPointerCapture(s.pid)
    } catch {
      // the pointer ended between the hold and now
    }
    if (tile) setFocus(posOf(tile))
    onPaint(stroke(s.base, shown, s.anchor, s.anchor, s.mark, paintable), false)
  }
  const end = (s: Stroke) => {
    if (s.timer) clearTimeout(s.timer)
    live.current = null
    if (s.painting) {
      setPainting(false)
      setDip(null)
      try {
        root.current?.releasePointerCapture(s.pid)
      } catch {
        // released already
      }
    }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (still || live.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
    const tile = (e.target as Element).closest<HTMLElement>('[data-i]')
    if (!tile || tile.dataset.off !== undefined) return
    const i = Number(tile.dataset.i)
    const anchor = posOf(tile)
    const s: Stroke = { pid: e.pointerId, touch: e.pointerType === 'touch', painting: false, anchor, base: cells, mark: strokeMark((cells[i] ?? '0') as Mark, brush), x: e.clientX, y: e.clientY, timer: null, i }
    live.current = s
    if (s.touch) s.timer = setTimeout(() => live.current === s && begin(s, tile), HOLD_MS)
    else {
      e.preventDefault()
      begin(s, tile)
    }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = live.current
    if (!s || e.pointerId !== s.pid) return
    if (!s.painting) {
      // a finger that moved before it rested is a scroll, not a paint
      if (Math.abs(e.clientX - s.x) + Math.abs(e.clientY - s.y) > SLOP_PX) end(s)
      return
    }
    const tile = tileAt(e.clientX, e.clientY)
    if (!tile || tile.dataset.pos === undefined) return
    onPaint(stroke(s.base, shown, s.anchor, posOf(tile), s.mark, paintable), false)
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = live.current
    if (!s || e.pointerId !== s.pid) return
    if (s.painting) {
      const tile = tileAt(e.clientX, e.clientY)
      const to = tile?.dataset.pos !== undefined ? posOf(tile!) : null
      end(s)
      onPaint(to ? stroke(s.base, shown, s.anchor, to, s.mark, paintable) : cells, true)
      return
    }
    // a quick tap: one tile
    end(s)
    setFocus(s.anchor)
    onPaint(tap(cells, s.i, brush, paintable), true)
  }
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = live.current
    if (!s || e.pointerId !== s.pid) return
    end(s)
    if (s.painting) onPaint(cells, true)
  }

  const move = (to: Pos) => {
    wantFocus.current = true
    setFocus(to)
    const p = Math.floor(to.col / PAGE)
    if (p !== page) onPage(p)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tile = (e.target as Element).closest<HTMLElement>('[data-pos]')
    if (!tile) return
    const at = posOf(tile)
    const i = shown.at(at.col, at.row)
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      if (i < 0) return
      if (heat) onPick?.(i)
      else if (!readOnly) onPaint(tap(cells, i, brush, paintable), true)
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const to = step(shown, at, e.key as Key)
    if (!to) return
    if (e.shiftKey && !still && i >= 0) {
      shift.current ??= { anchor: at, base: cells, mark: stretchMark((cells[i] ?? '0') as Mark, brush) }
      const s = shift.current
      onPaint(stroke(s.base, shown, s.anchor, to, s.mark, paintable), true)
    } else shift.current = null
    move(to)
  }
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Shift') shift.current = null
  }

  const cols = shown.columns.slice(c0, c1)
  const days = shown.kind === 'days'
  return (
    <div
      ref={root}
      role="grid"
      aria-label={label}
      aria-readonly={still || undefined}
      data-meet-grid=""
      data-kind={shown.kind}
      data-painting={painting || undefined}
      data-still={still || undefined}
      style={{ ['--cols' as string]: String(Math.max(span ?? 0, cols.length)) }}
      className="w-full"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      <div role="row" className="mg-row mg-head">
        <div role="columnheader">
          <span className="sr-only">{days ? 'Week' : 'Time'}</span>
        </div>
        {cols.map((c) => (
          <div key={c.key} role="columnheader" aria-label={c.long} className="flex flex-col items-center">
            {/* a weekday with no date under it (a weekly poll) carries the date's weight in its place */}
            <span aria-hidden className={cn(c.bottom || days ? 'text-[11px] leading-[14px] text-muted-foreground' : 'text-sm leading-5 font-medium text-foreground', days && 'text-xs leading-4')}>
              {c.top}
            </span>
            {c.bottom ? (
              <span aria-hidden className="text-sm leading-5 font-medium text-foreground tabular-nums">
                {c.bottom}
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mg-body" role="rowgroup">
        {shown.lines.map((r, row) => (
          <div key={r.key} role="row" className="mg-row" data-lead={r.lead || undefined}>
            <div role="rowheader" className="mg-gutter">
              {r.label}
            </div>
            {cols.map((_, k) => {
              const col = c0 + k
              const i = shown.at(col, row)
              if (i < 0) {
                const face = shown.face?.(col, row)
                const month = shown.month?.(col, row)
                return (
                  <div key={col} role="gridcell" className={face ? 'mg-blank' : undefined} aria-hidden={face ? true : undefined}>
                    {face ? (
                      <span className="relative flex flex-col items-center leading-none">
                        {month ? <span className="mg-month">{month}</span> : null}
                        {face}
                      </span>
                    ) : null}
                  </div>
                )
              }
              const mark = (cells[i] ?? '0') as Mark
              const isOff = off(i)
              const free = heat?.free[i] ?? 0
              const maybe = heat?.maybe[i] ?? 0
              const name = heat
                ? `${shown.names[i]}, ${isOff ? 'not offered' : `${free} of ${heat.of} free${maybe ? `, ${maybe} if needed` : ''}`}`
                : `${shown.names[i]}, ${isOff ? 'not offered' : WORD[mark]}${marked?.has(i) ? ', the time picked' : ''}`
              const focused = focus.col === col && focus.row === row
              return (
                <div key={col} role="gridcell">
                  <button
                    type="button"
                    className="mg-tile"
                    data-i={i}
                    data-pos={`${col}:${row}`}
                    data-off={isOff || undefined}
                    data-mark={heat || isOff ? undefined : mark}
                    data-heat={heat && !isOff ? heatShade(heatStep(free, heat.of), heat.of) : undefined}
                    data-dip={dip === i || undefined}
                    data-picked={marked?.has(i) || undefined}
                    aria-current={heat && picked === i ? true : undefined}
                    aria-pressed={heat || isOff ? undefined : mark !== '0'}
                    aria-disabled={isOff || (readOnly && !heat) || undefined}
                    aria-label={name}
                    tabIndex={focused ? 0 : -1}
                    onFocus={() => (focused ? undefined : setFocus({ col, row }))}
                    onClick={(e) => {
                      // A reader's or a switch's press arrives as a click alone; a pointer's was handled on its way down.
                      if (e.detail !== 0) {
                        if (heat) onPick?.(i)
                        return
                      }
                      if (heat) onPick?.(i)
                      else if (!readOnly && !isOff) onPaint(tap(cells, i, brush, paintable), true)
                    }}
                  >
                    {days ? (
                      <span aria-hidden className="relative flex flex-col items-center leading-none">
                        {shown.month?.(col, row) ? <span className="mg-month">{shown.month(col, row)}</span> : null}
                        {shown.face?.(col, row)}
                      </span>
                    ) : marked?.has(i) ? (
                      <svg viewBox="0 0 24 24" aria-hidden className="size-3 fill-none stroke-current" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    ) : null}
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
