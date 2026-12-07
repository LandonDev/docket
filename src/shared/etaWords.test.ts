import { describe, expect, it } from 'vitest'
import { basisWords, clockWords, dueAt, dueClock, durationWords, etaHover, etaLine, etaLive, etaMoveWords, etaTitle, etaWords, lateFact, laterWords, lateWords, moveCause, noFinishParts, noFinishWords, rangeWords, statusTimeClash, usualLeft, usualWords } from './etaWords'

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
    expect(dueClock(NOW + 9 * 24 * HOUR, NOW, CT)).toBe('Dec 16 3 PM')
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
    expect(noFinishWords({ title: 'Foundation', more: 0, why: 'missing' })).toBe('No finish yet: nothing here is named Foundation')
    expect(noFinishWords({ title: 'Foundation', more: 1, why: 'missing' })).toBe('No finish yet: nothing here is named Foundation or 1 more')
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
    expect(laterWords({ late: 45 * MIN })).toBe('45 min later than planned')
    expect(laterWords({ late: 80 * MIN })).toBe('1 hr 20 min later than planned')
    expect(laterWords({})).toBe('')
    expect(laterWords({ late: 20_000 })).toBe('')
    expect(lateFact({ late: 20 * MIN })).toBe('20 min late')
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
    expect(etaHover({ ...eta, late: 20 * MIN }, NOW, CT)).toBe('Late by 20 min. Likely 3:20 to 4:15 PM. From its last 12 runs.')
  })

  it('rounds to five minutes when more than half an hour off, to the minute when nearer', () => {
    expect(etaWords(NOW + 43 * MIN, NOW, CT)).toBe('about 3:45 PM')
    expect(etaWords(NOW + 13 * MIN, NOW, CT)).toBe('about 3:13 PM')
  })

  it('names another day one way, day first: the weekday, then the date', () => {
    expect(etaWords(NOW + 18 * HOUR + 15 * MIN, NOW, CT)).toBe('about Tue 9 AM')
    expect(etaWords(NOW + 42 * HOUR + 15 * MIN, NOW, CT)).toBe('about Wed 9 AM')
    expect(etaWords(NOW + 9 * 24 * HOUR, NOW, CT)).toBe('about Dec 16 3 PM')
    // 11:30 PM Central is the same day there, the next day in UTC.
    expect(clockWords(NOW + 8.5 * HOUR, NOW, CT)).toBe('11:30 PM')
    expect(clockWords(NOW + 9.5 * HOUR, NOW, CT)).toBe('Tue 12:30 AM')
    expect(clockWords(NOW + 9 * 24 * HOUR + 7 * MIN, NOW, CT)).toBe('Dec 16 3:07 PM')
  })

  it('never says a time in the past', () => {
    expect(etaWords(NOW - 20 * MIN, NOW, CT)).toBe('about 3:00 PM')
  })

  it('says a late time with how late and the new time', () => {
    expect(lateWords(20 * MIN)).toBe('late by 20 min')
    expect(lateWords(95 * MIN)).toBe('late by 1 hr 35 min')
    expect(etaLine({ at: NOW + 10 * MIN, late: 20 * MIN }, NOW, CT)).toBe('late by 20 min, now about 3:10 PM')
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
    expect(etaMoveWords({ eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: 'gate-failed' }, NOW, CT)).toBe('Now about 4:10 PM: the tests failed once and are running again')
    // The host writes the cause with no time in it; the reader adds the time in its own zone.
    expect(moveCause('step-late', 'Review')).toBe('"Review" is taking longer than expected')
    expect(moveCause('gate-failed')).not.toMatch(/\d/)
    expect(etaMoveWords({ eta: NOW + 70 * MIN, why: 'step-late', text: moveCause('step-late', 'Review') }, NOW, CT)).toBe('Now about 4:10 PM: "Review" is taking longer than expected')
    expect(etaMoveWords({ eta: NOW + 70 * MIN, why: 'step-late', text: moveCause('step-late', 'Review') }, NOW, 'America/New_York')).toBe('Now about 5:10 PM: "Review" is taking longer than expected')
    expect(etaMoveWords({ eta: NOW + 70 * MIN, was: NOW + 20 * MIN, why: 'other', text: moveCause('other') }, NOW, CT)).toBe('Now about 4:10 PM (was 3:20 PM)')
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
