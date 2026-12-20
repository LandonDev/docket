import { describe, expect, it } from 'vitest'
import type { ReviewHistoryItem as ReviewDetail } from './contract-reviewHistory'
import type { ReviewRoundView as SummaryRound, ReviewSeatView as SummarySeat } from './contract-reviewView'
import { atCap, byBuilder, byKind, byReviewer, inPeriod, kindOf, periodSums, periodWords, roundsWords, scoreFigure, scoreTrail, splitReviews, tookOf } from './reviewHistory'

const MIN = 60_000
const NOW = 100 * 86_400_000
const opus = (score?: number, state: SummarySeat['state'] = score === undefined ? 'unheard' : 'scored'): SummarySeat => ({ label: 'Opus', model: 'claude-opus-5-5', state, ...(score !== undefined ? { score } : {}) })
const astra = (score?: number, state: SummarySeat['state'] = score === undefined ? 'unheard' : 'scored'): SummarySeat => ({ label: 'Astra', model: 'gpt-6.3-astra', state, ...(score !== undefined ? { score } : {}) })
const round = (n: number, beganAt: number, seats: SummarySeat[], over: Partial<SummaryRound> = {}): SummaryRound => ({
  n, by: 'thread', recipe: 'Council', beganAt, readEndedAt: beganAt + 10 * MIN, fixedAt: null, readMs: 10 * MIN, fixMs: null, verdict: null, seats, findings: null, ...over
})
const review = (id: string, rounds: SummaryRound[], over: Partial<ReviewDetail> = {}): ReviewDetail => ({
  id, sessionId: `s-${id}`, source: 'review', recipe: 'Council', state: 'passed', round: rounds.length, seats: rounds[rounds.length - 1]?.seats ?? [],
  since: (rounds[rounds.length - 1]?.beganAt ?? NOW) + 20 * MIN, rounds, ...over
})

describe('reviews over time', () => {
  it('follows each reviewer across a build\'s rounds and says a missing score as no score', () => {
    expect(scoreTrail([round(1, 0, [opus(6), astra()]), round(2, 1, [opus(8)]), round(3, 2, [opus(9), astra(9)])])).toBe('Opus 6 → 8 → 9, Astra no score → 9')
    expect(scoreTrail([round(1, 0, [opus(undefined, 'reading'), { label: 'Gemini', model: 'gemini-4-neon', state: 'skipped', why: 'limited' }])])).toBe('Opus reading, Gemini limited')
    expect(scoreTrail([round(1, 0, [{ label: null, state: 'scored', score: 7 }])])).toBe('score 7')
    expect(scoreTrail([])).toBe('')
    expect(scoreTrail([6, 7, 8, 8, 9].map((n, i) => round(i + 1, i, [opus(n)])))).toBe('Opus 6 → 7 → … → 9')
  })

  it('splits open reviews from those over, newest first, and times each', () => {
    const open = review('a', [round(1, NOW - 30 * MIN, [opus(undefined, 'reading')])], { state: 'reading', since: NOW - 30 * MIN })
    const old = review('b', [round(1, NOW - 200 * MIN, [opus(9)])], { since: NOW - 150 * MIN })
    const newer = review('c', [round(1, NOW - 100 * MIN, [opus(9)])], { since: NOW - 60 * MIN })
    expect(splitReviews([old, open, newer])).toEqual({ open: [open], over: [newer, old] })
    // Ended by the engine at its cap, not yet passed, it waits on him and stands with the open ones. A Stop press, an
    // end with no reviewer, and an end before the cap are over.
    const capped = review('d', [round(1, NOW - 10 * MIN, [opus(8)])], { state: 'ended', verdict: 'not-yet', cap: 1, since: NOW - 10 * MIN })
    const halted = review('e', [round(1, NOW - 10 * MIN, [opus(8)])], { state: 'stopped', verdict: 'not-yet', cap: 1, since: NOW - 9 * MIN })
    const noneRan = review('f', [round(1, NOW - 10 * MIN, [])], { state: 'ended', verdict: 'none-ran', cap: 1, since: NOW - 8 * MIN })
    const early = review('g', [round(1, NOW - 10 * MIN, [opus(8)])], { state: 'ended', verdict: 'not-yet', cap: 3, since: NOW - 7 * MIN })
    expect(splitReviews([capped, halted, noneRan, early])).toEqual({ open: [capped], over: [early, noneRan, halted] })
    expect([capped, halted, noneRan, early].map(atCap)).toEqual([true, false, false, false])
    expect(tookOf(open, NOW)).toBe(30 * MIN)
    expect(tookOf(old, NOW)).toBe(50 * MIN)
  })

  it('names a recorded review by what read it', () => {
    expect(kindOf({ source: 'rounds', recipe: 'reviewer', by: 'master' })).toBe("Master's read")
    expect(kindOf({ source: 'rounds', recipe: 'sol-loop', by: 'thread' })).toBe('Sol loop')
    expect(kindOf({ source: 'rounds', recipe: 'merge', by: 'merge' })).toBe('Review before merge')
    expect(kindOf({ source: 'review', recipe: 'Screens', by: 'thread' })).toBe('Screens')
  })

  it('sums a period, leaving unheard scores out of every average', () => {
    const passedFirst = review('a', [round(1, NOW - 90 * MIN, [opus(9), astra()])], { since: NOW - 60 * MIN })
    const twoRounds = review('b', [round(1, NOW - 300 * MIN, [opus(6), astra(7)]), round(2, NOW - 200 * MIN, [opus(9), astra(9)])], { since: NOW - 180 * MIN })
    const stopped = review('c', [round(1, NOW - 50 * MIN, [opus(5)])], { state: 'ended', verdict: 'not-yet', since: NOW - 20 * MIN, cap: 1 })
    const open = review('d', [round(1, NOW - 5 * MIN, [opus(undefined, 'reading')])], { state: 'reading', since: NOW - 5 * MIN })
    const all = [passedFirst, twoRounds, stopped, open]
    expect(periodSums(all, NOW)).toEqual({ reviews: 4, rounds: 4 / 3, tookMs: (30 + 120 + 30) * MIN / 3, passedFirst: 1, atCap: 1 })
    expect(byKind(all, NOW)).toEqual([{ kind: 'Council', reviews: 4, firstScore: (9 + 6 + 7 + 5) / 4, roundsToPass: 1.5, tookMs: 30 * MIN }])
    const reviewers = byReviewer(all, NOW - 14 * 86_400_000, NOW)
    expect(reviewers.map((r) => [r.label, r.reviews, r.firstScore, r.lastScore, r.skipped])).toEqual([
      ['Opus', 4, (9 + 6 + 5) / 3, (9 + 9 + 5) / 3, 0],
      ['Astra', 2, 7, 9, 0]
    ])
    // Each review counts once a week, by its last score: the two-round review's 6 is not in the trend.
    expect(reviewers[0].weeks).toEqual([null, (9 + 9 + 5) / 3])
    expect(reviewers[1].readMs).toBe(10 * MIN)
  })

  it('groups by the model that built, and skips a build the record does not name', () => {
    const a = review('a', [round(1, 0, [opus(8)])], { builder: { provider: 'claude', model: 'claude-fable-5-2' } })
    const b = review('b', [round(1, 0, [opus(6)]), round(2, 1, [opus(9)])], { builder: { provider: 'claude', model: 'claude-fable-5-2' } })
    expect(byBuilder([a, b, review('c', [])])).toEqual([{ model: 'claude-fable-5-2', provider: 'claude', reviews: 2, firstScore: 7, roundsToPass: 1.5 }])
  })

  it('counts a review in a period when it began there or is still open', () => {
    const from = NOW - 30 * 86_400_000
    const before = review('a', [round(1, from - 1, [opus(9)])])
    const stillOpen = review('b', [round(1, from - 1, [opus(9)])], { state: 'fixing' })
    expect(inPeriod([before, stillOpen], from)).toEqual([stillOpen])
    expect(scoreFigure(null)).toBe('no score')
    expect(scoreFigure(8.666)).toBe('8.7')
  })
})

describe('the page in words', () => {
  const minutes = (n: number) => `${n} min`
  it('says the period in one sentence, leaving out what is nothing', () => {
    expect(periodWords({ reviews: 49, rounds: 2, tookMs: 46 * MIN, passedFirst: 14, atCap: 1 }, minutes)).toBe('49 reviews, 2 rounds and 46 min each on average, 14 passed in round one, 1 ended at the cap')
    expect(periodWords({ reviews: 1, rounds: 1, tookMs: 5 * MIN, passedFirst: 0, atCap: 0 }, minutes)).toBe('1 review, 1 round and 5 min each on average')
    expect(periodWords({ reviews: 2, rounds: 1.5, tookMs: null, passedFirst: 0, atCap: 0 }, minutes)).toBe('2 reviews')
    expect(periodWords({ reviews: 0, rounds: null, tookMs: null, passedFirst: 0, atCap: 0 }, minutes)).toBe('No reviews')
  })

  it('says an open review\'s round against the usual count, and a review over by its rounds', () => {
    expect(roundsWords({ state: 'reading', round: 2 }, 2.6)).toBe('Round 2 of about 3')
    expect(roundsWords({ state: 'fixing', round: 4 }, 2)).toBe('Round 4, usually 2')
    expect(roundsWords({ state: 'reading', round: 1 }, null)).toBe('Round 1')
    expect(roundsWords({ state: 'passed', round: 1 }, 3)).toBe('1 round')
    expect(roundsWords({ state: 'ended', round: 3 })).toBe('3 rounds')
  })
})
