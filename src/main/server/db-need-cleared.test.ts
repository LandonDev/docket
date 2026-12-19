import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb, Store } from './db'
import type { SessionMeta } from '@shared/events'

/** A Needs you he cleared by hand (needEnds.ts `needCleared`): the record on the session row. */

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta => ({
  id,
  parentId: null,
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
  status: 'waiting',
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
  updatedAt: 1,
  ...patch
})

describe('sessions: need_cleared', () => {
  let dir: string
  let path: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'need-cleared-'))
    path = join(dir, 'app.db')
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('stores his press without editing the thread, and keeps it through a restart', () => {
    let db = openDb(path)
    let store = new Store(db)
    store.insertSession(meta('a'))
    const seen: (SessionMeta | null)[] = []
    store.observeSessionRows((change) => { if ('row' in change) seen.push(change.row) })
    const cleared = store.clearSessionNeed('a', { own: 'waiting', sends: ['item-1'] })
    expect(cleared?.clearedNeed).toEqual({ at: expect.any(Number), own: 'waiting', sends: ['item-1'] })
    expect(cleared).toMatchObject({ updatedAt: 1, status: 'waiting' })
    expect(seen.at(-1)?.clearedNeed?.own).toBe('waiting')
    // The same press again moves nothing.
    expect(store.clearSessionNeed('a', { own: 'waiting', sends: ['item-1'] })).toBeNull()
    expect(store.clearSessionNeed('gone', { own: 'waiting' })).toBeNull()
    db.close()

    db = openDb(path)
    store = new Store(db)
    expect(store.getSession('a')?.clearedNeed).toMatchObject({ own: 'waiting', sends: ['item-1'] })
    expect(store.listSessions().find((s) => s.id === 'a')?.clearedNeed?.own).toBe('waiting')
    db.close()
  })

  it('refuses a press about a status the thread no longer has', () => {
    const db = openDb(path)
    const store = new Store(db)
    store.insertSession(meta('a', { status: 'running' }))
    expect(store.clearSessionNeed('a', { own: 'waiting' })).toBeNull()
    expect(store.getSession('a')?.clearedNeed).toBeUndefined()
    db.close()
  })

  it('lets the next need show: the own mark lapses when the status moves, a title edit keeps it', () => {
    const db = openDb(path)
    const store = new Store(db)
    store.insertSession(meta('a'))
    store.insertSession(meta('b'))
    store.clearSessionNeed('a', { own: 'waiting', sends: ['item-1'] })
    store.clearSessionNeed('b', { own: 'waiting' })
    expect(store.updateSession('a', { title: 'renamed' })?.clearedNeed?.own).toBe('waiting')
    expect(store.updateSession('a', { status: 'running' })?.clearedNeed).toEqual({ at: expect.any(Number), sends: ['item-1'] })
    expect(store.updateSession('b', { status: 'running' })?.clearedNeed).toBeUndefined()
    // Waiting again is a new need.
    expect(store.updateSession('b', { status: 'waiting' })?.clearedNeed).toBeUndefined()
    expect(store.getSession('b')?.clearedNeed).toBeUndefined()
    expect(store.getSession('a')?.clearedNeed).toEqual({ at: expect.any(Number), sends: ['item-1'] })
    db.close()
  })

  it('lets a second card show: a card raised under the same waiting status drops the own mark, not the sends', () => {
    const db = openDb(path)
    const store = new Store(db)
    store.insertSession(meta('a'))
    store.insertSession(meta('b'))
    store.insertSession(meta('c'))
    store.clearSessionNeed('a', { own: 'waiting', sends: ['item-1'] })
    store.clearSessionNeed('b', { own: 'waiting' })
    store.clearSessionNeed('c', { sends: ['item-2'] })
    const before = store.getSession('a')!.updatedAt
    expect(store.needCardRaised('a')?.clearedNeed).toEqual({ at: expect.any(Number), sends: ['item-1'] })
    expect(store.needCardRaised('b')?.clearedNeed).toBeUndefined()
    expect(store.getSession('b')?.clearedNeed).toBeUndefined()
    expect(store.getSession('b')?.status).toBe('waiting')
    // No own clear to drop: nothing is written and nothing is told.
    expect(store.needCardRaised('c')).toBeNull()
    expect(store.needCardRaised('b')).toBeNull()
    expect(store.needCardRaised('no-such-thread')).toBeNull()
    expect(store.getSession('c')?.clearedNeed).toEqual({ at: expect.any(Number), sends: ['item-2'] })
    expect(store.getSession('a')!.updatedAt).toBe(before)
    db.close()
  })

  it('keeps the record as it was through a join that keeps the time (batch.ts `joinEarlier`)', () => {
    const store = new Store(openDb(path))
    store.insertSession(meta('a'))
    const cleared = store.clearSessionNeed('a', { own: 'waiting', sends: ['item-1'] })
    const joined = store.updateSession('a', { masterId: 'm', startedBy: 'm' }, { keepTime: true })
    expect(joined).toMatchObject({ masterId: 'm', updatedAt: 1, status: 'waiting' })
    expect(joined?.clearedNeed).toEqual(cleared?.clearedNeed)
    expect(store.getSession('a')?.clearedNeed).toEqual(cleared?.clearedNeed)
    // The same join with a status that moves drops the own mark and keeps the time and the sends.
    const moved = store.updateSession('a', { status: 'idle' }, { keepTime: true })
    expect(moved).toMatchObject({ updatedAt: 1, clearedNeed: { sends: ['item-1'] } })
    expect(moved?.clearedNeed?.own).toBeUndefined()
  })

  it('takes a clear back', () => {
    const db = openDb(path)
    const store = new Store(db)
    store.insertSession(meta('a'))
    store.clearSessionNeed('a', { own: 'waiting' })
    expect(store.clearSessionNeed('a', { own: 'waiting' }, true)?.clearedNeed).toBeUndefined()
    expect(store.clearSessionNeed('a', { own: 'waiting' }, true)).toBeNull()
    db.close()
  })

  it('adds the column to a database from before it', () => {
    let db = openDb(path)
    new Store(db).insertSession(meta('a'))
    db.exec('ALTER TABLE sessions DROP COLUMN need_cleared')
    db.close()
    db = openDb(path)
    const store = new Store(db)
    expect(store.getSession('a')?.clearedNeed).toBeUndefined()
    expect(store.clearSessionNeed('a', { own: 'waiting' })?.clearedNeed?.own).toBe('waiting')
    db.close()
  })
})
