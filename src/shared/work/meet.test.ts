import { describe, expect, it } from 'vitest'
import { addDate, bookingWords, countWords, minutesWords, calendarWords, clockIn, hoursWords, instantIn, newSecret, pageAddress, slugOf, closesWords, dateIn, dateWords, listNeedsHim, minuteIn, minuteWords, newPublicId, pageLine, pageMark, pollAddress, pollLine, pollMark, PUBLIC_ID, publicAddress, spanIn, spanOf, type PageRow, type PollRow } from './meet'

const ZONE = 'America/Chicago'
// Mon Dec 14 2026, 9:00 AM Central.
const MON_9 = Date.UTC(2026, 11, 14, 15)

const poll = (over: Partial<PollRow> = {}): PollRow => ({ _id: 'p1', title: 'Spring planning call', state: 'open', mode: 'times', asked: 6, answered: 4, answers: 4, updatedAt: MON_9, needsHim: false, ...over })
const page = (over: Partial<PageRow> = {}): PageRow => ({ _id: 'g1', title: 'Intro call', slug: 'intro', state: 'live', requests: 0, upcoming: 0, bookedThisWeek: 0, pending: 0, updatedAt: MON_9, needsHim: false, ...over })

describe('a public id', () => {
  it('is 16 URL-safe characters from 12 random bytes, made by the caller', () => {
    const id = newPublicId()
    expect(id).toMatch(PUBLIC_ID)
    expect(newPublicId()).not.toBe(id)
    // The bytes are the source's own: all ones read the same every time.
    expect(newPublicId((b) => b.fill(255))).toBe('________________')
    expect(newPublicId((b) => b.fill(0))).toBe('AAAAAAAAAAAAAAAA')
  })

  it('makes an address on the public origin, and none for a draft', () => {
    expect(publicAddress('https://meet.example.com/', '/p/abc')).toBe('https://meet.example.com/p/abc')
    expect(pollAddress('https://meet.example.com', 'k3Vq8xTz2LmN4cRw')).toBe('https://meet.example.com/p/k3Vq8xTz2LmN4cRw')
    expect(pollAddress('https://meet.example.com', undefined)).toBeNull()
  })
})

describe('times written for him', () => {
  it('are 12-hour in his zone', () => {
    expect(clockIn(MON_9, ZONE)).toBe('9:00 AM')
    expect(clockIn(MON_9 + 5 * 3_600_000, ZONE)).toBe('2:00 PM')
    expect(dateIn(MON_9, ZONE)).toBe('2026-12-14')
    expect(minuteIn(MON_9, ZONE)).toBe(540)
    expect(minuteWords(0)).toBe('12:00 AM')
    expect(minuteWords(750)).toBe('12:30 PM')
    expect(dateWords('2026-12-14')).toBe('Mon, Dec 14')
    expect(addDate('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('turn a wall-clock time into its instant in his zone, across a change of clocks', () => {
    expect(instantIn('2026-12-14', 540, ZONE)).toBe(MON_9)
    // Summer: Central is five hours behind UTC, not six.
    expect(instantIn('2026-07-14', 540, ZONE)).toBe(Date.UTC(2026, 6, 14, 14))
    // The spring-forward day: 9:00 AM is after the jump, five hours behind.
    expect(instantIn('2027-03-14', 540, ZONE)).toBe(Date.UTC(2027, 2, 14, 14))
    expect(instantIn('2026-11-01', 540, ZONE)).toBe(Date.UTC(2026, 10, 1, 15))
    expect(instantIn('2026-12-14', 0, 'UTC')).toBe(Date.UTC(2026, 11, 14))
    // 2:30 AM never happens on the spring-forward night: it moves on by the hour skipped, to 3:30 AM.
    expect(minuteIn(instantIn('2027-03-14', 150, ZONE), ZONE)).toBe(210)
    expect(instantIn('2027-03-14', 150, ZONE)).toBe(Date.UTC(2027, 2, 14, 8, 30))
    // The end of a day is the next day's midnight.
    expect(instantIn('2026-12-14', 1440, ZONE)).toBe(Date.UTC(2026, 11, 15, 6))
  })

  it('say a span with one AM or PM when both ends share it', () => {
    expect(spanOf('9:00 AM', '9:30 AM')).toBe('9:00 to 9:30 AM')
    expect(spanOf('11:30 AM', '12:30 PM')).toBe('11:30 AM to 12:30 PM')
    expect(spanIn(MON_9, MON_9 + 3_600_000, ZONE)).toBe('9:00 to 10:00 AM')
  })

  it('say a close day as near as it is', () => {
    expect(closesWords(MON_9 + 3_600_000, MON_9, ZONE)).toBe('today')
    expect(closesWords(MON_9 + 86_400_000, MON_9, ZONE)).toBe('tomorrow')
    expect(closesWords(MON_9 + 4 * 86_400_000, MON_9, ZONE)).toBe('Fri')
    expect(closesWords(MON_9 + 10 * 86_400_000, MON_9, ZONE)).toBe('Dec 24')
  })
})

describe("a poll's row in Scheduling", () => {
  it('says how many answered and when it closes', () => {
    expect(pollLine(poll({ closesAt: MON_9 + 4 * 86_400_000 }), MON_9, ZONE)).toBe('4 of 6 answered, closes Fri')
    expect(pollMark(poll())).toEqual({ state: 'watching', word: 'Open' })
  })

  it('counts answers when no one was asked by name', () => {
    expect(pollLine(poll({ asked: 0, answered: 0, answers: 3 }), MON_9, ZONE)).toBe('3 answers')
    expect(pollLine(poll({ asked: 0, answered: 0, answers: 1 }), MON_9, ZONE)).toBe('1 answer')
    expect(pollLine(poll({ asked: 0, answered: 0, answers: 0 }), MON_9, ZONE)).toBe('No answers yet')
  })

  it('asks for the pick once everyone has answered, with the wait mark', () => {
    const done = poll({ answered: 6, answers: 6, needsHim: true })
    expect(pollLine(done, MON_9, ZONE)).toBe('Everyone has answered, pick a time')
    expect(pollMark(done)).toEqual({ state: 'waiting', word: 'Needs you' })
    expect(pollLine(poll({ state: 'closed', needsHim: true }), MON_9, ZONE)).toBe('Closed, 4 of 6 answered, pick a time')
  })

  it('says a draft, a closed poll and a picked one in its own words', () => {
    expect(pollLine(poll({ state: 'draft' }), MON_9, ZONE)).toBe('Draft, not shared yet')
    expect(pollMark(poll({ state: 'draft' }))).toEqual({ state: 'queued', word: 'Draft' })
    expect(pollLine(poll({ state: 'closed' }), MON_9, ZONE)).toBe('Closed, 4 of 6 answered')
    expect(pollLine(poll({ state: 'picked', picked: { start: MON_9 + 5 * 3_600_000, end: MON_9 + 6 * 3_600_000 } }), MON_9, ZONE)).toBe('Set for Mon, Dec 14, 2:00 PM')
    expect(pollMark(poll({ state: 'picked' })).state).toBe('done')
    // A days poll picked all day says so, never midnight.
    expect(pollLine(poll({ state: 'picked', mode: 'days', picked: { start: Date.UTC(2026, 11, 16, 6), end: Date.UTC(2026, 11, 17, 6) } }), MON_9, ZONE)).toBe('Set for Wed, Dec 16, all day')
  })
})

describe("a booking page's row", () => {
  it('leads with a request that waits, then a write not in the calendar, then the week', () => {
    expect(pageLine(page({ requests: 1, needsHim: true }))).toBe('1 request waits for you')
    expect(pageLine(page({ requests: 2 }))).toBe('2 requests wait for you')
    expect(pageLine(page({ pending: 1 }))).toBe('1 booking not in the calendar yet')
    expect(pageLine(page({ bookedThisWeek: 3, upcoming: 5 }))).toBe('3 booked this week')
    expect(pageLine(page({ upcoming: 2 }))).toBe('2 coming up')
    expect(pageLine(page({ state: 'paused' }))).toBe('Paused')
    expect(pageMark(page({ state: 'paused' }))).toEqual({ state: 'paused', word: 'Paused' })
  })

  it('makes the list need him while any row does', () => {
    expect(listNeedsHim({ polls: [poll()], pages: [page()] })).toBe(false)
    expect(listNeedsHim({ polls: [poll()], pages: [page({ needsHim: true })] })).toBe(true)
    // An answer that is not a list (a LifeOS a build behind, a fault's shape) needs nothing of him and breaks nothing.
    for (const odd of [null, undefined, {}, [], 'error', { polls: null, pages: 5 }]) expect(listNeedsHim(odd as never)).toBe(false)
    expect(listNeedsHim(null)).toBe(false)
  })
})

describe('a booking page in words', () => {
  it('makes a personal link\'s secret of 32 random bytes, 43 characters', () => {
    expect(newSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(newSecret((b) => b.fill(0))).toBe('A'.repeat(43))
  })

  it('gives a page\'s address and each length\'s', () => {
    expect(pageAddress('https://meet.example.com', 'intro-call')).toBe('https://meet.example.com/b/intro-call')
    expect(pageAddress('https://meet.example.com', 'intro-call', '30-min')).toBe('https://meet.example.com/b/intro-call/30-min')
    expect(slugOf('  Intro Call: Spring!  ')).toBe('intro-call-spring')
  })

  it('says a week of hours with days of one span run together', () => {
    const nine = [{ from: 540, to: 1020 }]
    expect(hoursWords([[], nine, nine, nine, nine, [{ from: 540, to: 720 }], []])).toBe('Mon to Thu 9:00 AM to 5:00 PM, Fri 9:00 AM to 12:00 PM')
    expect(hoursWords([[], nine, [], nine, [], [], []])).toBe('Mon 9:00 AM to 5:00 PM, Wed 9:00 AM to 5:00 PM')
    expect(hoursWords([[], [], [], [], [], [], []])).toBe('No open hours')
  })

  it('says every state a booking and its calendar can take', () => {
    expect(bookingWords({ state: 'asked' })).toBe('Asks for this time')
    expect(bookingWords({ state: 'cancelled', cancelledBy: 'visitor' })).toBe('They cancelled')
    expect(bookingWords({ state: 'lapsed' })).toBe('Lapsed with no answer')
    expect(calendarWords({ state: 'booked', calendar: 'failed', calendarError: 'The Google account must be connected again.' })).toBe('The calendar refused it: the Google account must be connected again')
    expect(calendarWords({ state: 'asked', calendar: 'none' })).toBe('Not on the calendar until you approve it')
    expect(calendarWords({ state: 'booked', calendar: 'clash' })).toBe('Something else is in the calendar at this time now')
  })
})

describe('a list LifeOS answered in a stray shape', () => {
  it('reads as an empty list, never a throw', async () => {
    const { listOf, listNeedsHim } = await import('./meet')
    expect(listOf([])).toEqual({ polls: [], pages: [] })
    expect(listOf(null)).toEqual({ polls: [], pages: [] })
    expect(listNeedsHim([] as never)).toBe(false)
  })
})

describe('a length of time and a count, in words', () => {
  // Every value the makers offer, and the edges a tool may send: none, under an hour, a whole hour, one not round, days.
  it.each([
    [0, 'None'],
    [5, '5 min'],
    [45, '45 min'],
    [59, '59 min'],
    [60, '1 hour'],
    [90, '1 h 30 min'],
    [120, '2 hours'],
    [125, '2 h 5 min'],
    [480, '8 hours'],
    [720, '12 hours'],
    [1440, '1 day'],
    [1500, '25 hours'],
    [1530, '25 h 30 min'],
    [2880, '2 days'],
    [10080, '7 days'],
  ])('%i minutes reads "%s"', (m, words) => {
    expect(minutesWords(m)).toBe(words)
  })

  it.each([
    [0, 'booking', '0 bookings'],
    [1, 'booking', '1 booking'],
    [2, 'booking', '2 bookings'],
    [10_000, 'booking', '10,000 bookings'],
    [1, 'day', '1 day'],
    [365, 'day', '365 days'],
    [1, 'person', '1 person'],
    [3, 'person', '3 people'],
  ])('%i of "%s" reads "%s"', (n, one, words) => {
    expect(countWords(n, one, one === 'person' ? 'people' : undefined)).toBe(words)
  })
})
