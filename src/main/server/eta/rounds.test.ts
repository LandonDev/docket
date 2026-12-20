import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { replayRounds, Rounds, type RoundRow } from './rounds'
import { foldTrack, newTrack, type Track } from './track'
import { setOpenReviewCheck, setSeatCheck } from '../reviews/seats'

const min = 60_000
const at = (n: number) => (100 + n) * min
const by = { kind: 'thread', sessionId: 'boss' }

function rig() {
  const db = new DatabaseSync(':memory:')
  const metas = new Map<string, SessionMeta>()
  const tracks = new Map<string, Track>()
  const rounds = new Rounds(db, {
    meta: (id) => metas.get(id) ?? null,
    children: (id) => [...metas.values()].filter((m) => m.masterId === id),
    reviewRule: () => ({ opus: 9, sol: 8, rounds: 2 })
  })
  function add(id: string, more: Partial<SessionMeta>) {
    metas.set(id, { id, createdAt: at(0), model: 'gpt-6.3-astra', title: 'The blue job', cwd: '/repo', ...more } as SessionMeta)
    tracks.set(id, newTrack())
  }
  add('boss', { isMaster: true })
  add('a', { masterId: 'boss', cwd: '/worktrees/blue-job' })
  add('b', { masterId: 'boss', title: 'The red job' })
  function row(id: string, n: number, raw: Record<string, unknown>) {
    const e = raw as AgentEvent
    const meta = metas.get(id)!
    const t = tracks.get(id)!
    rounds.saw(meta, e, at(n))
    foldTrack(t, e, at(n))
    rounds.onRow(meta, e, at(n), t)
  }
  function start(id: string, n: number, text = '', extra = {}) {
    row(id, n, { type: 'user-text', text, ...extra })
    row(id, n, { type: 'status', status: 'running' })
  }
  function stop(id: string, n: number) {
    row(id, n, { type: 'turn-complete' })
    row(id, n, { type: 'status', status: 'idle' })
  }
  function spawn(parent: string, id: string, n: number, prompt = '', extra = {}) {
    add(id, { parentId: parent, cwd: metas.get(parent)!.cwd, agentType: 'reviewer', ...extra })
    row(parent, n, { type: 'agent-spawned', childSessionId: id })
    start(id, n, prompt)
  }
  function reply(id: string, n: number, text: string) {
    row(id, n, { type: 'assistant-text', delta: false, text })
    stop(id, n)
  }
  const all = (id = 'a') => rounds.of(id, 0, at(100))
  const land = (n: number) => row('a', n, { type: 'tool-call', name: 'merge_branch', callId: 'k' })
  return { db, row, rounds, start, stop, spawn, reply, all, land }
}

describe('review events', () => {
  it('stands down for the seats of a review the host runs: the engine records those rounds itself', () => {
    const r = rig()
    setSeatCheck((id) => id.startsWith('rv-'))
    try {
      r.start('a', 0, 'Build it')
      r.spawn('a', 'rv-1-1-0', 1, '<review>', { cwd: '/trees/review-1' })
      r.reply('rv-1-1-0', 4, '9/10')
      expect(r.all()).toEqual([])
      expect(r.rounds.live('a')).toBeNull()
    } finally {
      setSeatCheck(null)
    }
  })

  it('joins untyped council seats, fills only missing scores and stops the fix clock on landing', () => {
    const r = rig()
    const events: RoundRow[] = []
    r.rounds.onRound((row) => events.push(row))
    r.start('a', 0, '/council, stop after 4 rounds')
    r.spawn('a', 'one', 1, '', { agentType: 'implementer', model: 'claude-opus-5-5' })
    r.spawn('a', 'two', 2, '', { agentType: 'implementer' })
    r.reply('one', 4, '7.5/10')
    expect(r.rounds.live('a')?.ended_at).toBeNull()
    r.reply('two', 6, 'no score')
    expect(r.rounds.live('a')).toBeNull()
    r.row('a', 7, { type: 'status-update', line: 'In review: at 7.5 and 9 of 10' })
    r.land(8)
    expect(r.all()).toMatchObject([{ by: 'own', how: 'council', cap: 4, review_ms: 5 * min, fix_ms: 2 * min,
      low: 7.5, gap: 1.5, passed: 0, scores: [{ score: 7.5, pass: 9 }, { score: 9, pass: 8 }] }])
    expect(events.map((e) => [e.ended_at, e.fixed_at])).toEqual([[null, null], [at(6), null], [at(6), at(8)]])
  })

  it('times the same reviewer twice, ignores deltas and keeps only the final answer', () => {
    const r = rig()
    r.start('a', 0, '/sol-loop')
    r.spawn('a', 'one', 1)
    r.row('one', 2, { type: 'assistant-text', text: '9/10', delta: false })
    r.reply('one', 2, 'VERDICT: CHANGES\nSCORE: 6\nS1 [nit] red')
    r.start('one', 3)
    r.row('one', 4, { type: 'assistant-text', text: '7/10', delta: true })
    r.row('one', 4, { type: 'tool-call', name: 'report_findings', input: { findings: [] } })
    r.reply('one', 5, 'VERDICT: APPROVE')
    r.stop('a', 6)
    expect(r.all()).toMatchObject([
      { how: 'sol-loop', low: 6, passed: 0, findings: 1, fixed_at: at(3) },
      { low: null, gap: null, passed: 1, findings: 0, scores: [{ score: null }] }
    ])
    expect(JSON.stringify(r.db.prepare('select * from eta_rounds').all())).not.toContain('nit')
  })

  it('counts status-only passes, excluding time on pause', () => {
    const r = rig()
    r.start('a', 0)
    const status = (n: number, line: string) => r.row('a', n, { type: 'status-update', line })
    status(1, 'In review: reading')
    r.row('a', 2, { type: 'status', status: 'paused' })
    r.row('a', 6, { type: 'status', status: 'running' })
    status(7, 'In review, second pass: reading')
    status(9, 'Reviewed and ready to merge')
    r.stop('a', 12)
    expect(r.all()).toMatchObject([{ review_ms: 2 * min }, { passed: 1, fix_ms: 3 * min }])
  })

  it('uses a named master reviewer for just its target and measures the following turn', () => {
    const r = rig()
    for (const id of ['a', 'b']) {
      r.start(id, 0)
      r.stop(id, 10)
    }
    r.spawn('boss', 'one', 11, 'Review blue-job', { agentType: 'explorer' })
    r.reply('one', 12, '7/10')
    for (const id of ['a', 'b']) {
      r.start(id, 13, 'Again', { by })
      r.stop(id, 20)
    }
    expect(r.all()).toMatchObject([{ by: 'master', how: 'reviewer', low: 7, passed: 0, run_started: at(0),
      review_ms: 3 * min, fix_ms: 7 * min, fixed_at: at(20) }])
    expect(r.all('b')).toMatchObject([{ by: 'master', low: null, passed: null }])
  })

  it('keeps a plain order separate, ignores steers and takes a score from the master alone', () => {
    const r = rig()
    r.start('a', 0)
    r.row('a', 1, { type: 'user-text', by, text: 'review', steerId: 'x' })
    r.stop('a', 2)
    r.start('a', 4, 'New task', { by })
    r.stop('a', 5)
    r.start('a', 8, 'Findings. Opus 8/10', { by })
    r.stop('a', 9)
    r.rounds.landed('a', at(10))
    r.start('a', 11, 'review', { by })
    expect(r.all()).toMatchObject([{ how: 'order' }, { how: 'reviewer', gap: 1, passed: 0 }])
  })

  it('records a silent pass only for a named child when it lands', () => {
    const r = rig()
    r.start('a', 0)
    r.stop('a', 2)
    r.spawn('boss', 'one', 3, 'Review The blue job')
    r.reply('one', 4, '9/10')
    r.rounds.landed('a', at(5))
    r.rounds.landed('a', at(6))
    expect(r.all()).toMatchObject([{ by: 'master', passed: 1, low: 9, fixed_at: at(4) }])
  })

  it.each([['pass', 1], ['held', 0], ['timeout', null], ['failed', null], ['merged-anyway', 1]] as const)('uses only the merge notice for %s', (outcome, passed) => {
    const r = rig()
    r.start('a', 0, '/council')
    r.land(1)
    r.spawn('a', 'one', 2, 'Review')
    r.reply('one', 3, '6/10')
    r.row('a', 4, { type: 'notice', kind: 'review', review: { outcome, model: 'gpt', reviewerId: 'one', blocking: [{}], minor: [{}] } })
    r.stop('a', 6)
    expect(r.all()).toMatchObject([{ by: 'merge', began_at: at(2), review_ms: 2 * min, findings: 2, low: null, passed, fix_ms: outcome === 'held' ? 2 * min : 0 }])
  })

  it('does not count red gates or skipped reads', () => {
    const r = rig()
    r.start('a', 0)
    r.land(1)
    r.row('a', 2, { type: 'notice', kind: 'gate' })
    r.row('a', 3, { type: 'notice', kind: 'review', review: { outcome: 'skipped' } })
    expect(r.all()).toEqual([])
  })
})

it('replays both logs without copying text, inventing a score or overwriting live rows', async () => {
  const source = new DatabaseSync(':memory:')
  const target = new DatabaseSync(':memory:')
  source.exec(`ATTACH ':memory:' AS cold;
    CREATE TABLE sessions(id, parent_id, master_id, agent_type, thread_type, provider, model, reasoning, cwd, title,
      is_master, created_at, archived, updated_at, cold, thread_rules);
    CREATE TABLE events(session_id,ts,seq,payload);
    CREATE TABLE cold.events(session_id,ts,seq,payload);
    INSERT INTO sessions VALUES ('a',null,'boss',null,'implementation','codex','gpt','high','/repo','The job',0,1,0,100,0,null),
      ('r','a',null,'reviewer',null,'codex','gpt','high','/repo','Reviewer',0,3,1,80,1,null);`)
  function event(id: string, n: number, type: string, more = {}) {
    source.prepare(`INSERT INTO ${id === 'r' ? 'cold.' : ''}events VALUES (?,?,?,?)`).run(id,n,n,JSON.stringify({ type, ...more }))
  }
  event('a', 1, 'user-text', { text: '/sol-loop 3 rounds at most' })
  event('a', 2, 'status', { status: 'running' })
  event('a', 3, 'agent-spawned', { childSessionId: 'r' })
  event('r', 4, 'user-text', { text: 'Review this' })
  event('r', 5, 'assistant-text', { delta: false, text: 'SECRET 8.5/10' })
  event('r', 6, 'turn-complete')
  event('a', 7, 'tool-call', { name: 'merge_branch', callId: 'k' })
  event('a', 8, 'notice', { kind: 'review', review: { model: 'gpt', outcome: 'held', blocking: ['SECRET'] } })
  event('a', 9, 'turn-complete')
  event('a', 10, 'status', { status: 'idle' })
  event('a', 14, 'user-text', { by, text: 'Findings from review' })
  event('a', 15, 'status', { status: 'running' })
  event('a', 16, 'turn-complete')
  event('a', 17, 'status', { status: 'idle' })
  source.exec('PRAGMA query_only=ON')
  const store = await replayRounds(source, target, 100)
  const rows = store.of('a', 0, 100)
  expect(rows).toMatchObject([
    { by: 'own', how: 'sol-loop', cap: 3, low: 8.5, gap: -0.5, review_ms: 3, fix_ms: 1, backfilled: 1 },
    { by: 'merge', low: null, passed: 0, findings: 1 },
    { by: 'master', low: null, passed: 0, review_ms: 4, fix_ms: 2 }
  ])
  expect(JSON.stringify(rows)).not.toContain('SECRET')
  target.exec('UPDATE eta_rounds SET backfilled=0, low=9 WHERE id=1')
  await replayRounds(source, target, 100)
  expect(store.of('a', 0, 100).map((r) => r.low)).toEqual([9, null, null])
  source.close()
  target.close()
})

it('finds a named silent pass when a batch closes without a landing', () => {
  const r = rig()
  r.start('a', 0)
  r.stop('a', 1)
  r.spawn('boss', 'one', 2, 'Review The blue job')
  r.reply('one', 4, '9/10')
  r.db.exec('CREATE TABLE eta_jobs(session_id,started_at,ended_at,closed)')
  r.db.prepare("INSERT INTO eta_jobs VALUES ('a',?,?,1)").run(at(0), at(1))
  expect(r.all()).toMatchObject([{ by: 'master', passed: 1, ended_at: at(4), review_ms: 3 * min }])
})

it('matches a new status to the same burst and ignores a previous reviewer’s score on reuse', () => {
  const r = rig()
  r.start('a', 0)
  r.row('a', 1, { type: 'status-update', line: 'In review: first pass' })
  r.spawn('a', 'one', 2, '', { agentType: 'explorer' })
  r.reply('one', 3, '7/10')
  r.start('one', 6)
  r.row('a', 7, { type: 'status-update', line: 'In review, second pass: reading' })
  r.reply('one', 9, 'Nothing to add.')
  r.stop('a', 10)
  expect(r.all()).toMatchObject([{ low: 7 }, { low: null }])
})

it('does not infer a pass or assign unnamed marks to two different reviewers', () => {
  const r = rig()
  r.start('a', 0, 'council')
  r.spawn('a', 'one', 1, '', { model: 'claude-opus' })
  r.spawn('a', 'two', 2)
  r.reply('one', 3, 'No score')
  r.reply('two', 4, 'No score')
  r.row('a', 5, { type: 'status-update', line: 'In review: at 8 and 9 of 10' })
  expect(r.all()).toMatchObject([{ passed: null, low: 8, gap: null, scores: [
    { seat: 'opus', score: null }, { seat: 'gpt', score: null }, { seat: null, score: 8 }, { seat: null, score: 9 }
  ] }])
  r.row('a', 6, { type: 'status-update', line: 'In review: Opus 9/10' })
  expect(r.all()[0].passed).toBeNull()
})

it('keeps plain requests separate from review failures and respects a clean return', () => {
  const r = rig()
  r.start('a', 0)
  r.stop('a', 1)
  r.start('a', 2, 'Please fix the label', { by })
  r.stop('a', 3)
  r.start('a', 4, 'No blocking findings. Opus 9/10', { by })
  expect(r.all()).toMatchObject([{ how: 'order', passed: null }, { how: 'reviewer', passed: 1 }])
})

describe('a review the engine runs', () => {
  const kept = (began: number, ended: number | null) => ({
    review_id: 'rv1', by: 'own' as const, how: 'council' as const, began_at: began, ended_at: ended, fixed_at: null, review_ms: ended === null ? null : ended - began,
    fix_ms: null, scores: [{ seat: 'opus', model: 'claude-opus-5-5', score: ended === null ? null : 8, pass: 9 }], low: ended === null ? null : 8, gap: null, passed: null, findings: 0, cap: null
  })
  const metaA = { id: 'a', masterId: 'boss', createdAt: at(0), model: 'gpt-6.3-astra', title: 'The blue job', cwd: '/worktrees/blue-job' } as SessionMeta

  it('guesses nothing from the thread while the engine reviews it, when the status line comes after the engine began', () => {
    const r = rig()
    setOpenReviewCheck((id) => id === 'a')
    try {
      r.start('a', 0)
      r.rounds.kept(metaA, kept(at(1), null))
      r.row('a', 2, { type: 'status-update', line: 'In review, round 1: Opus 8, Astra reading' })
      r.spawn('a', 'helper', 3, 'review the diff', { agentType: 'reviewer' })
      r.reply('helper', 4, '9/10')
      r.rounds.kept(metaA, kept(at(1), at(5)))
      r.row('a', 6, { type: 'status-update', line: 'In review, round 1: Opus 8, Astra 9' })
      expect(r.all().map((row) => [row.review_id, row.began_at, row.ended_at, row.low])).toEqual([['rv1', at(1), at(5), 8]])
    } finally {
      setOpenReviewCheck(null)
    }
  })

  it('lets the engine take the place of a round guessed from the status line before the engine began', () => {
    const r = rig()
    r.start('a', 0)
    r.row('a', 1, { type: 'status-update', line: 'In review, round 1: Opus reading' })
    expect(r.all()).toHaveLength(1)
    setOpenReviewCheck((id) => id === 'a')
    try {
      r.rounds.kept(metaA, kept(at(2), null))
      r.row('a', 3, { type: 'status-update', line: 'In review, round 1: Opus 8' })
      r.rounds.kept(metaA, kept(at(2), at(4)))
      expect(r.all().map((row) => [row.review_id, row.began_at, row.ended_at])).toEqual([['rv1', at(2), at(4)]])
    } finally {
      setOpenReviewCheck(null)
    }
  })
})
