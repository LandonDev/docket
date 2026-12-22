import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { roundsFor } from '../eta/rounds'
import { joinRounds, listReviews, saysInReview, watchReviews, type ReviewsDeps } from './list'

const NOW = 10_000_000
function setup(statuses: Record<string, SessionMeta['status']>, notes: Record<string, string> = {}) {
  const db = new DatabaseSync(':memory:')
  roundsFor(db)
  const insert = db.prepare(`INSERT INTO eta_rounds (session_id, run_started, "by", how, began_at, ended_at, fixed_at, scores, low, passed, master_id, type, family, backfilled)
    VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'm', 'implementation', 'fable', 0)`)
  const metas = new Map(Object.entries(statuses).map(([id, status]) => [id, { id, status, masterId: 'm', workspaceId: 'w' } as SessionMeta]))
  const deps: ReviewsDeps = {
    db,
    now: () => NOW,
    meta: (id) => metas.get(id) ?? null,
    threads: () => [...metas.values()],
    notes: (id) => (notes[id] ? `# Notes\n\n## State\n${notes[id]}\n` : null)
  }
  return { insert, deps }
}
const opus = (score: number | null) => JSON.stringify([{ seat: 'opus', model: 'claude-opus-5-5', score, pass: 9 }])

describe('listReviews', () => {
  it('lists what a row speaks of now, live first, and a thread whole with its rounds', () => {
    const { insert, deps } = setup({ a: 'running', b: 'idle', c: 'running' })
    insert.run('a', 'own', 'council', NOW - 5_000, null, null, opus(null), null, null)
    insert.run('b', 'own', 'council', NOW - 9_000, NOW - 8_000, NOW - 7_000, opus(6), 6, 0)
    insert.run('c', 'master', 'reviewer', NOW - 4_000, NOW - 3_000, null, opus(9), 9, 1)
    const live = listReviews(deps, { scope: 'host', live: true })
    expect(live.reviews.map((r) => [r.sessionId, r.state])).toEqual([['a', 'reading'], ['c', 'passed']])
    expect(live.reviews[0]).not.toHaveProperty('rounds')
    // Every review, the live ones first.
    expect(listReviews(deps, { scope: 'host' }).reviews.map((r) => r.sessionId)).toEqual(['a', 'c', 'b'])
    const one = listReviews(deps, { scope: 'thread', id: 'b', detail: true })
    expect(one.reviews[0]).toMatchObject({ sessionId: 'b', state: 'ended', rounds: [{ n: 1, verdict: 'not-yet' }] })
  })

  it('counts an unscored helper round only while the thread says it is in review', () => {
    const { insert, deps } = setup({ a: 'running' })
    insert.run('a', 'own', 'reviewer', NOW - 5_000, null, null, opus(null), null, null)
    expect(listReviews(deps, { scope: 'master', id: 'm', live: true }).reviews).toEqual([])
    const said = setup({ a: 'running' }, { a: 'In review: Opus reads the change' })
    said.insert.run('a', 'own', 'reviewer', NOW - 5_000, null, null, opus(null), null, null)
    expect(listReviews(said.deps, { scope: 'master', id: 'm', live: true }).reviews[0]).toMatchObject({ state: 'reading', seats: [{ label: 'Opus', state: 'reading' }] })
  })

  it('reads the status words the council skill posts', () => {
    expect(saysInReview('In review, round 2: Opus 8')).toBe(true)
    expect(saysInReview('Review round 2 of 2: fixing')).toBe(true)
    expect(saysInReview('Reviewed and ready to merge')).toBe(false)
  })
  it('skips synchronous notes reads for rounds that already count or have ended', () => {
    const { insert, deps } = setup({ a: 'running', b: 'idle', c: 'running' })
    insert.run('a', 'own', 'council', NOW - 5_000, null, null, opus(null), null, null)
    insert.run('b', 'own', 'reviewer', NOW - 9_000, NOW - 8_000, NOW - 7_000, opus(6), 6, 0)
    insert.run('c', 'own', 'reviewer', NOW - 4_000, null, null, opus(null), null, null)
    const noteReads: string[] = []
    const tracked: ReviewsDeps = { ...deps, notes: (id) => (noteReads.push(id), deps.notes(id)) }
    listReviews(tracked, { scope: 'host' })
    expect(noteReads).toEqual(['c'])
  })

  it('watchReviews ignores streaming activity ticks when status, archive, and tree work are unchanged', async () => {
    const db = new DatabaseSync(':memory:')
    roundsFor(db)
    let onMetaCb!: (m: SessionMeta) => void
    let fires = 0
    const off = watchReviews(
      db,
      {
        onMeta: (cb) => ((onMetaCb = cb), () => {}),
        onNotes: () => () => {}
      },
      () => { fires++ },
      10
    )
    const base = { id: 's1', status: 'running', archived: false, treeHasLiveWork: false } as SessionMeta
    onMetaCb(base)
    await new Promise((r) => setTimeout(r, 25))
    expect(fires).toBe(1)
    // Pure activity/updatedAt ticks with unchanged status/archived/treeHasLiveWork must not fire again.
    onMetaCb({ ...base, activity: 'Step 2', updatedAt: 2 })
    onMetaCb({ ...base, activity: 'Step 3', updatedAt: 3 })
    await new Promise((r) => setTimeout(r, 25))
    expect(fires).toBe(1)
    // Status transition fires once.
    onMetaCb({ ...base, status: 'idle' })
    await new Promise((r) => setTimeout(r, 25))
    expect(fires).toBe(2)
    off()
  })

  it('watchReviews says each change at once to `moved`, before the wait, and not a tick that moves nothing', () => {
    const db = new DatabaseSync(':memory:')
    let onMetaCb!: (m: SessionMeta) => void
    let onNotesCb!: (archived?: boolean) => void
    const moved: boolean[] = []
    let sent = 0
    const off = watchReviews(db, { onMeta: (cb) => ((onMetaCb = cb), () => {}), onNotes: (cb) => ((onNotesCb = cb), () => {}) }, () => void sent++, 60_000, (wide) => void moved.push(wide))
    const base = { id: 's1', status: 'running', archived: false, treeHasLiveWork: false } as SessionMeta
    onMetaCb(base)
    onMetaCb({ ...base, activity: 'Step 2' })
    expect(moved).toHaveLength(1)
    onNotesCb()
    onMetaCb({ ...base, status: 'idle' })
    // An unarchived thread's first word, its notes and its status are the noise a watcher's own read decides.
    expect(moved).toEqual([false, false, false])
    expect(sent).toBe(0)
    off()
  })

  /** The watch over a real rounds table, with each source's hook in hand. */
  function watching() {
    const db = new DatabaseSync(':memory:')
    const rounds = roundsFor(db)
    const hooks = { meta: (_: SessionMeta): void => {}, notes: (_?: boolean): void => {}, removed: (_: string[]): void => {} }
    const moved: boolean[] = []
    const off = watchReviews(
      db,
      { onMeta: (cb) => ((hooks.meta = cb), () => {}), onNotes: (cb) => ((hooks.notes = cb), () => {}), onRemoved: (cb) => ((hooks.removed = cb), () => {}) },
      () => {},
      60_000,
      (wide) => void moved.push(wide)
    )
    const thread = (extra: Partial<SessionMeta> = {}) => ({ id: 'child', status: 'running', archived: false, treeHasLiveWork: false, masterId: 'm', createdAt: 1, ...extra }) as SessionMeta
    return { rounds, hooks, moved, off, thread }
  }

  it('a master’s reader out on a child that is then archived is a wide change at each step', () => {
    const { rounds, hooks, moved, off, thread } = watching()
    hooks.meta(thread())
    moved.length = 0
    // The master's readers go out on the child (rounds.ts tells `onReading`).
    let readings = 0
    rounds.onReading(() => void readings++)
    ;(rounds as unknown as { readingListeners: Set<(ids: string[]) => void> }).readingListeners.forEach((listener) => listener(['child']))
    expect(readings).toBe(1)
    expect(moved).toEqual([true])
    // The child is archived: the list of unarchived threads loses it, and the Reviews page still shows it.
    hooks.meta(thread({ archived: true }))
    expect(moved).toEqual([true, true])
    // Put back: wide too.
    hooks.meta(thread({ archived: false }))
    expect(moved).toEqual([true, true, true])
    off()
  })

  it('a round written for an archived thread (a job closed on archive) is a wide change', () => {
    const { rounds, moved, off, thread } = watching()
    // The engine's kept round goes through the same `save` a master's round does on a job's close.
    rounds.kept(thread({ archived: true }), { review_id: 'r1', by: 'master', how: 'reviewer', began_at: 10, ended_at: 20, fixed_at: null, scores: [], low: null, passed: null } as never)
    expect(moved).toEqual([true])
    off()
  })

  it('an archived thread’s status that settles to idle, and its notes, are wide changes; an unarchived one’s are not', () => {
    const { hooks, moved, off, thread } = watching()
    hooks.meta(thread({ archived: true, status: 'running' }))
    hooks.meta(thread({ archived: true, status: 'idle' }))
    hooks.notes(true)
    expect(moved).toEqual([true, true, true])
    hooks.meta(thread({ id: 'other', status: 'running' }))
    hooks.meta(thread({ id: 'other', status: 'idle' }))
    hooks.notes(false)
    expect(moved).toEqual([true, true, true, false, false, false])
    off()
  })

  it('a thread deleted or moved away is a wide change, and one that comes back says its first word again', () => {
    const { hooks, moved, off, thread } = watching()
    hooks.meta(thread({ status: 'idle' }))
    hooks.removed(['child'])
    expect(moved).toEqual([false, true])
    // Landed here again with the status it left with: without the removal that word was the one last seen, and silent.
    hooks.meta(thread({ status: 'idle' }))
    expect(moved).toEqual([false, true, false])
    off()
  })
})

describe('joinRounds', () => {
  it('lists a kept review in place of a thread\'s recorded rounds, then the rest, live first', () => {
    const { insert, deps } = setup({ a: 'running', b: 'running' })
    insert.run('a', 'own', 'council', NOW - 5_000, null, null, opus(null), null, null)
    insert.run('b', 'own', 'council', NOW - 6_000, null, null, opus(null), null, null)
    const kept = { id: 'k', sessionId: 'b', source: 'review' as const, recipe: 'Council', state: 'passed' as const, round: 2, seats: [], since: NOW - 1_000 }
    const all = joinRounds(deps, [kept], { scope: 'all' })
    expect(all.map((r) => [r.sessionId, r.source])).toEqual([['a', 'rounds'], ['b', 'review']])
    expect(joinRounds(deps, [kept], { scope: 'all', open: true }).map((r) => r.sessionId)).toEqual(['a', 'b'])
  })
})
