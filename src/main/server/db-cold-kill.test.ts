import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { createAwayHistory } from './awayHistory'
import { ColdMover } from './cold'
import { coldPathFor, openDb, Store } from './db'
import type { SqlParam } from './dbWorkers'
import { Ledger } from './playbook/ledger'

/**
 * A host killed while a thread's rows move between the two event files.
 * SQLite commits a transaction over two WAL files one file at a time, the
 * hot one first, so a kill inside one COMMIT leaves the hot file as after it
 * and the cold file as before it. Both files are copied on each side of every
 * COMMIT here, and each state a kill could leave is opened as the next start
 * would open it.
 */

const N = 10
const all = Array.from({ length: N }, (_, i) => i + 1)
let root: string
const opened: DatabaseSync[] = []
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'tc-cold-kill-'))))
afterEach(() => {
  for (const d of opened.splice(0)) d.close()
  rmSync(root, { recursive: true, force: true })
})

const open = (path: string): { db: DatabaseSync; store: Store } => {
  const db = openDb(path)
  opened.push(db)
  return { db, store: new Store(db) }
}
const meta = (id: string): SessionMeta =>
  ({
    id, parentId: null, projectId: null, workspaceId: 'w1', threadType: 'chat', planPath: null, provider: 'claude', model: 'm', reasoning: 'medium',
    agentType: 'implementer', title: id, cwd: '/tmp', status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false,
    busySince: null, pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1
  }) as unknown as SessionMeta

/** An archived thread of N rows, every one a turn a search finds but the fourth, an away notice. */
function seed(path: string): { db: DatabaseSync; store: Store } {
  const at = open(path)
  at.store.insertSession(meta('a'))
  for (const n of all)
    at.store.appendEvent(
      'a',
      n === 4
        ? { type: 'notice', kind: 'away', message: 'needle', away: { kind: 'decision', text: 'kept' } }
        : ({ type: 'assistant-text', text: `needle ${n}`, delta: false } as AgentEvent)
    )
  at.store.updateSession('a', { archived: true })
  at.store.flushEvents()
  return at
}

const FILES = (path: string): string[] => [path, `${path}-wal`]
const copy = (from: string[], to: string[]): void => from.forEach((f, i) => existsSync(f) && copyFileSync(f, to[i]))

/** Runs `write`; every state a kill inside or between its COMMITs could leave, as a path to open. */
function kills(at: { db: DatabaseSync }, path: string, write: () => void): string[] {
  const states: string[] = []
  const state = (name: string): string => `${path}.${states.length}-${name}`
  const exec = at.db.exec
  at.db.exec = (sql: string) => {
    if (sql !== 'COMMIT') return exec.call(at.db, sql)
    const inside = state('inside')
    copy(FILES(coldPathFor(path)), FILES(coldPathFor(inside)))
    exec.call(at.db, sql)
    copy(FILES(path), FILES(inside))
    states.push(inside)
    const after = state('after')
    copy([...FILES(path), ...FILES(coldPathFor(path))], [...FILES(after), ...FILES(coldPathFor(after))])
    states.push(after)
  }
  try {
    write()
  } finally {
    at.db.exec = exec
  }
  return states
}

const seqsOf = (db: DatabaseSync, table: string): number[] => (db.prepare(`SELECT seq FROM ${table} WHERE session_id = 'a' ORDER BY seq`).all() as { seq: number }[]).map((r) => r.seq)
const inEither = (db: DatabaseSync): number[] => [...new Set([...seqsOf(db, 'events'), ...seqsOf(db, 'cold.events')])].sort((a, b) => a - b)
const turns = all.filter((n) => n !== 4)
const found = async (store: Store): Promise<number[]> => (await store.searchEvents({ query: 'needle', archived: true })).hits.map((h) => h.seq).sort((a, b) => a - b)
const drain = (store: Store): Promise<void> => new ColdMover(store, { batch: 4, yieldNow: async () => {} }).kick()

it.each([4, 0])('a kill at any COMMIT of a move to the cold file (%i rows a step) loses no row, and the next start ends the move', async (step) => {
  const path = join(root, 'live.db')
  const live = seed(path)
  const states = kills(live, path, () => {
    while (!live.store.moveToCold('a', step).done);
  })
  for (const s of states) {
    const { db, store } = open(s)
    expect(inEither(db), s).toEqual(all)
    expect(await found(store), s).toEqual(turns)
    await drain(store)
    expect(store.isCold('a')).toBe(true)
    expect([seqsOf(db, 'events'), seqsOf(db, 'cold.events')], s).toEqual([[], all])
    expect(await found(store), s).toEqual(turns)
    expect(db.prepare('SELECT (SELECT count(*) FROM events_fts) AS hot, (SELECT count(*) FROM cold.events_fts) AS cold').get(), s).toEqual({ hot: 0, cold: turns.length })
  }
  expect(states).toHaveLength(step ? 12 : 4)
})

it('a kill at any COMMIT on the way back to the hot file, or of the tidy behind it, loses no row and finds each once', async () => {
  for (const tidyLater of [false, true]) {
    const path = join(root, `back-${tidyLater}.db`)
    const live = seed(path)
    live.store.moveToCold('a')
    live.db.exec(`UPDATE sessions SET archived = 0 WHERE id = 'a'`)
    const states = kills(live, path, () => {
      live.store.moveToHot('a', { tidyLater })
      while (tidyLater && !live.store.tidyCold('a', 4).done);
    })
    expect(states).toHaveLength(tidyLater ? 8 : 2)
    for (const s of states) {
      const { db, store } = open(s)
      expect(store.isCold('a'), s).toBe(false)
      expect(store.eventsAfter('a', 0).map((r) => r.seq), s).toEqual(all)
      expect(await found(store), s).toEqual(turns)
      await drain(store)
      expect(inEither(db), s).toEqual(all)
      expect(await found(store), s).toEqual(turns)
    }
  }
})

/** The state a kill between the move's two transactions leaves: the first step in both files, the thread archived and hot. */
function between(): { db: DatabaseSync; store: Store } {
  const path = join(root, 'live.db')
  const live = seed(path)
  const at = open(kills(live, path, () => void live.store.moveToCold('a', 6))[1])
  expect(at.store.eventCounts('a')).toEqual({ hot: N, cold: 6 })
  expect(at.store.getSession('a')?.archived).toBe(true)
  expect(at.store.isCold('a')).toBe(false)
  return at
}

it('a step left in both files is read once by everything that reads both', async () => {
  const { db, store } = between()
  expect(store.eventsAfter('a', 0).map((r) => r.seq)).toEqual(all)
  expect(await found(store)).toEqual(turns)
  // The scan of a thread the index does not hold yet, too.
  store.turnIndex.forget(['a'])
  expect(await found(store)).toEqual(turns)
  const query = async <T>(sql: string, params: SqlParam[] = []): Promise<T[]> => db.prepare(sql).all(...params) as T[]
  const away = createAwayHistory(db, { available: true, query }, 'h', store, { knows: () => true })
  expect((await away()).rows.map((r) => r.seq)).toEqual([4])
  const ledger = new Ledger(db, { environmentId: 'env', keyOf: () => 'k', now: Date.now }) as unknown as { events(id: string, from: number, to: number): unknown[] }
  expect(ledger.events('a', 0, Date.now() + 1000)).toHaveLength(1)
})

it('unarchived with a step in both files, a thread is whole in the hot file and leaves none behind', async () => {
  const { db, store } = between()
  store.updateSession('a', { archived: false })
  expect([seqsOf(db, 'events'), seqsOf(db, 'cold.events')]).toEqual([all, []])
  expect(store.appendEvent('a', { type: 'assistant-text', text: 'needle on', delta: false }).seq).toBe(N + 1)
  expect(await found(store)).toEqual([...turns, N + 1])
})

it('unarchived so as a long thread, its copies are cleared by the tidy', async () => {
  const { db, store } = between()
  expect(store.warmToHot('a', 0, 4)).toMatchObject({ copied: 0 })
  store.moveToHot('a', { tidyLater: true })
  db.exec(`UPDATE sessions SET archived = 0 WHERE id = 'a'`)
  expect(await found(store)).toEqual(turns)
  await drain(store)
  expect([seqsOf(db, 'events'), seqsOf(db, 'cold.events')]).toEqual([all, []])
  expect(await found(store)).toEqual(turns)
})
