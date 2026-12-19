import { describe, expect, it } from 'vitest'
import { resetNamed, windowByReset } from './limitReset'

const HOUR = 3_600_000
/** A moment in the computer's own zone, as Codex prints its times. */
const local = (y: number, mo: number, d: number, h: number, mi: number): number => new Date(y, mo - 1, d, h, mi).getTime()

describe('the reset a refusal names, in the recorded words', () => {
  it('Codex of 2026-12-10: "try again at Dec 14th, 2026 11:04 PM", four days out', () => {
    const message = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 14th, 2026 11:04 PM.'
    const now = local(2026, 12, 10, 18, 17)
    expect(resetNamed(message, now)).toBe(local(2026, 12, 14, 23, 4))
  })

  it('Codex of 2026-11-18 and 2026-12-18: the other ordinals and a morning hour', () => {
    expect(resetNamed('… or try again at Nov 22nd, 2026 2:11 AM.', local(2026, 11, 18, 0, 40))).toBe(local(2026, 11, 22, 2, 11))
    expect(resetNamed('… or try again at Dec 21st, 2026 6:47 PM.', local(2026, 12, 18, 10, 29))).toBe(local(2026, 12, 21, 18, 47))
    expect(resetNamed('try again at Dec 3rd, 2026 12:05 AM.', local(2026, 12, 2, 20, 0))).toBe(local(2026, 12, 3, 0, 5))
  })

  it('Codex with no day is the same day, or the next when that time has passed', () => {
    expect(resetNamed('You’ve hit your usage limit. Try again at 6:47 PM.', local(2026, 12, 18, 15, 0))).toBe(local(2026, 12, 18, 18, 47))
    expect(resetNamed('You’ve hit your usage limit. Try again at 1:15 AM.', local(2026, 12, 18, 23, 0))).toBe(local(2026, 12, 19, 1, 15))
    expect(resetNamed('try again in 3 days 2 hours 5 minutes', 1000)).toBe(1000 + 3 * 24 * HOUR + 2 * HOUR + 5 * 60_000)
  })

  it('Muse of 2026-11-19: an ISO time, read ahead of the "resets in" beside it', () => {
    const message =
      'quota: tierLimit, resets in 4 h 22 min (API error 429 [request_id=ec290b57]: Subscription quota exhausted. Your usage window resets at 2026-11-19T06:51:49Z. (rate_limit_error))'
    expect(resetNamed(message, 0)).toBe(Date.parse('2026-11-19T06:51:49Z'))
    expect(resetNamed('quota: tierLimit, resets in 4 h 22 min', 5000)).toBe(5000 + 4 * HOUR + 22 * 60_000)
    expect(resetNamed('quota: tierLimit, resets in 43 min (…)', 0)).toBe(43 * 60_000)
  })

  it('Antigravity of 2026-12-15: the driver\'s own stamp, and agy\'s span alone', () => {
    const message = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 20h52m16s. (resets 2026-12-16T21:09:30.000Z)'
    expect(resetNamed(message, 0)).toBe(Date.parse('2026-12-16T21:09:30.000Z'))
    expect(resetNamed('Individual quota reached. Resets in 20h52m16s.', 0)).toBe(20 * HOUR + 52 * 60_000 + 16_000)
  })

  it('words that name no reset give none', () => {
    for (const message of ['selected workspace missing from routing discovery', 'Rate limit reached', 'Please try again with a different prompt', '']) {
      expect(resetNamed(message, 0)).toBeNull()
    }
  })
})

describe('the window a reset implies', () => {
  const now = 1_000_000_000_000
  it('a guessed 5-hour window whose reset is more than five hours away is the week\'s', () => {
    expect(windowByReset('5h', now + 4 * 24 * HOUR, now)).toBe('weekly')
    expect(windowByReset('5h', now + 6 * HOUR, now)).toBe('weekly')
    expect(windowByReset('5h', now + 4 * HOUR, now)).toBe('5h')
    // Five hours to the minute is still the five-hour window: two clocks may disagree by a little.
    expect(windowByReset('5h', now + 5 * HOUR + 60_000, now)).toBe('5h')
  })

  it('a stop whose words named no window takes the week from a far reset, and stays unnamed from a near one', () => {
    expect(windowByReset(undefined, now + 3 * 24 * HOUR, now)).toBe('weekly')
    expect(windowByReset(undefined, now + HOUR, now)).toBeUndefined()
  })

  it('a window the provider named outright stands, and so does a guess with no reset', () => {
    expect(windowByReset('weekly', now + HOUR, now)).toBe('weekly')
    expect(windowByReset({ model: 'gpt-6-astra' }, now + 4 * 24 * HOUR, now)).toEqual({ model: 'gpt-6-astra' })
    expect(windowByReset('credits', now + 4 * 24 * HOUR, now)).toBe('credits')
    expect(windowByReset('transient', now + 4 * 24 * HOUR, now)).toBe('transient')
    expect(windowByReset('5h', null, now)).toBe('5h')
  })
})
