import { describe, expect, it } from 'vitest'
import { isStopEcho, steersToAnswer, STOP_ECHO_MS, STOP_REPEAT_MS, type HeldSteer } from './stopSteer'

describe('isStopEcho: one Stop is one Stop', () => {
  it('a press while the stop is still ending repeats it', () => {
    expect(isStopEcho(1_000 + STOP_REPEAT_MS - 1, { stopping: true, pressedAt: 1_000 })).toBe(true)
  })
  it('a stop stuck past the repeat window may be pressed again', () => {
    expect(isStopEcho(1_000 + STOP_REPEAT_MS, { stopping: true, pressedAt: 1_000 })).toBe(false)
  })
  it('a press just after the stopped turn settled is aimed at that turn', () => {
    expect(isStopEcho(5_000 + STOP_ECHO_MS - 1, { stopping: false, pressedAt: 1_000, settledAt: 5_000 })).toBe(true)
    expect(isStopEcho(5_000 + STOP_ECHO_MS, { stopping: false, pressedAt: 1_000, settledAt: 5_000 })).toBe(false)
  })
  it('a first press always goes through', () => {
    expect(isStopEcho(9_000, { stopping: false })).toBe(false)
  })
})

describe('steersToAnswer: answered once', () => {
  const sent: HeldSteer = { id: 'a', state: 'sent', text: 'Status?' }
  it('a steer the harness cancelled before reading is answered', () => {
    expect(steersToAnswer([sent], ['a'])).toEqual([sent])
  })
  it('a steer the harness kept runs there, never twice', () => {
    expect(steersToAnswer([sent], [])).toEqual([])
  })
  it('a steer the model read is never sent again', () => {
    expect(steersToAnswer([{ id: 'b', state: 'received', text: 'How about now?', seenAt: 7 }], ['b'])).toEqual([])
  })
})
