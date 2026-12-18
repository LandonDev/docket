import { describe, expect, it } from 'vitest'
import type { Failure } from './events'
import { limitLinesOf, limitOnlyRoots, limitPressLabel, RESET_FRESH_MS } from './limitStrip'
import { sameReset } from './usageMeter'

const NOW = Date.UTC(2026, 11, 6, 20, 0)
const AT = NOW + 70 * 60_000
const LATER = AT + 3_600_000
const clock = (at: number): string => (at === AT ? '3:10 PM' : at === LATER ? '4:10 PM' : `t${at}`)
/** The words as written here with `~` for the no-break spaces that keep "until", "about" and the time on one line. */
const w = (words: string): string => words.replace(/~/g, ' ')

type Limit = NonNullable<Failure['limit']>
const stop = (id: string, limit: Partial<Limit> = {}, patch: Partial<Failure> = {}, model = 'claude-fable-5-2') => ({
  id,
  provider: 'claude' as const,
  model,
  failure: {
    kind: 'rate_limited' as const,
    account: 'a@x.com',
    summary: 's',
    cause: 'c.',
    limit: { window: { model: 'Fable' }, resetsAt: AT, asOf: NOW, room: false, ...limit },
    resume: { made: 0, state: 'owed' as const },
    ...patch
  }
})
const spent = { resume: { made: 3, state: 'spent' as const } }

describe('limitLinesOf', () => {
  it('lets go of the need at reset or resume without taking away a manual resume', () => {
    const held = stop('a', {}, spent)
    expect(limitLinesOf([held], clock, AT - 1)[0].needsHim).toBe(true)
    expect(limitLinesOf([held], clock, AT)[0].needsHim).toBe(false)
    expect(limitLinesOf([{ ...held, status: 'running' }], clock, NOW)[0].needsHim).toBe(false)
    expect(limitLinesOf([stop('a', { room: true }, spent)], clock, NOW)[0]).toMatchObject({ needsHim: false, presses: { resume: ['a'] } })
  })

  it('shows nothing while no thread is stopped on a limit', () => {
    expect(limitLinesOf([], clock, NOW)).toEqual([])
    expect(limitLinesOf([{ id: 'ok', provider: 'claude', failure: null }], clock, NOW)).toEqual([])
    // A cut turn is no limit; an archived thread is nobody's stop.
    expect(limitLinesOf([{ id: 'cut', provider: 'claude', failure: { kind: 'network', account: null, summary: 's', cause: 'c.' } }], clock, NOW)).toEqual([])
    expect(limitLinesOf([{ ...stop('gone'), archived: true }], clock, NOW)).toEqual([])
  })

  it('offers no press for a thread of a tree he paused: his Resume is its way on, while the line still counts it (R21-S1)', () => {
    const [line] = limitLinesOf(
      [
        { ...stop('paused-kid', { room: false, fallback: true }, spent), treeHasPaused: true },
        { ...stop('other', { room: false, fallback: true }, spent) },
        { ...stop('paused-ready', { room: true }, spent), treeHasPaused: true }
      ],
      clock,
      NOW
    )
    expect(line.ids).toEqual(['paused-kid', 'other', 'paused-ready'])
    expect(line.presses).toEqual({ resume: [], fallback: ['other'] })
  })

  it('lets go of a thread a press has just continued, before its first new row', () => {
    expect(limitLinesOf([{ ...stop('a', {}, spent), canContinue: false }], clock, NOW)).toEqual([])
    expect(limitLinesOf([{ ...stop('a', {}, spent), canContinue: true }], clock, NOW)).toHaveLength(1)
  })

  it('says what is out, until when, and how many threads stopped', () => {
    const [line, ...rest] = limitLinesOf([stop('a', {}, spent), stop('b', {}, spent), stop('c', {}, spent)], clock, NOW)
    expect(rest).toEqual([])
    expect(line.title).toBe(w('Fable is out until~3:10 PM'))
    expect(line.detail).toBe('3 threads stopped')
    expect(line).toMatchObject({ key: 'claude:Fable', provider: 'claude', name: 'Fable', resetsAt: AT, about: false, accounts: ['a@x.com'], ids: ['a', 'b', 'c'], needsHim: true })
  })

  it('names a window by its usage: it is the usage that runs out', () => {
    expect(limitLinesOf([stop('a', { window: '5h' }, spent)], clock, NOW)[0].title).toBe(w('5-hour usage is out until~3:10 PM'))
    expect(limitLinesOf([stop('a', { window: 'weekly', resetsAt: null }, spent)], clock, NOW)[0].title).toBe('Weekly usage is out')
    expect(limitLinesOf([stop('a', { window: 'credits', resetsAt: null }, spent)], clock, NOW)[0].title).toBe('Credits are out')
    // A quota the provider named no window for.
    expect(limitLinesOf([stop('a', { window: undefined, resetsAt: null }, { ...spent, kind: 'quota' })], clock, NOW)[0].title).toBe('Usage is out')
  })

  it('says the threads resume then while the host owes every one a resume at that one time', () => {
    const [line] = limitLinesOf([stop('a'), stop('b')], clock, NOW)
    expect(line.detail).toBe('2 threads resume then')
    expect(line.needsHim).toBe(false)
    expect(limitLinesOf([stop('a')], clock, NOW)[0].detail).toBe('1 thread resumes then')
    expect(limitLinesOf([stop('a', { resetsAt: null })], clock, NOW)[0]).toMatchObject({ title: 'Fable is out', detail: '1 thread resumes when it is back' })
  })

  it('promises no "then" when a waiting thread has a later reset, or none', () => {
    expect(limitLinesOf([stop('a'), stop('b', { resetsAt: LATER })], clock, NOW)[0]).toMatchObject({ title: w('Fable is out until~3:10 PM'), detail: '2 threads resume when it is back' })
    expect(limitLinesOf([stop('a'), stop('b', { resetsAt: null })], clock, NOW)[0].detail).toBe('2 threads resume when it is back')
  })

  it('counts a thread the host no longer resumes, or never did, as waiting for him', () => {
    expect(limitLinesOf([stop('a'), stop('b', {}, spent)], clock, NOW)[0]).toMatchObject({ detail: '2 threads stopped', needsHim: true })
    // The computer's switch is off: the failure carries no stamp.
    expect(limitLinesOf([stop('a', {}, { resume: undefined })], clock, NOW)[0]).toMatchObject({ detail: '1 thread stopped', needsHim: true })
  })

  it('names no time that has passed', () => {
    const [line] = limitLinesOf([stop('a', { resetsAt: NOW - 1 }, spent)], clock, NOW)
    expect(line.title).toBe('Fable is out')
    expect(line.resetsAt).toBeNull()
    expect(line.about).toBe(false)
  })

  it('names the soonest reset among the threads that still wait: a thread with room keeps an old time that says nothing', () => {
    const [line] = limitLinesOf([stop('ready', { room: true, resetsAt: NOW - 60_000 }, spent), stop('waits', { resetsAt: LATER }, spent)], clock, NOW)
    expect(line.title).toBe(w('Fable is out until~4:10 PM'))
    expect(line.resetsAt).toBe(LATER)
    expect(line.presses.resume).toEqual(['ready'])
    // And a waiting thread's sooner reset wins over a waiting thread's later one.
    expect(limitLinesOf([stop('a', { resetsAt: LATER }, spent), stop('b', {}, spent)], clock, NOW)[0].resetsAt).toBe(AT)
  })

  it('says "about" when the read behind the time is old or undated', () => {
    expect(limitLinesOf([stop('a', { asOf: NOW - RESET_FRESH_MS })], clock, NOW)[0]).toMatchObject({ title: w('Fable is out until~3:10 PM'), about: false })
    expect(limitLinesOf([stop('a', { asOf: NOW - RESET_FRESH_MS - 1 })], clock, NOW)[0]).toMatchObject({ title: w('Fable is out until~about~3:10 PM'), about: true })
    expect(limitLinesOf([stop('a', { asOf: null })], clock, NOW)[0].title).toBe(w('Fable is out until~about~3:10 PM'))
    expect(limitLinesOf([stop('a', { asOf: undefined })], clock, NOW)[0].title).toBe(w('Fable is out until~about~3:10 PM'))
    // One old read among fresh ones of the same time is enough.
    expect(limitLinesOf([stop('a'), stop('b', { asOf: NOW - 2 * RESET_FRESH_MS })], clock, NOW)[0].about).toBe(true)
    // A later reset's old read says nothing about the time shown.
    expect(limitLinesOf([stop('a'), stop('b', { resetsAt: LATER, asOf: null })], clock, NOW)[0].about).toBe(false)
    // A cooldown the gateway set carries the time itself as its read: never old.
    expect(limitLinesOf([stop('a', { asOf: AT })], clock, NOW)[0].about).toBe(false)
  })

  it('offers Resume all for the threads whose model has room now', () => {
    const [line] = limitLinesOf([stop('a', { room: true }, spent), stop('b', { room: false }, spent), stop('c', { room: null }, spent)], clock, NOW)
    expect(line.presses.resume).toEqual(['a'])
    // One thread still has no room: the limit is not back.
    expect(line.title).toBe(w('Fable is out until~3:10 PM'))
  })

  it('says the limit is back once every stopped thread has room', () => {
    const back = limitLinesOf([stop('a', { room: true }, spent), stop('b', { room: true }, spent)], clock, NOW)[0]
    expect(back).toMatchObject({ title: 'Fable is back', detail: '2 threads stopped', resetsAt: null, about: false })
    expect(back.presses.resume).toEqual(['a', 'b'])
    // The host owes it a resume and the model has room: it is on its way, and no press asks him to do the host's work.
    expect(limitLinesOf([stop('a', { room: true })], clock, NOW)[0]).toMatchObject({ detail: '1 thread resuming', presses: { resume: [], fallback: [] } })
    // In a mixed block the press counts only the thread that waits for him.
    expect(limitLinesOf([stop('a', { room: true }), stop('b', { room: true }, spent)], clock, NOW)[0].presses.resume).toEqual(['b'])
    expect(limitLinesOf([stop('a', { window: '5h', room: true }, spent)], clock, NOW)[0].title).toBe('5-hour usage is back')
    expect(limitLinesOf([stop('a', { window: 'credits', room: true }, spent)], clock, NOW)[0].title).toBe('Credits are back')
  })

  it('offers Resume as Opus for the Fable threads with no room while Opus 5.5 has some, never for one Fable can take', () => {
    const [line] = limitLinesOf([stop('a', { fallback: true }), stop('b', { fallback: false }), stop('c'), stop('d', { fallback: true, room: true }, spent)], clock, NOW)
    expect(line.presses).toEqual({ resume: ['d'], fallback: ['a'] })
    // Fable back for every thread: one press, as the host's own fallback would have it.
    expect(limitLinesOf([stop('a', { fallback: true, room: true }, spent)], clock, NOW)[0].presses).toEqual({ resume: ['a'], fallback: [] })
  })

  it('keeps one line a limit, most threads first', () => {
    const lines = limitLinesOf(
      [stop('w', { window: 'weekly', resetsAt: AT + 1 }, spent), stop('f1', {}, spent), stop('f2', {}, spent), { ...stop('c', { window: '5h' }, spent), provider: 'codex' as const }],
      clock,
      NOW
    )
    expect(lines.map((l) => [l.key, l.title])).toEqual([
      ['claude:Fable', w('Fable is out until~3:10 PM')],
      ['codex:5-hour', w('5-hour usage is out until~3:10 PM')],
      ['claude:weekly', w(`Weekly usage is out until~t${AT + 1}`)]
    ])
  })

  it('fits the board: a title of 60 and a detail of 80 at most', () => {
    const long = (at: number): string => (at ? 'Wed 12:59 PM' : '')
    const [line] = limitLinesOf(Array.from({ length: 120 }, (_, i) => stop(`t${i}`, { window: 'weekly', asOf: null })), long, NOW)
    expect(line.title).toBe(w('Weekly usage is out until~about~Wed 12:59 PM'))
    expect(line.title.length).toBeLessThanOrEqual(60)
    expect(line.detail).toBe('120 threads resume then')
    expect(line.detail.length).toBeLessThanOrEqual(80)
  })
})

describe('limitOnlyRoots', () => {
  const failed = (id: string, parentId?: string) => ({ id, provider: 'claude' as const, parentId, canContinue: true, failure: { kind: 'network' as const, account: null, summary: 's', cause: 'c.' } })
  const limited = (id: string, parentId?: string) => ({ ...stop(id, {}, spent), parentId, canContinue: true })
  const idle = (id: string, parentId?: string) => ({ id, provider: 'claude' as const, parentId, canContinue: false, failure: null })

  it('is the roots whose only failures are limit stops, a subagent\'s counted under its root', () => {
    const roots = limitOnlyRoots([limited('a'), idle('b'), limited('b1', 'b'), idle('c'), limited('c1', 'c'), failed('c2', 'c'), failed('d'), idle('e')])
    expect([...roots].sort()).toEqual(['a', 'b'])
  })

  it('leaves out a stop that is moving again or archived', () => {
    expect(limitOnlyRoots([{ ...limited('a'), canContinue: false }, { ...limited('b'), archived: true }]).size).toBe(0)
  })

  it('takes a thread whose parent it does not hold as its own root, and a caller\'s own walk when given one', () => {
    expect([...limitOnlyRoots([limited('kid', 'gone')])]).toEqual(['kid'])
    expect([...limitOnlyRoots([limited('kid', 'gone')], () => 'far-root')]).toEqual(['far-root'])
  })
})

describe('limitPressLabel', () => {
  it('drops "all" for one thread', () => {
    expect(limitPressLabel('resume', 1)).toBe('Resume')
    expect(limitPressLabel('resume', 3)).toBe('Resume all')
    expect(limitPressLabel('fallback', 1)).toBe('Resume as Opus')
    expect(limitPressLabel('fallback', 3)).toBe('Resume as Opus')
  })

  it('says how many when the press reaches fewer threads than the line counts: never "all" for a part', () => {
    expect(limitPressLabel('resume', 2, 3)).toBe('Resume 2')
    expect(limitPressLabel('resume', 1, 3)).toBe('Resume 1')
    expect(limitPressLabel('fallback', 2, 3)).toBe('Resume 2 as Opus')
    expect(limitPressLabel('resume', 3, 3)).toBe('Resume all')
    expect(limitPressLabel('fallback', 3, 3)).toBe('Resume as Opus')
  })
})

describe('sameReset', () => {
  it('is one reset inside a minute, and never with an unknown time', () => {
    expect(sameReset(AT, AT + 59_000)).toBe(true)
    expect(sameReset(AT, AT + 60_000)).toBe(false)
    expect(sameReset(null, AT)).toBe(false)
    expect(sameReset(null, null)).toBe(false)
  })
})

describe('the box\'s stopped Codex threads (GPT-6.3 Astra audit, B3 and B4)', () => {
  // Fri Dec 11 2026, 3:00 PM Central; the week is back Mon Dec 14, 10:04 PM Central (the recorded refusal's resets_at).
  const FRIDAY = Date.UTC(2026, 11, 11, 21, 0)
  const RESET = 1797307464_000
  const central = (at: number): string => new Date(at).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(',', '')
  const codexStop = (id: string, window: Limit['window'], patch: Partial<Failure> = {}, model = 'gpt-6.2-sol') => ({
    id,
    provider: 'codex' as const,
    model,
    failure: { kind: 'rate_limited' as const, account: 'the one Codex account', summary: 's', cause: 'c.', limit: { window, resetsAt: RESET, asOf: FRIDAY, room: false }, resume: { made: 0, state: 'owed' as const }, ...patch }
  })

  it('reads weekly usage out until Mon 10:04 PM, and says the threads resume then: the host waits for a reset days off', () => {
    const [line] = limitLinesOf([codexStop('a', 'weekly'), codexStop('b', 'weekly'), codexStop('c', 'weekly')], central, FRIDAY)
    expect(line.title).toBe(w('Weekly usage is out until~Mon 10:04 PM'))
    expect(line.detail).toBe('3 threads resume then')
    expect(line.needsHim).toBe(false)
  })

  it('a model\'s own bucket reads as the model', () => {
    const [line] = limitLinesOf([codexStop('a', { model: 'gpt-6-3-astra:week' }, {}, 'gpt-6.3-astra')], central, FRIDAY)
    expect(line).toMatchObject({ key: 'codex:GPT-6.3 Astra', title: w('GPT-6.3 Astra is out until~Mon 10:04 PM'), detail: '1 thread resumes then' })
  })

  it('never says "then" of a reset past the time the host gives the stop up, nor of a stop it gave up', () => {
    // The stamp of a stop whose reset is further off than the host waits: it is given up a day after the stop.
    const day = FRIDAY + 24 * 3_600_000
    expect(limitLinesOf([codexStop('a', 'weekly', { resume: { made: 0, state: 'owed', until: day } })], central, FRIDAY)[0].detail).toBe('1 thread resumes when it is back')
    // One that waits to the reset and a night past it.
    expect(limitLinesOf([codexStop('a', 'weekly', { resume: { made: 0, state: 'owed', until: RESET + 12 * 3_600_000 } })], central, FRIDAY)[0].detail).toBe('1 thread resumes then')
    expect(limitLinesOf([codexStop('a', 'weekly', { resume: { made: 0, state: 'spent', why: 'stale' } })], central, FRIDAY)[0].detail).toBe('1 thread stopped')
  })
})
