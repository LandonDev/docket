import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from '../db'
import { Jobs, type JobRow } from '../eta/jobs'
import { Rounds } from '../eta/rounds'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { Principal } from '@shared/capabilities'
import { FILLED_KEY, Ledger, type FillResult, beforeHereFor, factsOfWorkspace, firstLandingOf, isHisCall, startLedger } from './ledger'
import type { LedgerRow } from './facts'

const DAY = 86_400_000
const NOW = Date.now()
let db: ReturnType<typeof openDb>
let store: Store

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta => ({
  id,
  parentId: null,
  projectId: null,
  workspaceId: null,
  threadType: 'implementation',
  planPath: null,
  provider: 'claude',
  model: 'claude-fable-5-2',
  reasoning: 'high',
  agentType: 'implementer',
  title: id,
  cwd: '/tmp',
  status: 'idle',
  pinned: false,
  archived: false,
  fast: false,
  ultrafast: false,
  context1m: true,
  busySince: null,
  pausedAt: null,
  frozenActiveElapsed: null,
  threadRules: null,
  permission: 'edits',
  nativeId: null,
  createdAt: NOW - 3 * DAY,
  updatedAt: NOW - DAY,
  ...extra
})

const job = (id: string, extra: Partial<JobRow> = {}): JobRow => ({
  session_id: id,
  started_at: NOW - 2 * DAY,
  ended_at: NOW - DAY,
  closed: 1,
  end: 'landed',
  scope: 'lands',
  nth: 1,
  master_id: 'm',
  parent_id: null,
  type: 'implementation',
  family: 'fable',
  tier: 'high/fable-5-2',
  harness: 'claude',
  runs: 1,
  worked: 1,
  first_eta: null,
  first_at: null,
  half_eta: null,
  last_eta: null,
  silent: 0,
  backfilled: 0,
  ...extra
})

/** An event row at a given time: the store stamps its own, so the time is set after. */
function event(id: string, at: number, e: AgentEvent): void {
  store.appendEvent(id, e)
  store.flushEvents()
  db.prepare('UPDATE events SET ts=? WHERE session_id=? AND seq=(SELECT MAX(seq) FROM events WHERE session_id=?)').run(at, id, id)
}

const gate = (ok: boolean): AgentEvent => ({ type: 'notice', kind: 'gate', message: 'gate', gate: { step: 'typecheck', branch: 'b', ok, log: '', at: 0 } })
const review = (outcome: 'pass' | 'held', merged: boolean): AgentEvent => ({
  type: 'notice',
  kind: 'review',
  message: 'review',
  review: { runId: 'r', provider: 'codex', model: 'x', outcome, branch: 'b', target: 'master', blocking: [], minor: [], merged, pushed: merged }
})

const keys: Record<string, string> = {}
const ledger = (): Ledger => new Ledger(db, { environmentId: 'env', keyOf: (id) => keys[id] ?? 'code:wl_1', now: () => NOW })
const rows = (): LedgerRow[] => db.prepare('SELECT * FROM batch_ledger ORDER BY session_id, started_at').all() as unknown as LedgerRow[]

beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  store.insertSession(meta('m', { isMaster: true, threadType: 'orchestration' }))
})
afterEach(() => {
  vi.useRealTimers()
  db.close()
})

describe('born model', () => {
  it('keeps the first model and effort through a tune and a message pick', () => {
    store.insertSession(meta('a'))
    store.updateSession('a', { model: 'claude-opus-5-5', reasoning: 'xhigh' })
    expect(db.prepare('SELECT model, born_model, born_reasoning FROM sessions WHERE id=?').get('a')).toEqual({
      model: 'claude-opus-5-5',
      born_model: 'claude-fable-5-2',
      born_reasoning: 'high'
    })
  })
})

describe('his changes', () => {
  it('counts only a call from his window or his own client key', () => {
    const at = { desktop: true, peer: false }
    expect(isHisCall({ kind: 'local', ownWindow: true }, at)).toBe(true)
    expect(isHisCall({ kind: 'local' }, at)).toBe(false)
    expect(isHisCall({ kind: 'local', thread: 'a' }, at)).toBe(false)
    expect(isHisCall({ kind: 'local', ownWindow: true }, { desktop: true, peer: true })).toBe(false)
    const key = (audience: 'client' | 'mcp', caps: string[]): Principal => ({ kind: 'remote', keyId: 'k', name: 'k', audience, caps } as Principal)
    expect(isHisCall(key('client', ['approve']), at)).toBe(true)
    expect(isHisCall(key('mcp', ['approve']), at)).toBe(false)
    expect(isHisCall(key('client', ['read']), at)).toBe(false)
  })

  it('keeps a row for a batch thread only, and the ledger row reads the last model he chose', () => {
    store.insertSession(meta('a', { masterId: 'm' }))
    store.insertSession(meta('solo'))
    const l = ledger()
    expect(l.hisChange({ sessionId: 'a', kind: 'model', before: 'claude-fable-5-2', after: 'claude-opus-5-5', at: NOW - 1.5 * DAY })).toBe(true)
    expect(l.hisChange({ sessionId: 'solo', kind: 'model', before: 'x', after: 'y', at: NOW })).toBe(false)
    expect(l.hisChange({ sessionId: 'm', kind: 'model', before: 'x', after: 'y', at: NOW })).toBe(false)
    expect(db.prepare('SELECT COUNT(*) AS n FROM his_changes').get()).toEqual({ n: 1 })
    expect(l.record(job('a'))).toBe(true)
    expect(rows()[0].model_changed_to).toBe('claude-opus-5-5')
  })
})

describe('first landing', () => {
  it('reads the first gate and review of the job', () => {
    expect(firstLandingOf([{ kind: 'gate', gate: { ok: false } }, { kind: 'review', review: { merged: true } }], 'landed')).toBe('failed')
    expect(firstLandingOf([{ kind: 'gate', gate: { ok: true } }, { kind: 'review', review: { outcome: 'held', merged: false } }], 'landed')).toBe('held')
    expect(firstLandingOf([{ kind: 'gate', gate: { ok: true } }, { kind: 'review', review: { outcome: 'pass', merged: true } }], 'landed')).toBe('clean')
    expect(firstLandingOf([{ kind: 'gate', gate: { ok: true } }], 'landed')).toBe('clean')
    expect(firstLandingOf([{ kind: 'gate', gate: { step: 'release', ok: false } }], 'given-up')).toBe('none')
    expect(firstLandingOf([], 'report')).toBe('none')
  })
})

describe('the live write', () => {
  it('writes a root batch thread’s row from the records the host holds, once, a little after its job ends', () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    store.insertSession(meta('p', { masterId: 'm', threadType: 'prototype', createdAt: NOW - 4 * DAY }))
    store.insertSession(meta('a', { masterId: 'm', planThreadId: 'plan' }))
    store.insertSession(meta('sub', { masterId: 'm', parentId: 'a' }))
    const start = NOW - 2 * DAY
    event('a', start + 1000, gate(true))
    event('a', start + 2000, review('held', false))
    event('a', start + 3000, gate(true))
    event('a', start + 4000, review('pass', true))
    new Rounds(db)
    const round = db.prepare(
      `INSERT INTO eta_rounds (session_id, run_started, "by", how, began_at, review_ms, scores, type, family, backfilled) VALUES ('a', ?, ?, ?, ?, ?, '[]', 'implementation', 'fable', 0)`
    )
    round.run(start, 'own', 'council', start + 100, 600_000)
    round.run(start, 'own', 'council', start + 200, 1_200_000)
    round.run(start, 'master', 'order', start + 300, 5)
    db.prepare(`INSERT INTO batch_timeline (master_id, at, kind, session_id, payload) VALUES ('m', ?, 'limited', 'a', '{}')`).run(start + 500)
    // Its runs: one before the limit and none after it, so it never ran again.
    db.exec('CREATE TABLE eta_runs (session_id TEXT, started_at INTEGER)')
    db.prepare(`INSERT INTO eta_runs VALUES ('a', ?)`).run(start)
    store.setSetting('startAgain.retired.a', '{}')
    let heard: ((j: JobRow) => void) | null = null
    const l = startLedger(db, { environmentId: 'env', keyOf: () => 'code:wl_1', now: () => NOW, jobs: { onClosed: (fn) => ((heard = fn), () => {}) }, fillAfterMs: 1e9 })
    heard!(job('a'))
    heard!(job('sub', { parent_id: 'a', scope: 'agent' }))
    heard!(job('m', { scope: 'master', master_id: null }))
    expect(rows()).toEqual([])
    vi.advanceTimersByTime(10_000)
    const [r] = rows()
    expect(rows()).toHaveLength(1)
    expect(r).toMatchObject({
      env_id: 'env',
      session_id: 'a',
      master_id: 'm',
      workspace_key: 'code:wl_1',
      type: 'implementation',
      born_provider: 'claude',
      born_model: 'claude-fable-5-2',
      born_reasoning: 'high',
      context_1m: 1,
      end: 'landed',
      first_landing: 'held',
      review_rounds: 2,
      review_ms: 1_800_000,
      review_how: 'council',
      had_plan: 1,
      had_look: 1,
      limit_stops: 1,
      ran_again: 0,
      restarted_elsewhere: 1,
      model_changed_to: null
    })
    // Heard again (a restart's catch-up, a second close): the first row stands.
    expect(l.record(job('a'))).toBe(false)
    expect(factsOfWorkspace('code:wl_1')).toEqual([])
    expect(beforeHereFor('code:wl_1')).toBe('')
  })

  it('names his Stop: a stopped turn with no completed turn after it, or a stop he ended himself', () => {
    store.insertSession(meta('a', { masterId: 'm' }))
    store.insertSession(meta('b', { masterId: 'm' }))
    const start = NOW - 2 * DAY
    event('a', start + 1000, { type: 'error', message: 'Stopped', stopped: true })
    db.prepare(`INSERT INTO limit_stops (session_id, why, stopped_at, told) VALUES ('b', 'limit', ?, 2)`).run(start + 10)
    const l = ledger()
    l.record(job('a', { end: 'given-up' }))
    l.record(job('b', { end: 'accepted', scope: 'batch' }))
    expect(rows().map((r) => [r.session_id, r.end])).toEqual([
      ['a', 'stopped-by-him'],
      ['b', 'stopped-by-him']
    ])
  })
})

describe('the fill', () => {
  it('fills from the ETA jobs once, twice with no doubled row, and marks the database', async () => {
    new Jobs(db)
    for (const id of ['a', 'b', 'c']) store.insertSession(meta(id, { masterId: 'm' }))
    store.insertSession(meta('solo'))
    const put = db.prepare(
      `INSERT INTO eta_jobs (session_id, started_at, ended_at, closed, "end", scope, nth, master_id, type, family, tier, harness, runs, worked, silent, backfilled, recent, contribution)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'implementation', 'fable', 'high/fable-5-2', 'claude', 1, 1, 0, 1, 0, 0)`
    )
    put.run('a', NOW - 10 * DAY, NOW - 9 * DAY, 1, 'landed', 'lands', 'm')
    put.run('b', NOW - 5 * DAY, NOW - 4 * DAY, 1, 'given-up', 'lands', 'm')
    put.run('c', NOW - 2 * DAY, null, 0, null, 'lands', 'm')
    put.run('m', NOW - 10 * DAY, NOW - 3 * DAY, 1, 'batch', 'master', null)
    put.run('solo', NOW - 3 * DAY, NOW - 2 * DAY, 1, 'turn', 'solo', null)
    put.run('a', NOW - 100 * DAY, NOW - 95 * DAY, 1, 'landed', 'lands', 'm')
    // A row made before the born columns: its model is not invented.
    db.prepare(`UPDATE sessions SET born_model=NULL, born_reasoning=NULL WHERE id='b'`).run()
    const l = ledger()
    const done = await new Promise<FillResult>((resolve) => l.fill(resolve))
    expect(done).toMatchObject({ rows: 2, full: true })
    expect(JSON.parse(String((db.prepare('SELECT value FROM settings WHERE key=?').get(FILLED_KEY) as { value: string }).value))).toMatchObject({ rows: 2 })
    expect(rows().map((r) => [r.session_id, r.end, r.born_model, r.tier])).toEqual([
      ['a', 'landed', 'claude-fable-5-2', 'high/fable-5-2'],
      ['b', 'given-up', null, 'high/fable-5-2']
    ])
    expect(l.fillNow(NOW - 90 * DAY)).toBe(0)
    const again = await new Promise<FillResult>((resolve) => l.fill(resolve))
    expect(again).toEqual({ rows: 0, ms: expect.any(Number), longest: expect.any(Number), full: false })
    expect(rows()).toHaveLength(2)
  })

  it('says when it stops on an error, and writes no marker so the next boot tries again', async () => {
    db.exec('CREATE TABLE eta_jobs (id INTEGER PRIMARY KEY)')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const done = await new Promise<FillResult>((resolve) => ledger().fill(resolve))
    warn.mockRestore()
    expect(done).toMatchObject({ rows: 0, full: true, error: expect.stringContaining('no such column') })
    expect(db.prepare('SELECT 1 FROM settings WHERE key=?').get(FILLED_KEY)).toBeUndefined()
  })

  it('reads a workspace’s rows and masters, and gives fewer cases when a batch setting is gone', () => {
    const l = ledger()
    for (let i = 0; i < 8; i++) {
      const id = `t${i}`
      keys[id] = 'code:wl_2'
      store.insertSession(meta(id, { masterId: i < 4 ? 'm' : 'gone' }))
      l.record(job(id))
    }
    store.insertSession(meta('gone', { isMaster: true }))
    store.setSetting('batch:m', JSON.stringify({ rules: { land: 'as-they-finish' }, steps: [{ id: 'land', kind: 'land' }, { id: 'gate', kind: 'gate' }, { id: 'ship', kind: 'shell' }], finishedAt: NOW }))
    const step = db.prepare(`INSERT INTO batch_timeline (master_id, at, kind, session_id, payload) VALUES (?, ?, 'step', NULL, ?)`)
    step.run('m', NOW, JSON.stringify({ stepId: 'gate', stepStatus: 'failed' }))
    // A step the batch no longer names, and a batch whose setting is gone: counted nowhere.
    step.run('m', NOW, JSON.stringify({ stepId: 'old', stepStatus: 'failed' }))
    step.run('gone', NOW, JSON.stringify({ stepId: 'gate', stepStatus: 'passed' }))
    expect(l.rows('code:wl_2')).toHaveLength(8)
    expect(l.rows('code:wl_2', { days: 0.5 })).toHaveLength(0)
    const masters = l.masters('code:wl_2')
    expect(masters.find((m) => m.masterId === 'm')).toEqual({ masterId: 'm', steps: ['as-they-finish', 'gate', 'a shell step'], runs: { gate: { passed: 0, failed: 1 } }, threads: 4, finishedAt: NOW })
    expect(masters.find((m) => m.masterId === 'gone')).toMatchObject({ steps: null, runs: {}, finishedAt: null })
    expect(l.facts('code:wl_2').map((f) => f.id)).toEqual(['first-landing', 'models', 'changes'])
    expect(l.beforeHere('code:wl_3')).toBe('')
    expect(l.beforeHere('code:wl_2', { now: ['Limited now: none.'] }).split('\n')[2]).toBe('Limited now: none.')
  })

  it('counts every master’s threads in one query, as one query each did, newest first', () => {
    const l = ledger()
    const past = (masterId: string, ended: number): void => {
      store.insertSession(meta(`${masterId}-row`, { masterId }))
      expect(l.record(job(`${masterId}-row`, { master_id: masterId, ended_at: ended }))).toBe(true)
      // The ledger keeps the row of a thread deleted since; the count does not.
      db.prepare('DELETE FROM sessions WHERE id=?').run(`${masterId}-row`)
    }
    store.insertSession(meta('sub', { isMaster: true, masterId: 'm' }))
    past('m', NOW - 3 * DAY)
    past('none', NOW - DAY)
    past('sub', NOW - 2 * DAY)
    store.insertSession(meta('plain', { masterId: 'm' }))
    store.insertSession(meta('archived', { masterId: 'm', archived: true }))
    store.insertSession(meta('moved', { masterId: 'm' }))
    db.prepare(`UPDATE sessions SET moved_to='{}' WHERE id='moved'`).run()
    store.insertSession(meta('child', { masterId: 'm', parentId: 'plain' }))
    store.insertSession(meta('of-sub', { masterId: 'sub' }))
    store.insertSession(meta('elsewhere', { masterId: 'not-past' }))

    const prepare = vi.spyOn(db, 'prepare')
    const masters = l.masters('code:wl_1')
    const counts = prepare.mock.calls.filter(([sql]) => sql.includes('FROM sessions'))
    prepare.mockRestore()
    expect(counts).toHaveLength(1)
    expect(masters.map((m) => [m.masterId, m.threads])).toEqual([['none', 0], ['sub', 1], ['m', 4]])
    const one = db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE master_id=? AND parent_id IS NULL')
    for (const m of masters) expect(m.threads).toBe((one.get(m.masterId) as { n: number }).n)
  })

  it('asks sessions nothing for a workspace with no past masters', () => {
    const l = ledger()
    const prepare = vi.spyOn(db, 'prepare')
    expect(l.masters('code:wl_empty')).toEqual([])
    const asked = prepare.mock.calls.filter(([sql]) => sql.includes('FROM sessions'))
    prepare.mockRestore()
    expect(asked).toEqual([])
  })
})
