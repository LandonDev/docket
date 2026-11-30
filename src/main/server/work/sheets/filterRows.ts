import type { FilterColumn } from './asks'

/**
 * The rows a filter's criteria hide, worked out as Univer's filter model works them out
 * (@univerjs/sheets-filter `generateFilterFn`), for an opened Excel file, where no Univer runs: the
 * writer hides these rows in the file (patch/rules-filter.ts), as the grid hides them on screen.
 */

type Box = { startRow: number; endRow: number; startColumn: number; endColumn: number }
type Cell = { v?: unknown; t?: unknown; p?: unknown } | null | undefined

/** A rich cell's words, as Univer keeps them. */
const richOf = (c: NonNullable<Cell>): string | undefined => (c.p as { body?: { dataStream?: string } } | null | undefined)?.body?.dataStream

// Univer's cell types: a number, and TRUE or FALSE.
const NUMBER = 2
const BOOLEAN = 3

/** A cell as a list of values reads it: its text, '' when blank. */
function textOf(c: Cell): string {
  if (!c) return ''
  const rich = richOf(c)
  if (rich) return rich.replace(/\r?\n$/, '').replace(/\r$/, '')
  if (typeof c.v === 'string') return c.t === BOOLEAN ? c.v.toUpperCase() : c.v.replace(/[\r\n]/g, '')
  if (typeof c.v === 'number') return c.t === BOOLEAN ? (c.v ? 'TRUE' : 'FALSE') : c.v.toString()
  if (typeof c.v === 'boolean') return c.v ? 'TRUE' : 'FALSE'
  return ''
}

/** A cell as a condition reads it: a number stays one; no cell at all is null. */
function valueOf(c: Cell): string | number | null {
  if (!c) return null
  if (c.t === NUMBER && typeof c.v !== 'string' && c.v !== undefined && c.v !== null) return Number(c.v)
  const rich = richOf(c)
  if (rich) return rich.trimEnd()
  if (typeof c.v === 'string') return c.t === BOOLEAN ? c.v.toUpperCase() : c.v
  if (typeof c.v === 'number') return c.t === BOOLEAN ? (c.v ? 'TRUE' : 'FALSE') : c.v
  if (typeof c.v === 'boolean') return c.v ? 'TRUE' : 'FALSE'
  return ''
}

const numeric = (v: unknown): boolean => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
const asText = (v: string | number | null): string | null => (v === null ? null : String(v))
/** Excel's wildcards: * for any run of characters, ? for one; case does not count. */
const wildcard = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\?/g, '.')}$`, 'i')

function comparison(f: { operator?: string; val: string | number }): (v: string | number | null) => boolean {
  const { operator, val } = f
  if (operator === 'notEqual' && !numeric(val)) {
    const text = String(val)
    // A space is "any value at all".
    if (text === ' ') return (v) => v !== null
    const like = /[*?]/.test(text) ? wildcard(text) : null
    return (v) => {
      const s = asText(v)
      return like && s ? !like.test(s) : s !== text
    }
  }
  if (operator) {
    if (!numeric(val)) return () => false
    const n = Number(val)
    const by: Record<string, (v: number) => boolean> = { equal: (v) => v === n, greaterThan: (v) => v > n, greaterThanOrEqual: (v) => v >= n, lessThan: (v) => v < n, lessThanOrEqual: (v) => v <= n }
    if (operator === 'notEqual') return (v) => typeof v !== 'number' || v !== n
    const test = by[operator]
    return test ? (v) => typeof v === 'number' && test(v) : () => false
  }
  const like = wildcard(String(val))
  return (v) => {
    const s = asText(v)
    return s === null ? val === '' : like.test(s)
  }
}

/** Whether one column's criteria keep a cell. */
function keeps(column: FilterColumn): (c: Cell) => boolean {
  if (column.filters) {
    const listed = new Set(column.filters.filters)
    const blank = !!column.filters.blank
    return (c) => {
      const text = textOf(c)
      return text === '' ? blank : listed.has(text)
    }
  }
  const tests = (column.customFilters?.customFilters ?? []).map(comparison)
  if (tests.length === 2) {
    const [a, b] = tests as [(v: string | number | null) => boolean, (v: string | number | null) => boolean]
    return column.customFilters!.and ? (c) => a(valueOf(c)) && b(valueOf(c)) : (c) => a(valueOf(c)) || b(valueOf(c))
  }
  return tests.length ? (c) => tests[0]!(valueOf(c)) : () => true
}

/** The sheet rows under the header row that some column's criteria hide, in order. */
export function filteredOutRows(ref: Box, columns: readonly FilterColumn[], cell: (row: number, col: number) => Cell): number[] {
  const tests = columns.map((column) => ({ col: column.colId, keeps: keeps(column) }))
  const out: number[] = []
  if (!tests.length) return out
  for (let row = ref.startRow + 1; row <= ref.endRow; row++) if (tests.some((t) => !t.keeps(cell(row, t.col)))) out.push(row)
  return out
}
