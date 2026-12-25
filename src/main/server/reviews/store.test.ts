import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { ReviewSchema, ReviewSummarySchema, summaryOf, type ReviewFinding, type ReviewSeat } from '@shared/contract-reviews'
import { COUNCIL } from '@shared/reviewRecipe'
import { createReviewStore, REVIEW_KEEP_MS, type NewReview } from './store'

export const sampleReview = (over: Partial<NewReview> = {}): NewReview => ({
  id: 'r1',
  sessionId: 's1',
  masterId: 'm1',
  projectId: 'p1',
  workspaceId: 'w1',
  linkId: null,
  subject: { kind: 'branch', repo: '/repo', branch: 'feature', target: 'master', base: 'aaa', head: 'bbb', patchId: null },
  askedBy: 'thread',
  askerId: 's1',
  recipeId: COUNCIL.id,
  recipe: COUNCIL,
  skips: [],
  workKind: 'plumbing',
  builder: { provider: 'claude', model: 'claude-fable-5-2', effort: 'high' },
  state: 'reading',
  until: null,
  note: 'Built the thing.',
  createdAt: 1_000,
  endedAt: null,
  imported: false,
  ...over
})

export const sampleSeat = (over: Partial<ReviewSeat> = {}): ReviewSeat => ({
  round: 1,
  seat: 0,
  provider: 'claude',
  model: 'claude-opus-5-5',
  effort: 'high',
  context1m: false,
  label: 'Opus',
  state: 'queued',
  why: null,
  until: null,
  fence: 'fenced',
  reviewerId: null,
  score: null,
  passAt: 9,
  said: null,
  checked: [],
  unchecked: [],
  beganAt: null,
  endedAt: null,
  tokensIn: null,
  tokensOut: null,
  ...over
})

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  id: 'M1',
  kind: 'must',
  title: 'The count is off by one',
  body: 'The loop stops a row early.',
  fix: 'Use <= in the loop.',
  file: 'src/a.ts',
  line: 12,
  category: 'correctness',
  round: 1,
  by: [0],
  state: 'open',
  claim: null,
  closedRound: null,
  closedBy: null,
  why: null,
  ...over
})

const fresh = () => {
  const db = new DatabaseSync(':memory:')
  return { db, store: createReviewStore(db) }
}

describe('the review store', () => {
  it('keeps a review whole: its subject, recipe, rounds, seats with exact scores, and findings', () => {
    const { store } = fresh()
    store.create(sampleReview())
    store.addRound('r1', { n: 1, head: 'bbb', beganAt: 1_100, readEndedAt: null, fixedAt: null, verdict: null, given: { diffBytes: 1234, cut: false, pictures: [], files: [] } })
    store.putSeat('r1', sampleSeat({ state: 'scored', score: 8.5, said: 'Close.', reviewerId: 'rev-a', checked: ['the loop'], unchecked: ['the phone'], beganAt: 1_100, endedAt: 1_900, tokensIn: 10, tokensOut: 2 }))
    store.putSeat('r1', sampleSeat({ seat: 1, provider: 'codex', model: 'gpt-6.3-astra', label: 'Astra', state: 'skipped', why: 'limited', until: 9_000, passAt: 8 }))
    store.addFindings('r1', [finding(), finding({ id: 'S1', kind: 'should', line: null, file: null, fix: null })])

    const review = store.get('r1')!
    expect(ReviewSchema.safeParse(review).success).toBe(true)
    expect(review.subject).toEqual({ kind: 'branch', repo: '/repo', branch: 'feature', target: 'master', base: 'aaa', head: 'bbb', patchId: null })
    expect(review.recipe).toEqual(COUNCIL)
    expect(review.rounds).toHaveLength(1)
    expect(review.rounds[0].seats.map((s) => [s.label, s.state, s.score, s.why, s.until])).toEqual([
      ['Opus', 'scored', 8.5, null, null],
      ['Astra', 'skipped', null, 'limited', 9_000]
    ])
    expect(review.rounds[0].seats[0].checked).toEqual(['the loop'])
    expect(review.findings.map((f) => [f.id, f.kind, f.file, f.line, f.state, f.by])).toEqual([
      ['M1', 'must', 'src/a.ts', 12, 'open', [0]],
      ['S1', 'should', null, null, 'open', [0]]
    ])
  })

  it('answers a summary the shared schema takes, and one from the recorded rounds with what they cannot know left out', () => {
    expect(ReviewSummarySchema.safeParse({ id: 'x', sessionId: 's', source: 'rounds', recipe: 'Council', state: 'fixing', round: 2, seats: [{ label: null, state: 'unheard' }, { label: 'Opus', state: 'scored', score: 8 }], findings: 3, verdict: null, waitsOn: 'master', since: 1 }).success).toBe(true)
  })

  it('answers a row\'s summary from the rows', () => {
    const { store } = fresh()
    store.create(sampleReview())
    store.addRound('r1', { n: 1, head: 'bbb', beganAt: 1_100, readEndedAt: null, fixedAt: null, verdict: null, given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('r1', sampleSeat({ state: 'scored', score: 8 }))
    store.putSeat('r1', sampleSeat({ seat: 1, label: 'Astra', state: 'reading' }))
    store.addFindings('r1', [finding()])
    expect(summaryOf(store.get('r1')!)).toEqual({
      id: 'r1',
      sessionId: 's1',
      source: 'review',
      recipe: 'Council',
      state: 'reading',
      by: 'thread',
      round: 1,
      seats: [
        { label: 'Opus', model: 'claude-opus-5-5', state: 'scored', score: 8, passAt: 9 },
        { label: 'Astra', model: 'claude-opus-5-5', state: 'reading', passAt: 9 }
      ],
      open: { must: 1, should: 0 },
      since: 1_100
    })
  })

  it('replaces a seat in place and changes a round and a review', () => {
    const { store } = fresh()
    store.create(sampleReview())
    store.addRound('r1', { n: 1, head: 'bbb', beganAt: 1_100, readEndedAt: null, fixedAt: null, verdict: null, given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('r1', sampleSeat({ state: 'reading', reviewerId: 'rev-a' }))
    store.putSeat('r1', sampleSeat({ state: 'scored', score: 9, reviewerId: 'rev-a' }))
    store.setRound('r1', 1, { readEndedAt: 2_000, verdict: 'pass' })
    store.setReview('r1', { state: 'passed', endedAt: 2_000 })
    const review = store.get('r1')!
    expect(review.rounds[0].seats).toHaveLength(1)
    expect(review.rounds[0]).toMatchObject({ verdict: 'pass', readEndedAt: 2_000 })
    expect(review).toMatchObject({ state: 'passed', endedAt: 2_000 })
  })

  it('lists by thread, master, workspace and project, open reviews first', () => {
    const { store } = fresh()
    store.create(sampleReview({ id: 'old', state: 'passed', createdAt: 1, endedAt: 2 }))
    store.create(sampleReview({ id: 'new', state: 'passed', createdAt: 50, endedAt: 60 }))
    store.create(sampleReview({ id: 'open', state: 'fixing', createdAt: 10 }))
    store.create(sampleReview({ id: 'other', sessionId: 's2', masterId: 'm2', workspaceId: 'w2', projectId: 'p2', state: 'waiting', until: 99, createdAt: 20 }))
    expect(store.list({ scope: 'thread', id: 's1' }).map((r) => r.id)).toEqual(['open', 'new', 'old'])
    expect(store.list({ scope: 'master', id: 'm2' }).map((r) => r.id)).toEqual(['other'])
    expect(store.list({ scope: 'workspace', id: 'w1', open: true }).map((r) => r.id)).toEqual(['open'])
    expect(store.list({ scope: 'project', id: 'p2' }).map((r) => r.id)).toEqual(['other'])
    expect(store.list({ scope: 'all' }).map((r) => r.id)).toEqual(['other', 'open', 'new', 'old'])
    expect(store.list({ scope: 'thread' })).toEqual([])
    expect(store.openFor('s1')?.id).toBe('open')
    expect(store.newestFor('s1')?.id).toBe('new')
    expect(store.openAll().map((r) => r.id)).toEqual(['open', 'other'])
  })

  it('lists without findings: the same reviews with none, and their bodies never read', () => {
    const { store } = fresh()
    const seats = (id: string): void => {
      store.addRound(id, { n: 1, head: 'h', beganAt: 1, readEndedAt: null, fixedAt: null, verdict: null, given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
      store.putSeat(id, sampleSeat({ state: 'scored', score: 8 }))
      store.addFindings(id, [finding({ id: 'M1' })])
    }
    store.create(sampleReview({ id: 'one', masterId: 'm1', createdAt: 1 }))
    seats('one')
    store.create(sampleReview({ id: 'two', masterId: 'm1', createdAt: 2 }))
    seats('two')
    store.create(sampleReview({ id: 'alone', masterId: 'm2', createdAt: 3 }))
    seats('alone')
    for (const id of ['m1', 'm2']) {
      const whole = store.list({ scope: 'master', id })
      expect(whole.every((r) => r.findings.length === 1)).toBe(true)
      expect(store.list({ scope: 'master', id }, { findings: false })).toEqual(whole.map((r) => ({ ...r, findings: [] })))
    }
  })

  it('listSummaries matches list().map(summaryOf) byte-for-byte across rounds, seats, states, and open findings', () => {
    const { store } = fresh()
    // Multi-round fixing review with mixed open/closed findings and optional seat fields
    store.create(sampleReview({ id: 'fix', state: 'fixing', createdAt: 100, recipe: { ...COUNCIL, rounds: 4 } }))
    store.addRound('fix', { n: 1, head: 'h1', beganAt: 110, readEndedAt: 150, fixedAt: 180, verdict: 'not-yet', given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('fix', sampleSeat({ round: 1, seat: 0, label: 'Opus', state: 'scored', score: 6, passAt: 9, beganAt: 110 }))
    store.addRound('fix', { n: 2, head: 'h2', beganAt: 200, readEndedAt: 250, fixedAt: null, verdict: 'not-yet', given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('fix', sampleSeat({ round: 2, seat: 0, label: 'Opus', state: 'scored', score: 8, passAt: 9, beganAt: 200 }))
    store.putSeat('fix', sampleSeat({ round: 2, seat: 1, label: 'Astra', state: 'skipped', why: 'limited', until: 900, passAt: null }))
    store.addFindings('fix', [
      finding({ id: 'M1', kind: 'must', state: 'open' }),
      finding({ id: 'M2', kind: 'must', state: 'fixed', closedRound: 2 }),
      finding({ id: 'S1', kind: 'should', state: 'open' }),
      finding({ id: 'S2', kind: 'should', state: 'open' }),
    ])
    // Waiting review with until and zero rounds
    store.create(sampleReview({ id: 'wait', sessionId: 's2', masterId: 'm2', workspaceId: 'w2', projectId: 'p2', state: 'waiting', until: 5000, createdAt: 300 }))
    // Passed review with endedAt
    store.create(sampleReview({ id: 'done', state: 'passed', createdAt: 50, endedAt: 400 }))
    store.addRound('done', { n: 1, head: 'h3', beganAt: 60, readEndedAt: 390, fixedAt: null, verdict: 'pass', given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('done', sampleSeat({ round: 1, seat: 0, state: 'scored', score: 9.5 }))
    // Reading review with beganAt since
    store.create(sampleReview({ id: 'read', state: 'reading', createdAt: 250 }))
    store.addRound('read', { n: 1, head: 'h4', beganAt: 260, readEndedAt: null, fixedAt: null, verdict: null, given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('read', sampleSeat({ round: 1, seat: 0, state: 'reading', score: null, beganAt: 260 }))

    const queries = [
      { scope: 'all' as const },
      { scope: 'all' as const, open: true },
      { scope: 'thread' as const, id: 's1' },
      { scope: 'master' as const, id: 'm2' },
      { scope: 'workspace' as const, id: 'w1', limit: 2 },
      { scope: 'project' as const, id: 'p2' },
      { scope: 'thread' as const },
    ]
    for (const q of queries) {
      expect(store.listSummaries!(q)).toEqual(store.list(q).map(summaryOf))
    }
  })

  it('finds the seat a reviewer session holds', () => {
    const { store } = fresh()
    store.create(sampleReview())
    store.addRound('r1', { n: 1, head: 'bbb', beganAt: 1, readEndedAt: null, fixedAt: null, verdict: null, given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('r1', sampleSeat({ seat: 2, state: 'reading', reviewerId: 'rev-c' }))
    expect(store.seatOf('rev-c')).toEqual({ reviewId: 'r1', round: 1, seat: 2, state: 'reading' })
    expect(store.seatOf('s1')).toBeNull()
  })

  it('trims reviews that ended long ago with all their rows, and keeps open ones', () => {
    const { db, store } = fresh()
    const now = REVIEW_KEEP_MS + 10_000
    store.create(sampleReview({ id: 'gone', state: 'passed', endedAt: 5 }))
    store.addRound('gone', { n: 1, head: 'bbb', beganAt: 1, readEndedAt: 2, fixedAt: null, verdict: 'pass', given: { diffBytes: 0, cut: false, pictures: [], files: [] } })
    store.putSeat('gone', sampleSeat({ state: 'scored', score: 9 }))
    store.addFindings('gone', [finding({ kind: 'should', id: 'S1' })])
    store.create(sampleReview({ id: 'kept', state: 'passed', endedAt: now - 1_000 }))
    store.create(sampleReview({ id: 'open', state: 'fixing' }))
    expect(store.trim(now - REVIEW_KEEP_MS)).toBe(1)
    expect(store.list({ scope: 'all' }).map((r) => r.id).sort()).toEqual(['kept', 'open'])
    for (const table of ['review_rounds', 'review_seats', 'review_findings']) expect((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(0)
  })
})
