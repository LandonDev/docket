import { describe, expect, it } from 'vitest'
import type { ReviewSummary } from './contract-reviews'
import type { ReviewSeatView as ReviewSeat } from './contract-reviewView'
import { reviewLine, reviewStands, roundKind, seatLabel, seatNames, seatSpoken, seatsWords, seatUnder, verdictWords } from './reviewWords'

const seat = (label: string | null, state: ReviewSeat['state'], score?: number, extra: Partial<ReviewSeat> = {}): ReviewSeat => ({ label, state, ...(score !== undefined ? { score } : {}), ...extra })
const summary = (over: Partial<ReviewSummary>): ReviewSummary => ({
  id: 'r', sessionId: 's', source: 'rounds', recipe: 'council', by: 'thread', state: 'reading', round: 2, seats: [], verdict: null, findings: null, since: 0, ...over
})

describe('seatLabel', () => {
  it('names a reviewer in a word from its model, else its family', () => {
    expect(seatLabel('claude-opus-5-5')).toBe('Opus')
    expect(seatLabel('gpt-6.3-astra')).toBe('Astra')
    expect(seatLabel('muse-wonder-full-1.0')).toBe('Muse')
    expect(seatLabel('gemini-4-neon')).toBe('Gemini')
    expect(seatLabel(null, 'fable')).toBe('Fable')
    expect(seatLabel(null, 'gpt')).toBe('GPT')
    expect(seatLabel(null, null)).toBeNull()
  })
})

describe('seatsWords', () => {
  it('says each seat, a count for alike ones, and one name for one reviewer\'s several scores', () => {
    expect(seatsWords([seat('Opus', 'scored', 8), seat('Astra', 'reading'), seat('Gemini', 'skipped', undefined, { why: 'limited' })])).toBe('Opus 8, Astra reading, Gemini skipped, limited')
    expect(seatsWords([seat('Opus', 'reading'), seat('Opus', 'reading')])).toBe('2 Opus reading')
    expect(seatsWords([seat('Opus', 'scored', 9), seat('Opus', 'scored', 8)])).toBe('Opus 9 and 8')
    expect(seatsWords([seat('Opus', 'unheard'), seat(null, 'scored', 7)])).toBe('Opus no score heard, score 7')
  })
})

describe('reviewLine', () => {
  it('says a round read with its seats, and short in a narrow place', () => {
    const review = summary({ seats: [seat('Opus', 'scored', 8), seat('Astra', 'reading')] })
    expect(reviewLine(review)).toBe('In review, round 2: Opus 8, Astra reading')
    expect(reviewLine(review, { short: true })).toBe('Review 2: Opus 8, Astra reading')
  })

  it('says a master read with no reviewer known as its master\'s', () => {
    expect(reviewLine(summary({ by: 'master', round: 1 }))).toBe('In review, round 1 by its master')
  })

  it('says what a round sent back and the fixing, never a score not heard', () => {
    expect(reviewLine(summary({ state: 'fixing', round: 1, verdict: 'not-yet', seats: [seat('Opus', 'scored', 6)], findings: 3 }))).toBe('In review, round 1 said not yet at Opus 6: fixing 3 findings')
    expect(reviewLine(summary({ state: 'fixing', round: 1, seats: [seat('Opus', 'unheard')] }))).toBe('In review, round 1, no score heard: fixing')
  })

  it('says a wait for the master or a limit', () => {
    expect(reviewLine(summary({ state: 'waiting', waitsOn: 'master' }))).toBe("Waiting for its master's review, round 2")
    expect(reviewLine(summary({ state: 'waiting', waitsOn: 'limit', until: 1 }), { clock: () => '6:10 PM' })).toBe('In review, round 2 waits on a limit until 6:10 PM')
  })

  it('says a pass, a stop and an end with the scores heard', () => {
    expect(reviewLine(summary({ state: 'passed', seats: [seat('Opus', 'scored', 9)] }))).toBe('Passed review in 2 rounds: Opus 9')
    expect(reviewLine(summary({ state: 'passed', round: 1 }))).toBe('Passed review in 1 round')
    expect(reviewLine(summary({ state: 'stopped', round: 10, seats: [seat('Opus', 'scored', 8)] }))).toBe('Review stopped after 10 rounds at Opus 8')
    expect(reviewLine(summary({ state: 'ended', round: 3 }))).toBe('Review ended after 3 rounds, no pass heard')
  })
})

describe('reviewStands', () => {
  it('says where a review stands under a name whose columns hold the seats', () => {
    expect(reviewStands(summary({}))).toBe('Round 2, reading')
    expect(reviewStands(summary({ state: 'fixing', round: 1, verdict: 'not-yet', findings: 1 }))).toBe('Round 1 said not yet, fixing 1 finding')
    expect(reviewStands(summary({ state: 'waiting', waitsOn: 'master' }))).toBe('Round 2, waiting for its master')
  })
})

describe('round words', () => {
  it('names the kind and who asked, and a verdict, with none heard said so', () => {
    expect(roundKind({ recipe: 'council', by: 'master' })).toBe('Council by its master')
    expect(roundKind({ recipe: 'council', by: 'thread' })).toBe('Its own council')
    expect(roundKind({ recipe: 'reviewer', by: 'thread' })).toBe('Read by its own reviewer')
    expect(roundKind({ recipe: 'reviewer', by: 'master' })).toBe('Its master read it')
    expect(roundKind({ recipe: 'merge', by: 'merge' })).toBe('Review before merge')
    expect(verdictWords(null, false)).toBe('Reading')
    expect(verdictWords(null, true)).toBe('No verdict heard')
    expect(verdictWords('not-yet', true)).toBe('Not yet')
  })

  it('says how long a reading seat has read, where its start is known', () => {
    const reading = seat('Opus', 'reading', undefined, { beganAt: 0 })
    expect(reviewLine(summary({ seats: [reading] }), { now: 12 * 60_000 })).toBe('In review, round 2: Opus reading 12 min')
    expect(seatUnder(reading, undefined, 12 * 60_000)).toBe('Reading 12 min')
    expect(reviewLine(summary({ seats: [reading] }))).toBe('In review, round 2: Opus reading')
  })

  it('numbers a name only where it repeats, and says each seat in one phrase', () => {
    expect(seatNames([seat('Opus', 'scored', 9), seat('Opus', 'unheard'), seat('Astra', 'reading'), seat(null, 'scored', 7)])).toEqual(['Opus 1', 'Opus 2', 'Astra', 'Reviewer'])
    expect(seatUnder(seat('Gemini', 'skipped', undefined, { why: 'limited', until: 1 }), () => '6:10 PM')).toBe('Limited until 6:10 PM')
    expect(seatSpoken(seat('Opus', 'scored', 9, { passAt: 9 }), 'Opus')).toBe('Opus, 9, needs 9')
    expect(seatSpoken(seat('Opus', 'unheard'), 'Opus 2')).toBe('Opus 2, no score heard')
    expect(seatSpoken(seat('Astra', 'reading', undefined, { passAt: 8 }), 'Astra')).toBe('Astra, reading, needs 8')
  })
})
