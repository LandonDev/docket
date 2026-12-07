/**
 * A poll's cells laid out for the visitor (pure): a column a day of the
 * visitor's own, a row a time of their day. A times poll's cells are instants
 * placed by the visitor's wall clock, so a cell near midnight sits under the
 * day they live it and a fall-back night's repeated hour is two rows, each
 * with its zone's short name. A weekly poll's cells are placed by their next
 * real occurrence, so a weekday never shows twice. A days poll is its weeks,
 * a row a week, the days around the offered ones drawn and not offered.
 */
import type { Board } from './paint'
import type { Cell } from './wire'
import { dayShort, dayWords, foldOf, hourWords, timeWords, wallOf, type Clock } from './zone'

export type Column = { key: string; top: string; bottom?: string; long: string }
/** `lead`: the row begins an hour (a gap above it, its label beside it). */
export type Row = { key: string; label: string; lead: boolean }

export type Shown = Board & {
  kind: 'times' | 'weekly' | 'days'
  columns: Column[]
  /** the rows, top to bottom */
  lines: Row[]
  /** each cell's place, by its index */
  pos: ({ col: number; row: number } | undefined)[]
  /** each cell's name for a reader: "Mon Dec 14, 10:00 AM" */
  names: string[]
  /** a days board's date number at a place, offered or not */
  face?: (col: number, row: number) => string | null
  /** a days board's month over a later month's first day */
  month?: (col: number, row: number) => string | null
}

const sizeOf = (cells: Cell[]) => cells.reduce((n, c) => Math.max(n, c.i + 1), 0)

function placed(kind: Shown['kind'], cells: Cell[], columns: Column[], rows: Row[], colOf: (c: Cell) => string | null, rowOf: (c: Cell) => string | null, nameOf: (c: Cell) => string): Shown {
  const colIndex = new Map(columns.map((c, i) => [c.key, i]))
  const rowIndex = new Map(rows.map((r, i) => [r.key, i]))
  const grid = new Int32Array(columns.length * rows.length).fill(-1)
  const n = sizeOf(cells)
  const pos: Shown['pos'] = new Array(n)
  const names: string[] = new Array(n).fill('')
  for (const cell of cells) {
    const col = colIndex.get(colOf(cell) ?? '')
    const row = rowIndex.get(rowOf(cell) ?? '')
    if (col === undefined || row === undefined || grid[col * rows.length + row] !== -1) continue
    grid[col * rows.length + row] = cell.i
    pos[cell.i] = { col, row }
    names[cell.i] = nameOf(cell)
  }
  return { kind, cols: columns.length, rows: rows.length, at: (c, r) => (c < 0 || r < 0 || c >= columns.length || r >= rows.length ? -1 : grid[c * rows.length + r]!), columns, lines: rows, pos, names }
}

/** Rows from (minute, fold) keys: sorted, labelled on the hour the first row keeps. */
function rowsOf(times: Map<string, { minute: number; fold: number; at: number }>, zone: string, clock: Clock, locale: string): Row[] {
  // A repeated hour's second time follows the first's whole hour: 1:00 CDT, 1:30 CDT, 1:00 CST, 1:30 CST, 2:00.
  const order = (t: { minute: number; fold: number }) => t.minute + t.fold * 60
  const sorted = [...times.entries()].sort((a, b) => order(a[1]) - order(b[1]) || b[1].fold - a[1].fold)
  const base = sorted.length ? sorted[0]![1].minute % 60 : 0
  return sorted.map(([key, t]) => {
    const lead = t.minute % 60 === base
    return { key, label: lead ? hourWords(t.at, zone, clock, locale) : '', lead }
  })
}

/** A times poll: its instants on the visitor's wall clock in `zone`. */
export function timesBoard(cells: Cell[], zone: string, clock: Clock, locale: string): Shown {
  const where = new Map<number, { date: string; row: string }>()
  const dates = new Set<string>()
  const times = new Map<string, { minute: number; fold: number; at: number }>()
  for (const cell of cells) {
    if (cell.start === undefined) continue
    const wall = wallOf(zone, cell.start)
    const fold = foldOf(zone, cell.start) ?? 0
    const row = `${wall.minute}:${fold}`
    where.set(cell.i, { date: wall.date, row })
    dates.add(wall.date)
    if (!times.has(row)) times.set(row, { minute: wall.minute, fold, at: cell.start })
  }
  const columns = [...dates].sort().map((date) => {
    const w = dayWords(date, locale)
    return { key: date, top: w.weekday, bottom: w.day, long: w.long }
  })
  return placed('times', cells, columns, rowsOf(times, zone, clock, locale), (c) => where.get(c.i)?.date ?? null, (c) => where.get(c.i)?.row ?? null, (c) => `${dayShort(where.get(c.i)!.date, locale)}, ${timeWords(c.start!, zone, clock, locale)}`)
}

const LONG_DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

/** A weekly poll: each wall-clock time of his shown at the visitor's time of its next occurrence. */
export function weeklyBoard(cells: Cell[], zone: string, clock: Clock, locale: string, firstDay: number): Shown {
  const where = new Map<number, { day: number; row: string }>()
  const days = new Set<number>()
  const times = new Map<string, { minute: number; fold: number; at: number }>()
  // A weekly cell's next real occurrence is its `start` (the first draft of the wire called it `next`).
  const nextOf = (c: Cell) => c.start ?? c.next
  for (const cell of cells) {
    const at = nextOf(cell)
    if (at === undefined) continue
    const wall = wallOf(zone, at)
    const fold = foldOf(zone, at) ?? 0
    const row = `${wall.minute}:${fold}`
    where.set(cell.i, { day: wall.weekday, row })
    days.add(wall.weekday)
    if (!times.has(row)) times.set(row, { minute: wall.minute, fold, at })
  }
  const short = (day: number) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2026, 10, 1 + day))
  const columns = [...days].sort((a, b) => ((a - firstDay + 7) % 7) - ((b - firstDay + 7) % 7)).map((day) => ({ key: String(day), top: short(day), long: LONG_DAYS[day]! }))
  return placed('weekly', cells, columns, rowsOf(times, zone, clock, locale), (c) => (where.has(c.i) ? String(where.get(c.i)!.day) : null), (c) => where.get(c.i)?.row ?? null, (c) => `${LONG_DAYS[where.get(c.i)!.day]}, ${timeWords(nextOf(c)!, zone, clock, locale)}`)
}

const DAY = 86_400_000
const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10)
const dayAt = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** A days poll: the weeks from the first offered day's to the last's, a column a weekday from `firstDay` (0 is Sunday). */
export function daysBoard(cells: Cell[], locale: string, firstDay: number): Shown {
  const dated = cells.filter((c) => c.date)
  const dates = dated.map((c) => c.date!).sort()
  if (!dates.length) return { ...placed('days', cells, [], [], () => null, () => null, () => ''), face: () => null }
  const startOf = (t: number) => t - ((new Date(t).getUTCDay() - firstDay + 7) % 7) * DAY
  const from = startOf(dayAt(dates[0]!))
  const weeks = Math.floor((startOf(dayAt(dates[dates.length - 1]!)) - from) / (7 * DAY)) + 1
  const monthOf = (t: number) => new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(t)
  const opening = monthOf(dayAt(dates[0]!))
  const rows: Row[] = Array.from({ length: weeks }, (_, w) => ({ key: isoOf(from + w * 7 * DAY), label: w === 0 ? opening : '', lead: true }))
  const columns: Column[] = Array.from({ length: 7 }, (_, d) => {
    const t = from + d * DAY
    return { key: String((firstDay + d) % 7), top: new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(t), long: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(t) }
  })
  const colOfDate = (date: string) => String(new Date(dayAt(date)).getUTCDay())
  const rowOfDate = (date: string) => isoOf(startOf(dayAt(date)))
  const shown = placed('days', cells, columns, rows, (c) => (c.date ? colOfDate(c.date) : null), (c) => (c.date ? rowOfDate(c.date) : null), (c) => dayShort(c.date!, locale))
  shown.face = (col, row) => (col < 0 || row < 0 || col > 6 || row >= weeks ? null : String(new Date(from + (row * 7 + col) * DAY).getUTCDate()))
  shown.month = (col, row) => {
    if (col < 0 || row < 0 || col > 6 || row >= weeks) return null
    const t = from + (row * 7 + col) * DAY
    // the first of a month the gutter does not already name
    return new Date(t).getUTCDate() === 1 && !(isoOf(t) <= dates[0]! && monthOf(t) === opening) && t > dayAt(dates[0]!) ? monthOf(t) : null
  }
  return shown
}

/** The visitor's first day of the week (0 is Sunday): their locale's, else Sunday. */
export function firstDayOf(language: string): number {
  try {
    const locale = new Intl.Locale(language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } }
    const day = locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay
    return day === undefined ? 0 : day % 7
  } catch {
    return 0
  }
}

/** Columns a page shows: a week. */
export const PAGE = 7
export const pagesOf = (shown: Shown) => Math.max(1, Math.ceil(shown.cols / PAGE))
