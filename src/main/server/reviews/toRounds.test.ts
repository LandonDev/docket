import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { Review } from '@shared/contract-reviews'
import type { SessionMeta } from '@shared/events'
import { COUNCIL } from '@shared/reviewRecipe'
import { roundsFor } from '../eta/rounds'
import { listReviews, type ReviewsDeps } from './list'
import { keptRound, keptRounds, recordKept } from './toRounds'

const seat = (seatNo: number, model: string, state: 'scored' | 'skipped' | 'failed', score: number | null) => ({
  round: 1, seat: seatNo, provider: 'claude' as const, model, effort: 'high' as const, context1m: false, label: 'x', state,
  why: state === 'skipped' ? ('limited' as const) : null, until: null, fence: 'fenced' as const, reviewerId: null, score, passAt: 9,
  said: null, checked: [], unchecked: [], beganAt: 1_000, endedAt: 2_000, tokensIn: null, tokensOut: null
})
const review = (over: Partial<Review> = {}): Review => ({
  id: 'rv1', sessionId: 's1', masterId: 'm1', projectId: null, workspaceId: 'w', linkId: null,
  subject: { kind: 'branch', repo: '/r', branch: 'b', target: 'master', base: 'x', head: 'y', patchId: null },
  askedBy: 'master', askerId: 'm1', recipeId: 'council', recipe: COUNCIL, skips: [], workKind: 'screens',
  builder: { provider: 'claude', model: 'claude-fable-5-2', effort: 'high' }, state: 'fixing', until: null, note: null,
  createdAt: 1_000, endedAt: null, imported: false,
  rounds: [
    { n: 1, head: 'y', beganAt: 1_000, readEndedAt: 5_000, fixedAt: 9_000, verdict: 'not-yet', given: { diffBytes: 1, cut: false, pictures: [], files: [] },
      seats: [seat(0, 'claude-opus-5-5', 'scored', 7), seat(1, 'gpt-6.3-astra', 'scored', 9), seat(2, 'gemini-4-neon', 'skipped', null)] },
    { n: 2, head: 'z', beganAt: 10_000, readEndedAt: null, fixedAt: null, verdict: 'none-ran', given: { diffBytes: 1, cut: false, pictures: [], files: [] }, seats: [] }
  ],
  findings: [{ id: 'M1', kind: 'must', title: 't', body: 'b', fix: null, file: null, line: null, category: null, round: 1, by: [0], state: 'open', claim: null, closedRound: null, closedBy: null, why: null }],
  ...over
} as Review)

describe('a kept review feeds the forecast', () => {
  it('maps a round exactly: who asked, its times, the scores heard, the verdict, and leaves skipped seats out', () => {
    expect(keptRound(review(), review().rounds[0])).toEqual({
      review_id: 'rv1', by: 'master', how: 'council', began_at: 1_000, ended_at: 5_000, fixed_at: 9_000, review_ms: 4_000, fix_ms: 4_000,
      scores: [{ seat: 'opus', model: 'claude-opus-5-5', score: 7, pass: 9 }, { seat: 'gpt', model: 'gpt-6.3-astra', score: 9, pass: 9 }],
      low: 7, gap: 2, passed: 0, findings: 1, cap: null
    })
    // A round no seat ran is no review.
    expect(keptRounds(review()).map((r) => r.began_at)).toEqual([1_000])
  })

  it('writes the round once, tagged with its review, and moves it as the review moves', () => {
    const db = new DatabaseSync(':memory:')
    const rounds = roundsFor(db)
    const heard: number[] = []
    rounds.onRound((row) => heard.push(row.began_at))
    const meta = { id: 's1', masterId: 'm1', createdAt: 500, type: 'implementation', provider: 'claude', model: 'claude-fable-5-2' } as SessionMeta
    const first = keptRound(review(), { ...review().rounds[0], readEndedAt: null, fixedAt: null, verdict: null })
    rounds.kept(meta, first)
    rounds.kept(meta, keptRound(review(), review().rounds[0]))
    const rows = db.prepare('SELECT session_id, run_started, "by", how, ended_at, fixed_at, low, passed, review_id, master_id FROM eta_rounds').all()
    expect(rows).toEqual([{ session_id: 's1', run_started: 500, by: 'master', how: 'council', ended_at: 5_000, fixed_at: 9_000, low: 7, passed: 0, review_id: 'rv1', master_id: 'm1' }])
    expect(heard).toEqual([1_000, 1_000])
  })

  it('closes a round that ended with no reviewer, written while it read, rather than leave it open for good', () => {
    const db = new DatabaseSync(':memory:')
    const rounds = roundsFor(db)
    const meta = { id: 's1', masterId: 'm1', createdAt: 500, type: 'implementation', provider: 'claude', model: 'claude-fable-5-2' } as SessionMeta
    const reading = review({ rounds: [{ ...review().rounds[1], verdict: null, readEndedAt: null, seats: [seat(0, 'claude-opus-5-5', 'scored', null)] }] })
    recordKept(rounds, meta, reading)
    expect(db.prepare('SELECT ended_at FROM eta_rounds').all()).toEqual([{ ended_at: null }])
    // The round ends with no seat run: its row closes at the round's end, and nothing new is written.
    recordKept(rounds, meta, review({ rounds: [{ ...review().rounds[1], readEndedAt: 12_000 }] }))
    expect(db.prepare('SELECT ended_at, review_ms, passed FROM eta_rounds').all()).toEqual([{ ended_at: 12_000, review_ms: 2_000, passed: null }])
    // One that never read writes nothing at all.
    recordKept(rounds, meta, review({ id: 'rv2', rounds: [{ ...review().rounds[1], beganAt: 20_000, readEndedAt: 20_000 }] }))
    expect(db.prepare('SELECT count(*) AS n FROM eta_rounds').get()).toEqual({ n: 1 })
  })

  it('never reads an engine round back as a review done by hand', () => {
    const db = new DatabaseSync(':memory:')
    const rounds = roundsFor(db)
    const meta = { id: 's1', masterId: 'm1', workspaceId: 'w', createdAt: 500, type: 'implementation', provider: 'claude', model: 'claude-fable-5-2', status: 'idle', title: 'One' } as SessionMeta
    recordKept(rounds, meta, review())
    const deps: ReviewsDeps = { db, now: () => 20_000, meta: () => meta, threads: () => [meta], notes: () => null }
    expect(listReviews(deps, { scope: 'workspace', id: 'w', archived: true }).reviews).toEqual([])
    expect(listReviews(deps, { scope: 'host' }).reviews).toEqual([])
  })
})
