import { describe, expect, it } from 'vitest'
import { basisWords, clockWords, durationWords, etaLine, etaMoveWords, etaTitle, etaWords, lateWords, moveCause, rangeWords, roundEta, statusTimeClash, usualLeft, usualWords } from './etaWords'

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

  it('rounds to five minutes when more than half an hour off, to the minute when nearer', () => {
    expect(etaWords(NOW + 43 * MIN, NOW, CT)).toBe('about 3:45 PM')
    expect(etaWords(NOW + 13 * MIN, NOW, CT)).toBe('about 3:13 PM')
    expect(roundEta(NOW + 43 * MIN, NOW)).toBe(NOW + 45 * MIN)
  })

  it('names another day: tomorrow, then the weekday, then the date', () => {
    expect(etaWords(NOW + 18 * HOUR + 15 * MIN, NOW, CT)).toBe('about 9:15 AM tomorrow')
    expect(etaWords(NOW + 42 * HOUR + 15 * MIN, NOW, CT)).toBe('about 9:15 AM Wed')
    expect(etaWords(NOW + 9 * 24 * HOUR, NOW, CT)).toBe('about 3:00 PM Dec 16')
    // 11:30 PM Central is the same day there, the next day in UTC.
    expect(clockWords(NOW + 8.5 * HOUR, NOW, CT)).toBe('11:30 PM')
    expect(clockWords(NOW + 9.5 * HOUR, NOW, CT)).toBe('12:30 AM tomorrow')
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
    expect(rangeWords(NOW + 6 * HOUR, NOW + 10 * HOUR, NOW, CT)).toBe('9:00 PM to 1:00 AM tomorrow')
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

  it('reads the time on the day nearest the host finish', () => {
    // The host says 12:20 AM tomorrow; "11:50 PM" is tonight, half an hour before it.
    const late = { at: NOW + 9 * HOUR + 20 * MIN, low: NOW + 9 * HOUR, high: NOW + 10 * HOUR }
    expect(statusTimeClash('Done by 11:50 PM.', late, CT)).toBeNull()
  })
})
