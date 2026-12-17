import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { Etas } from './host'
import { recordRound, roundsFor } from './rounds'

it('hears child replies before the track filters them, freezes the rule and leaves the old count alone', () => {
  const db = new DatabaseSync(':memory:')
  const sessions = [
    { id: 'a', masterId: 'master', title: 'Test job' },
    { id: 'master', isMaster: true },
    { id: 'r', parentId: 'a', agentType: 'implementer' },
    { id: 'm', parentId: 'master', agentType: 'reviewer' }
  ].map((m) => ({ status: 'running', threadType: 'implementation', model: 'gpt-6.3-astra', provider: 'codex', ...m }) as unknown as SessionMeta)
  let emit!: (row: EventRow) => void
  let sol = 8
  let now = Date.UTC(2026, 11, 17)
  const etas = new Etas({
    db, now: () => now, children: (id) => sessions.filter((m) => m.masterId === id),
    meta: (id) => sessions.find((m) => m.id === id) ?? null,
    reviewRule: () => ({ opus: 9, sol, rounds: 2 }),
    readRows: async () => [],
    onEvent: (fn) => { emit = fn; return () => {} }
  })
  const off = etas.attach()
  const seq = new Map<string, number>()
  function row(sessionId: string, event: object) {
    seq.set(sessionId, (seq.get(sessionId) ?? 0) + 1)
    emit({ sessionId, ts: now += 60_000, event, seq: seq.get(sessionId) } as EventRow)
  }
  try {
    row('a', { type: 'user-text', text: '/council' })
    row('a', { type: 'status', status: 'running' })
    row('a', { type: 'agent-spawned', childSessionId: 'r' })
    sol = 9
    row('r', { type: 'user-text', text: 'Read it' })
    row('r', { type: 'assistant-text', delta: false, text: '8/10' })
    row('r', { type: 'turn-complete' })
    row('a', { type: 'turn-complete' })
    row('a', { type: 'status', status: 'idle' })
    row('master', { type: 'agent-spawned', childSessionId: 'm' })
    row('m', { type: 'user-text', text: 'Check Test job' })
    row('m', { type: 'assistant-text', delta: false, text: '9/10' })
    row('m', { type: 'turn-complete' })
    etas.landed('a')
    expect(roundsFor(db).of('a', 0, now)).toMatchObject([
      { by: 'own', low: 8, sol: 8, passed: 1 }, { by: 'master', low: 9, sol: 9, passed: 1 }
    ])
    expect(db.prepare("SELECT rounds FROM eta_runs WHERE session_id='a'").get()).toEqual({ rounds: 0 })
  } finally {
    off()
    db.close()
  }
})

it('recovers the previous completed turn when the first event after restart is a return', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE eta_runs(session_id, started_at, ended_at, clean);
    INSERT INTO eta_runs VALUES ('a',10,20,1);
    CREATE TABLE eta_landed(session_id,turn);
    CREATE TABLE eta_jobs(session_id,started_at,closed);
    INSERT INTO eta_jobs VALUES ('a',10,0);`)
  const meta = { id: 'a', masterId: 'boss', model: 'gpt' } as SessionMeta
  const store = roundsFor(db)
  store.observe({ meta: () => meta, children: () => [] }, {
    sessionId: 'a', seq: 9, ts: 25,
    event: { type: 'user-text', by: { kind: 'thread', sessionId: 'boss' }, text: 'Findings' }
  })
  expect(store.of('a', 0, 30)).toMatchObject([{ by: 'master', run_started: 10, review_ms: 5 }])
  db.close()
})

it('isolates a busy statistics file from the caller and warns only once', () => {
  const db = new DatabaseSync(':memory:')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    db.exec('PRAGMA query_only=ON')
    for (let i = 0; i < 2; i++) recordRound(db, () => {})
    expect(warn).toHaveBeenCalledTimes(1)
    db.exec('PRAGMA query_only=OFF')
    const heard = vi.fn()
    recordRound(db, heard)
    expect(heard).toHaveBeenCalledTimes(1)
  } finally {
    warn.mockRestore()
    db.close()
  }
})

it('fills the host store once on first open and marks rows from history', async () => {
  const db = new DatabaseSync(':memory:')
  const now = Date.now()
  db.exec(`CREATE TABLE settings(key PRIMARY KEY, value);
    CREATE TABLE sessions(id, parent_id, master_id, agent_type, thread_type, provider, model, reasoning, cwd, title,
      is_master, created_at, archived, updated_at, cold, thread_rules);
    CREATE TABLE events(session_id,ts,seq,payload);
    INSERT INTO sessions VALUES ('a',null,null,null,'implementation','codex','gpt','high','/repo','Job',0,${now-10},0,${now},0,null);`)
  const events = [
    { type: 'user-text', text: 'Review' }, { type: 'status', status: 'running' },
    { type: 'status-update', line: 'In review: reading' }, { type: 'status-update', line: 'Reviewed and ready to merge' },
    { type: 'turn-complete' }, { type: 'status', status: 'idle' }
  ]
  events.forEach((e, i) => db.prepare("INSERT INTO events VALUES ('a',?,?,?)").run(now - 10 + i, i + 1, JSON.stringify(e)))
  const rounds = roundsFor(db)
  expect(roundsFor(db)).toBe(rounds)
  await vi.waitFor(() => expect(db.prepare('SELECT count(*) AS n FROM settings').get()?.n).toBe(1))
  expect(rounds.of('a', 0, now)).toMatchObject([{ by: 'own', backfilled: 1, passed: 1 }])
  db.close()
})
