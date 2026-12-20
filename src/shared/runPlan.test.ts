import { describe, expect, it } from 'vitest'
import {
  afterLoop,
  applyOps,
  approve,
  approvedNow,
  contentOf,
  dueItems,
  emptyPlan,
  hold,
  liveCount,
  planDigest,
  planProblem,
  PlanRefused,
  planStateOf,
  release,
  resolvedReview,
  roundRule,
  roundsToRelease,
  threadStateOf,
  unmetAfter,
  viewOf,
  waitLineOf,
  waysNotes,
  goWords,
  goRides,
  GO_QUEUE_MS,
  type PlanFacts,
  type PlanOp,
  type PlanThread,
  type RunFact,
  type RunPlan
} from './runPlan'

const draft = (title: string, extra: Record<string, unknown> = {}) => ({ title, threadType: 'implementation' as const, brief: { sha: `sha-${title}`, chars: 10 }, ...extra })

/** A plan of rounds `r1…`, each thread `[id, round, extra]`, written by the master. */
function plan(rounds: [string, 'landed' | 'rest' | 'press'][], threads: [string, string, Record<string, unknown>?][]): RunPlan {
  const ops: PlanOp[] = [
    ...rounds.map(([id, begins]): PlanOp => ({ op: 'addRound', id, begins })),
    ...threads.map(([id, round, extra]): PlanOp => ({ op: 'add', id, round, thread: draft(id.toUpperCase(), extra) }))
  ]
  return applyOps(emptyPlan('m'), ops, 'master', 1).plan
}

/** Facts from a table of session states; the hash is the content with no recipe, so a field change moves it. */
function facts(runs: Record<string, RunFact> = {}, of?: RunPlan, ended = false): PlanFacts {
  return { run: (r) => runs[r.sessionId], hash: (t) => contentOf(of ?? { rounds: [] }, t, t.pick ?? null), ended }
}

const hashIn = (p: RunPlan) => (t: PlanThread) => contentOf(p, t, t.pick ?? null)
const start = (p: RunPlan, scope: Parameters<typeof approve>[1] = 'all') => approve(p, scope, hashIn(p), 5, 'him', 'window').plan
/** The thread ran as session `s-<id>`. */
const ran = (p: RunPlan, ...ids: string[]): RunPlan => ({ ...p, threads: p.threads.map((t) => (ids.includes(t.id) ? { ...t, runs: [{ sessionId: `s-${t.id}`, host: 'box', at: 6, by: 'host' as const }] } : t)) })
const of = (p: RunPlan, id: string): PlanThread => p.threads.find((t) => t.id === id)!

describe('applyOps', () => {
  it('builds a plan in order and gives a plan with no round its first', () => {
    const p = applyOps(emptyPlan('m'), [{ op: 'add', id: 'a', thread: draft('A') }, { op: 'add', id: 'b', thread: draft('B') }], 'master', 1).plan
    expect(p.rounds).toEqual([{ id: 'r1', begins: 'rest' }])
    expect(p.threads.map((t) => [t.id, t.round, t.by])).toEqual([['a', 'r1', 'master'], ['b', 'r1', 'master']])
  })

  it('places a thread at its round\'s end, or before the one named', () => {
    const p = plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['c', 'r2']])
    const next = applyOps(p, [{ op: 'add', id: 'b', round: 'r1', thread: draft('B') }, { op: 'add', id: 'z', round: 'r1', before: 'a', thread: draft('Z') }], 'master', 2).plan
    expect(next.threads.map((t) => t.id)).toEqual(['z', 'a', 'b', 'c'])
  })

  it('moves a thread between rounds and within one', () => {
    const p = plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r2']])
    const next = applyOps(p, [{ op: 'move', id: 'a', round: 'r2' }, { op: 'move', id: 'c', before: 'a' }], 'master', 2).plan
    expect(next.threads.map((t) => [t.id, t.round])).toEqual([['b', 'r1'], ['c', 'r2'], ['a', 'r2']])
  })

  it('removes an unapproved thread whole, keeps an approved one as a dropped row, and frees what waited on it', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1', { after: ['a'] }]])
    expect(applyOps(p, [{ op: 'drop', id: 'a' }], 'master', 2).plan.threads.map((t) => [t.id, t.after])).toEqual([['b', undefined]])
    const dropped = applyOps(start(p), [{ op: 'drop', id: 'a' }], 'him', 9).plan
    expect(of(dropped, 'a').dropped).toEqual({ by: 'him', at: 9 })
    expect(of(dropped, 'b').after).toBeUndefined()
  })

  it('refuses a change to a thread that has begun, whoever asks', () => {
    const p = ran(start(plan([['r1', 'rest']], [['a', 'r1']])), 'a')
    for (const by of ['master', 'him', 'host'] as const) {
      expect(() => applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'X' } }], by, 9)).toThrow(/has started/)
      expect(() => applyOps(p, [{ op: 'drop', id: 'a' }], by, 9)).toThrow(PlanRefused)
      expect(() => applyOps(p, [{ op: 'move', id: 'a' }], by, 9)).toThrow(PlanRefused)
    }
    const starting = { ...p, threads: p.threads.map((t) => ({ ...t, runs: [], starting: { sessionId: 's', host: 'box', at: 1 } })) }
    expect(() => applyOps(starting, [{ op: 'drop', id: 'a' }], 'master', 9)).toThrow(/has started/)
  })

  it('marks a master\'s change to an approved thread with what he approved, and keeps the first value across two changes', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1']]))
    const once = applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'Second' } }], 'master', 7).plan
    expect(of(once, 'a').changed).toEqual({ by: 'master', at: 7, fields: ['title'], was: { title: 'A' } })
    const twice = applyOps(once, [{ op: 'set', id: 'a', fields: { title: 'Third', computer: 'mac' } }], 'master', 8).plan
    expect(of(twice, 'a').changed).toEqual({ by: 'master', at: 8, fields: ['title', 'computer'], was: { title: 'A', computer: null } })
    // The approval stands as a fact; whether it still covers the content is the hash's to say.
    expect(of(twice, 'a').approved).toBeDefined()
    expect(approvedNow(of(twice, 'a'), facts({}, twice))).toBe(false)
  })

  it('leaves no mark for his own change, and his change clears the master\'s mark and a held start', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1']]))
    const byMaster = applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'Theirs' } }], 'master', 7).plan
    const held = { ...byMaster, threads: byMaster.threads.map((t) => ({ ...t, held: { why: 'no such model', at: 7 } })) }
    const his = of(applyOps(held, [{ op: 'set', id: 'a', fields: { title: 'Mine' } }], 'him', 8).plan, 'a')
    expect(his.changed).toBeUndefined()
    expect(his.held).toBeUndefined()
    expect(his.title).toBe('Mine')
  })

  it('leaves no mark on a thread he never approved, and none for a change that changes nothing', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1']])
    expect(of(applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'X' } }], 'master', 2).plan, 'a').changed).toBeUndefined()
    const same = applyOps(start(p), [{ op: 'set', id: 'a', fields: { title: 'A' } }], 'master', 2)
    expect(same.touched).toEqual([])
    expect(of(same.plan, 'a').changed).toBeUndefined()
  })

  it('clears a field set to nothing, and a brief change is a change', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1', { computer: 'mac', needs: ['xcode'], screen: true }]])
    const next = of(applyOps(p, [{ op: 'set', id: 'a', fields: { computer: undefined, needs: [], screen: undefined, brief: { sha: 'new', chars: 3 } } }], 'master', 2).plan, 'a')
    expect('computer' in next || 'needs' in next || 'screen' in next).toBe(false)
    expect(next.brief).toEqual({ sha: 'new', chars: 3, by: 'master' })
  })

  it('keeps the plan\'s own bounds his after the first approval', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1']])
    expect(applyOps(p, [{ op: 'plan', atOnce: 3, note: 'why' }], 'master', 2).plan).toMatchObject({ atOnce: 3, note: 'why' })
    const approved = start(p)
    expect(() => applyOps(approved, [{ op: 'plan', atOnce: 50 }], 'master', 9)).toThrow(/his to change/)
    expect(() => applyOps(approved, [{ op: 'plan', ifLimited: { model: 'x' } }], 'master', 9)).toThrow(PlanRefused)
    expect(applyOps(approved, [{ op: 'plan', atOnce: 50 }], 'him', 9).plan.atOnce).toBe(50)
    // A note is words, and a proposed end waits for his press anyway.
    expect(applyOps(approved, [{ op: 'plan', note: 'n', end: { steps: [] } }], 'master', 9).plan.end).toEqual({ steps: [], by: 'master', at: 9 })
  })

  it('guards rounds: no change to how a begun round begins, no drop of a round with threads, none ahead of a begun one', () => {
    const p = start(plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1']]))
    expect(() => applyOps(p, [{ op: 'setRound', id: 'r1', begins: 'press' }], 'master', 9)).toThrow(/has begun/)
    expect(() => applyOps(p, [{ op: 'dropRound', id: 'r1' }], 'master', 9)).toThrow(/still holds threads/)
    expect(() => applyOps(p, [{ op: 'addRound', id: 'r0', before: 'r1' }], 'master', 9)).toThrow(/ahead of one that has begun/)
    expect(() => applyOps(p, [{ op: 'setRound', id: 'r2', begins: 'press' }], 'master', 9)).toThrow(/how a round begins is his/)
    expect(applyOps(p, [{ op: 'setRound', id: 'r2', begins: 'press', name: 'Builds' }, { op: 'addRound', id: 'r3' }], 'him', 9).plan.rounds.map((r) => [r.id, r.begins, r.name])).toEqual([['r1', 'rest', undefined], ['r2', 'press', 'Builds'], ['r3', 'rest', undefined]])
    expect(applyOps(p, [{ op: 'dropRound', id: 'r2' }], 'master', 9).plan.rounds).toHaveLength(1)
  })

  it('changes nothing when any op of the call is refused', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1']])
    expect(() => applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'X' } }, { op: 'drop', id: 'nope' }], 'master', 2)).toThrow(/names no thread/)
    expect(of(p, 'a').title).toBe('A')
  })
})

describe('planProblem', () => {
  const bad = (ops: PlanOp[], p = plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r2']])) => {
    try {
      applyOps(p, ops, 'master', 2)
      return null
    } catch (err) {
      return (err as Error).message
    }
  }

  it('refuses a wait that names no thread, itself, or a later round', () => {
    expect(bad([{ op: 'set', id: 'a', fields: { after: ['ghost'] } }])).toMatch(/names no thread of this plan/)
    expect(bad([{ op: 'set', id: 'a', fields: { after: ['a'] } }])).toMatch(/waits for itself/)
    expect(bad([{ op: 'set', id: 'a', fields: { after: ['b'] } }])).toMatch(/later round/)
    expect(bad([{ op: 'set', id: 'b', fields: { after: ['a'] } }])).toBeNull()
  })

  it('refuses a loop of waits and names it', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1', { after: ['a'] }], ['c', 'r1', { after: ['b'] }]])
    expect(bad([{ op: 'set', id: 'a', fields: { after: ['c'] } }], p)).toMatch(/loop: "A" → "C" → "B"/)
    expect(afterLoop(p.threads)).toBeNull()
  })

  it('refuses a thread with no brief, a second id, and a plan past its bounds', () => {
    expect(bad([{ op: 'add', id: 'n', thread: { title: 'N', threadType: 'chat' } }])).toMatch(/has no brief/)
    expect(bad([{ op: 'add', id: 'a', thread: draft('again') }])).toMatch(/in the plan already/)
    expect(bad([{ op: 'plan', atOnce: 0.5 }])).toMatch(/whole number/)
    const many: PlanOp[] = Array.from({ length: 201 }, (_, i) => ({ op: 'add' as const, id: `t${i}`, thread: draft(`T${i}`) }))
    expect(bad(many, emptyPlan('m'))).toMatch(/at most 200/)
    expect(bad(Array.from({ length: 13 }, (_, i) => ({ op: 'addRound' as const, id: `x${i}` })), emptyPlan('m'))).toMatch(/at most 12 rounds/)
    expect(planProblem(plan([['r1', 'rest']], [['a', 'r1']]))).toBeNull()
  })
})

describe('approve and release', () => {
  it('Start all approves every thread and lets the first round go, no later one', () => {
    const p = plan([['r1', 'rest'], ['r2', 'rest'], ['r3', 'press']], [['a', 'r1'], ['b', 'r2'], ['c', 'r3']])
    const { plan: next, approved } = approve(p, 'all', hashIn(p), 5, 'him', 'window')
    expect(approved).toEqual(['a', 'b', 'c'])
    expect(next.rounds.map((r) => [r.releasedAt, r.releasedBy])).toEqual([[5, 'him'], [undefined, undefined], [undefined, undefined]])
    expect(of(next, 'a').approved).toEqual({ hash: hashIn(p)(of(p, 'a')), at: 5, by: 'him', via: 'window', round: 'r1' })
  })

  it('Start this round approves that round alone, and lets it go only where the press is its rule', () => {
    const p = plan([['r1', 'rest'], ['r2', 'rest'], ['r3', 'press']], [['a', 'r1'], ['b', 'r2'], ['c', 'r3']])
    const second = approve(p, { round: 'r2' }, hashIn(p), 5, 'him', 'window')
    expect(second.approved).toEqual(['b'])
    expect(second.plan.rounds.every((r) => !r.releasedAt)).toBe(true)
    const third = approve(p, { round: 'r3' }, hashIn(p), 5, 'him', 'window')
    expect(third.plan.rounds.map((r) => !!r.releasedAt)).toEqual([false, false, true])
    expect(() => approve(p, { round: 'nope' }, hashIn(p), 5, 'him', 'window')).toThrow(/names no round/)
  })

  it('Start these approves the named threads alone, and refuses a name that is not there', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1']])
    const { plan: next, approved } = approve(p, { items: ['b'] }, hashIn(p), 5, 'him', 'k1')
    expect(approved).toEqual(['b'])
    expect(of(next, 'a').approved).toBeUndefined()
    expect(of(next, 'b').approved?.via).toBe('k1')
    expect(() => approve(p, { items: ['ghost'] }, hashIn(p), 5, 'him', 'window')).toThrow(/names no thread/)
  })

  it('approves a changed thread again with the new content and clears its marks; touches nothing begun or dropped', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r1']]))
    const moved = ran(applyOps(applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'New' } }], 'master', 7).plan, [{ op: 'drop', id: 'c' }], 'him', 7).plan, 'b')
    const again = approve(moved, 'all', hashIn(moved), 9, 'him', 'window')
    expect(again.approved).toEqual(['a'])
    expect(of(again.plan, 'a').changed).toBeUndefined()
    expect(approvedNow(of(again.plan, 'a'), facts({}, again.plan))).toBe(true)
    expect(of(again.plan, 'b').approved?.at).toBe(5)
  })

  it('a second Start with nothing new approves nothing', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1']]))
    expect(approve(p, 'all', hashIn(p), 9, 'him', 'window').approved).toEqual([])
  })

  it('release lets a round go once and approves nothing', () => {
    const p = plan([['r1', 'rest'], ['r2', 'landed']], [['a', 'r1'], ['b', 'r2']])
    const next = release(p, 'r2', 8, 'him')
    expect(next.rounds[1]).toMatchObject({ releasedAt: 8, releasedBy: 'him' })
    expect(of(next, 'b').approved).toBeUndefined()
    expect(release(next, 'r2', 99, 'host').rounds[1].releasedAt).toBe(8)
    expect(() => release(p, 'nope', 8, 'him')).toThrow(PlanRefused)
  })
})

describe('contentOf', () => {
  const base = plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r2']])
  const hash = (p: RunPlan, id = 'b', pick: Parameters<typeof contentOf>[2] = null) => contentOf(p, of(p, id), pick)

  it('moves with everything that decides what starts, where, on what and when', () => {
    const fields: Record<string, unknown>[] = [
      { title: 'X' }, { threadType: 'planning' }, { master: true }, { role: 'research' }, { review: { mode: 'own', opus: 9 } }, { computer: 'mac' }, { needs: ['xcode'] },
      { after: ['a'] }, { afterWhen: 'landed' }, { thenBuild: true }, { projectId: 'p' }, { workspaceId: 'w' }, { linkedTask: { op: 'x' } }, { planPath: '/p.md' },
      { seedThreadIds: ['s'] }, { context1m: true }, { brief: { sha: 'other', chars: 1 } }
    ]
    for (const f of fields) expect(hash(applyOps(base, [{ op: 'set', id: 'b', fields: f }], 'master', 2).plan), JSON.stringify(f)).not.toBe(hash(base))
    expect(hash(applyOps(base, [{ op: 'setRound', id: 'r2', begins: 'press' }], 'master', 2).plan)).not.toBe(hash(base))
    expect(hash(applyOps(base, [{ op: 'addRound', id: 'r0', before: 'r2' }], 'master', 2).plan)).not.toBe(hash(base))
    expect(hash(applyOps(base, [{ op: 'addRound', id: 'r3' }, { op: 'move', id: 'b', round: 'r3' }], 'master', 2).plan)).not.toBe(hash(base))
  })

  it('moves with the model as resolved, so a recipe change un-approves', () => {
    expect(hash(base, 'b', { model: 'fable' })).not.toBe(hash(base, 'b', { model: 'opus' }))
    expect(hash(base, 'b', { model: 'fable', reasoning: 'high' })).not.toBe(hash(base, 'b', { model: 'fable', reasoning: 'max' }))
    expect(hash(base, 'b', { model: 'fable', context1m: true })).not.toBe(hash(base, 'b', { model: 'fable' }))
  })

  it('moves with the review as resolved: the batch\'s bar for a thread under the rules, never for one with its own or none', () => {
    const nine = { opus: 9, sol: 0, rounds: 10 }
    const none = { opus: 0, sol: 0, rounds: 0 }
    const own = applyOps(base, [{ op: 'set', id: 'a', fields: { review: { mode: 'own', opus: 8 } } }, { op: 'set', id: 'b', fields: { review: { mode: 'none' } } }], 'master', 2).plan
    expect(contentOf(base, of(base, 'b'), null, nine)).not.toBe(contentOf(base, of(base, 'b'), null, none))
    expect(contentOf(own, of(own, 'a'), null, nine)).toBe(contentOf(own, of(own, 'a'), null, none))
    expect(contentOf(own, of(own, 'b'), null, nine)).toBe(contentOf(own, of(own, 'b'), null, none))
    expect(resolvedReview(of(base, 'b'), nine)).toEqual({ mode: 'rules', opus: 9, sol: 0, rounds: 10 })
    expect(resolvedReview(of(own, 'a'), nine)).toEqual({ mode: 'own', opus: 8 })
    expect(resolvedReview(of(own, 'b'), nine)).toEqual({ mode: 'none' })
  })

  it('holds still for what changes nothing that starts: minutes, the screen flag, the order of a list, a round\'s name', () => {
    const waits = plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r1', { after: ['a', 'b'], needs: ['x', 'y'] }]])
    const flipped = applyOps(waits, [{ op: 'set', id: 'c', fields: { after: ['b', 'a'], needs: ['y', 'x'], minutes: 40, screen: true } }, { op: 'setRound', id: 'r1', name: 'One', note: 'n' }], 'master', 2).plan
    expect(hash(flipped, 'c')).toBe(hash(waits, 'c'))
  })
})

describe('planDigest', () => {
  const p = start(plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r2']]))
  const digest = (x: RunPlan, pick = 'fable') => planDigest(x, (t) => contentOf(x, t, { model: pick }))

  it('moves when a thread would start as something else, and when the plan\'s own bounds do', () => {
    expect(digest(p, 'opus')).not.toBe(digest(p))
    expect(digest(applyOps(p, [{ op: 'set', id: 'b', fields: { title: 'X' } }], 'master', 2).plan)).not.toBe(digest(p))
    expect(digest(applyOps(p, [{ op: 'setRound', id: 'r2', begins: 'press' }], 'him', 2).plan)).not.toBe(digest(p))
    expect(digest({ ...p, atOnce: 2 })).not.toBe(digest(p))
    expect(digest({ ...p, ifLimited: { model: 'opus' } })).not.toBe(digest(p))
    expect(digest({ ...p, end: { steps: [], by: 'master', at: 1 } })).not.toBe(digest(p))
  })

  it('holds still for what he never presses against: approvals, a round let go, minutes', () => {
    expect(digest(release(p, 'r2', 9, 'host'))).toBe(digest(p))
    expect(digest(plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r2']]))).toBe(digest(p))
    expect(digest(applyOps(p, [{ op: 'set', id: 'b', fields: { minutes: 30 } }], 'master', 2).plan)).toBe(digest(p))
  })

  it('leaves out a thread that has begun or was dropped: it can no longer be approved', () => {
    const begunA = ran(p, 'a')
    expect(digest(begunA, 'opus')).not.toBe(digest(begunA))
    const all = ran(p, 'a', 'b')
    expect(digest(all, 'opus')).toBe(digest(all))
  })
})

describe('dueItems', () => {
  it('starts nothing he has not approved', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1']])
    expect(dueItems(p, facts({}, p))).toEqual([])
    expect(dueItems(release(p, 'r1', 1, 'him'), facts({}, p))).toEqual([])
  })

  it('starts a released round\'s approved threads in the plan\'s order', () => {
    const p = start(plan([['r1', 'rest'], ['r2', 'rest']], [['c', 'r1'], ['a', 'r1'], ['b', 'r2']]))
    expect(dueItems(p, facts({}, p))).toEqual(['c', 'a'])
  })

  it('starts nothing whose content moved after he approved it', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1']]))
    const moved = applyOps(p, [{ op: 'set', id: 'a', fields: { computer: 'mac' } }], 'master', 7).plan
    expect(dueItems(moved, facts({}, moved))).toEqual(['b'])
    // A recipe that moves the model does the same with no change to the document.
    expect(dueItems(p, { run: () => undefined, hash: (t) => contentOf(p, t, { model: 'another' }) })).toEqual([])
  })

  it('waits for every thread named, at rest or landed as the thread says', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r1', { after: ['a', 'b'] }], ['d', 'r1', { after: ['a'], afterWhen: 'landed' }]]))
    expect(dueItems(p, facts({}, p))).toEqual(['a', 'b'])
    const going = ran(p, 'a', 'b')
    expect(dueItems(going, facts({ 's-a': { at: 'rest', lands: true }, 's-b': { at: 'running' } }, going))).toEqual([])
    expect(unmetAfter(going, of(going, 'c'), facts({ 's-a': { at: 'rest' }, 's-b': { at: 'running' } }))).toEqual(['b'])
    expect(dueItems(going, facts({ 's-a': { at: 'rest', lands: true }, 's-b': { at: 'rest' } }, going))).toEqual(['c'])
    expect(dueItems(going, facts({ 's-a': { at: 'rest', lands: true, landed: true }, 's-b': { at: 'rest' } }, going))).toEqual(['c', 'd'])
  })

  it('counts a thread that does not land as landed once it is at rest, and a gone one as at rest', () => {
    const p = ran(start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1', { after: ['a'], afterWhen: 'landed' }]])), 'a')
    expect(dueItems(p, facts({ 's-a': { at: 'rest' } }, p))).toEqual(['b'])
    expect(dueItems(p, facts({ 's-a': { at: 'gone' } }, p))).toEqual(['b'])
  })

  it('never frees a wait on a session the host knows nothing of, or on a queued one', () => {
    const p = ran(start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1', { after: ['a'] }]])), 'a')
    expect(dueItems(p, facts({}, p))).toEqual([])
    expect(dueItems(p, facts({ 's-a': { at: 'queued' } }, p))).toEqual([])
  })

  it('treats a dropped thread as nothing to wait for', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1', { after: ['a'] }]]))
    const kept = { ...p, threads: p.threads.map((t) => (t.id === 'a' ? { ...t, dropped: { by: 'him' as const, at: 6 } } : t)) }
    expect(dueItems(kept, facts({}, kept))).toEqual(['b'])
  })

  it('holds under atOnce and frees a place as a thread comes to rest', () => {
    const p = { ...start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r1']])), atOnce: 2 }
    expect(dueItems(p, facts({}, p))).toEqual(['a', 'b'])
    const going = ran(p, 'a', 'b')
    expect(dueItems(going, facts({ 's-a': { at: 'running' }, 's-b': { at: 'queued' } }, going))).toEqual([])
    expect(liveCount(going, facts({ 's-a': { at: 'running' }, 's-b': { at: 'rest' } }))).toBe(1)
    expect(dueItems(going, facts({ 's-a': { at: 'running' }, 's-b': { at: 'rest' } }, going))).toEqual(['c'])
    // A start under way holds its place before its session exists.
    const starting = { ...p, threads: p.threads.map((t) => (t.id === 'a' ? { ...t, starting: { sessionId: 's-a', host: 'box', at: 6 } } : t)) }
    expect(dueItems(starting, facts({}, starting))).toEqual(['b'])
  })

  it('never names a thread that has begun, is being started, is held or is dropped', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r1'], ['d', 'r1']]))
    const mixed = { ...ran(p, 'a'), threads: ran(p, 'a').threads.map((t) => (t.id === 'b' ? { ...t, starting: { sessionId: 'x', host: 'box', at: 6 } } : t.id === 'c' ? { ...t, held: { why: 'offline', at: 6 } } : t)) }
    expect(dueItems(mixed, facts({ 's-a': { at: 'rest' } }, mixed))).toEqual(['d'])
  })
})

describe('rounds', () => {
  const three = () => start(plan([['r1', 'rest'], ['r2', 'landed'], ['r3', 'press']], [['a', 'r1'], ['b', 'r1'], ['c', 'r2'], ['d', 'r3']]))

  it('rest: the next round goes when every thread of the round before has run and is at rest', () => {
    const p = start(plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r1'], ['c', 'r2']]))
    expect(roundsToRelease(p, facts({}, p))).toEqual([])
    expect(roundRule(p, 'r2', facts({}, p))).toEqual({ met: false, holding: ['a', 'b'] })
    const going = ran(p, 'a', 'b')
    expect(roundRule(going, 'r2', facts({ 's-a': { at: 'rest' }, 's-b': { at: 'running' } }))).toEqual({ met: false, holding: ['b'] })
    expect(roundsToRelease(going, facts({ 's-a': { at: 'rest' }, 's-b': { at: 'rest' } }, going))).toEqual(['r2'])
  })

  it('landed: a thread that lands must have landed; one that does not must be at rest', () => {
    const p = ran(three(), 'a', 'b')
    const f = (a: RunFact, b: RunFact) => facts({ 's-a': a, 's-b': b }, p)
    expect(roundsToRelease(p, f({ at: 'rest', lands: true }, { at: 'rest' }))).toEqual([])
    expect(roundRule(p, 'r2', f({ at: 'rest', lands: true }, { at: 'rest' })).holding).toEqual(['a'])
    expect(roundsToRelease(p, f({ at: 'rest', lands: true, landed: true }, { at: 'rest' }))).toEqual(['r2'])
    // Landed while still at work (a build that keeps going after its landing) counts: its branch is on master.
    expect(roundsToRelease(p, f({ at: 'running', lands: true, landed: true }, { at: 'rest' }))).toEqual(['r2'])
  })

  it('press: the round never goes by itself', () => {
    const p = { ...ran(three(), 'a', 'b', 'c'), rounds: three().rounds.map((r) => (r.id === 'r3' ? r : { ...r, releasedAt: 5 })) }
    const all = facts({ 's-a': { at: 'rest' }, 's-b': { at: 'rest' }, 's-c': { at: 'rest' } }, p)
    expect(roundRule(p, 'r3', all).met).toBe(true)
    expect(roundsToRelease(p, all)).toEqual([])
    expect(dueItems(p, all)).toEqual([])
    expect(dueItems(release(p, 'r3', 9, 'him'), all)).toEqual(['d'])
  })

  it('a round he has not approved does not start by its rule', () => {
    const p = plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r2']])
    const first = ran(start(p, { round: 'r1' }), 'a')
    const released = { ...first, rounds: first.rounds.map((r) => (r.id === 'r1' ? { ...r, releasedAt: 5 } : r)) }
    expect(roundsToRelease(released, facts({ 's-a': { at: 'rest' } }, released))).toEqual([])
    const view = viewOf(released, facts({ 's-a': { at: 'rest' } }, released), () => null)
    expect(view.rounds[1]).toEqual({ id: 'r2', state: 'ready', holding: [], toApprove: 1 })
    expect(view.held).toBe(0)
  })

  it('a change to how a round begins takes his approval of its threads away', () => {
    const p = three()
    const moved = applyOps(p, [{ op: 'setRound', id: 'r2', begins: 'rest' }], 'him', 9).plan
    expect(threadStateOf(moved, of(moved, 'c'), facts({}, moved))).toBe('changed')
  })

  it('a round does not go while the round before is not released; an empty round is passed through to approved work after it', () => {
    const p = start(plan([['r1', 'rest'], ['r2', 'rest'], ['r3', 'rest']], [['a', 'r1'], ['c', 'r3']]))
    const done = ran(p, 'a')
    const rest = facts({ 's-a': { at: 'rest' } }, done)
    expect(roundRule(done, 'r3', rest)).toEqual({ met: false, holding: [] })
    // r2 holds nothing he approved, but r3 does: r2 goes, and r3 then goes by its own rule.
    expect(roundsToRelease(done, rest)).toEqual(['r2'])
    expect(roundsToRelease(release(done, 'r2', 9, 'host'), rest)).toEqual(['r3'])
    // With nothing approved after it, an empty round stays where it is.
    const last = start(plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1']]))
    expect(roundsToRelease(ran(last, 'a'), facts({ 's-a': { at: 'rest' } }, last))).toEqual([])
  })

  it('an addition the master put in a round he approved nothing in never strands the approved round after it', () => {
    // r2 was planned empty (a note, threads later); the master fills it after Start.
    const p = start(plan([['r1', 'rest'], ['r2', 'rest'], ['r3', 'rest']], [['a', 'r1'], ['c', 'r3']]))
    const added = applyOps(ran(p, 'a'), [{ op: 'add', id: 'late', round: 'r2', thread: draft('Late') }], 'master', 8).plan
    const rest = facts({ 's-a': { at: 'rest' } }, added)
    expect(roundsToRelease(added, rest)).toEqual(['r2'])
    const r2 = release(added, 'r2', 9, 'host')
    expect(roundsToRelease(r2, rest)).toEqual(['r3'])
    expect(dueItems(release(r2, 'r3', 9, 'host'), rest)).toEqual(['c'])
  })

  it('a master cannot free a later round by moving its threads out: to the next round, or to a new last round', () => {
    const p = ran(start(plan([['r1', 'rest'], ['r2', 'press'], ['r3', 'rest']], [['a', 'r1'], ['b', 'r2'], ['c', 'r3']])), 'a')
    expect(of(p, 'b').approved?.round).toBe('r2')
    // The master's move of a thread he approved is refused, whichever round it names.
    expect(() => applyOps(p, [{ op: 'move', id: 'b', round: 'r3' }], 'master', 8)).toThrow(/is his to change now/)
    expect(() => applyOps(p, [{ op: 'addRound', id: 'r4' }, { op: 'move', id: 'b', round: 'r4' }], 'master', 8)).toThrow(/is his to change now/)
    // And should a document carry such a move (his own, or one made before this rule), b holds r2's place still.
    for (const to of ['r3', 'r4']) {
      const base = to === 'r4' ? applyOps(p, [{ op: 'addRound', id: 'r4' }], 'master', 8).plan : p
      const moved = { ...base, threads: base.threads.map((t) => (t.id === 'b' ? { ...t, round: to } : t)) }
      const rest = facts({ 's-a': { at: 'rest' } }, moved)
      expect(roundsToRelease(moved, rest)).toEqual([])
      expect(roundsToRelease(release(moved, 'r2', 9, 'host'), rest)).toEqual([])
      expect(roundRule(release(moved, 'r2', 9, 'host'), 'r3', rest).holding).toEqual(['b'])
    }
  })

  it('a master cannot free a later round by changing a round he approved: setRound, set and drop each leave it held', () => {
    const p = ran(start(plan([['r1', 'rest'], ['r2', 'press'], ['r3', 'rest']], [['a', 'r1'], ['b', 'r2'], ['c', 'r3']])), 'a')
    const rest = (q: RunPlan) => facts({ 's-a': { at: 'rest' } }, q)
    expect(() => applyOps(p, [{ op: 'setRound', id: 'r2', begins: 'rest' }], 'master', 8)).toThrow(/how a round begins is his/)
    const set = applyOps(p, [{ op: 'set', id: 'b', fields: { computer: 'mac' } }], 'master', 8).plan
    const dropped = applyOps(p, [{ op: 'drop', id: 'b' }], 'master', 8).plan
    for (const q of [set, dropped]) {
      expect(roundsToRelease(q, rest(q))).toEqual([])
      expect(roundsToRelease(release(q, 'r2', 9, 'host'), rest(q))).toEqual([])
    }
    // The dropped thread holds round 3 until he says: the wait line names the round; his Start now frees it.
    const r2 = release(dropped, 'r2', 9, 'him')
    expect(waitLineOf(r2, rest(r2))?.title).toBe('Round 3 waits for you')
    expect(dueItems(release(r2, 'r3', 10, 'him'), rest(r2))).toEqual(['c'])
    // His own drop frees it.
    const his = release(applyOps(p, [{ op: 'drop', id: 'b' }], 'him', 8).plan, 'r2', 9, 'him')
    expect(roundsToRelease(his, rest(his))).toEqual(['r3'])
  })

  it('his Hold keeps a round from its rule until he lets it go or takes the Hold off; a begun round has nothing to hold', () => {
    const p = ran(start(plan([['r1', 'rest'], ['r2', 'rest']], [['a', 'r1'], ['b', 'r2']])), 'a')
    const rest = facts({ 's-a': { at: 'rest' } }, p)
    const held = hold(p, 'r2', true, 7)
    expect(roundsToRelease(held, rest)).toEqual([])
    expect(viewOf(held, rest, () => null).rounds[1].state).toBe('paused')
    expect(roundsToRelease(hold(held, 'r2', false, 8), rest)).toEqual(['r2'])
    expect(dueItems(release(held, 'r2', 8, 'him'), rest)).toEqual(['b'])
    expect(() => hold(p, 'r1', true, 7)).toThrow(PlanRefused)
    expect(hold(p, 'r2', false, 7)).toBe(p)
  })

  it('a thread he never approved and that has not begun holds no round: an addition waiting for his press stalls nothing', () => {
    const p = ran(start(plan([['r1', 'rest'], ['r2', 'landed']], [['a', 'r1'], ['b', 'r2']])), 'a')
    const added = applyOps(p, [{ op: 'add', id: 'late', round: 'r1', thread: draft('Late') }], 'master', 8).plan
    const rest = facts({ 's-a': { at: 'rest' } }, added)
    expect(roundRule(added, 'r2', rest)).toEqual({ met: true, holding: [] })
    expect(roundsToRelease(added, rest)).toEqual(['r2'])
    // Once he approves it, it holds the round as any thread of his does; once begun, the same.
    const approved = approve(added, { items: ['late'] }, hashIn(added), 9, 'him', 'window').plan
    expect(roundRule(approved, 'r2', facts({ 's-a': { at: 'rest' } }, approved))).toEqual({ met: false, holding: ['late'] })
    // One he approved and the master then changed still holds: it waits for his press again, and he is shown it.
    const changed = applyOps(approved, [{ op: 'set', id: 'late', fields: { computer: 'mac' } }], 'master', 10).plan
    expect(roundRule(changed, 'r2', facts({ 's-a': { at: 'rest' } }, changed)).holding).toEqual(['late'])
  })

  it('the first round goes by rule only with a thread he approved in it', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1']])
    expect(roundsToRelease(p, facts({}, p))).toEqual([])
    const some = approve(p, { items: ['a'] }, hashIn(p), 5, 'him', 'window').plan
    expect(roundsToRelease(some, facts({}, some))).toEqual(['r1'])
  })
})

describe('states', () => {
  it('reads each thread state from the facts', () => {
    const p = plan([['r1', 'rest'], ['r2', 'press']], [['a', 'r1'], ['b', 'r1', { after: ['a'] }], ['c', 'r2']])
    const none = facts({}, p)
    expect(p.threads.map((t) => threadStateOf(p, t, none))).toEqual(['proposed', 'proposed', 'proposed'])
    const s = start(p)
    expect(s.threads.map((t) => threadStateOf(s, t, facts({}, s)))).toEqual(['due', 'waiting', 'waiting'])
    const moved = applyOps(s, [{ op: 'set', id: 'a', fields: { title: 'X' } }], 'master', 7).plan
    expect(threadStateOf(moved, of(moved, 'a'), facts({}, moved))).toBe('changed')
    const st = { ...s, threads: s.threads.map((t) => (t.id === 'a' ? { ...t, starting: { sessionId: 'x', host: 'box', at: 6 } } : t)) }
    expect(threadStateOf(st, of(st, 'a'), facts({}, st))).toBe('starting')
    const held = { ...s, threads: s.threads.map((t) => (t.id === 'a' ? { ...t, held: { why: 'w', at: 6 } } : t)) }
    expect(threadStateOf(held, of(held, 'a'), facts({}, held))).toBe('held')
    const r = ran(s, 'a')
    const at = (fact: RunFact) => threadStateOf(r, of(r, 'a'), facts({ 's-a': fact }, r))
    expect([at({ at: 'queued' }), at({ at: 'running' }), at({ at: 'rest' }), at({ at: 'gone' }), at({ at: 'rest', lands: true, landed: true })]).toEqual(['queued', 'running', 'rest', 'rest', 'landed'])
    expect(threadStateOf(r, of(r, 'a'), facts({}, r))).toBe('running')
    const dropped = applyOps(s, [{ op: 'drop', id: 'c' }], 'him', 9).plan
    expect(threadStateOf(dropped, of(dropped, 'c'), facts({}, dropped))).toBe('dropped')
  })

  it('reads the plan\'s five words', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1']])
    expect(planStateOf(p, facts({}, p))).toBe('proposed')
    expect(planStateOf({ ...p, hisRev: 3, masterSaw: 2 }, facts({}, p))).toBe('edited')
    expect(planStateOf({ ...p, hisRev: 3, masterSaw: 4 }, facts({}, p))).toBe('proposed')
    const s = start(p)
    expect(planStateOf(s, facts({}, s))).toBe('started')
    const r = ran(s, 'a', 'b')
    expect(planStateOf(r, facts({ 's-a': { at: 'running' }, 's-b': { at: 'rest' } }, r))).toBe('running')
    const rest = { 's-a': { at: 'rest' as const }, 's-b': { at: 'rest' as const } }
    expect(planStateOf(r, facts(rest, r))).toBe('started')
    expect(planStateOf(r, facts(rest, r, true))).toBe('done')
    // Ended with a thread that never ran: not done.
    expect(planStateOf(ran(s, 'a'), facts(rest, s, true))).toBe('started')
    const dropped = applyOps(ran(s, 'a'), [{ op: 'drop', id: 'b' }], 'him', 9).plan
    expect(planStateOf(dropped, facts(rest, dropped, true))).toBe('done')
  })

  it('gives a window the pick, the waits and the press owed', () => {
    const p = { ...start(plan([['r1', 'rest'], ['r2', 'press']], [['a', 'r1', { pick: { model: 'opus' } }], ['b', 'r1'], ['c', 'r1', { after: ['a'] }], ['d', 'r2']])), atOnce: 1 }
    const withNew = applyOps(p, [{ op: 'add', id: 'e', round: 'r2', thread: draft('E') }], 'master', 8).plan
    const view = viewOf(withNew, facts({}, withNew), (t) => t.pick ?? { model: 'recipe' })
    expect(view.state).toBe('started')
    expect(view.toApprove).toBe(1)
    expect(view.threads.map((t) => [t.id, t.state, t.pick?.model, t.ownPick, t.waits])).toEqual([
      ['a', 'due', 'opus', true, undefined],
      ['b', 'waiting', 'recipe', false, { atOnce: true }],
      ['c', 'waiting', 'recipe', false, { after: ['a'] }],
      ['d', 'waiting', 'recipe', false, { round: true }],
      ['e', 'proposed', 'recipe', false, undefined]
    ])
    expect(view.rounds).toEqual([
      { id: 'r1', state: 'released', holding: [], toApprove: 0 },
      { id: 'r2', state: 'press', holding: ['a', 'b', 'c'], toApprove: 1 }
    ])
    const r = ran(withNew, 'a')
    const runView = viewOf({ ...r, threads: r.threads.map((t) => (t.id === 'a' ? { ...t, runs: [{ ...t.runs[0], pick: { model: 'as-run' } }] } : t)) }, facts({ 's-a': { at: 'running' } }, r), () => null)
    expect(runView.threads[0]).toMatchObject({ state: 'running', pick: { model: 'as-run' }, sessionId: 's-a', host: 'box' })
  })
})

describe('waitLineOf', () => {
  it('says the plan before his Start, then each addition, change and round on his word after it, and nothing when nothing waits', () => {
    const p = plan([['r1', 'rest'], ['r2', 'press']], [['a', 'r1'], ['b', 'r2']])
    expect(waitLineOf(p, facts({}, p))).toEqual({ title: 'The run plan waits for your Start: 2 threads' })
    const started = start(p)
    expect(waitLineOf(started, facts({}, started))).toBeNull()
    const added = applyOps(started, [{ op: 'add', id: 'c', round: 'r1', thread: draft('C') }], 'master', 8).plan
    expect(waitLineOf(added, facts({}, added))).toEqual({ title: '1 added thread waits for you', detail: 'C' })
    const changed = applyOps(added, [{ op: 'set', id: 'b', fields: { computer: 'mac' } }], 'master', 9).plan
    expect(waitLineOf(changed, facts({}, changed))?.title).toBe('1 added thread and 1 changed thread wait for you')
    // r2 begins on his word: once r1 is at rest it is said by name; his own Hold on it is his and is not said.
    const done = ran(start(changed), 'a', 'c')
    const rest = facts({ 's-a': { at: 'rest' }, 's-c': { at: 'rest' } }, done)
    expect(waitLineOf(done, rest)).toEqual({ title: 'Round 2 waits for you' })
    expect(waitLineOf(hold(done, 'r2', true, 9), rest)).toBeNull()
  })

  it('puts a start the host could not make first, with its reason', () => {
    const p = start(plan([['r1', 'rest']], [['a', 'r1'], ['b', 'r1']]))
    const stuck = { ...p, threads: p.threads.map((t) => (t.id === 'a' ? { ...t, held: { why: 'no provider serves model "gone"', at: 6 } } : t)) }
    expect(waitLineOf(stuck, facts({}, stuck))).toEqual({ title: 'Look at the run plan: a thread could not start', detail: 'no provider serves model "gone"' })
  })
})

describe('waysNotes', () => {
  const bar = { opus: 9, sol: 0, rounds: 10 }
  const rules = { mode: 'rules' as const, opus: 9, sol: 0, rounds: 10 }
  const fable = { provider: 'claude' as const, model: 'claude-fable-5-2', reasoning: 'high' as const }
  const opus = { provider: 'claude' as const, model: 'claude-opus-5-5', reasoning: 'high' as const }

  it('says nothing for a row that runs his way', () => {
    expect(waysNotes(fable, null, false, rules, bar)).toEqual([])
    expect(waysNotes(fable, fable, true, rules, bar)).toEqual([])
  })

  it('names a model other than his recipe, an effort below High and a review under his bar', () => {
    expect(waysNotes(opus, fable, true, rules, bar)).toEqual(['Your recipe: Fable 5.2 High.'])
    expect(waysNotes({ ...fable, reasoning: 'medium' }, null, false, rules, bar)).toEqual(['Below your lowest effort (High).'])
    expect(waysNotes(fable, null, false, { mode: 'none' }, bar)).toEqual(['Your bar: Opus 9.'])
    expect(waysNotes(fable, null, false, { mode: 'own', opus: 7 }, bar)).toEqual(['Your bar: Opus 9.'])
    // With no bar of his, no review is his way too; so it is on a kind his bar does not govern (a look, a plan, research).
    expect(waysNotes(fable, null, false, { mode: 'none' }, null)).toEqual([])
    expect(waysNotes(fable, null, false, { mode: 'none' }, bar, false)).toEqual([])
  })

  it('reaches the view only for a row still to start', () => {
    const p = plan([['r1', 'rest']], [['a', 'r1', { pick: opus }], ['b', 'r1', { pick: opus }]])
    const begunPlan = ran(start(p), 'b')
    const view = viewOf(begunPlan, facts({ 's-b': { at: 'running' } }, begunPlan), (t) => t.pick ?? fable, bar)
    expect(view.threads.map((t) => t.notes)).toEqual([['Your recipe: Fable 5.2 High.'], undefined])
  })
})

describe('goWords and goRides', () => {
  it('takes his message whose first words are just go, and nothing quoted or forwarded in it', () => {
    for (const text of ['just go', 'Just go.', '  JUST GO!', 'just go, builds on Opus', 'just go\nand land it', 'Just go. Builds on Opus.']) expect(goWords(text), text).toBe(true)
  })

  it('refuses the words later on, inside another word, a quoted line and a forwarded block', () => {
    const refused = [
      "don't just go", 'please just go', 'just going to check', 'justgo', '',
      // Words that mean the opposite: a go only as a sentence of its own.
      'Just go ahead and walk me through the plan', 'just go over round 2 first', 'just go back to round 1', 'just go through it', 'just go check the box', 'just go — and land it',
      // A Tell draft that begins with just go: her words ride as a quote under the head line.
      'just go\n> Round 2 is ready; the builds can start.\nStart them.',
      // One that quotes it.
      'Tell the master\n> just go\nStart the builds.',
      '> just go',
      'just go\n<forwarded-message from="Reviews">\nstart it\n</forwarded-message>'
    ]
    for (const text of refused) expect(goWords(text), text).toBe(false)
  })

  it('lets a go ride only on a message that lands within a minute of his send', () => {
    expect(goRides(1_000, 1_000 + GO_QUEUE_MS)).toBe(true)
    expect(goRides(1_000, 1_001 + GO_QUEUE_MS)).toBe(false)
  })
})
