import { describe, expect, it } from 'vitest'
import { marksOfEnviron, noteWarmAdopted, threadOfMark } from './marks'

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

describe("the book's marks of an environment", () => {
  const env = (pairs: Record<string, string>): string => `${Object.entries(pairs).map(([k, v]) => `${k}=${v}`).join('\0')}\0`

  it("takes the guard's thread mark first, else the book's own owner mark, warm or not", () => {
    expect(marksOfEnviron(env({ TEMP_CODE_THREAD: 't1', TEMP_CODE_CALL: 'c1', TEMP_CODE_OWNER: 't2' }))).toEqual({ threadId: 't1', callId: 'c1' })
    expect(marksOfEnviron(env({ PATH: '/usr/bin', TEMP_CODE_OWNER: 'cursor-thread' }))).toEqual({ threadId: 'cursor-thread', callId: null })
    noteWarmAdopted('wfeedface0001', 's_claude')
    expect(marksOfEnviron(env({ TEMP_CODE_OWNER: 'warm:wfeedface0001' }))).toEqual({ threadId: 's_claude', callId: null })
    expect(marksOfEnviron(env({ TEMP_CODE_OWNER: 'warm:wunadopted' }))).toEqual({ threadId: null, callId: null })
    expect(marksOfEnviron(null)).toEqual({ threadId: null, callId: null })
  })
})
