import { describe, expect, it } from 'vitest'
import { noteWarmAdopted, threadOfMark } from './marks'

describe('the thread a mark names', () => {
  it('is the mark itself, or for a warm harness the thread that adopted it', () => {
    expect(threadOfMark('s_abc')).toBe('s_abc')
    expect(threadOfMark('warm:w0123456789ab')).toBeNull()
    noteWarmAdopted('w0123456789ab', 's_adopter')
    expect(threadOfMark('warm:w0123456789ab')).toBe('s_adopter')
    expect(threadOfMark(null)).toBeNull()
    expect(threadOfMark('')).toBeNull()
  })
})
