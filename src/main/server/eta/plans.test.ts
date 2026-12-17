import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { planShares, plansFor, whyAt, whyOf, WHY_PAIR_MS } from './plans'
import { kindOf } from './kinds'
import type { Track, TrackStep } from './track'

const T0 = 1_800_000_000_000
const DAY = 24 * 60 * 60_000
const meta = { id: 's1', threadType: 'implementation', model: 'gpt-6.3-astra', provider: 'codex' }
const track = (...names: [string, number | null][]): Pick<Track, 'steps' | 'run' | 'words'> => ({
  steps: names.map(([name, minutes]): TrackStep => ({ name, kind: kindOf(name), status: 'pending', ...(minutes ? { est: { minutes, worked: 0, at: T0 } } : {}) })),
  run: { startedAt: T0 } as Track['run'],
  words: 4
})

describe('the plans a thread said', () => {
  it('keeps a staged list as numbers, and reads the newest and a span back', () => {
    const db = new DatabaseSync(':memory:')
    const plans = plansFor(db)
    expect(plansFor(db)).toBe(plans)
    const first = plans.said(meta, track(['Build it', 30], ['Review round 1', 10], ['Fixes, round 1', 8], ['Land', 4]), T0 + 1, 'first')
    expect(plans.latest('s1')).toEqual({ id: first, sessionId: 's1', runStarted: T0, at: T0 + 1, kind: 'first', buildMin: 30, reviewMin: 10, fixMin: 8, landMin: 4, rounds: 1, tasks: 4, why: null, asked: null, words: 4, family: 'gpt', harness: 'codex' })
    plans.said(meta, track(['Build it', 45], ['Review round 1', 10], ['Fixes, round 1', 8], ['Land', 4]), T0 + 9, 'restate', { why: 'harder', asked: 7 })
    expect(plans.latest('s1')).toMatchObject({ kind: 'restate', buildMin: 45, why: 'harder', asked: 7 })
    expect(plans.of('s1', T0, T0 + 5).map((p) => p.kind)).toEqual(['first'])
    expect(plans.of('s1', T0, T0 + 10).map((p) => p.kind)).toEqual(['first', 'restate'])
    // No text is kept: every column but the keys is a number or a class.
    const cols = (db.prepare(`SELECT name, type FROM pragma_table_info('eta_plans')`).all() as { name: string; type: string }[]).filter((c) => c.type === 'TEXT').map((c) => c.name)
    expect(cols).toEqual(['session_id', 'kind', 'why', 'family', 'harness'])
  })

  it('keeps a parent\'s minutes and a master\'s plan apart from what a thread said itself, and keeps no plan without minutes', () => {
    const plans = plansFor(new DatabaseSync(':memory:'))
    expect(plans.said(meta, track(['Build it', null]), T0, 'first')).toBeNull()
    plans.said({ ...meta, id: 'kid', parentId: 's1' }, null, T0, 'parent', { staged: { build: 10, review: 0, fixes: 0, landing: 0, rounds: 0, tasks: 1 } })
    plans.said({ ...meta, id: 'boss', isMaster: true }, null, T0, 'master', { staged: { build: 120, review: 0, fixes: 0, landing: 0, rounds: 0, tasks: 3 } })
    expect(plans.latest('kid')).toBeNull()
    expect(plans.of('kid', 0, T0)[0]).toMatchObject({ kind: 'parent', buildMin: 10, runStarted: 0 })
    expect(plans.of('boss', 0, T0)[0]).toMatchObject({ kind: 'master', buildMin: 120, tasks: 3 })
  })

  it('prunes rows past ninety days and those of threads that are gone', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY); INSERT INTO sessions VALUES ('s1')`)
    const plans = plansFor(db)
    const t = track(['Build it', 30])
    plans.said(meta, t, T0 - 91 * DAY, 'first')
    plans.said(meta, t, T0, 'restate')
    plans.said({ ...meta, id: 'gone' }, t, T0, 'first')
    plans.prune(T0)
    expect(db.prepare(`SELECT session_id, at FROM eta_plans`).all()).toEqual([{ session_id: 's1', at: T0 }])
  })

  it('reads the class of a restatement\'s reason from the status posted beside it', () => {
    expect(whyOf('Scope grew: the phone needs the same change')).toBe('scope')
    expect(whyOf('The parser rewrite is harder than it looked; two tests fail')).toBe('harder')
    expect(whyOf('Round 1 findings are in: three to fix')).toBe('findings')
    expect(whyOf('Blocked: waiting on the gate queue')).toBe('blocked')
    expect(whyOf('Halfway through the tokenizer')).toBe('other')
    expect(whyOf('  ')).toBeNull()
    expect(whyAt({ line: 'Scope grew', at: T0 + WHY_PAIR_MS }, T0)).toBe('scope')
    expect(whyAt({ line: 'Scope grew', at: T0 - WHY_PAIR_MS }, T0)).toBe('scope')
    expect(whyAt({ line: 'Scope grew', at: T0 + WHY_PAIR_MS + 1 }, T0)).toBeNull()
    expect(whyAt(null, T0)).toBeNull()
  })

  it('keeps a first list given a task at a time as one row of its run', () => {
    const db = new DatabaseSync(':memory:')
    const plans = plansFor(db)
    const a = plans.said(meta, track(['Build it', 30], ['Land', null]), T0 + 1, 'first')
    const b = plans.said(meta, track(['Build it', 30], ['Land', 4]), T0 + 2, 'first', { asked: 3 })
    expect(b).toBe(a)
    expect(plans.of('s1', 0, T0 + DAY)).toEqual([expect.objectContaining({ kind: 'first', at: T0 + 1, buildMin: 30, landMin: 4, asked: 3 })])
    // A later run's first list is its own.
    plans.said(meta, { ...track(['Build more', 9]), run: { startedAt: T0 + DAY } as Track['run'] }, T0 + DAY + 1, 'first')
    expect(plans.of('s1', 0, T0 + 2 * DAY).map((p) => p.buildMin)).toEqual([30, 9])
  })

  it('reports the shares the briefs are judged by, per model and version of the words, and nothing from a table not yet made', () => {
    const db = new DatabaseSync(':memory:')
    expect(planShares(db, T0, 14)).toEqual([])
    const plans = plansFor(db)
    db.exec(`
      CREATE TABLE eta_runs (session_id TEXT, ended_at INTEGER, started_at INTEGER, type TEXT, family TEXT, batch INTEGER, first INTEGER, said INTEGER, words INTEGER, level REAL);
      CREATE TABLE eta_asks (id INTEGER PRIMARY KEY, at INTEGER, why TEXT, family TEXT, words INTEGER, answered_at INTEGER);
      INSERT INTO eta_runs VALUES ('s1', ${T0 + 5}, ${T0}, 'implementation', 'gpt', 1, 1, 40, 4, 0.8), ('s2', ${T0 + 5}, ${T0}, 'implementation', 'gpt', 1, 1, NULL, 4, NULL),
        ('s3', ${T0 + 5}, ${T0}, 'implementation', 'gpt', 1, 1, 30, 4, 0.6), ('old', ${T0 - 20 * DAY}, ${T0 - 21 * DAY}, 'implementation', 'gpt', 1, 1, 30, 4, 0.2), ('c', ${T0 + 5}, ${T0}, 'chat', 'gpt', 0, 1, 30, 4, 0.2);
      INSERT INTO eta_asks (at, why, family, words, answered_at) VALUES (${T0}, 'findings', 'gpt', 4, ${T0 + 1}), (${T0}, 'scope', 'gpt', 4, NULL), (${T0}, 'first', 'gpt', 4, ${T0 + 1});
    `)
    plans.said(meta, track(['Build it', 30], ['Land', 4]), T0 + 1, 'first')
    plans.said({ ...meta, id: 's3' }, track(['Build it', 30]), T0 + 1, 'first')
    expect(planShares(db, T0 + DAY, 14)).toEqual([{ family: 'gpt', words: 4, minutes: { n: 2, of: 3 }, staged: { n: 1, of: 2 }, events: { n: 1, of: 2 }, level: 0.8, runs: 2 }])
  })
})
