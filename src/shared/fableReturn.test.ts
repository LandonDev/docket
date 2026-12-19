import { describe, expect, it } from 'vitest'
import { backOnWords, decideReturn, fallWords, nextFall, returnDueAt, type FableFall } from './fableReturn'
import { RESUME_NIGHT_MS } from './limitResume'

const fall = (over: Partial<FableFall> = {}): FableFall => ({ model: 'claude-fable-5-2', fellAt: 1_000, resetsAt: 50_000, again: false, returnedAt: null, ...over })
const at = (over: Partial<Parameters<typeof decideReturn>[0]> = {}): Parameters<typeof decideReturn>[0] => ({
  fall: fall(),
  on: true,
  provider: 'claude',
  model: 'claude-opus-5-5',
  room: true,
  ...over
})

describe('decideReturn', () => {
  it('sends a fallen thread back once Fable has room', () => {
    expect(decideReturn(at(), 2_000)).toBe(true)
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

  it('goes back once per reset: a second fall waits for the reset, a night with none known', () => {
    const again = fall({ again: true })
    expect(decideReturn(at({ fall: again }), 49_999)).toBe(false)
    expect(decideReturn(at({ fall: again }), 50_000)).toBe(true)
    expect(returnDueAt({ fellAt: 1_000, resetsAt: null, again: true })).toBe(1_000 + RESUME_NIGHT_MS)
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

  it('says a second fall stays on Opus until the reset', () => {
    expect(fallWords('Resumed on Opus 5.5 after Fable ran out', { again: false })).toBe('Resumed on Opus 5.5 after Fable ran out')
    expect(fallWords('Resumed on Opus 5.5 after Fable ran out', { again: true })).toBe('Resumed on Opus 5.5 after Fable ran out; it stays on Opus until Fable resets')
  })
})
