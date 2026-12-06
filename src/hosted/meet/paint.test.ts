import { describe, expect, it } from 'vitest'
import { answerOf, countOf, heatOf, heatShade, heatStep, paintCells, rectCells, step, stretchMark, stroke, strokeMark, tap, type Board } from './paint'

/** A board of `cols` × `rows`, the cell index column-major; `holes` are places with no cell. */
function boardOf(cols: number, rows: number, holes: string[] = []): Board {
  return { cols, rows, at: (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows || holes.includes(`${c}:${r}`) ? -1 : c * rows + r) }
}

describe('a stroke', () => {
  const b = boardOf(5, 4)

  it('paints the rectangle between its first tile and the one under the finger, across days', () => {
    const out = stroke('0'.repeat(20), b, { col: 1, row: 1 }, { col: 3, row: 2 }, '1')
    expect(rectCells(b, { col: 3, row: 2 }, { col: 1, row: 1 })).toEqual([5, 6, 9, 10, 13, 14])
    expect([...out].map((c, i) => (c === '1' ? i : -1)).filter((i) => i >= 0)).toEqual([5, 6, 9, 10, 13, 14])
  })

  it('lets the first tile decide add or erase for the whole stroke', () => {
    expect(strokeMark('0', '1')).toBe('1')
    expect(strokeMark('1', '1')).toBe('0')
    expect(strokeMark('2', '1')).toBe('1')
    expect(strokeMark('1', '2')).toBe('2')
    expect(strokeMark('2', '2')).toBe('0')
    // a stroke that began on a free tile erases free and if-needed tiles alike
    const base = '1120' + '0'.repeat(16)
    expect(stroke(base, b, { col: 0, row: 0 }, { col: 0, row: 3 }, strokeMark('1', '1'))).toBe('0'.repeat(20))
  })

  it('is drawn over the answer as the stroke began, so a sweep that shrinks gives back what it passed', () => {
    const base = '0'.repeat(20)
    const wide = stroke(base, b, { col: 0, row: 0 }, { col: 3, row: 3 }, '1')
    const back = stroke(base, b, { col: 0, row: 0 }, { col: 1, row: 1 }, '1')
    expect(countOf(wide, '1')).toBe(16)
    expect(countOf(back, '1')).toBe(4)
  })

  it('never paints a cell he is busy in, nor a place with no cell', () => {
    const holed = boardOf(3, 3, ['1:1'])
    const off = new Set([0])
    const out = stroke('0'.repeat(9), holed, { col: 0, row: 0 }, { col: 2, row: 2 }, '1', (i) => !off.has(i))
    expect(out).toBe('011101111')
    expect(paintCells('000', [-1, 5, 1], '2')).toBe('020')
  })
})

describe('a tap', () => {
  it('sets one tile to the brush, and clears it when it already held the brush', () => {
    expect(tap('000', 1, '1')).toBe('010')
    expect(tap('010', 1, '1')).toBe('000')
    expect(tap('010', 1, '2')).toBe('020')
    expect(tap('010', 1, '1', () => false)).toBe('010')
  })
})

describe('Shift with an arrow', () => {
  it('stretches what the tile it went down on holds, else the brush', () => {
    expect(stretchMark('1', '2')).toBe('1')
    expect(stretchMark('2', '1')).toBe('2')
    expect(stretchMark('0', '1')).toBe('1')
    expect(stretchMark('0', '2')).toBe('2')
  })
})

describe('the keys', () => {
  it('move up and down a day, stopping at its ends', () => {
    const b = boardOf(3, 3)
    expect(step(b, { col: 0, row: 0 }, 'ArrowDown')).toEqual({ col: 0, row: 1 })
    expect(step(b, { col: 0, row: 2 }, 'ArrowDown')).toBeNull()
    expect(step(b, { col: 0, row: 0 }, 'ArrowUp')).toBeNull()
  })

  it('skip a place with no cell', () => {
    const b = boardOf(3, 4, ['0:1', '1:1', '1:2', '2:3'])
    expect(step(b, { col: 0, row: 0 }, 'ArrowDown')).toEqual({ col: 0, row: 2 })
    // the next day holds no cell on this row: the nearest row in it, the upper of two as near
    expect(step(b, { col: 0, row: 2 }, 'ArrowRight')).toEqual({ col: 1, row: 3 })
    expect(step(b, { col: 1, row: 0 }, 'ArrowLeft')).toEqual({ col: 0, row: 0 })
    expect(step(b, { col: 0, row: 1 + 0 }, 'ArrowRight')).toEqual({ col: 1, row: 0 })
    expect(step(b, { col: 2, row: 0 }, 'ArrowRight')).toBeNull()
  })

  it('jump to the row’s first and last cell', () => {
    const b = boardOf(4, 2, ['0:1'])
    expect(step(b, { col: 2, row: 1 }, 'Home')).toEqual({ col: 1, row: 1 })
    expect(step(b, { col: 1, row: 1 }, 'End')).toEqual({ col: 3, row: 1 })
    expect(step(b, { col: 3, row: 1 }, 'End')).toBeNull()
  })
})

describe('answers', () => {
  it('takes a kept answer only when it fits the poll', () => {
    expect(answerOf('0120', 4)).toBe('0120')
    expect(answerOf('012', 4)).toBe('0000')
    expect(answerOf('01x0', 4)).toBe('0000')
    expect(answerOf(undefined, 2)).toBe('00')
  })

  it('counts everyone free and if needed per cell, apart', () => {
    const heat = heatOf(['120', '110', '021'], 3)
    expect([...heat.free]).toEqual([2, 1, 1])
    expect([...heat.maybe]).toEqual([0, 2, 0])
  })

  it('steps the ramp by share, never more steps than people', () => {
    expect(heatStep(0, 6)).toBe(0)
    expect(heatStep(1, 6)).toBe(1)
    expect(heatStep(6, 6)).toBe(5)
    expect(heatStep(3, 6)).toBe(3)
    expect(heatStep(1, 2)).toBe(1)
    expect(heatStep(2, 2)).toBe(2)
  })

  it('spreads the steps over the ramp’s five shades, everyone free the darkest', () => {
    expect(heatShade(0, 2)).toBe(0)
    expect(heatShade(2, 2)).toBe(5)
    expect(heatShade(1, 2)).toBe(3)
    expect(heatShade(4, 4)).toBe(5)
    expect(heatShade(1, 1)).toBe(5)
    expect([1, 2, 3, 4, 5].map((s) => heatShade(s, 6))).toEqual([1, 2, 3, 4, 5])
  })
})
