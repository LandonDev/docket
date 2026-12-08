import { describe, expect, it } from 'vitest'
import type { Failure } from './events'
import {
  CUT_BACKOFF_MS,
  decideResume,
  gaveUpReport,
  gaveUpWords,
  isFableModel,
  limitStopsOf,
  RESUME_BACKOFF_MS,
  RESUME_CAP,
  RESUME_CAP_WORDS,
  resumedWords,
  RESUME_STALE_MS,
  stopWhyOf,
  type StopView
} from './limitResume'

const failure = (patch: Partial<Failure>): Failure => ({ kind: 'rate_limited', account: 'a@x.com', summary: 's', cause: 'c.', ...patch })
const T0 = 1_000_000
const view = (patch: Partial<StopView> = {}): StopView => ({
  why: 'limit',
  stoppedAt: T0,
  made: 0,
  failed: true,
  atRest: true,
  archived: false,
  paused: false,
  room: true,
  fallback: false,
  liftsAt: null,
  enabled: true,
  ...patch
})

describe('which failures the host resumes', () => {
  it('a spent window is a limit; a per-minute limiter, a dropped stream and a dead harness are cuts', () => {
    expect(stopWhyOf(failure({ limit: { window: '5h', resetsAt: null } }))).toBe('limit')
    expect(stopWhyOf(failure({ limit: { window: { model: 'Fable' }, resetsAt: 5 } }))).toBe('limit')
    expect(stopWhyOf(failure({ kind: 'quota', limit: { window: 'credits', resetsAt: null } }))).toBe('limit')
    expect(stopWhyOf(failure({ limit: { window: 'transient', resetsAt: null } }))).toBe('cut')
    expect(stopWhyOf(failure({ limit: { resetsAt: null } }))).toBe('cut')
    expect(stopWhyOf(failure({ kind: 'network' }))).toBe('cut')
    expect(stopWhyOf(failure({ kind: 'harness_crashed' }))).toBe('cut')
  })

  it('nothing asking again would not change', () => {
    for (const kind of ['oauth_expired', 'account_unknown', 'key_invalid', 'token_expired', 'model_unavailable', 'turn_ended', 'context_thrash', 'context_overflow', 'unknown'] as const) {
      expect(stopWhyOf(failure({ kind }))).toBeNull()
    }
    expect(stopWhyOf(null)).toBeNull()
  })
})

describe('the resume rule', () => {
  const after = T0 + RESUME_BACKOFF_MS[0]

  it('a limit stop resumes the moment the model has room', () => {
    expect(decideResume(view(), T0)).toEqual({ do: 'resume', fallback: false })
  })

  it('a limit stop with no room, or room the host cannot judge, waits for room', () => {
    expect(decideResume(view({ room: false }), after)).toEqual({ do: 'wait', until: null })
    expect(decideResume(view({ room: null }), after)).toEqual({ do: 'wait', until: null })
  })

  it('a cut turn resumes on the clock alone, after the cooldown when the gateway knows one', () => {
    const cutAfter = T0 + CUT_BACKOFF_MS[0]
    expect(decideResume(view({ why: 'cut', room: null }), cutAfter - 1)).toEqual({ do: 'wait', until: cutAfter })
    expect(decideResume(view({ why: 'cut', room: null }), cutAfter)).toEqual({ do: 'resume', fallback: false })
    const lift = cutAfter + 40_000
    expect(decideResume(view({ why: 'cut', liftsAt: lift }), cutAfter)).toEqual({ do: 'wait', until: lift })
    expect(decideResume(view({ why: 'cut', liftsAt: lift }), lift)).toEqual({ do: 'resume', fallback: false })
  })

  it('each resume of the night waits longer than the last', () => {
    expect(decideResume(view({ made: 1 }), T0 + RESUME_BACKOFF_MS[1] - 1)).toEqual({ do: 'wait', until: T0 + RESUME_BACKOFF_MS[1] })
    expect(decideResume(view({ made: 2 }), T0 + RESUME_BACKOFF_MS[2])).toEqual({ do: 'resume', fallback: false })
  })

  it(`the ${RESUME_CAP + 1}th resume of a night is refused`, () => {
    expect(decideResume(view({ made: RESUME_CAP - 1 }), T0 + RESUME_BACKOFF_MS[2])).toEqual({ do: 'resume', fallback: false })
    expect(decideResume(view({ made: RESUME_CAP }), T0 + RESUME_BACKOFF_MS[2])).toEqual({ do: 'give-up', why: 'cap' })
  })

  it('a stop older than a day is never resumed', () => {
    expect(decideResume(view(), T0 + RESUME_STALE_MS + 1)).toEqual({ do: 'give-up', why: 'stale' })
  })

  it('a thread that moved on or was archived is forgotten', () => {
    expect(decideResume(view({ failed: false }), after)).toEqual({ do: 'drop' })
    expect(decideResume(view({ archived: true }), after)).toEqual({ do: 'drop' })
  })

  it('a paused thread, one still mid-turn, and a computer with the switch off resume nothing', () => {
    expect(decideResume(view({ paused: true }), after)).toEqual({ do: 'wait', until: null })
    expect(decideResume(view({ atRest: false }), after)).toEqual({ do: 'wait', until: null })
    expect(decideResume(view({ enabled: false }), after)).toEqual({ do: 'off' })
    expect(decideResume(view({ enabled: false, made: RESUME_CAP }), after)).toEqual({ do: 'off' })
  })

  it('a Fable thread with no room goes on as Opus 5.5 where that switch is on, under the same cap', () => {
    expect(decideResume(view({ room: false, fallback: true }), T0)).toEqual({ do: 'resume', fallback: true })
    expect(decideResume(view({ room: null, fallback: true }), T0)).toEqual({ do: 'resume', fallback: true })
    // Fable has room again: it resumes as itself.
    expect(decideResume(view({ room: true, fallback: true }), T0)).toEqual({ do: 'resume', fallback: false })
    // The fallback has its own switch.
    expect(decideResume(view({ room: false, fallback: true, enabled: false }), T0)).toEqual({ do: 'resume', fallback: true })
    expect(decideResume(view({ room: true, fallback: true, enabled: false }), T0)).toEqual({ do: 'off' })
    expect(decideResume(view({ room: false, fallback: true, made: RESUME_CAP }), T0)).toEqual({ do: 'give-up', why: 'cap' })
    // Never for a cut turn: asking again is its fix.
    expect(decideResume(view({ why: 'cut', room: false, fallback: true }), T0 + CUT_BACKOFF_MS[0])).toEqual({ do: 'resume', fallback: false })
  })

  it('a cut turn\'s three tries span more than an hour: a link down for a quarter of an hour does not spend them', () => {
    const outage = 15 * 60_000
    // Stopped at T0, each try fails at once and stops it again: the third try is still well past the outage.
    let at = T0
    for (let made = 0; made < RESUME_CAP; made++) {
      const decision = decideResume(view({ why: 'cut', room: null, made, stoppedAt: at }), at)
      expect(decision.do).toBe('wait')
      at = (decision as { until: number }).until
    }
    expect(at - T0).toBeGreaterThan(4 * outage)
  })
})

it('a master hears what the host did before it gave up: tried, or never had room (R1-O5)', () => {
  expect(gaveUpReport({ made: RESUME_CAP })).toBe('The app resumed it by itself 3 times and it stopped again; it resumes it no more tonight.')
  expect(gaveUpReport({ made: 1, why: 'stale' })).toBe('The app resumed it by itself once and it stopped again; it resumes it no more.')
  expect(gaveUpReport({ made: 0, why: 'stale' })).toBe('The app waited a day and never had room to resume it; it resumes it no more.')
})

it('the give-up says why, and "resumed" only of the nudges that went in (R3-S8)', () => {
  // Given up at once: nothing can say when the usage is back. No day's wait in it.
  expect(gaveUpReport({ made: 0, why: 'blind', sent: 0 })).toBe('Nothing can tell the app when the usage is back, so it does not resume it; it waits for you.')
  // The night's tries spent on sends the harness refused: never "resumed".
  expect(gaveUpReport({ made: 3, why: 'cap', sent: 0 })).toBe('The app tried 3 times to resume it and its nudge never went in; it resumes it no more tonight.')
  expect(gaveUpReport({ made: 3, why: 'cap', sent: 1 })).toBe('The app resumed it by itself once and it stopped again, and tried 2 times more that never went in; it resumes it no more tonight.')
  expect(gaveUpWords('cap', 3, 0)).toBe('Tried 3 times in 12 hours, and none went in; waiting for you')
  expect(gaveUpWords('cap', 3)).toBe('Stopped again after 3 resumes in 12 hours, waiting for you')
})

it('the words when the host stops resuming say why', () => {
  expect(gaveUpWords('cap', 3)).toBe('Stopped again after 3 resumes in 12 hours, waiting for you')
  expect(gaveUpWords('stale', 0)).toBe('Stopped more than a day ago, waiting for you')
})

it('each host resume is one line that says what it followed and how many the stretch has had', () => {
  expect(resumedWords('limit', 2)).toBe('Resumed after a usage limit, 2 of 3 in 12 hours')
  expect(resumedWords('cut', 1)).toBe('Resumed after a dropped turn, 1 of 3 in 12 hours')
  expect(resumedWords('fallback', 1)).toBe('Resumed on Opus 5.5 after Fable ran out, 1 of 3 in 12 hours')
  expect(RESUME_CAP_WORDS).toBe('Up to 3 times in 12 hours')
})

it('the fallback is for Fable on the Claude harness alone', () => {
  expect(isFableModel('claude', 'claude-fable-5-2')).toBe(true)
  expect(isFableModel('claude', 'claude-opus-5-5')).toBe(false)
  expect(isFableModel('cursor', 'claude-fable-5-thinking')).toBe(false)
  expect(isFableModel('claude', null)).toBe(false)
})

describe('threads stopped on a limit, as a board reads them', () => {
  const stopped = (id: string, window: NonNullable<Failure['limit']>['window'], resetsAt: number | null, account = 'a@x.com') => ({
    id,
    provider: 'claude' as const,
    archived: false,
    failure: failure({ account, limit: { window, resetsAt } })
  })

  it('groups by what is out, with the soonest reset and every account', () => {
    const groups = limitStopsOf([
      stopped('1', { model: 'Fable' }, 900),
      stopped('2', { model: 'Fable' }, 500, 'b@x.com'),
      stopped('3', { model: 'Fable' }, null),
      stopped('4', '5h', 700),
      { id: '5', provider: 'claude', archived: false, failure: failure({ kind: 'network' }) },
      { ...stopped('6', '5h', 100), archived: true },
      { id: '7', provider: 'claude', archived: false, failure: null }
    ])
    expect(groups).toEqual([
      { provider: 'claude', name: 'Fable', resetsAt: 500, accounts: ['a@x.com', 'b@x.com'], sessionIds: ['1', '2', '3'] },
      { provider: 'claude', name: '5-hour', resetsAt: 700, accounts: ['a@x.com'], sessionIds: ['4'] }
    ])
  })
})
