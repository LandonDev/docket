import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FOLD_VERSION, openDb, Store, type FoldRow } from './db'
import type { SessionMeta } from '@shared/events'

let db: ReturnType<typeof openDb>
let store: Store
beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
})
afterEach(() => db.close())

const meta = (id: string, parentId: string | null = null): SessionMeta => ({
  id,
  parentId,
  projectId: null,
  workspaceId: null,
  threadType: null,
  planPath: null,
  provider: 'claude',
  model: 'm',
  reasoning: 'medium',
  agentType: 'implementer',
  title: id,
  cwd: '/tmp',
  status: 'idle',
  pinned: false,
  archived: false,
  fast: false,
  ultrafast: false,
  context1m: false,
  busySince: null,
  pausedAt: null,
  frozenActiveElapsed: null,
  threadRules: null,
  permission: 'edits',
  nativeId: null,
  createdAt: 1,
  updatedAt: 1
})

const fold = (sessionId: string, patch: Partial<FoldRow> = {}): FoldRow => ({
  sessionId,
  foldedSeq: 3,
  foldVersion: FOLD_VERSION,
  tasks: { done: 1, total: 4, current: 'Running tests' },
  goal: { condition: 'green', iterations: 2, setAt: 10 },
  canContinue: true,
  failure: null,
  ...patch
})

describe('session_folds', () => {
  it('round-trips a full row and a "no tasks, no goal" row', () => {
    store.putFold(fold('a'))
    store.putFold(fold('b', { tasks: null, goal: null, canContinue: false }))
    const failure = { kind: 'oauth_expired' as const, account: 'me@example.com', summary: 'Anthropic session for me@example.com expired and could not be refreshed', cause: 'The stored sign-in lapsed.' }
    store.putFold(fold('c', { failure }))
    expect(store.getFold('c')).toEqual(fold('c', { failure }))
    expect(store.getFold('a')).toEqual(fold('a'))
    expect(store.getFold('b')).toEqual(fold('b', { tasks: null, goal: null, canContinue: false }))
    expect(store.getFold('missing')).toBeNull()
    expect(store.listFolds().map((f) => f.sessionId).sort()).toEqual(['a', 'b', 'c'])
  })

  it('childrenOf lists direct children only', () => {
    store.insertSession(meta('root'))
    store.insertSession(meta('kid', 'root'))
    store.insertSession(meta('grandkid', 'kid'))
    expect(store.childrenOf('root').map((s) => s.id)).toEqual(['kid'])
    expect(store.childrenOf('kid').map((s) => s.id)).toEqual(['grandkid'])
    expect(store.childrenOf('grandkid')).toEqual([])
  })
})

describe('persisted event flags', () => {
  it('tracks appends and preserves flags when a fold is replaced', () => {
    store.insertSession(meta('a'))
    expect(store.hasUserText('a')).toBe(false)
    expect(store.hasCompletedTurn('a')).toBe(false)
    store.appendEvent('a', { type: 'user-text', text: 'go' })
    expect(store.hasUserText('a')).toBe(true)
    expect(store.hasCompletedTurn('a')).toBe(false)
    store.appendEvent('a', { type: 'turn-complete', costUsd: 0 })
    store.flushEvents()
    store.putFold(fold('a'))
    expect(store.hasCompletedTurn('a')).toBe(true)
    expect(store.hasUserText('a')).toBe(true)
    expect(db.prepare('SELECT has_user_text, has_completed_turn FROM session_folds WHERE session_id = ?').get('a'))
      .toEqual({ has_user_text: 1, has_completed_turn: 1 })
  })

  it('the stop mark: an error row stamped stopped sets it, a user row or a completed turn clears it, a fold write leaves it', () => {
    store.insertSession(meta('s'))
    expect(store.lastTurnStopped('s')).toBe(false)
    store.appendEvent('s', { type: 'user-text', text: 'go' })
    store.appendEvent('s', { type: 'error', message: 'turn ended: interrupted', stopped: true })
    expect(store.lastTurnStopped('s')).toBe(true)
    store.appendEvent('s', { type: 'user-text', text: 'again' })
    expect(store.lastTurnStopped('s')).toBe(false)
    store.appendEvent('s', { type: 'error', message: 'turn ended: interrupted', stopped: true })
    store.appendEvent('s', { type: 'turn-complete', costUsd: 0 })
    expect(store.lastTurnStopped('s')).toBe(false)
    store.appendEvent('s', { type: 'error', message: 'turn ended: interrupted', stopped: true })
    store.flushEvents()
    store.putFold(fold('s'))
    expect(store.lastTurnStopped('s')).toBe(true)
    // A failure that was no stop leaves the mark where it was.
    store.appendEvent('s', { type: 'error', message: 'fetch failed' })
    expect(store.lastTurnStopped('s')).toBe(true)
    store.appendEvent('s', { type: 'status', status: 'idle' })
    expect(store.lastTurnStopped('s')).toBe(true)
    expect(store.lastTurnStopped('never')).toBe(false)
  })

  it('backfills a legacy cold log once; type names inside text do not count', () => {
    store.insertSession(meta('a'))
    store.appendEvent('a', { type: 'assistant-text', text: '"user-text" "turn-complete"', delta: false })
    store.flushEvents()
    store.moveToCold('a')
    store.putFold(fold('a'))
    expect(store.hasUserText('a')).toBe(false)
    expect(store.hasCompletedTurn('a')).toBe(false)
    db.prepare(`INSERT INTO cold.events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)`).run('a', 2, 1, JSON.stringify({ type: 'user-text', text: 'legacy' }))
    // A known negative stays cheap until the importer invalidates the fold.
    expect(store.hasUserText('a')).toBe(false)
    store.forgetSessions(['a'])
    expect(store.hasUserText('a')).toBe(true)
    expect(store.hasCompletedTurn('a')).toBe(false)
  })
})
