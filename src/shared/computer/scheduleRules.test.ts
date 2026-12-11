import { describe, expect, it } from 'vitest'
import {
  RECENT_COPY_MS,
  SCHEDULE,
  SESSION_REFUSALS,
  clipboardHeldLine,
  clipboardQuiet,
  freedom,
  sessionRefusalWords,
  touchedSession,
  waitedWords
} from './scheduleRules'

const NOW = 1_800_000_000_000

describe('freedom', () => {
  it('admits at once on an unlocked, awake Mac: the person at it or not, no idle wait, no Away switch', () => {
    expect(freedom({ screen: 'unlocked', power: 'awake' })).toEqual({ free: true })
  })

  it('refuses asleep before locked', () => {
    expect(freedom({ screen: 'locked', power: 'asleep' })).toEqual({ free: false, why: 'asleep' })
    expect(freedom({ screen: 'locked', power: 'awake' })).toEqual({ free: false, why: 'locked' })
    expect(freedom({ screen: 'unlocked', power: 'asleep' })).toEqual({ free: false, why: 'asleep' })
  })

  it('reads an unknown screen and power as unlocked and awake', () => {
    expect(freedom({ screen: 'unknown', power: 'unknown' })).toEqual({ free: true })
  })
})

describe('clipboardQuiet', () => {
  it('counts from the last foreign change', () => {
    expect(clipboardQuiet({ foreignChangeAt: NOW - 2_000, watchingSince: NOW - 60_000 }, NOW)).toBe(false)
    expect(clipboardQuiet({ foreignChangeAt: NOW - 5_000, watchingSince: NOW - 60_000 }, NOW)).toBe(true)
  })

  it('counts the watch starting as a change, so a copy made before it still counts', () => {
    expect(clipboardQuiet({ foreignChangeAt: null, watchingSince: NOW - 1_000 }, NOW)).toBe(false)
    expect(clipboardQuiet({ foreignChangeAt: null, watchingSince: NOW - 5_000 }, NOW)).toBe(true)
    expect(clipboardQuiet({ foreignChangeAt: NOW - 60_000, watchingSince: NOW - 3_000 }, NOW)).toBe(false)
  })

  it('names the shell proof constant', () => {
    expect(RECENT_COPY_MS).toBe(5_000)
    expect(SCHEDULE.pasteWaitMaxMs).toBe(10_000)
  })
})

describe('the held line', () => {
  it('says how long a paste waited out the person\'s copy, and nothing under a second', () => {
    expect(clipboardHeldLine(4_200)).toBe('waited 4s for the clipboard, the person had just copied')
    expect(clipboardHeldLine(999)).toBeNull()
  })

  it('writes durations past an hour', () => {
    expect(waitedWords(3_600_000)).toBe('1h')
    expect(waitedWords(3_720_000)).toBe('1h 2m')
    expect(waitedWords(59_600)).toBe('1m')
  })
})

describe('refusal words', () => {
  it('has words for every reason, and none for a Skip: there is no card to skip', () => {
    const words = Object.fromEntries(SESSION_REFUSALS.map((r) => [r, sessionRefusalWords(r)]))
    expect(words).toEqual({
      'no-scheduler': 'nothing schedules it yet',
      'screen-locked': "the Mac's screen is locked",
      asleep: 'the Mac is asleep',
      cancelled: 'the call was given up'
    })
  })
})

describe('touchedSession', () => {
  const ok = (tier: string) => ({ index: 0, action: 'save_as', status: 'ok', tier, effect: 'changed' }) as never
  const failed = (session?: unknown) => ({ index: 0, action: 'save_as', status: 'failed', error: { kind: 'interrupted', message: 'x', ...(session ? { session } : {}) } }) as never

  it('is true for an ok step at session, or a failed one that carries what the session tier changed', () => {
    // save_as whose Go to Folder confirm ran at session (active 9, 2026-11-11)
    expect(touchedSession([ok('session')])).toBe(true)
    expect(touchedSession([ok('ax'), ok('session')])).toBe(true)
    expect(touchedSession([failed({ restorable: true })])).toBe(true)
  })

  it('is false for steps at the background and front tiers, and for a failure the session tier never touched', () => {
    expect(touchedSession([ok('ax'), ok('process'), ok('front')])).toBe(false)
    expect(touchedSession([failed()])).toBe(false)
    expect(touchedSession([])).toBe(false)
  })
})
