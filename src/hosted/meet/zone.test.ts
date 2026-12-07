import { describe, expect, it } from 'vitest'
import { daysBoard, firstDayOf, timesBoard, weeklyBoard } from './board'
import { clockOf, dateWords, dayShort, foldOf, gapShifts, hisZoneLine, hourWords, lengthWords, momentWords, offsetAt, pageLocale, spanWords, timeWords, wallOf, zoneChoices, zoneLong } from './zone'
import type { Cell } from './wire'

const HIS = 'America/Chicago'
const at = (iso: string) => Date.parse(iso)
const HALF = 30 * 60_000

/** Half-hour cells from `from` (an instant) on, as LifeOS's cellsOf makes them. */
const run = (from: number, n: number, i0 = 0): Cell[] => Array.from({ length: n }, (_, k) => ({ i: i0 + k, start: from + k * HALF, end: from + (k + 1) * HALF }))

describe('a visitor east and west of him', () => {
  // 9:00 AM in Chicago on Monday, Dec 14, 2026 (CST, UTC-6).
  const nine = at('2026-12-14T15:00:00Z')

  it('shows his 9:00 AM at the visitor’s own time', () => {
    expect(timeWords(nine, HIS, 'h12', 'en-US')).toBe('9:00 AM')
    expect(timeWords(nine, 'America/New_York', 'h12', 'en-US')).toBe('10:00 AM')
    expect(timeWords(nine, 'America/Los_Angeles', 'h12', 'en-US')).toBe('7:00 AM')
    expect(timeWords(nine, 'Europe/Berlin', 'h23', 'en-GB')).toBe('16:00')
  })

  it('names his zone and how far it is from theirs', () => {
    expect(hisZoneLine('Landon Hale', HIS, 'America/New_York', nine, 'en-US')).toBe('Landon is on Central Time, an hour behind.')
    expect(hisZoneLine('Landon Hale', HIS, 'America/Los_Angeles', nine, 'en-US')).toBe('Landon is on Central Time, 2 hours ahead.')
    expect(hisZoneLine('Landon Hale', HIS, 'Asia/Kolkata', nine, 'en-US')).toBe('Landon is on Central Time, 11 hours 30 minutes behind.')
    expect(hisZoneLine('Landon Hale', HIS, HIS, nine, 'en-US')).toBe('Landon is on Central Time too.')
  })

  it('puts a time near midnight under the day the visitor lives it', () => {
    // 9:00 and 9:30 PM in Chicago on Dec 14 are noon and 12:30 PM in Tokyo on Dec 15.
    const cells = run(at('2026-12-15T03:00:00Z'), 2)
    const tokyo = timesBoard(cells, 'Asia/Tokyo', 'h12', 'en-US')
    expect(tokyo.columns.map((c) => c.key)).toEqual(['2026-12-15'])
    expect(tokyo.columns[0]).toMatchObject({ top: 'Tue', bottom: '15' })
    expect(tokyo.names[0]).toBe('Tue Dec 15, 12:00 PM')
    const home = timesBoard(cells, HIS, 'h12', 'en-US')
    expect(home.columns.map((c) => c.key)).toEqual(['2026-12-14'])
    expect(home.lines.map((r) => r.label)).toEqual(['9 PM', ''])
  })

  it('splits his one evening across two of a visitor’s days', () => {
    // 10:00 PM to midnight in Chicago is 1:00 to 3:00 AM the next day in New York... and 11 PM to 1 AM in New York for 10 PM to 12 AM.
    const cells = run(at('2026-12-15T04:00:00Z'), 4)
    const ny = timesBoard(cells, 'America/New_York', 'h12', 'en-US')
    expect(ny.columns.map((c) => c.key)).toEqual(['2026-12-14', '2026-12-15'])
    expect(ny.pos[0]).toEqual({ col: 0, row: ny.lines.findIndex((r) => r.key === `${23 * 60}:0`) })
    expect(ny.pos[2]!.col).toBe(1)
  })
})

describe('the spring-forward day in his zone (2027-03-14)', () => {
  // His cells 1:00 to 4:00 AM: the missing hour has none (LifeOS leaves it out).
  const cells: Cell[] = [...run(at('2027-03-14T07:00:00Z'), 2), ...run(at('2027-03-14T08:00:00Z'), 2, 2)]

  it('reads the hour after the jump as 3:00 AM, with no zone names', () => {
    expect(cells.map((c) => timeWords(c.start!, HIS, 'h12', 'en-US'))).toEqual(['1:00 AM', '1:30 AM', '3:00 AM', '3:30 AM'])
    expect(cells.map((c) => foldOf(HIS, c.start!))).toEqual([null, null, null, null])
  })

  it('keeps the offset per instant, never today’s', () => {
    expect(offsetAt(HIS, at('2027-03-14T07:00:00Z'))).toBe(-360)
    expect(offsetAt(HIS, at('2027-03-14T08:00:00Z'))).toBe(-300)
  })

  it('shows a New York visitor the same instants on their own jump', () => {
    // New York jumped an hour sooner: 07:00Z is already 3:00 AM there.
    expect(cells.map((c) => timeWords(c.start!, 'America/New_York', 'h12', 'en-US'))).toEqual(['3:00 AM', '3:30 AM', '4:00 AM', '4:30 AM'])
    expect(hisZoneLine('Landon Hale', HIS, 'America/New_York', at('2027-03-14T07:00:00Z'), 'en-US')).toBe('Landon is on Central Time, 2 hours behind.')
    expect(hisZoneLine('Landon Hale', HIS, 'America/New_York', at('2027-03-14T08:00:00Z'), 'en-US')).toBe('Landon is on Central Time, an hour behind.')
  })
})

describe('the fall-back day in his zone (2026-11-01)', () => {
  // 1:00 and 1:30 AM CDT, then 1:00 and 1:30 AM CST again.
  const cells = run(at('2026-11-01T06:00:00Z'), 4)

  it('names the repeated hour’s two times by their zone', () => {
    expect(cells.map((c) => foldOf(HIS, c.start!))).toEqual([0, 0, 1, 1])
    expect(cells.map((c) => timeWords(c.start!, HIS, 'h12', 'en-US'))).toEqual(['1:00 AM CDT', '1:30 AM CDT', '1:00 AM CST', '1:30 AM CST'])
  })

  it('draws them as four rows on one day, never one row twice', () => {
    const board = timesBoard(cells, HIS, 'h12', 'en-US')
    expect(board.cols).toBe(1)
    expect(board.lines.map((r) => r.label)).toEqual(['1 AM CDT', '', '1 AM CST', ''])
    expect(new Set(board.pos.map((p) => `${p!.col}:${p!.row}`)).size).toBe(4)
  })

  it('shows a visitor west of him plain times', () => {
    // Los Angeles is still on daylight time then: 11 PM and midnight on Oct 31.
    expect(cells.map((c) => timeWords(c.start!, 'America/Los_Angeles', 'h12', 'en-US'))).toEqual(['11:00 PM', '11:30 PM', '12:00 AM', '12:30 AM'])
    const board = timesBoard(cells, 'America/Los_Angeles', 'h12', 'en-US')
    expect(board.columns.map((c) => c.key)).toEqual(['2026-10-31', '2026-11-01'])
  })

  it('names a New York visitor’s own repeated hour', () => {
    // 06:00Z is New York's second 1:00 AM (EST); 07:00Z is plain 2:00 AM.
    expect(timeWords(at('2026-11-01T05:00:00Z'), 'America/New_York', 'h12', 'en-US')).toBe('1:00 AM EDT')
    expect(timeWords(at('2026-11-01T06:00:00Z'), 'America/New_York', 'h12', 'en-US')).toBe('1:00 AM EST')
    expect(timeWords(at('2026-11-01T07:00:00Z'), 'America/New_York', 'h12', 'en-US')).toBe('2:00 AM')
  })
})

describe('words', () => {
  const nine = at('2026-12-14T15:00:00Z')

  it('follows the visitor’s 12 or 24 hour habit', () => {
    expect(clockOf('en-US')).toBe('h12')
    expect(clockOf('en-GB')).toBe('h23')
    expect(clockOf('de-DE')).toBe('h23')
    expect(hourWords(nine, HIS, 'h12', 'en-US')).toBe('9 AM')
    expect(hourWords(nine + HALF, HIS, 'h12', 'en-US')).toBe('9:30 AM')
    expect(hourWords(nine, HIS, 'h23', 'en-GB')).toBe('09:00')
  })

  it('keeps the page in English, in the visitor’s English', () => {
    expect(pageLocale('en-GB')).toBe('en-GB')
    expect(pageLocale('fr-FR')).toBe('en-US')
    expect(dayShort('2026-12-14', 'en-US')).toBe('Mon Dec 14')
    expect(dayShort('2026-12-14', 'en-GB')).toBe('Mon 14 Dec')
  })

  it('writes a span once with its half of the day', () => {
    expect(spanWords(nine, nine + HALF, HIS, 'h12', 'en-US')).toBe('9:00 to 9:30 AM')
    expect(spanWords(nine + 6 * HALF, nine + 8 * HALF, HIS, 'h12', 'en-US')).toBe('12:00 to 1:00 PM')
    expect(spanWords(nine + 5 * HALF, nine + 7 * HALF, HIS, 'h12', 'en-US')).toBe('11:30 AM to 12:30 PM')
    expect(spanWords(nine, nine + HALF, HIS, 'h23', 'en-GB')).toBe('09:00 to 09:30')
  })

  it('says a length as a person would', () => {
    expect(lengthWords(60)).toBe('an hour')
    expect(lengthWords(30)).toBe('30 minutes')
    expect(lengthWords(150)).toBe('2 hours 30 minutes')
    expect(lengthWords(90)).toBe('1 hour 30 minutes')
  })

  it('reads the wall clock and the closing day', () => {
    expect(wallOf(HIS, nine)).toEqual({ date: '2026-12-14', minute: 540, weekday: 1 })
    expect(dateWords(at('2026-12-11T18:00:00Z'), HIS, 'en-US', nine)).toBe('Fri Dec 11')
    expect(dateWords(at('2027-01-08T18:00:00Z'), HIS, 'en-US', nine)).toBe('Fri Jan 8')
    expect(dateWords(at('2027-12-10T18:00:00Z'), HIS, 'en-US', nine)).toBe('Fri Dec 10 2027')
    expect(zoneLong('America/New_York', nine, 'en-US')).toBe('Eastern Time')
    expect(zoneLong('Europe/Berlin', nine, 'en-US')).toBe('Central European Time')
    // the data's country name for a zone with no everyday one: the city's time
    expect(zoneLong('Europe/London', nine, 'en-US')).toBe('London Time')
  })

  it('offers every zone, his and the visitor’s among them', () => {
    const choices = zoneChoices(nine, 'en-US', [HIS, 'America/New_York'])
    expect(choices.find((c) => c.value === HIS)).toMatchObject({ city: 'Chicago', name: 'Central Time', group: 'America' })
    expect(choices.length).toBeGreaterThan(2)
  })
})

describe('the other boards', () => {
  it('shows a weekly poll’s times at their next occurrence, each weekday once', () => {
    // His Mondays and Tuesdays at 9:00 PM, next on Dec 14 and 15: Tuesday and Wednesday noon in Tokyo. The cells
    // exactly as LifeOS's cellsOf sends them: the next occurrence as start and end, his weekday, minute and words.
    const cells: Cell[] = [
      { i: 0, start: at('2026-12-15T03:00:00Z'), end: at('2026-12-15T03:30:00Z'), weekday: 1, minute: 21 * 60, label: 'Mon 9:00 PM' },
      { i: 1, start: at('2026-12-16T03:00:00Z'), end: at('2026-12-16T03:30:00Z'), weekday: 2, minute: 21 * 60, label: 'Tue 9:00 PM' }
    ]
    const board = weeklyBoard(cells, 'Asia/Tokyo', 'h12', 'en-US', 0)
    expect(board.columns.map((c) => c.top)).toEqual(['Tue', 'Wed'])
    expect(board.names).toEqual(['Tuesdays, 12:00 PM', 'Wednesdays, 12:00 PM'])
  })

  it('reads a weekly cell of the first draft by its `next`', () => {
    const board = weeklyBoard([{ i: 0, weekday: 1, minute: 21 * 60, next: at('2026-12-15T03:00:00Z') }], 'Asia/Tokyo', 'h12', 'en-US', 0)
    expect(board.names).toEqual(['Tuesdays, 12:00 PM'])
  })

  it('places a times cell exactly as LifeOS sends it', () => {
    const cell: Cell = { i: 0, start: at('2026-12-14T15:30:00Z'), end: at('2026-12-14T16:00:00Z'), date: '2026-12-14', minute: 9 * 60 + 30, label: '9:30 AM' }
    const board = timesBoard([cell], 'America/New_York', 'h12', 'en-US')
    expect(board.names).toEqual(['Mon Dec 14, 10:30 AM'])
  })

  it('lays a days poll out as its weeks, the days around it drawn', () => {
    const cells: Cell[] = ['2026-12-14', '2026-12-15', '2026-12-22', '2027-01-04'].map((date, i) => ({ i, date, label: date }))
    const board = daysBoard(cells, 'en-US', 0)
    expect(board.cols).toBe(7)
    expect(board.lines).toHaveLength(4)
    expect(board.columns.map((c) => c.top).join('')).toBe('SMTWTFS')
    expect(board.pos[0]).toEqual({ col: 1, row: 0 })
    expect(board.pos[3]).toEqual({ col: 1, row: 3 })
    expect(board.face!(0, 0)).toBe('13')
    // the month once, in the gutter; a later month's first day says its month in its own place (Jan 1, a Friday)
    expect(board.lines.map((r) => r.label)).toEqual(['Dec', '', '', ''])
    expect(board.month!(5, 2)).toBe('Jan')
    expect(board.month!(1, 3)).toBeNull()
    expect(board.at(2, 1)).toBe(2)
    expect(board.at(3, 1)).toBe(-1)
  })

  it('starts the week where the visitor’s does', () => {
    expect(firstDayOf('en-US')).toBe(0)
    expect(firstDayOf('en-GB')).toBe(1)
    const board = daysBoard([{ i: 0, date: '2026-12-14' }], 'en-GB', 1)
    expect(board.pos[0]).toEqual({ col: 0, row: 0 })
  })

  it('knows when the hours between two zones move across the year', () => {
    const at = Date.parse('2026-12-14T15:00:00Z')
    // Chicago and London change clocks on different weeks; New York and Chicago on the same day; Phoenix never
    expect(gapShifts('America/Chicago', 'Europe/London', at)).toBe(true)
    expect(gapShifts('America/Chicago', 'America/New_York', at)).toBe(false)
    expect(gapShifts('America/Chicago', 'America/Phoenix', at)).toBe(true)
    expect(gapShifts('Asia/Tokyo', 'Asia/Kolkata', at)).toBe(false)
  })

  it('names a moment’s year when it is more than 11 months off', () => {
    expect(momentWords(Date.parse('2023-11-14T22:13:00Z'), 'America/New_York', 'h12', 'en-US')).toMatch(/^Tuesday, November\u00a014,\u00a02023 at 5:13/)
    expect(momentWords(Date.now() + 86_400_000, 'America/New_York', 'h12', 'en-US')).not.toMatch(/\d{4} at/)
  })
})

