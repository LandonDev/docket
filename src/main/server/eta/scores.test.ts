import { describe, expect, it } from 'vitest'
import { passMark } from '@shared/standingRules'
import { capIn, isReviewer, reviewFacts, scoresIn } from './scores'

describe('the review skills', () => {
  it('reads the sol-loop fields independently and counts findings', () => {
    expect(reviewFacts('VERDICT: CHANGES\nSCORE: 8\nS1 [blocker] x\nS2 [nit] y')).toMatchObject({
      passed: 0, scores: [{ seat: null, score: 8 }], findings: 2
    })
    expect(scoresIn('My score is 9. The pass score is 10.')).toEqual([{ seat: null, score: 9 }])
    expect(reviewFacts('VERDICT: APPROVE')).toMatchObject({ passed: 1, scores: [] })
  })
  it('keeps only the current council column and nearby model names', () => {
    expect(scoresIn('| Claude Opus 5.5 | 7/10 | 9/10 |\n| GPT-6.3 Astra | 8/10 | no score |\n**Sol** at 7.5 out of 10')).toEqual([
      { seat: 'opus', score: 9 }, { seat: 'gpt', score: 7.5 }
    ])
    expect(scoresIn('Opus ' + 'x'.repeat(40) + ' at 8 and 9 of 10')).toEqual([{ seat: null, score: 8 }, { seat: null, score: 9 }])
    expect(scoresIn('0/10, 10 of 10.')).toHaveLength(2)
  })
  it('leaves a missing or invalid score absent', () => {
    expect(scoresIn('8/10' + ' '.repeat(4000) + '3/10 files, round 2 of 5, 12/10/26, 2026/03/10, -2/10, 10.5/10, 11/10, SCORE: 99, 8.3/10')).toEqual([])
  })
  it('reads both cap forms, and maps Claude seats to the Opus mark', () => {
    expect(capIn('Stop after 2 rounds')).toBe(2)
    expect(capIn('1 round at most')).toBe(1)
    expect(capIn('round 1 of 2')).toBeNull()
    const rule = { opus: 9, sol: 8, rounds: 2 }
    expect(['opus', 'sonnet', 'fable', 'gpt', 'gemini'].map((seat) => passMark(rule, seat))).toEqual([9, 9, 9, 8, 8])
    expect(passMark(null, 'opus')).toBeNull()
  })
  it('distinguishes shared council delegates from writers', () => {
    expect(isReviewer({ agentType: 'reviewer', ownWorktree: true })).toBe(true)
    expect(isReviewer({ review: true })).toBe(true)
    expect(isReviewer({ asks: true })).toBe(true)
    expect(isReviewer({ inReview: true })).toBe(true)
    expect(isReviewer({ asks: true, ownWorktree: true })).toBe(false)
  })
})
