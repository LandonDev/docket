import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { Review } from '@shared/contract-reviews'
import type { SessionMeta } from '@shared/events'
import { COUNCIL } from '@shared/reviewRecipe'
import { roundsFor } from '../eta/rounds'
import { reviewHistory } from './history'
import type { ReviewsDeps } from './list'

const NOW = 10_000_000
function setup(ids: string[]) {
  const db = new DatabaseSync(':memory:')
  roundsFor(db)
  const insert = db.prepare(`INSERT INTO eta_rounds (session_id, run_started, "by", how, began_at, ended_at, fixed_at, scores, low, passed, master_id, type, family, backfilled)
    VALUES (?, 1, 'own', 'council', ?, ?, null, ?, ?, ?, 'm', 'implementation', 'fable', 0)`)
  const metas = new Map(ids.map((id) => [id, { id, status: 'idle', masterId: 'm', workspaceId: 'w', title: `Build ${id}`, provider: 'claude', model: 'claude-fable-5-2', archived: id.startsWith('old') } as SessionMeta]))
  const deps: ReviewsDeps = {
    db,
    now: () => NOW,
    meta: (id) => metas.get(id) ?? null,
    threads: (_scope, _id, archived) => [...metas.values()].filter((m) => archived || !m.archived),
    notes: () => null
  }
  return { insert, deps }
}
const opus = (score: number) => JSON.stringify([{ seat: 'opus', model: 'claude-opus-5-5', score, pass: 9 }])
const kept = (over: Partial<Review>): Review => ({
  id: 'r1', sessionId: 'a', masterId: null, projectId: null, workspaceId: 'w', linkId: null,
  subject: { kind: 'branch', repo: '/r', branch: 'b', target: 'master', base: 'x', head: 'y', patchId: null },
  askedBy: 'thread', askerId: null, recipeId: 'council', recipe: COUNCIL, skips: [], workKind: 'screens',
  builder: { provider: 'claude', model: 'claude-opus-5-5', effort: 'high' }, state: 'passed', until: null, note: null,
  createdAt: NOW - 5_000, endedAt: NOW - 1_000, imported: false,
  rounds: [{ n: 1, head: 'y', beganAt: NOW - 5_000, readEndedAt: NOW - 1_000, fixedAt: null, verdict: 'pass', given: { diffBytes: 1, cut: false, pictures: [], files: [] }, seats: [] }],
  findings: [],
  ...over
})

describe('reviews.history', () => {
  it('reads a thread from its kept review alone, archived builds too, each with its title and builder', () => {
    const { insert, deps } = setup(['a', 'old'])
    insert.run('a', NOW - 9_000, NOW - 8_000, opus(6), 6, 0)
    insert.run('old', NOW - 6_000, NOW - 5_000, opus(9), 9, 1)
    const history = reviewHistory(deps, [kept({})], { workspaceId: 'w' })
    expect(history.reviews.map((r) => [r.sessionId, r.source, r.title, r.builder?.model, r.workKind])).toEqual([
      ['a', 'review', 'Build a', 'claude-opus-5-5', 'screens'],
      ['old', 'rounds', 'Build old', 'claude-fable-5-2', undefined]
    ])
    expect(history.reviews[0].rounds).toMatchObject([{ n: 1, verdict: 'pass', readMs: 4_000, recipe: 'Council' }])
    expect(history.reviews[1].rounds).toMatchObject([{ n: 1, verdict: 'pass' }])
  })

  it('leaves out a kept review that ended before the window', () => {
    const { deps } = setup([])
    expect(reviewHistory(deps, [kept({ endedAt: NOW - 2 * 86_400_000 })], { workspaceId: 'w', days: 1 }).reviews).toEqual([])
  })
})
