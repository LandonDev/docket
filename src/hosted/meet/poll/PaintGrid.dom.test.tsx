// @vitest-environment jsdom
/**
 * The grid for keys and readers (the plan's "Reach, on the public pages"): a `grid` with one tab stop, each tile a
 * pressed-or-not button named in full, arrows that move, Space and Enter that set, Shift with an arrow that
 * stretches; a cell he does not offer is said so and never set; everyone's answers named by count and picked by a press.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { timesBoard } from '../board'
import type { Cell } from '../wire'
import { PaintGrid, type Heat } from './PaintGrid'

afterEach(cleanup)

// Mon Dec 14 and Tue Dec 15, 10:00 to 11:30 AM in New York (9:00 to 10:30 in Chicago): two days of three half hours.
const START = Date.parse('2026-12-14T15:00:00Z')
const cells: Cell[] = [0, 1].flatMap((d) => [0, 1, 2].map((r) => ({ i: d * 3 + r, start: START + d * 86_400_000 + r * 1_800_000, end: START + d * 86_400_000 + (r + 1) * 1_800_000 })))
const shown = timesBoard(cells, 'America/New_York', 'h12', 'en-US')

function Painted({ start = '000000', off = new Set<number>(), heat, onPick, onPaint }: { start?: string; off?: Set<number>; heat?: Heat; onPick?: (i: number) => void; onPaint?: (c: string) => void }) {
  const [c, setC] = useState(start)
  return <PaintGrid shown={shown} cells={c} off={(i) => off.has(i)} brush="1" heat={heat} page={0} onPage={() => {}} onPaint={(next) => (setC(next), onPaint?.(next))} onPick={onPick} label="Your times" />
}
const tile = (name: RegExp | string) => screen.getByRole('button', { name })
const key = (el: Element, k: string, shift = false) => fireEvent.keyDown(el, { key: k, shiftKey: shift })

describe('the grid', () => {
  it('is one grid with one tab stop, its days as column heads and each tile named in full', () => {
    render(<Painted />)
    const grid = screen.getByRole('grid', { name: 'Your times' })
    expect(screen.getAllByRole('columnheader').map((h) => h.getAttribute('aria-label'))).toEqual([null, 'Monday, December 14', 'Tuesday, December 15'])
    const stops = grid.querySelectorAll('[tabindex="0"]')
    expect(stops).toHaveLength(1)
    expect(stops[0]!.getAttribute('aria-label')).toBe('Mon Dec 14, 10:00 AM, not free')
    expect(stops[0]!.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['10 AM', '', '11 AM'])
  })

  it('moves with the arrows and sets with Space or Enter', () => {
    const onPaint = vi.fn()
    render(<Painted onPaint={onPaint} />)
    const first = tile('Mon Dec 14, 10:00 AM, not free')
    first.focus()
    key(first, 'ArrowDown')
    expect(document.activeElement).toBe(tile('Mon Dec 14, 10:30 AM, not free'))
    key(document.activeElement!, 'ArrowRight')
    expect(document.activeElement).toBe(tile('Tue Dec 15, 10:30 AM, not free'))
    expect(document.activeElement!.getAttribute('tabindex')).toBe('0')
    key(document.activeElement!, ' ')
    expect(tile('Tue Dec 15, 10:30 AM, free').getAttribute('aria-pressed')).toBe('true')
    key(document.activeElement!, 'Enter')
    expect(tile('Tue Dec 15, 10:30 AM, not free').getAttribute('aria-pressed')).toBe('false')
    expect(onPaint).toHaveBeenLastCalledWith('000000')
  })

  it('stretches from where Shift went down', () => {
    render(<Painted />)
    const first = tile('Mon Dec 14, 10:00 AM, not free')
    first.focus()
    key(first, 'ArrowDown', true)
    key(document.activeElement!, 'ArrowRight', true)
    expect(screen.getAllByRole('button', { pressed: true }).map((b) => b.getAttribute('aria-label')).sort()).toEqual([
      'Mon Dec 14, 10:00 AM, free',
      'Mon Dec 14, 10:30 AM, free',
      'Tue Dec 15, 10:00 AM, free',
      'Tue Dec 15, 10:30 AM, free'
    ])
    // Shift let go: the next stretch begins where the focus is
    fireEvent.keyUp(document.activeElement!, { key: 'Shift' })
    key(document.activeElement!, 'ArrowDown')
    expect(document.activeElement).toBe(tile('Tue Dec 15, 11:00 AM, not free'))
  })

  it('says a time he does not offer and never sets it', () => {
    render(<Painted off={new Set([1])} />)
    const off = tile('Mon Dec 14, 10:30 AM, not offered')
    expect(off.getAttribute('aria-disabled')).toBe('true')
    off.focus()
    key(off, ' ')
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0)
  })

  it('takes a reader’s press as a click with no pointer', () => {
    render(<Painted />)
    fireEvent.click(tile('Mon Dec 14, 11:00 AM, not free'), { detail: 0 })
    expect(tile('Mon Dec 14, 11:00 AM, free').getAttribute('aria-pressed')).toBe('true')
  })

  it('names everyone’s answers by count, never by colour alone, and a press picks the cell', () => {
    const onPick = vi.fn()
    const heat: Heat = { free: Uint16Array.from([3, 0, 1, 2, 2, 4]), maybe: Uint16Array.from([1, 0, 0, 0, 0, 0]), of: 4 }
    render(<Painted heat={heat} onPick={onPick} />)
    expect(screen.getByRole('grid').getAttribute('aria-readonly')).toBe('true')
    const busy = tile('Mon Dec 14, 10:00 AM, 3 of 4 free, 1 if needed')
    expect(busy.getAttribute('aria-pressed')).toBeNull()
    expect(busy.dataset.heat).toBe('4')
    expect(tile('Tue Dec 15, 11:00 AM, 4 of 4 free').dataset.heat).toBe('5')
    busy.focus()
    key(busy, 'Enter')
    expect(onPick).toHaveBeenCalledWith(0)
  })
})
