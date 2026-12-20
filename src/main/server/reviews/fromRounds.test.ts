import { describe, expect, it } from 'vitest'
import type { RoundRow } from '../eta/rounds'
import { counted, fromRounds, seatsOf } from './fromRounds'

let next = 1
const opus = (score: number | null) => ({ seat: 'opus', model: 'claude-opus-5-5', score, pass: 9 })
const row = (over: Partial<RoundRow>): RoundRow => ({
  id: next++, session_id: 's', run_started: 100, by: 'own', how: 'council', began_at: 1_000, ended_at: 2_000, fixed_at: null,
  review_ms: 1_000, fix_ms: null, scores: [], low: null, gap: null, passed: null, findings: null, cap: 10, opus: 9, sol: 0,
  master_id: 'm', type: 'implementation', family: 'fable', tier: null, harness: 'claude', backfilled: 0, ...over
})
const idle = { working: false, saysInReview: false }
const busy = { working: true, saysInReview: false }

describe('counted', () => {
  it('takes a master read, a council, a score, a verdict or a status round, and leaves orders and bare helpers', () => {
    expect(counted(row({ by: 'master', how: 'reviewer' }))).toBe(true)
    expect(counted(row({ by: 'master', how: 'order' }))).toBe(false)
    expect(counted(row({ how: 'council', scores: [opus(null)] }))).toBe(true)
    expect(counted(row({ how: 'reviewer', scores: [opus(null)] }))).toBe(false)
    expect(counted(row({ how: 'reviewer', scores: [opus(8)], low: 8 }))).toBe(true)
    expect(counted(row({ how: 'reviewer', scores: [] }))).toBe(true)
    // An unscored helper round counts while the thread's status says it is in review and the round is open.
    expect(counted(row({ how: 'reviewer', scores: [opus(null)], ended_at: null }), true)).toBe(true)
  })
})

describe('seatsOf', () => {
  it('reads each seat, and gives a nameless score to a round\'s one named reviewer', () => {
    expect(seatsOf(row({ scores: [opus(8), opus(null)] }), true)).toEqual([
      { label: 'Opus', model: 'claude-opus-5-5', passAt: 9, score: 8, state: 'scored' },
      { label: 'Opus', model: 'claude-opus-5-5', passAt: 9, state: 'reading', beganAt: 1_000 }
    ])
    expect(seatsOf(row({ scores: [opus(null)] }), false)[0].state).toBe('unheard')
    expect(seatsOf(row({ scores: [opus(null), { seat: null, model: null, score: 7, pass: null }] }), false)).toEqual([{ label: 'Opus', model: 'claude-opus-5-5', passAt: 9, score: 7, state: 'scored' }])
    expect(seatsOf(row({ scores: [{ seat: null, model: null, score: 9, pass: null }] }), false)).toEqual([{ label: null, score: 9, state: 'scored' }])
  })
})

describe('fromRounds', () => {
  it('is none with no round that counts', () => {
    expect(fromRounds('s', [], idle)).toBeNull()
    expect(fromRounds('s', [row({ how: 'order', by: 'master' })], idle)).toBeNull()
  })

  it('reads an own council while it reads, numbering its rounds', () => {
    const review = fromRounds('s', [row({ fixed_at: 2_500, passed: 0, scores: [opus(6)], low: 6 }), row({ began_at: 3_000, ended_at: null, scores: [opus(8), opus(null)], low: 8 })], busy)!
    expect(review).toMatchObject({ id: 'rounds:s:100', source: 'rounds', state: 'reading', round: 2, by: 'thread', recipe: 'council', cap: 10 })
    expect(review.seats.map((s) => s.state)).toEqual(['scored', 'reading'])
    expect(review.rounds.map((r) => [r.n, r.verdict])).toEqual([[1, 'not-yet'], [2, null]])
  })

  it('says a round left open by a thread at rest is over, with no verdict heard', () => {
    const review = fromRounds('s', [row({ ended_at: null, scores: [opus(null)] })], idle)!
    expect(review.state).toBe('ended')
    expect(review.seats[0].state).toBe('unheard')
    expect(review.verdict).toBeNull()
  })

  it('says fixing after a not-yet while the thread works, with the findings heard', () => {
    const review = fromRounds('s', [row({ by: 'master', how: 'reviewer', passed: 0, findings: 3, scores: [opus(6)], low: 6 })], busy)!
    expect(review).toMatchObject({ state: 'fixing', round: 1, by: 'master', verdict: 'not-yet', findings: 3 })
  })

  it('says a pass, from the round that passed', () => {
    expect(fromRounds('s', [row({ passed: 1, scores: [opus(9)], low: 9 })], idle)).toMatchObject({ state: 'passed', round: 1 })
  })

  it('waits for the master after fixes, or reads again while its readers are out', () => {
    const fixed = [row({ by: 'master', how: 'reviewer', passed: 0, fixed_at: 3_000, scores: [opus(6)], low: 6 })]
    expect(fromRounds('s', fixed, { ...idle, stage: { now: 'review', by: 'master', between: true } })).toMatchObject({ state: 'waiting', waitsOn: 'master', round: 2, seats: [], verdict: null })
    expect(fromRounds('s', fixed, { ...idle, masterReading: true })).toMatchObject({ state: 'reading', round: 2, by: 'master', seats: [] })
    expect(fromRounds('s', fixed, idle)).toMatchObject({ state: 'ended', round: 1 })
  })

  it('reads the newest run alone, and skips orders in the count', () => {
    const review = fromRounds('s', [
      row({ run_started: 50, began_at: 500, passed: 1 }),
      row({ run_started: 100, by: 'master', how: 'order', began_at: 900 }),
      row({ run_started: 100, by: 'master', how: 'reviewer', began_at: 1_000, ended_at: null })
    ], idle)!
    expect(review.rounds).toHaveLength(1)
    expect(review).toMatchObject({ state: 'reading', round: 1, by: 'master' })
  })

  it('takes the run of the newest round even when an older run has a round between', () => {
    const review = fromRounds('s', [
      row({ run_started: 200, began_at: 1_000, passed: 0 }),
      row({ run_started: 100, by: 'master', how: 'reviewer', began_at: 2_000, passed: 0 }),
      row({ run_started: 200, began_at: 3_000, ended_at: null })
    ], idle)!
    expect(review.id).toBe('rounds:s:200')
    expect(review).toMatchObject({ state: 'ended', round: 2 })
  })
})
