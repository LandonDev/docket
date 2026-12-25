import { describe, expect, it } from 'vitest'
import { isStopEcho, steersToAnswer, STOP_ECHO_MS, STOP_REPEAT_MS, type HeldSteer } from './stopSteer'

describe('isStopEcho: one Stop is one Stop', () => {
  it('a stop stuck past the repeat window may be pressed again', () => {
    expect(isStopEcho(1_000 + STOP_REPEAT_MS, { stopping: true, pressedAt: 1_000 })).toBe(false)
  })
  it('a press just after the stopped turn settled is aimed at that turn', () => {
    expect(isStopEcho(5_000 + STOP_ECHO_MS - 1, { stopping: false, pressedAt: 1_000, settledAt: 5_000 })).toBe(true)
    expect(isStopEcho(5_000 + STOP_ECHO_MS, { stopping: false, pressedAt: 1_000, settledAt: 5_000 })).toBe(false)
  })
})

describe('steersToAnswer: answered once', () => {
  const sent: HeldSteer = { id: 'a', state: 'sent', text: 'Status?' }
  it('a steer the harness kept runs there, never twice', () => {
    expect(steersToAnswer([sent], [])).toEqual([])
  })
})
