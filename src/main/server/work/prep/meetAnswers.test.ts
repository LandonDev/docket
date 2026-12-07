import { describe, expect, it } from 'vitest'
import type { ToolCtx } from '../modules'
import { meetAnswersFor } from './tools'

/* Which of prep's thread tools may read a booking's answers: meet's withhold (meet/withhold.ts), by the thread. */

const ctx = (routine: boolean | null) =>
  ({ sessionId: 't1', scopeOf: () => (routine === null ? null : { routineRunId: routine ? 'run1' : null }) }) as unknown as ToolCtx

describe("prep's thread tools and a booking's answers", () => {
  it("withhold them from a routine's thread in Purdue, and from one whose line cannot be told", () => {
    expect(meetAnswersFor(ctx(true), 'purdue')).toBe('withheld')
    expect(meetAnswersFor(ctx(null), 'purdue')).toBe('withheld')
  })
  it('read them for his own thread, and in a job outside the withhold', () => {
    expect(meetAnswersFor(ctx(false), 'purdue')).toBe('read')
    expect(meetAnswersFor(ctx(true), 'cosmic')).toBe('read')
  })
})
