import { describe, expect, it, vi } from 'vitest'
import type { EtaPast } from './contract-eta'
import { PAST_NOT_KEPT, offWords, pastFinish, pastLines, pastSentence } from './etaWords'
import { afterWords, basisWords, clockWords, doneWords, dueAt, dueClock, durationWords, etaHover, etaLine, etaLive, etaMoveWords, etaTitle, etaWords, finishClock, lateFact, laterWords, moveCause, noFinishParts, noFinishWords, rangeWords, stageHover, stageWords, statusTimeClash, usualLeft, usualWords, weakRange } from './etaWords'

const MIN = 60_000
const HOUR = 60 * MIN
/** Monday 2026-12-07, 3:00 PM Central (21:00 UTC). */
const NOW = Date.UTC(2026, 11, 7, 21, 0)
const CT = 'America/Chicago'

describe('etaWords', () => {
  it('says a time on a 12-hour clock in the zone given, never the host own', () => {
    expect(etaWords(NOW + 40 * MIN, NOW, CT)).toBe('about 3:40 PM')
    expect(etaWords(NOW + 40 * MIN, NOW, 'America/New_York')).toBe('about 4:40 PM')
    expect(etaWords(NOW + 40 * MIN, NOW, 'Europe/London')).toBe('about 9:40 PM')
  })

  it('says a time something is due by how far off it is: the minute, five minutes, then the hour from twelve hours off', () => {
    expect(dueClock(NOW + 43 * MIN, NOW, CT)).toBe('3:45 PM')
    expect(dueClock(NOW + 13 * MIN, NOW, CT)).toBe('3:13 PM')
    expect(dueClock(NOW - 5 * MIN, NOW, CT)).toBe('3:00 PM')
    // Eleven hours off keeps its minutes; from twelve the hour alone is said, today or another day.
    expect(dueClock(NOW + 11 * HOUR + 42 * MIN, NOW, CT)).toBe('Tue 2:40 AM')
    expect(dueClock(NOW + 18 * HOUR + 15 * MIN, NOW, CT)).toBe('Tue 9 AM')
    expect(dueClock(NOW + 42 * HOUR + 40 * MIN, NOW, CT)).toBe('Wed 10 AM')
    expect(dueClock(NOW - 6 * HOUR + 13 * HOUR + 20 * MIN, NOW - 6 * HOUR, CT)).toBe('10 PM')
    // Past six days, the date, day first as every other day is.
    expect(dueClock(NOW + 6 * 24 * HOUR, NOW, CT)).toBe('Sun 3 PM')
    expect(dueClock(NOW + 9 * 24 * HOUR, NOW, CT)).toBe('Dec 16, 3 PM')
    // A zone half an hour off the epoch's hours rounds on its own clock: 6:40 PM tomorrow in Kolkata is 7 PM there.
    const kolkata = Date.UTC(2026, 11, 7, 3, 30)
    expect(dueClock(Date.UTC(2026, 11, 8, 13, 10), kolkata, 'Asia/Kolkata')).toBe('Tue 7 PM')
    expect(dueClock(Date.UTC(2026, 11, 8, 12, 55), kolkata, 'Asia/Kolkata')).toBe('Tue 6 PM')
    // Rounded once, from the instant itself: 6:28 PM is 6 PM, never 6:30 and then 7.
    expect(dueClock(Date.UTC(2026, 11, 8, 12, 58), kolkata, 'Asia/Kolkata')).toBe('Tue 6 PM')
    expect(dueClock(Date.UTC(2026, 11, 8, 13, 0), kolkata, 'Asia/Kolkata')).toBe('Tue 7 PM')
    // New York's clocks go forward an hour on March 14, 2027: 1:40 AM plus twenty minutes is 3:00 AM there.
    expect(dueClock(Date.UTC(2027, 2, 14, 6, 40), Date.UTC(2027, 2, 12, 15, 0), 'America/New_York')).toBe('Sun 3 AM')
    // Lord Howe's go forward half an hour at 2:00 AM on October 4, 2026: 1:40 AM plus twenty minutes is 2:30 AM
    // there, which is no whole hour, so the minutes are kept.
    expect(dueClock(Date.UTC(2026, 9, 3, 15, 10), Date.UTC(2026, 9, 2, 0, 0), 'Australia/Lord_Howe')).toBe('Sun 1:40 AM')
  })

  it('never rounds a time out of its own local day (the design council, round 6)', () => {
    // Sol: read on Monday, December 7 in Chicago, an instant at Tuesday 11:35 PM said "Wed 12 AM" in the column.
    const tue = Date.UTC(2026, 11, 9, 5, 35)
    expect(dueClock(tue, NOW, CT)).toBe('Tue 11:35 PM')
    expect(etaWords(tue, NOW, CT)).toBe('about Tue 11:35 PM')
    // Six days on at 11:35 PM is still that day, never the seventh day's date.
    const ny = Date.UTC(2026, 11, 7, 15, 0)
    expect(dueClock(Date.UTC(2026, 11, 14, 4, 35), ny, 'America/New_York')).toBe('Sun 11:35 PM')
    expect(dueClock(Date.UTC(2026, 11, 14, 4, 25), ny, 'America/New_York')).toBe('Sun 11 PM')
    // Today's last minutes stay today's: 11:50 PM fourteen hours off, and 11:58 PM an hour off.
    expect(dueClock(Date.UTC(2026, 11, 8, 4, 50), ny, 'America/New_York')).toBe('11:50 PM')
    expect(dueClock(NOW + 8 * HOUR + 58 * MIN, NOW, CT)).toBe('11:58 PM')
    expect(dueClock(NOW + 8 * HOUR + 59 * MIN + 40_000, NOW + 8 * HOUR + 50 * MIN, CT)).toBe('11:59 PM')
  })

  it('never says a later time as an earlier one where the rounding changes (Sol, the reading read)', () => {
    // 9:20 AM: a row due 9:19 PM read "9:20 PM" over one due 9:20 PM, twelve hours off to the second, reading "9 PM".
    const morning = Date.UTC(2026, 11, 7, 15, 20)
    expect(dueClock(morning + 12 * HOUR - MIN, morning, CT)).toBe('9:20 PM')
    expect(dueClock(morning + 12 * HOUR, morning, CT)).toBe('9:20 PM')
    expect(rangeWords(morning + 12 * HOUR - MIN, morning + 12 * HOUR, morning, CT)).toBe('9:20 PM')
    expect(dueClock(morning + 12 * HOUR + 9 * MIN, morning, CT)).toBe('9:30 PM')
    expect(dueClock(morning + 12 * HOUR + 11 * MIN, morning, CT)).toBe('10 PM')
    // 9:11 AM: 9:41:00 read "9:41 AM" over 9:41:01 reading "9:40 AM".
    const at911 = Date.UTC(2026, 11, 7, 15, 11)
    expect(dueClock(at911 + 30 * MIN, at911, CT)).toBe('9:41 AM')
    expect(dueClock(at911 + 30 * MIN + 1_000, at911, CT)).toBe('9:41 AM')
    expect(dueClock(at911 + 31 * MIN, at911, CT)).toBe('9:42 AM')
    expect(dueClock(at911 + 32 * MIN, at911, CT)).toBe('9:45 AM')
    // 11:39 AM: 11:38 PM read "11:40 PM" over 11:39 PM, twelve hours off and kept to the minute before midnight.
    const noon = Date.UTC(2026, 11, 7, 17, 39)
    expect(dueClock(noon + 12 * HOUR - MIN, noon, CT)).toBe('11:38 PM')
    expect(dueClock(noon + 12 * HOUR, noon, CT)).toBe('11:39 PM')
    expect(rangeWords(noon + 12 * HOUR - MIN, noon + 12 * HOUR, noon, CT)).toBe('11:38 to 11:39 PM')
    // Five minutes are kept where they stay in order: at 9:39 AM, 9:38 PM is "9:40 PM" under a first hour of 10 PM.
    const at939 = Date.UTC(2026, 11, 7, 15, 39)
    expect(dueClock(at939 + 12 * HOUR - MIN, at939, CT)).toBe('9:40 PM')
    expect(dueClock(at939 + 12 * HOUR, at939, CT)).toBe('10 PM')
    // Every minute of the next forty hours, read at a spread of moments: the instant said never goes back.
    const moments = [NOW, morning, at911 + 17_000, noon, ...Array.from({ length: 24 }, (_, i) => NOW + i * 61 * MIN + i * 7_000)]
    for (const now of moments) {
      let last = 0
      for (let ahead = 0; ahead <= 40 * HOUR; ahead += MIN) {
        const said = dueAt(now + ahead, now, CT)
        expect(said).toBeGreaterThanOrEqual(last)
        last = said
      }
    }
  })

  it('says which of the two a time is in the hour that comes twice (Sol, the third read)', () => {
    // Read Saturday, November 6, 2027 at 2:10 PM: the clocks go back that night. 1:55 AM before the change, then
    // 1:10 AM after it, fifteen minutes later, read "Sun 1:55 to 1:10 AM".
    const sat = Date.UTC(2027, 10, 6, 19, 10)
    const before = Date.UTC(2027, 10, 7, 6, 55)
    const after = Date.UTC(2027, 10, 7, 7, 10)
    expect(dueClock(before, sat, CT)).toBe('Sun 1:55 AM CDT')
    expect(dueClock(after, sat, CT)).toBe('Sun 1:10 AM CST')
    expect(rangeWords(before, after, sat, CT)).toBe('Sun 1:55 AM CDT to Sun 1:10 AM CST')
    // Any other hour says no zone.
    expect(dueClock(Date.UTC(2027, 10, 7, 9, 10), sat, CT)).toBe('Sun 3 AM')
    expect(dueClock(Date.UTC(2027, 10, 7, 5, 10), sat, CT)).toBe('Sun 12:10 AM')
  })

  it('keeps the minutes as they are when the hour would be another day (Sol, the reading read)', () => {
    // Read on Monday: Tuesday 11:37 PM and 11:57 PM, whose nearest hour is Wednesday's midnight.
    expect(dueClock(Date.UTC(2026, 11, 9, 5, 37), NOW, CT)).toBe('Tue 11:37 PM')
    expect(dueClock(Date.UTC(2026, 11, 9, 5, 57), NOW, CT)).toBe('Tue 11:57 PM')
  })

  it('says why there is no finish, the name apart from what happened to it', () => {
    expect(noFinishWords({ title: 'iPad layout', more: 0, why: 'no-time' })).toBe('No finish yet: iPad layout has no estimate')
    expect(noFinishWords({ title: 'iPad layout', more: 2, why: 'no-time' })).toBe('No finish yet: iPad layout and 2 more have no estimate')
    expect(noFinishWords({ title: 'Tests', more: 0, why: 'failed' })).toBe('No finish yet: Tests failed')
    expect(noFinishWords({ title: 'Foundation', more: 0, why: 'missing' })).toBe('No finish yet: no thread is called Foundation')
    expect(noFinishWords({ title: 'Foundation', more: 1, why: 'missing' })).toBe('No finish yet: no thread is called Foundation or 1 more')
    expect(noFinishParts({ title: 'Tests', more: 0, why: 'failed' })).toEqual({ lead: 'No finish yet: ', title: 'Tests', tail: ' failed' })
  })

  it('says one instant in the same words in a column and in a line (the design council, round 6)', () => {
    // Opus's table: read at 11:50 PM on December 7 in Chicago. The column said "Tue 12 AM", "Tue 2 AM", "Tue 2 AM"
    // and "Wed 11 AM" against a head of "about 12:20 AM tomorrow", "about 1:40 AM tomorrow" and so on.
    const late = Date.UTC(2026, 11, 8, 5, 50)
    const table: [number, string][] = [
      [Date.UTC(2026, 11, 8, 6, 20), 'Tue 12:20 AM'],
      [Date.UTC(2026, 11, 8, 7, 40), 'Tue 1:40 AM'],
      [Date.UTC(2026, 11, 8, 8, 25), 'Tue 2:25 AM'],
      [Date.UTC(2026, 11, 9, 17, 10), 'Wed 11 AM']
    ]
    for (const [at, column] of table) {
      expect(dueClock(at, late, CT)).toBe(column)
      expect(`Done ${etaWords(at, late, CT)}`).toBe(`Done about ${column}`)
    }
    expect(table.map(([at]) => etaWords(at, late, CT)).join(' ')).not.toMatch(/tomorrow/)
  })

  it('says how far a finish has slipped, in a line and as a row fact, and nothing when it has not', () => {
    expect(laterWords({ slip: 45 * MIN })).toBe('45 min later than planned')
    expect(laterWords({ slip: 80 * MIN })).toBe('1 hr 20 min later than planned')
    expect(laterWords({})).toBe('')
    expect(laterWords({ slip: 20_000 })).toBe('')
    expect(lateFact({ slip: 20 * MIN })).toBe('20 min late')
    // Sol, round 7: promised 8:45, now due 10:00. The number is the new time less the promise, the same in a line
    // and in a row: the reader takes it from the time shown and has the plan.
    const slipped = { at: Date.UTC(2026, 11, 7, 16, 0), slip: 75 * MIN }
    expect(`Done ${etaLine(slipped, Date.UTC(2026, 11, 7, 15, 0), CT)}`).toBe('Done about 10:00 AM, 1 hr 15 min later than planned')
    expect(lateFact(slipped)).toBe('1 hr 15 min late')
    expect(lateFact({})).toBe('')
    expect(lateFact(null)).toBe('')
  })

  it('takes a time whose moment passed two minutes ago as no time at all', () => {
    // Sol: a 9:15 estimate that outlives a sleep until 9:30 was said as "Done about 9:30 AM".
    expect(etaLive({ at: NOW - 15 * MIN }, NOW)).toBe(false)
    expect(etaLive({ at: NOW - 2 * MIN }, NOW)).toBe(false)
    expect(etaLive({ at: NOW - MIN }, NOW)).toBe(true)
    expect(etaLive({ at: NOW + MIN }, NOW)).toBe(true)
    expect(etaLive(null, NOW)).toBe(false)
  })

  it('says late first in a hover', () => {
    const eta = { at: NOW + 30 * MIN, low: NOW + 20 * MIN, high: NOW + 75 * MIN, asOf: NOW, basis: { from: 'measured' as const, samples: 12 } }
    expect(etaHover(eta, NOW, CT)).toBe('Likely 3:20 to 4:15 PM. From its last 12 runs.')
    expect(etaHover({ ...eta, slip: 20 * MIN }, NOW, CT)).toBe('20 min later than planned. Likely 3:20 to 4:15 PM. From its last 12 runs.')
  })

  it('says a job stage as one fact, and nothing while it builds or for a stage it does not know', () => {
    expect(stageWords('review')).toBe('In review')
    expect(stageWords('fixes')).toBe('Fixing')
    expect(stageWords('landing')).toBe('Landing')
    expect(stageWords('build')).toBe('')
    expect(stageWords(undefined)).toBe('')
    expect(stageWords('audit')).toBe('')
  })

  it('says who reviews and which round in the hover', () => {
    expect(stageHover({ now: 'review', by: 'master', round: 2, rounds: 3, between: true })).toBe('In review by its master, round 2 of about 3')
    expect(stageHover({ now: 'review', by: 'own', round: 1, rounds: 1 })).toBe('In review by its own reviewers, round 1')
    expect(stageHover({ now: 'review' })).toBe('In review')
    expect(stageHover({ now: 'fixes', round: 2 })).toBe('Fixing after review round 2')
    expect(stageHover({ now: 'fixes' })).toBe('Fixing')
    expect(stageHover({ now: 'landing', by: 'merge' })).toBe('Landing')
    expect(stageHover({ now: 'build', weak: true })).toBe('')
    expect(stageHover(undefined)).toBe('')
  })

  it('says a weak forecast as its range and any other as one time', () => {
    const eta = { at: NOW + 30 * MIN, low: NOW + 10 * MIN, high: NOW + 50 * MIN }
    expect(weakRange(eta, true, NOW, CT)).toBe('3:10 to 3:50 PM')
    expect(weakRange(eta, false, NOW, CT)).toBe('')
    expect(weakRange(eta, undefined, NOW, CT)).toBe('')
    expect(finishClock(eta, true, NOW, CT)).toBe('3:10 to 3:50 PM')
    expect(finishClock(eta, undefined, NOW, CT)).toBe('3:30 PM')
    expect(doneWords(eta, true, NOW, CT)).toBe('Done 3:10 to 3:50 PM')
    expect(doneWords(eta, undefined, NOW, CT)).toBe('Done about 3:30 PM')
    // Two ends that read as one time are that time, said as any time is.
    const tight = { at: NOW + 30 * MIN, low: NOW + 30 * MIN, high: NOW + 30 * MIN + 20_000 }
    expect(weakRange(tight, true, NOW, CT)).toBe('')
    expect(doneWords(tight, true, NOW, CT)).toBe('Done about 3:30 PM')
  })

  it('leads a hover with the stage and leaves a weak range to the line that says it', () => {
    const eta = { at: NOW + 30 * MIN, low: NOW + 20 * MIN, high: NOW + 75 * MIN, asOf: NOW, basis: { from: 'measured' as const, samples: 12 } }
    expect(etaHover({ ...eta, job: { now: 'review', by: 'master', round: 1, between: true } }, NOW, CT)).toBe('In review by its master, round 1. Likely 3:20 to 4:15 PM. From its last 12 runs.')
    expect(etaHover({ ...eta, slip: 20 * MIN, job: { now: 'fixes', round: 1, weak: true } }, NOW, CT)).toBe('Fixing after review round 1. 20 min later than planned. From its last 12 runs.')
    expect(etaHover({ ...eta, job: { now: 'build' } }, NOW, CT)).toBe('Likely 3:20 to 4:15 PM. From its last 12 runs.')
  })

  it('rounds to five minutes when more than half an hour off, to the minute when nearer', () => {
    expect(etaWords(NOW + 43 * MIN, NOW, CT)).toBe('about 3:45 PM')
    expect(etaWords(NOW + 13 * MIN, NOW, CT)).toBe('about 3:13 PM')
  })

  it('names another day one way, day first: the weekday, then the date', () => {
    expect(etaWords(NOW + 18 * HOUR + 15 * MIN, NOW, CT)).toBe('about Tue 9 AM')
    expect(etaWords(NOW + 42 * HOUR + 15 * MIN, NOW, CT)).toBe('about Wed 9 AM')
    expect(etaWords(NOW + 9 * 24 * HOUR, NOW, CT)).toBe('about Dec 16, 3 PM')
    // 11:30 PM Central is the same day there, the next day in UTC.
    expect(clockWords(NOW + 8.5 * HOUR, NOW, CT)).toBe('11:30 PM')
    expect(clockWords(NOW + 9.5 * HOUR, NOW, CT)).toBe('Tue 12:30 AM')
    expect(clockWords(NOW + 9 * 24 * HOUR + 7 * MIN, NOW, CT)).toBe('Dec 16, 3:07 PM')
  })

  it('never says a time long past, and says one that has just passed as it was (the design council, round 7)', () => {
    expect(etaWords(NOW - 20 * MIN, NOW, CT)).toBe('about 3:00 PM')
    // Sol: at 9:11 a held 9:10 read 9:11, a time nobody gave. For the two minutes it still stands it reads 9:10.
    const nine11 = Date.UTC(2026, 11, 7, 15, 11)
    const held = Date.UTC(2026, 11, 7, 15, 10)
    expect(etaLive({ at: held }, nine11)).toBe(true)
    expect(dueClock(held, nine11, CT)).toBe('9:10 AM')
    expect(etaWords(held, nine11 + 50_000, CT)).toBe('about 9:10 AM')
    expect(dueAt(held, nine11, CT)).toBe(held)
    // Past the two minutes nothing draws it (`etaLive`); whoever asks anyway is never told a time gone by.
    expect(etaLive({ at: held }, held + 2 * MIN)).toBe(false)
    expect(dueClock(held, held + 2 * MIN, CT)).toBe('9:12 AM')
  })

  it('says the day of a time just passed on the day before: at midnight two days do not read as one (Sol, the read of round 7)', () => {
    // Read at Tuesday 12:00:30 AM. Monday's 11:59 PM still stands for its two minutes; so does tonight's 11:59 PM.
    const midnight = Date.UTC(2026, 11, 8, 6, 0, 30)
    const lastNight = Date.UTC(2026, 11, 8, 5, 59)
    const tonight = Date.UTC(2026, 11, 9, 5, 59)
    expect(etaLive({ at: lastNight }, midnight)).toBe(true)
    expect(dueClock(lastNight, midnight, CT)).toBe('Dec 7, 11:59 PM')
    expect(dueClock(tonight, midnight, CT)).toBe('11:59 PM')
    expect(rangeWords(lastNight, tonight, midnight, CT)).toBe('Dec 7, 11:59 PM to 11:59 PM')
    // By its date, not its weekday: next Monday's 11:59 PM reads "Mon 11:59 PM".
    expect(dueClock(lastNight + 7 * 24 * HOUR, midnight, CT)).toBe('Mon 11:59 PM')
  })

  it('follows the device zone when it changes under a running app (the council, round 8)', () => {
    // With no zone named the words are in the device's own. It moves from Chicago to New York after the first
    // render: the same instant read 9:30 AM, and reads 10:30 AM from then, not at the next restart.
    const was = process.env.TZ
    const at = Date.UTC(2026, 11, 7, 15, 30)
    vi.useFakeTimers({ toFake: ['Date'], now: at - HOUR })
    try {
      process.env.TZ = 'America/Chicago'
      vi.setSystemTime(at - HOUR)
      expect(dueClock(at, at - HOUR)).toBe('9:30 AM')
      process.env.TZ = 'America/New_York'
      vi.setSystemTime(at - HOUR + 2_000)
      expect(dueClock(at, at - HOUR)).toBe('10:30 AM')
      // A zone that is named is that zone, whatever the device's.
      expect(dueClock(at, at - HOUR, CT)).toBe('9:30 AM')
    } finally {
      vi.useRealTimers()
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
    }
  })

  it('says a range whose ends round to one instant as that instant, once (Sol, the second read)', () => {
    // Read at 9:00 AM: 8:59 PM rounds to 9:00 PM by five minutes, 9:00 PM is twelve hours off and reads to the hour.
    const nine = Date.UTC(2026, 11, 7, 15, 0)
    expect(rangeWords(nine + 12 * HOUR - MIN, nine + 12 * HOUR, nine, CT)).toBe('9 PM')
    expect(dueAt(nine + 12 * HOUR - MIN, nine, CT)).toBe(dueAt(nine + 12 * HOUR, nine, CT))
  })

  it('says which of the two a time is where the clocks change by half an hour (the design council, round 7)', () => {
    // Sol: Australia/Lord_Howe, April 4, 2027. At 2:00 AM the clocks go back to 1:30 AM, so 1:30 to 2:00 comes
    // twice. 14:50 UTC is 1:50 AM before the change, 15:10 UTC is 1:40 AM after it: twenty minutes later, read earlier.
    const LH = 'Australia/Lord_Howe'
    const read = Date.UTC(2027, 3, 3, 10, 0)
    const before = Date.UTC(2027, 3, 3, 14, 50)
    const after = Date.UTC(2027, 3, 3, 15, 10)
    const [a, b] = [dueClock(before, read, LH), dueClock(after, read, LH)]
    expect(a).toMatch(/^Sun 1:50 AM \S+/)
    expect(b).toMatch(/^Sun 1:40 AM \S+/)
    expect(a.slice(12)).not.toBe(b.slice(12))
    // The half hour before it comes once, and so does the one after: no zone said.
    expect(dueClock(Date.UTC(2027, 3, 3, 14, 20), read, LH)).toBe('Sun 1:20 AM')
    expect(dueClock(Date.UTC(2027, 3, 3, 15, 40), read, LH)).toBe('Sun 2:10 AM')
  })

  it('says one instant one way and never a later time as an earlier one, in any zone on any night (a generator)', () => {
    // The plain rules a reader holds a time to, on random instants: every zone with a clock change of its own kind
    // (an hour, half an hour, at midnight), a zone a quarter hour off the hour, the nights the clocks change, the
    // minutes round midnight, and times from just passed to ten days off.
    let seed = 20261207
    const rand = (): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1))
    const zones = ['America/Chicago', 'Australia/Lord_Howe', 'Asia/Kolkata', 'Asia/Kathmandu', 'Pacific/Chatham', 'America/St_Johns', 'America/Santiago', 'America/Havana', 'Europe/London', 'UTC']
    // Clock changes of 2027 (UTC): Chicago's two, Lord Howe's two, Santiago's at its midnight, London's, Chatham's.
    const nights = [Date.UTC(2027, 2, 14, 8), Date.UTC(2027, 10, 7, 7), Date.UTC(2027, 3, 3, 15), Date.UTC(2027, 9, 2, 15, 30), Date.UTC(2027, 3, 4, 3), Date.UTC(2027, 8, 5, 4), Date.UTC(2027, 2, 28, 1), Date.UTC(2027, 9, 31, 1), Date.UTC(2027, 3, 3, 14), Date.UTC(2027, 11, 31, 23, 59)]
    const spans = [3 * MIN, 3 * MIN, 40 * MIN, 3 * HOUR, 13 * HOUR, 30 * HOUR, 10 * 24 * HOUR]
    // Half the reads are in the minutes round a midnight of the zone read in (the hour of a UTC day it falls on).
    const midnights: Record<string, number> = { 'America/Chicago': 6, 'Australia/Lord_Howe': 13.5, 'Asia/Kolkata': 18.5, 'Asia/Kathmandu': 18.25, 'Pacific/Chatham': 10.25, 'America/St_Johns': 3.5, 'America/Santiago': 3, 'America/Havana': 5, 'Europe/London': 0, UTC: 0 }
    const faults: string[] = []
    for (let round = 0; round < 400 && faults.length < 5; round++) {
      const zone = zones[int(0, zones.length - 1)]
      const now = rand() < 0.5 ? Date.UTC(2027, int(0, 11), int(1, 28)) + midnights[zone] * HOUR + int(-90, 90) * 1_000 : nights[int(0, nights.length - 1)] + int(-30 * 60, 6 * 60) * MIN + int(0, 59) * 1_000
      const span = spans[int(0, spans.length - 1)]
      const drawn = Array.from({ length: 40 }, () => now + int(-110, Math.round(span / 1_000)) * 1_000)
      // And the same clock time a day and a week on from each time near now: where two days could read as one.
      const near = drawn.filter((at) => Math.abs(at - now) <= 5 * MIN)
      const times = [...drawn, ...near.map((at) => at + 24 * HOUR), ...near.map((at) => at + 7 * 24 * HOUR)].sort((x, y) => x - y)
      const said = new Map<string, number>()
      let last = -Infinity
      let before: number | undefined
      for (const at of times) {
        const words = dueClock(at, now, zone)
        const instant = dueAt(at, now, zone)
        const where = `${zone}, read ${new Date(now).toISOString()}, time ${new Date(at).toISOString()}`
        // One function says it, in a column and in a line; a range of one time is that time.
        if (etaWords(at, now, zone) !== `about ${words}`) faults.push(`${where}: the line and the column differ`)
        if (etaLine({ at }, now, zone) !== `about ${words}`) faults.push(`${where}: a row's end says another time`)
        if (rangeWords(at, at, now, zone) !== words) faults.push(`${where}: a range of one time reads ${rangeWords(at, at, now, zone)}, not ${words}`)
        // Nor is one instant given two names in a range from the time before it.
        if (before !== undefined && dueAt(before, now, zone) === instant && / to /.test(rangeWords(before, at, now, zone))) faults.push(`${where}: a range of one instant reads ${rangeWords(before, at, now, zone)}`)
        before = at
        // Two instants never read the same, and a later one never reads as an earlier instant.
        if (said.has(words) && said.get(words) !== instant) faults.push(`${where}: "${words}" is said of two instants`)
        said.set(words, instant)
        if (instant < last) faults.push(`${where}: reads earlier than a time before it`)
        last = instant
        // What is said is on the minute, never before the time itself has been gone two minutes, and a time just passed is itself.
        if (instant % MIN !== 0) faults.push(`${where}: not on the minute`)
        if (instant <= now - 2 * MIN - MIN) faults.push(`${where}: a time long gone is said`)
        // (To its own minute: the last one of a day is not rounded into the next day.)
        if (at <= now && at > now - 2 * MIN && Math.abs(instant - at) >= MIN) faults.push(`${where}: a time just passed reads as another`)
        // Half an hour off or less it is to the minute; never more than half an hour from the time itself.
        if (Math.abs(instant - Math.max(at, now - 2 * MIN)) > 30 * MIN) faults.push(`${where}: said ${String((instant - at) / MIN)} min off`)
      }
    }
    expect(faults).toEqual([])
  })

  it('says a late time with how late and the new time', () => {
    // One number, one wording, the board's own: the new time, then how much later than planned it is.
    expect(etaLine({ at: NOW + 10 * MIN, slip: 20 * MIN }, NOW, CT)).toBe('about 3:10 PM, 20 min later than planned')
    expect(etaLine({ at: NOW + 60 * MIN, slip: 75 * MIN }, NOW, CT)).toBe('about 4:00 PM, 1 hr 15 min later than planned')
    expect(etaLine({ at: NOW + 10 * MIN }, NOW, CT)).toBe('about 3:10 PM')
  })

  it('says a length in minutes, then hours', () => {
    expect(durationWords(20_000)).toBe('1 min')
    expect(durationWords(8 * MIN)).toBe('8 min')
    expect(durationWords(80 * MIN)).toBe('1 hr 20 min')
    expect(durationWords(3 * HOUR + 7 * MIN)).toBe('3 hr')
  })

  it('says a range once where both ends share the half of the day', () => {
    expect(rangeWords(NOW + 20 * MIN, NOW + 75 * MIN, NOW, CT)).toBe('3:20 to 4:15 PM')
    expect(rangeWords(NOW - 4 * HOUR + 40 * MIN, NOW + 70 * MIN, NOW - 4 * HOUR, CT)).toBe('11:40 AM to 4:10 PM')
    expect(rangeWords(NOW + 6 * HOUR, NOW + 10 * HOUR, NOW, CT)).toBe('9:00 PM to Tue 1:00 AM')
    expect(rangeWords(NOW + 10 * HOUR, NOW + 11 * HOUR, NOW, CT)).toBe('Tue 1:00 to 2:00 AM')
    expect(rangeWords(NOW + 18 * HOUR, NOW + 23 * HOUR, NOW, CT)).toBe('Tue 9 AM to 2 PM')
  })

  it('says what a time rests on, with the waits it counts', () => {
    expect(basisWords({ from: 'estimates', samples: 23, ratio: 1.4 }, NOW, CT)).toBe('From its own estimates, which have run 40% over (23 judged).')
    expect(basisWords({ from: 'estimates', samples: 0 }, NOW, CT)).toBe('From its own estimates, not yet judged against a finished step.')
    expect(basisWords({ from: 'history', samples: 412, waits: [{ kind: 'gate-queue', ms: 16 * MIN, ahead: 2 }] }, NOW, CT)).toBe(
      'From hundreds of finished steps and threads like it, and its pace so far. Counts 16 min in the test queue behind 2.'
    )
    expect(basisWords({ from: 'history', samples: 9, waits: [{ kind: 'limit', ms: HOUR, until: NOW + HOUR }] }, NOW, CT)).toContain('a usage limit until 4:00 PM')
    expect(basisWords({ from: 'history', samples: 9, noLimit: 80 * MIN }, NOW, CT)).toBe('From 9 finished steps and threads like it, and its pace so far. Its review has no round limit, so it may run well past this.')
    expect(etaTitle({ at: NOW + 40 * MIN, low: NOW + 20 * MIN, high: NOW + 75 * MIN, asOf: NOW, basis: { from: 'measured', samples: 4 } }, NOW, CT)).toBe('Likely 3:20 to 4:15 PM. From its last 4 runs.')
  })

  it('says a moved time in one plain line with its cause', () => {
    expect(etaMoveWords({ eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: 'gate-failed' }, NOW, CT)).toBe('Now about 4:10 PM: a check failed before merge')
    // The host writes the cause with no time in it; the reader adds the time in its own zone.
    expect(moveCause('step-late', 'Review')).toBe('"Review" is taking longer than expected')
    expect(moveCause('gate-failed')).not.toMatch(/\d/)
    expect(etaMoveWords({ eta: NOW + 70 * MIN, why: 'step-late', text: moveCause('step-late', 'Review') }, NOW, CT)).toBe('Now about 4:10 PM: "Review" is taking longer than expected')
    expect(etaMoveWords({ eta: NOW + 70 * MIN, why: 'step-late', text: moveCause('step-late', 'Review') }, NOW, 'America/New_York')).toBe('Now about 5:10 PM: "Review" is taking longer than expected')
    expect(etaMoveWords({ eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: 'other', text: moveCause('other') }, NOW, CT)).toBe('Now about 4:10 PM (was 3:20 PM)')
  })

  it('says a cause the host named before the older reason: added threads, a round, a restated estimate, a wait', () => {
    const move = { eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: 'more-work' as const, text: moveCause('more-work') }
    expect(etaMoveWords({ ...move, cause: { kind: 'threads-added', count: 3 } }, NOW, CT)).toBe('Now about 4:10 PM: 3 threads were added')
    expect(etaMoveWords({ ...move, cause: { kind: 'round-failed', round: 2, score: 6.5 } }, NOW, CT)).toBe('Now about 4:10 PM: review round 2 needs fixes (6.5/10)')
    expect(etaMoveWords({ ...move, cause: { kind: 'restated', why: 'scope' } }, NOW, CT)).toBe('Now about 4:10 PM: the scope grew')
    expect(etaMoveWords({ ...move, cause: { kind: 'wait', why: 'restart' } }, NOW, CT)).toBe('Now about 4:10 PM: the host is restarting')
    // The threads it names, where the host sent their titles; one thread is said by its title alone.
    expect(etaMoveWords({ ...move, cause: { kind: 'threads-added', count: 1, titles: ['Search offline'] } }, NOW, CT)).toBe('Now about 4:10 PM: "Search offline" was added')
    expect(etaMoveWords({ ...move, cause: { kind: 'threads-added', count: 4, titles: ['Search offline', 'Outbox', 'Sync'] } }, NOW, CT)).toBe('Now about 4:10 PM: 4 threads were added ("Search offline", "Outbox", "Sync" and 1 more)')
    // A cause this reader does not know leaves the older reason in place.
    expect(etaMoveWords({ ...move, cause: { kind: 'wait', why: 'weather' } }, NOW, CT)).toBe('Now about 4:10 PM: work was added')
    expect(etaMoveWords({ ...move, cause: { kind: 'eclipse' } }, NOW, CT)).toBe('Now about 4:10 PM: work was added')
  })

  it('says how long a kind of thing usually takes, and never a time in the past once it has run over', () => {
    const usual = { median: 8 * MIN, low: 4 * MIN, high: 16 * MIN, samples: 12 }
    expect(usualWords(usual)).toBe('usually 8 min')
    expect(usualLeft(usual, 3 * MIN)).toBe(5 * MIN)
    expect(usualLeft(usual, 10 * MIN)).toBe(3 * MIN)
    expect(usualLeft(usual, 40 * MIN)).toBe(8 * MIN)
  })
})

describe('statusTimeClash', () => {
  const finish = { at: NOW + 70 * MIN, low: NOW + 40 * MIN, high: NOW + 110 * MIN }

  it('is null when the sentence names no time, or one inside the host range', () => {
    expect(statusTimeClash('The board is built; fixing the row.', finish, CT)).toBeNull()
    expect(statusTimeClash('Done by about 4:10 PM.', finish, CT)).toBeNull()
    expect(statusTimeClash('Done around 4 pm.', finish, CT)).toBeNull()
    expect(statusTimeClash('Done by 3 PM.', null, CT)).toBeNull()
  })

  it('finds a time that disagrees with the host by more than its range', () => {
    const clash = statusTimeClash('Everything lands by 3:15 PM.', finish, CT)
    expect(clash).toEqual({ said: NOW + 15 * MIN, host: finish.at })
    expect(statusTimeClash('Should be done by 9 pm tonight.', finish, CT)?.said).toBe(NOW + 6 * HOUR)
  })

  it('never calls the board own words a clash: a time a day off is said to the hour (Sol, the reading read)', () => {
    // Monday 9 AM: the finish is Wednesday 11:29 AM, likely 11:27 to 11:31, and the board says "Done about Wed 11 AM".
    const monday = Date.UTC(2026, 11, 7, 15, 0)
    const at = Date.UTC(2026, 11, 9, 17, 29)
    const wed = { at, low: at - 2 * MIN, high: at + 2 * MIN }
    expect(dueClock(at, monday, CT)).toBe('Wed 11 AM')
    expect(statusTimeClash('Done about Wed 11 AM.', wed, CT, monday)).toBeNull()
    // Another hour is still a clash, and so is the board's hour when the reader's clock is not given.
    expect(statusTimeClash('Done about Wed 10 AM.', wed, CT, monday)?.host).toBe(at)
    expect(statusTimeClash('Done about Wed 11 AM.', wed, CT)?.host).toBe(at)
    // Across a change of the clocks: read Friday March 12, 2027, a finish at Sunday 1:40 AM is said "Sun 3 AM"
    // (the hour after it is 3:00 that night), and the words set against the clock the board shows agree.
    const friday = Date.UTC(2027, 2, 12, 15, 0)
    const spring = Date.UTC(2027, 2, 14, 7, 40)
    expect(dueClock(spring, friday, CT)).toBe('Sun 3 AM')
    expect(statusTimeClash('Done about Sun 3 AM.', { at: spring, low: spring - 2 * MIN, high: spring + 2 * MIN }, CT, friday)).toBeNull()
    // A time named that night is read as the clock ran: 3:05 AM is ten minutes after 1:55 AM, inside the range.
    const late = Date.UTC(2027, 2, 14, 7, 55)
    const night = { at: late, low: late - 2 * MIN, high: late + 2 * MIN }
    expect(statusTimeClash('Done about Sun 3:05 AM.', night, CT, friday)).toBeNull()
    expect(statusTimeClash('Done about Sun 3:45 AM.', night, CT, friday)).toEqual({ said: late + 50 * MIN, host: late })
  })

  it('reads the day a status names: the board hour on another day is a clash (Sol, the third read)', () => {
    const monday = Date.UTC(2026, 11, 7, 15, 0)
    const at = Date.UTC(2026, 11, 9, 17, 29)
    const wed = { at, low: at - 2 * MIN, high: at + 2 * MIN }
    expect(statusTimeClash('Done about Wed 11 AM.', wed, CT, monday)).toBeNull()
    expect(statusTimeClash('Done about Wednesday, 11 AM.', wed, CT, monday)).toBeNull()
    expect(statusTimeClash('Done about Thu 11 AM.', wed, CT, monday)).toEqual({ said: Date.UTC(2026, 11, 10, 17, 0), host: at })
    // With no day named, the nearest one is meant, as before.
    expect(statusTimeClash('Done about 11:30 AM.', wed, CT, monday)).toBeNull()
  })

  it('reads the time on the day nearest the host finish', () => {
    // The host says 12:20 AM tomorrow; "11:50 PM" is tonight, half an hour before it.
    const late = { at: NOW + 9 * HOUR + 20 * MIN, low: NOW + 9 * HOUR, high: NOW + 10 * HOUR }
    expect(statusTimeClash('Done by 11:50 PM.', late, CT)).toBeNull()
  })
})

describe("a finished thread's times, said afterwards", () => {
  /** Monday 1:10 AM Central. */
  const SAID = Date.UTC(2026, 11, 7, 7, 10)
  const at = (h: number, m: number): number => Date.UTC(2026, 11, 7, 6 + h, m)
  const moved: EtaPast = {
    kept: true,
    first: { at: SAID, eta: at(2, 10) },
    moves: [
      { at: at(2, 5), was: at(2, 10), eta: at(3, 0), why: 'gate-failed' },
      { at: at(2, 50), was: at(3, 0), eta: at(3, 30), why: 'step-late', step: 'Large files' },
      { at: at(3, 20), was: at(3, 30), eta: at(3, 40), why: 'other' }
    ],
    finish: at(3, 34)
  }

  it('lists what was said and when, each move with its cause in the past, then the end with how far off the first and the last were', () => {
    expect(pastLines(moved, at(9, 0), CT)).toEqual([
      { when: '1:10 AM', text: 'First said about 2:10 AM' },
      { when: '2:05 AM', text: 'Moved to about 3:00 AM: a check failed before merge' },
      { when: '2:50 AM', text: 'Moved to about 3:30 AM: "Large files" took longer than expected' },
      { when: '3:20 AM', text: 'Moved to about 3:40 AM' },
      { when: '3:34 AM', text: 'Finished 1 hr 25 min later than first said, 6 min sooner than last said', end: true }
    ])
  })

  it('says a move by the cause the host named, in the past, and by the older reason for a cause it does not know', () => {
    const caused: EtaPast = {
      ...moved,
      moves: [
        { ...moved.moves[0], why: 'more-work', cause: { kind: 'threads-added', count: 3, titles: ['Search offline'] } },
        { ...moved.moves[1], cause: { kind: 'round-failed', round: 1, score: 6 } },
        { ...moved.moves[2], why: 'queue', cause: { kind: 'wait', why: 'restart' } }
      ]
    }
    expect(pastLines(caused, at(9, 0), CT).slice(1, 4).map((l) => l.text)).toEqual([
      'Moved to about 3:00 AM: 3 threads were added ("Search offline" and 2 more)',
      'Moved to about 3:30 AM: review round 1 needed fixes (6/10)',
      'Moved to about 3:40 AM: the host was restarting'
    ])
    const unknown: EtaPast = { ...moved, moves: [{ ...moved.moves[0], cause: { kind: 'eclipse' } }] }
    expect(pastLines(unknown, at(9, 0), CT)[1].text).toBe('Moved to about 3:00 AM: a check failed before merge')
  })

  it('says the percent done each time was said with, where the host kept one', () => {
    const lines = pastLines({ ...moved, first: { ...moved.first!, percent: 8 }, moves: [{ ...moved.moves[0], percent: 41 }, moved.moves[1]] }, at(9, 0), CT)
    expect(lines.slice(0, 3).map((l) => l.text)).toEqual(['First said about 2:10 AM, 8% done', 'Moved to about 3:00 AM, 41% done: a check failed before merge', 'Moved to about 3:30 AM: "Large files" took longer than expected'])
  })

  it('says the times in the reader zone, never the host own', () => {
    expect(pastLines(moved, at(9, 0), 'Europe/London').map((l) => l.when)).toEqual(['7:10 AM', '8:05 AM', '8:50 AM', '9:20 AM', '9:34 AM'])
  })

  it('says the day once it is another: the end against today, what came before it against the day it ended', () => {
    const next = at(9, 0) + 2 * 24 * HOUR
    const lines = pastLines(moved, next, CT)
    expect(lines.map((l) => l.when)).toEqual(['1:10 AM', '2:05 AM', '2:50 AM', '3:20 AM', 'Dec 7, 3:34 AM'])
    // A run that began the evening before its end says so on those lines alone.
    const overnight: EtaPast = { kept: true, first: { at: at(-1, 30), eta: at(1, 0) }, moves: [], finish: at(1, 20) }
    expect(pastLines(overnight, at(9, 0), CT)).toEqual([
      { when: 'Dec 6, 11:30 PM', text: 'First said about 1:00 AM' },
      { when: '1:20 AM', text: 'Finished 20 min later than first said', end: true }
    ])
  })

  it('rounds a time as it was said then: one more than twelve hours off was said to the hour', () => {
    const far: EtaPast = { kept: true, first: { at: SAID, eta: SAID + 14 * HOUR }, moves: [], finish: SAID + 15 * HOUR }
    expect(pastLines(far, SAID + 16 * HOUR, CT)[0]).toEqual({ when: '1:10 AM', text: 'First said about 3 PM' })
  })

  it('says early and on time as plainly as late', () => {
    const early: EtaPast = { kept: true, first: { at: SAID, eta: at(2, 10) }, moves: [], finish: at(1, 58) }
    expect(pastLines(early, at(9, 0), CT).at(-1)!.text).toBe('Finished 12 min sooner than first said')
    expect(pastFinish(early, at(9, 0), CT)).toBe('Finished 1:58 AM, 12 min sooner than first said')
    const onTime: EtaPast = { kept: true, first: { at: SAID, eta: at(2, 10) }, moves: [], finish: at(2, 11) }
    expect(pastLines(onTime, at(9, 0), CT).at(-1)!.text).toBe('Finished on time')
    expect(pastFinish(onTime, at(9, 0), CT)).toBe('Finished 2:11 AM, on time')
    expect(pastSentence(onTime, at(9, 0), CT)).toBe('Expected 2:10 AM at first; finished 2:11 AM, on time')
    // On time by the last time said, late by the first.
    const caught: EtaPast = { kept: true, first: { at: SAID, eta: at(2, 10) }, moves: [{ at: at(2, 5), was: at(2, 10), eta: at(3, 0), why: 'more-work' }], finish: at(3, 1) }
    expect(pastLines(caught, at(9, 0), CT).at(-1)!.text).toBe('Finished 51 min later than first said, when last said')
    expect(offWords(at(3, 1), at(3, 0))).toBe('')
  })

  it('counts how far off from the time as it was said: a time said to the hour is not "on time" 26 minutes after it', () => {
    // At 2 PM the finish was 3:27 the next morning, said as "about 3 AM". It finished at 3:26 AM.
    const saidAt = Date.UTC(2026, 11, 7, 20, 0)
    const far: EtaPast = { kept: true, first: { at: saidAt, eta: Date.UTC(2026, 11, 8, 9, 27) }, moves: [], finish: Date.UTC(2026, 11, 8, 9, 26) }
    const now = Date.UTC(2026, 11, 8, 15, 0)
    expect(pastLines(far, now, CT)).toEqual([
      { when: 'Dec 7, 2:00 PM', text: 'First said about 3 AM' },
      { when: '3:26 AM', text: 'Finished 26 min later than first said', end: true }
    ])
    expect(pastFinish(far, now, CT)).toBe('Finished 3:26 AM, 26 min later than first said')
    expect(pastSentence(far, now, CT)).toBe('Expected 3 AM at first; finished 3:26 AM, 26 min later')
  })

  it('counts the moves a history left out, after the first time said', () => {
    expect(pastLines({ ...moved, more: 3 }, at(9, 0), CT).slice(0, 3).map((l) => l.text)).toEqual(['First said about 2:10 AM', '3 more moves', 'Moved to about 3:00 AM: a check failed before merge'])
    expect(pastLines({ ...moved, more: 1 }, at(9, 0), CT)[1]).toEqual({ when: '', text: '1 more move' })
  })

  it('is one sentence for a reader with no hover, and one line where the finish stood', () => {
    expect(pastSentence(moved, at(9, 0), CT)).toBe('Expected 2:10 AM at first; finished 3:34 AM, 1 hr 25 min later')
    expect(pastFinish(moved, at(9, 0), CT)).toBe('Finished 3:34 AM, 1 hr 25 min later than first said')
  })

  it('says nothing it does not know: no list with no time said or none kept, the end alone where that is known', () => {
    expect(pastLines({ kept: true, moves: [] }, at(9, 0), CT)).toEqual([])
    expect(pastSentence({ kept: true, moves: [] }, at(9, 0), CT)).toBe('')
    expect(pastFinish({ kept: true, moves: [] }, at(9, 0), CT)).toBe('')
    expect(pastFinish({ kept: false, moves: [], finish: at(3, 34) }, at(9, 0), CT)).toBe('Finished 3:34 AM')
    expect(PAST_NOT_KEPT).toBe('No expected times were kept')
  })
})

describe('a step the host counts after the list', () => {
  it('names a review with its rounds where there is more than one, and says when the thread is in it', () => {
    expect(afterWords({ kind: 'review', status: 'pending', rounds: 1 })).toBe('Review')
    expect(afterWords({ kind: 'review', status: 'pending', rounds: 2 })).toBe('Review, about 2 rounds')
    expect(afterWords({ kind: 'review', status: 'in_progress', rounds: 3 })).toBe('In review, about 3 rounds')
    expect(afterWords({ kind: 'review', status: 'in_progress' })).toBe('In review')
    expect(afterWords({ kind: 'landing', status: 'pending' })).toBe('Landing')
    expect(afterWords({ kind: 'landing', status: 'in_progress' })).toBe('Landing')
  })
})
