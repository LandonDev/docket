import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import './lib/testTurns'

// Two tests that never wait, in a row: the worker's timers must run between them (scripts/lib/testTurns.ts).
describe('a turn between tests', () => {
  let ran = 0
  let timer: ReturnType<typeof setInterval>
  beforeAll(() => {
    timer = setInterval(() => ran++, 1)
  })
  afterAll(() => clearInterval(timer))
  const busy = (ms: number): void => {
    const until = Date.now() + ms
    while (Date.now() < until);
  }
  let before = 0
  it('holds the worker for a while', () => {
    busy(20)
    before = ran
  })
  it('finds that the loop turned before it began', () => {
    expect(ran).toBeGreaterThan(before)
  })
})
