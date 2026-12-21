import { describe, expect, it } from 'vitest'
import { backOnWords, decideReturn, FELL_AGAIN_WORDS, fallWords, nextFall, returnDueAt, type FableFall } from './fableReturn'
import { RESUME_NIGHT_MS } from './limitResume'

const fall = (over: Partial<FableFall> = {}): FableFall => ({ model: 'claude-fable-5-2', fellAt: 1_000, resetsAt: 50_000, again: false, returnedAt: null, ...over })
const at = (over: Partial<Parameters<typeof decideReturn>[0]> = {}): Parameters<typeof decideReturn>[0] => ({
  fall: fall(),
  on: true,
  provider: 'claude',
  model: 'claude-opus-5-6',
  room: true,
  ...over
})

describe('decideReturn', () => {
  it('sends a fallen thread back once Fable has room', () => {
    expect(decideReturn(at(), 2_000)).toBe(true)
  })

  it('sends back a thread that fell to Opus 5.5 before the fallback moved to Opus 5.6', () => {
    expect(decideReturn(at({ model: 'claude-opus-5-5' }), 2_000)).toBe(true)
    expect(decideReturn(at({ model: 'claude-sonnet-5-6' }), 2_000)).toBe(false)
  })

  it('waits while the room is unknown or absent', () => {
    expect(decideReturn(at({ room: null }), 2_000)).toBe(false)
    expect(decideReturn(at({ room: false }), 2_000)).toBe(false)
  })

  it('never moves a thread with no fall, one already back, or with the switch off', () => {
    expect(decideReturn(at({ fall: null }), 2_000)).toBe(false)
    expect(decideReturn(at({ fall: fall({ returnedAt: 1_500 }) }), 2_000)).toBe(false)
    expect(decideReturn(at({ on: false }), 2_000)).toBe(false)
  })

  it('leaves a model he picked since the fall alone', () => {
    expect(decideReturn(at({ model: 'claude-fable-5-1' }), 2_000)).toBe(false)
    expect(decideReturn(at({ model: 'claude-sonnet-5' }), 2_000)).toBe(false)
    expect(decideReturn(at({ provider: 'codex' }), 2_000)).toBe(false)
  })

  it('goes back once a night: a fall after a return waits out the night, or its reset when that is later', () => {
    const again = fall({ again: true })
    expect(decideReturn(at({ fall: again }), 1_000 + RESUME_NIGHT_MS - 1)).toBe(false)
    expect(decideReturn(at({ fall: again }), 1_000 + RESUME_NIGHT_MS)).toBe(true)
    expect(returnDueAt({ fellAt: 1_000, resetsAt: null, again: true })).toBe(1_000 + RESUME_NIGHT_MS)
    expect(returnDueAt({ fellAt: 1_000, resetsAt: 50_000, again: true })).toBe(1_000 + RESUME_NIGHT_MS)
    expect(returnDueAt({ fellAt: 1_000, resetsAt: 2 * RESUME_NIGHT_MS, again: true })).toBe(2 * RESUME_NIGHT_MS)
    expect(returnDueAt({ fellAt: 1_000, resetsAt: 50_000, again: false })).toBe(1_000)
  })
})

describe('nextFall', () => {
  it('is a first fall with no return before it', () => {
    expect(nextFall(null, 'claude-fable-5-2', 10, 99)).toEqual({ model: 'claude-fable-5-2', fellAt: 10, resetsAt: 99, again: false, returnedAt: null })
  })

  it('is a second fall inside a night of a return, and a first one after it', () => {
    const back = fall({ returnedAt: 100 })
    expect(nextFall(back, 'claude-fable-5-2', 100 + RESUME_NIGHT_MS - 1, null).again).toBe(true)
    expect(nextFall(back, 'claude-fable-5-2', 100 + RESUME_NIGHT_MS, null).again).toBe(false)
  })
})

describe('words', () => {
  it('names the model it is back on', () => {
    expect(backOnWords('claude-fable-5-2')).toBe('Back on Fable 5.2')
  })

  it('says a fall after a return stays on Opus for the night, with no count of the night\'s resumes', () => {
    expect(fallWords('Resumed on Opus 5.6 after Fable ran out, 1 of 3 in 12 hours', { again: false })).toBe('Resumed on Opus 5.6 after Fable ran out, 1 of 3 in 12 hours')
    expect(fallWords('Resumed on Opus 5.6 after Fable ran out, 2 of 3 in 12 hours', { again: true })).toBe(FELL_AGAIN_WORDS)
    expect(FELL_AGAIN_WORDS).toBe('Resumed on Opus 5.6 after Fable ran out again; it stays on Opus for at least 12 hours')
  })
})
