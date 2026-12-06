/**
 * The paint's rules, pure (the plan's "The paint", §2): a board of positions,
 * each holding a cell or nothing; a stroke paints the rectangle between the
 * tile it began on and the tile under the finger; the first tile decides add
 * or erase for the whole stroke; keys move to the nearest cell that way. An
 * answer is one character a cell: '0' not free, '1' free, '2' if needed.
 */

export type Mark = '0' | '1' | '2'
export type Brush = '1' | '2'
export type Pos = { col: number; row: number }

/** Where the cells sit: `at(col, row)` is the cell's index there, or -1. */
export type Board = { cols: number; rows: number; at: (col: number, row: number) => number }

export const blank = (n: number): string => '0'.repeat(n)

/** An answer string of `n` cells: one the service kept, else none set. A string of another length is a poll that changed: none set. */
export function answerOf(kept: string | undefined | null, n: number): string {
  return kept && kept.length === n && /^[012]*$/.test(kept) ? kept : blank(n)
}

/** The first-tile rule: a stroke that begins on a tile already of the brush erases; any other adds the brush. */
export function strokeMark(first: Mark, brush: Brush): Mark {
  return first === brush ? '0' : brush
}

/** Shift with an arrow stretches what the tile Shift went down on holds; from a tile that holds nothing, the brush. */
export function stretchMark(first: Mark, brush: Brush): Mark {
  return first === '0' ? brush : first
}

/** The cells inside the rectangle between two positions, in board order. */
export function rectCells(board: Board, a: Pos, b: Pos): number[] {
  const out: number[] = []
  const [c0, c1] = [Math.min(a.col, b.col), Math.max(a.col, b.col)]
  const [r0, r1] = [Math.min(a.row, b.row), Math.max(a.row, b.row)]
  for (let c = c0; c <= c1; c++)
    for (let r = r0; r <= r1; r++) {
      const i = board.at(c, r)
      if (i >= 0) out.push(i)
    }
  return out
}

/** `cells` with each of `idxs` set to `mark`, except those that may not be painted. */
export function paintCells(cells: string, idxs: number[], mark: Mark, paintable: (i: number) => boolean = () => true): string {
  const out = cells.split('')
  for (const i of idxs) if (i >= 0 && i < out.length && paintable(i)) out[i] = mark
  return out.join('')
}

/** A stroke from `anchor` to `to` over the answer as it stood when the stroke began. */
export function stroke(base: string, board: Board, anchor: Pos, to: Pos, mark: Mark, paintable?: (i: number) => boolean): string {
  return paintCells(base, rectCells(board, anchor, to), mark, paintable)
}

/** One tile tapped, or Space on it: the brush, or nothing where it already held the brush. */
export function tap(cells: string, i: number, brush: Brush, paintable?: (i: number) => boolean): string {
  return paintCells(cells, [i], strokeMark((cells[i] ?? '0') as Mark, brush), paintable)
}

export type Key = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

const has = (board: Board, col: number, row: number) => col >= 0 && row >= 0 && col < board.cols && row < board.rows && board.at(col, row) >= 0

/**
 * Where a key moves from `from`: up and down to the next cell in the column;
 * left and right to the next column holding a cell, at the row nearest this
 * one (the upper of two as near); Home and End to the row's first and last
 * cell. Null when nothing lies that way.
 */
export function step(board: Board, from: Pos, key: Key): Pos | null {
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const d = key === 'ArrowUp' ? -1 : 1
    for (let r = from.row + d; r >= 0 && r < board.rows; r += d) if (has(board, from.col, r)) return { col: from.col, row: r }
    return null
  }
  if (key === 'Home' || key === 'End') {
    const cols = [...Array(board.cols).keys()]
    const col = (key === 'Home' ? cols : cols.reverse()).find((c) => has(board, c, from.row))
    return col === undefined || col === from.col ? null : { col, row: from.row }
  }
  const d = key === 'ArrowLeft' ? -1 : 1
  for (let c = from.col + d; c >= 0 && c < board.cols; c += d) {
    for (let off = 0; off < board.rows; off++) {
      if (has(board, c, from.row - off)) return { col: c, row: from.row - off }
      if (has(board, c, from.row + off)) return { col: c, row: from.row + off }
    }
  }
  return null
}

/** How many cells hold `mark`. */
export function countOf(cells: string, mark: Mark): number {
  let n = 0
  for (const c of cells) if (c === mark) n++
  return n
}

/** Each cell's count of people free and if needed, over every answer given. */
export function heatOf(answers: string[], n: number): { free: Uint16Array; maybe: Uint16Array } {
  const free = new Uint16Array(n)
  const maybe = new Uint16Array(n)
  for (const a of answers)
    for (let i = 0; i < n && i < a.length; i++) {
      if (a[i] === '1') free[i]!++
      else if (a[i] === '2') maybe[i]!++
    }
  return { free, maybe }
}

/** The ramp's step for `count` free of `of`: 0 for none, then 1..steps by its share, never more steps than people. */
export function heatStep(count: number, of: number, steps = 5): number {
  if (count <= 0 || of <= 0) return 0
  const n = Math.min(steps, of)
  return Math.max(1, Math.ceil((count / of) * n))
}

/** Where a step sits on the drawn ramp's five shades: spread over all five, so everyone free is always the darkest. */
export function heatShade(step: number, of: number, shades = 5): number {
  if (step <= 0 || of <= 0) return 0
  return Math.max(1, Math.round((step * shades) / Math.min(shades, of)))
}
