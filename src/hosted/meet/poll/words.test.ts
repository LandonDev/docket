import { describe, expect, it } from 'vitest'
import { daysBoard, timesBoard } from '../board'
import type { Cell, PollGrid } from '../wire'
import { placeWords } from './facts'
import { givenWords } from './Sent'

const START = Date.parse('2026-12-14T15:00:00Z')
const cells: Cell[] = [0, 1, 2].flatMap((d) => [0, 1, 2, 3].map((r) => ({ i: d * 4 + r, start: START + d * 86_400_000 + r * 1_800_000, end: START + d * 86_400_000 + (r + 1) * 1_800_000 })))
const grid = (over: Partial<PollGrid>): PollGrid => ({
  state: 'open',
  title: 'Venue walkthrough',
  owner: { name: 'Landon Hale', face: false },
  job: 'Purdue Esports',
  zone: 'America/Chicago',
  mode: 'times',
  slot: 30,
  length: 60,
  cells,
  keepDays: 30,
  me: { name: 'Jordan Wells', confirmed: false, cells: '', sent: true },
  group: { count: 0 },
  ...over
})

describe('what the sent screen says was given', () => {
  const shown = timesBoard(cells, 'America/New_York', 'h12', 'en-US')
  it('sums the time free and if needed across the days', () => {
    expect(givenWords(grid({}), shown, '1111' + '1100' + '0000')).toBe('3 hours free across 2 days')
    expect(givenWords(grid({}), shown, '1000' + '0000' + '0000')).toBe('30 minutes free')
    expect(givenWords(grid({}), shown, '1122' + '0000' + '0000')).toBe('an hour free and an hour if needed')
    expect(givenWords(grid({}), shown, '0'.repeat(12))).toBeNull()
  })

  it('says a weekly poll’s time a week, and a days poll’s days', () => {
    expect(givenWords(grid({ mode: 'weekly' }), shown, '1100' + '0000' + '0000')).toBe('an hour free a week')
    const days: Cell[] = ['2026-12-14', '2026-12-15', '2026-12-16'].map((date, i) => ({ i, date }))
    expect(givenWords(grid({ mode: 'days', cells: days, slot: 1440 }), daysBoard(days, 'en-US', 0), '112')).toBe('2 days free, 1 if needed')
  })
})

describe('where the meeting is', () => {
  it('names each kind of place as a visitor reads it', () => {
    expect(placeWords({ kind: 'video', video: 'meet' }, 'Landon Hale')).toBe('Google Meet')
    expect(placeWords({ kind: 'video', video: 'teams' }, 'Landon Hale')).toBe('Microsoft Teams')
    expect(placeWords({ kind: 'place', text: 'Mackey Arena' }, 'Landon Hale')).toBe('Mackey Arena')
    expect(placeWords({ kind: 'phone', calls: 'me' }, 'Landon Hale')).toBe('Landon calls you')
    expect(placeWords({ kind: 'phone', calls: 'them' }, 'Landon Hale')).toBe('Phone call')
    expect(placeWords({ kind: 'later' }, 'Landon Hale')).toBe('Place to be decided')
  })
})
