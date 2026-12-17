import { describe, expect, it } from 'vitest'
import { quietOf } from './screenQuiet'

describe('quietOf', () => {
  it('counts a span with no frame as quiet throughout', () => {
    expect(quietOf([], 1_000, 11_000)).toEqual({ frames: 0, quietSeconds: 10, seconds: 10, bursts: [] })
  })

  it('cuts frames into bursts by the gap and counts the seconds they touch', () => {
    // 30 frames 8 ms apart from 3.5 s in, then one more at 9.2 s; one before the span and one after it
    const burst = Array.from({ length: 30 }, (_, i) => 4_500 + i * 8)
    const q = quietOf([500, ...burst, 10_200, 11_000], 1_000, 11_000)
    expect(q.frames).toBe(31)
    expect(q.bursts).toEqual([
      { atMs: 3_500, frames: 30, ms: 232 },
      { atMs: 9_200, frames: 1, ms: 0 }
    ])
    expect(q.quietSeconds).toBe(8)
  })

  it('keeps frames further apart than the gap in bursts of their own', () => {
    expect(quietOf([1_000, 1_150, 1_200], 1_000, 3_000).bursts).toEqual([
      { atMs: 0, frames: 1, ms: 0 },
      { atMs: 150, frames: 2, ms: 50 }
    ])
  })
})
