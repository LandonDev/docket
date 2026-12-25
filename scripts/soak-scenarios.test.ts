import { afterEach, describe, expect, it, vi } from 'vitest'
import { playScenarios } from './lib/soakScenarios'

afterEach(() => vi.useRealTimers())

describe('the no-jerk scenarios timeline', () => {
  it("appends each step's events at its time, in order", () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const steps = [
      { at: 0, label: 'a', events: [{ type: 'turn-complete' as const }] },
      { at: 100, label: 'b', events: [{ type: 'status' as const, status: 'idle' as const }] },
      { at: 200, label: 'c', events: [], resume: true as const },
    ]
    playScenarios((e) => seen.push(e.type), (s) => seen.push(s.label), steps, () => seen.push('resume'))
    vi.advanceTimersByTime(50)
    expect(seen).toEqual(['a', 'turn-complete'])
    vi.advanceTimersByTime(60)
    expect(seen).toEqual(['a', 'turn-complete', 'b', 'status'])
    vi.advanceTimersByTime(100)
    expect(seen).toEqual(['a', 'turn-complete', 'b', 'status', 'c', 'resume'])
  })

})
