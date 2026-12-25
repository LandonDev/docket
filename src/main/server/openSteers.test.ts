import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '../../shared/events'
import { coldPathFor, openDb, Store } from './db'
import { EventReader } from './dbWorkers'
import { cancelMirrors } from './mirror'
import { keepSteerPoint, readOpenSteers } from './openSteers'
import { SessionRegistry } from './sessions'

/** The steers a restart left unread, found from the rows stored since a kept point (openSteers.ts). */
let dir: string
let db: DatabaseSync
let store: Store
let reader: EventReader

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-open-steers-'))
  db = openDb(join(dir, 'test.db'))
  reader = new EventReader(join(dir, 'test.db'))
  await reader.ready
  store = new Store(db, { reader })
})
afterEach(async () => {
  cancelMirrors()
  await reader.stop()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const session = (id: string, patch: Partial<SessionMeta> = {}): void =>
  store.insertSession({
    id, cwd: dir, projectId: null, workspaceId: null, parentId: null, provider: 'claude', model: 'claude-opus-5-5',
    reasoning: 'low', agentType: 'implementer', threadType: 'chat', planPath: null, title: id, status: 'idle', archived: false,
    pinned: false, permission: 'auto', fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
    frozenActiveElapsed: null, nativeId: null, createdAt: Date.now(), updatedAt: Date.now(), ...patch
  } as SessionMeta)
const steer = (steerId: string, state: 'queued' | 'sent' | 'received' | 'failed'): AgentEvent => ({ type: 'steer', steerId, state })
const line = (text: string): AgentEvent => ({ type: 'assistant-text', text, delta: false })
/** The statements `run` executes, as their SQL. */
function sqlOf(run: (fresh: Store) => void): string[] {
  const seen: string[] = []
  const prepare = db.prepare.bind(db)
  const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
    const st = prepare(sql)
    return new Proxy(st, {
      get: (target, key) => {
        const value = Reflect.get(target, key, target)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (key === 'all' || key === 'get' || key === 'iterate') seen.push(sql)
          return value.apply(target, args)
        }
      }
    })
  })
  try {
    run(new Store(db, { reader }))
  } finally {
    spy.mockRestore()
  }
  return seen
}
/** The reads of a whole log for its steers, and of the rows since the point. */
const wholeLogs = (sql: string[]): string[] => sql.filter((s) => /WHERE session_id = \? AND \(substr/.test(s))
const tails = (sql: string[]): string[] => sql.filter((s) => /WHERE rowid > \? AND \(substr/.test(s))
const tableReads = (sql: string[]): string[] => sql.filter((s) => /SELECT \* FROM sessions WHERE .* ORDER BY created_at DESC$/.test(s))

/** What the file holds is what a dead host leaves: its copy, opened as the next boot opens it. Rows still in memory are lost. */
async function afterCrash<T>(look: (store: Store, db: DatabaseSync) => T | Promise<T>): Promise<T> {
  const at = mkdtempSync(join(tmpdir(), 'tc-open-steers-crash-'))
  const from = join(dir, 'test.db')
  const to = join(at, 'test.db')
  for (const end of ['', '-wal']) {
    if (existsSync(from + end)) copyFileSync(from + end, to + end)
    if (existsSync(coldPathFor(from) + end)) copyFileSync(coldPathFor(from) + end, coldPathFor(to) + end)
  }
  const next = openDb(to)
  try {
    return await look(new Store(next), next)
  } finally {
    cancelMirrors()
    next.close()
    rmSync(at, { recursive: true, force: true })
  }
}
const settledAfterCrash = (): Promise<number> => afterCrash((next) => new SessionRegistry(next).settleSteersAtBoot())
const openIn = (id: string): string[] => store.openSteers([id]).get(id) ?? []

describe('the steers a restart left unread', () => {
  it('are found with one read of the rows since the point, and no whole log', async () => {
    for (let i = 0; i < 20; i++) {
      session(`t${i}`)
      for (let n = 0; n < 5; n++) store.appendEvent(`t${i}`, line(`line ${n}`))
    }
    store.appendEvent('t3', steer('before', 'queued'))
    await store.keepSteerPoint()
    store.appendEvent('t3', steer('after', 'sent'))
    store.appendEvent('t3', steer('read', 'sent'))
    store.appendEvent('t3', steer('read', 'received'))
    store.flushEvents()
    let settled = 0
    const sql = sqlOf((fresh) => {
      const registry = new SessionRegistry(fresh)
      settled = registry.settleSteersAtBoot()
      fresh.flushEvents()
    })
    expect(settled).toBe(2)
    expect(wholeLogs(sql)).toEqual([])
    expect(tails(sql)).toHaveLength(1)
    expect(openIn('t3')).toEqual([])
  })

  it('are found however a row was written, and no other row is taken for one', async () => {
    session('t')
    const put = db.prepare('INSERT INTO events (session_id, seq, ts, payload) VALUES (?, ?, 1, ?)')
    const rows = [
      '{"type":"steer","steerId":"a","state":"sent"}',
      '{"steerId":"b","state":"sent","type":"steer"}',
      '{ "type": "steer", "steerId": "c", "state": "sent" }',
      '{"type":"assistant-text","text":"{\\"type\\":\\"steer\\"}","steerId":"x","state":"sent"}',
      '{"text":"steer","type":"assistant-text","steerId":"y","state":"sent"}',
      '{"type":"steered","steerId":"z","state":"sent"}'
    ]
    const land = (from: number): void => rows.forEach((row, i) => void put.run('t', from + i, row))
    land(1)
    expect(openIn('t')).toEqual(['a', 'b', 'c'])
    await store.keepSteerPoint()
    db.exec(`DELETE FROM events WHERE seq < 6`)
    expect(openIn('t')).toEqual([])
    land(7)
    expect(openIn('t')).toEqual(['a', 'b', 'c'])
  })

  it('are read from each recent log on the first boot after the update', () => {
    for (let i = 0; i < 4; i++) {
      session(`t${i}`)
      store.appendEvent(`t${i}`, line('one'))
    }
    store.appendEvent('t1', steer('a', 'sent'))
    store.flushEvents()
    let settled = 0
    const sql = sqlOf((fresh) => {
      settled = new SessionRegistry(fresh).settleSteersAtBoot()
      fresh.flushEvents()
    })
    expect(settled).toBe(1)
    expect(wholeLogs(sql)).toHaveLength(4)
  })

  it('a crash at each step leaves none unsettled', async () => {
    session('t')
    session('other')
    store.appendEvent('t', steer('a', 'queued'))
    store.appendEvent('other', line('one'))
    store.flushEvents()
    // Stamped, no point yet.
    expect(await settledAfterCrash()).toBe(1)
    // Half-way through the read behind the first point, and before the point is written.
    let seen: number[] = []
    const cut = keepSteerPoint(db, async (sql, params) => {
      seen.push(await settledAfterCrash())
      if (seen.length === 2) throw new Error('the host died')
      return db.prepare(sql).all(...params) as never
    }, 1)
    await expect(cut).rejects.toThrow('the host died')
    expect(seen).toEqual([1, 1])
    // The point written; then another stamp on it; then half-way through the read behind the next point.
    await store.keepSteerPoint()
    expect(await settledAfterCrash()).toBe(1)
    store.appendEvent('t', steer('b', 'sent'))
    store.flushEvents()
    expect(await settledAfterCrash()).toBe(2)
    seen = []
    await keepSteerPoint(db, async (sql, params) => {
      const rows = db.prepare(sql).all(...params)
      // Stored while the read is out: past this point's anchors, so the next boot sees it.
      if (!seen.length) store.appendEvent('t', steer('c', 'sent'))
      store.flushEvents()
      seen.push(await settledAfterCrash())
      return rows as never
    }, 1)
    expect(new Set(seen)).toEqual(new Set([3]))
    expect(await settledAfterCrash()).toBe(3)
    // Settled at a boot that dies before its rows are on disk, then at one that lives.
    const registry = new SessionRegistry(store)
    expect(registry.settleSteersAtBoot()).toBe(3)
    expect(await settledAfterCrash()).toBe(3)
    store.flushEvents()
    expect(await settledAfterCrash()).toBe(0)
    await store.keepSteerPoint()
    expect(await settledAfterCrash()).toBe(0)
  })

  it('stand where every anchor row is gone, and where the point does not read', async () => {
    session('t')
    store.appendEvent('t', steer('a', 'sent'))
    await store.keepSteerPoint()
    db.exec(`INSERT INTO events SELECT 'moved', seq, ts, payload FROM events WHERE session_id = 't'; DELETE FROM events WHERE session_id = 't'`)
    db.exec(`INSERT INTO events SELECT 't', seq, ts, payload FROM events WHERE session_id = 'moved'; DELETE FROM events WHERE session_id = 'moved'`)
    expect(openIn('t')).toEqual(['a'])
    db.exec(`UPDATE settings SET value = '{' WHERE key = 'steers.point'`)
    expect(openIn('t')).toEqual(['a'])
  })

  it('one read before the point stays read when an unarchive cut into stores its first stamp again', async () => {
    session('t')
    session('steady')
    store.appendEvent('t', steer('a', 'sent'))
    store.appendEvent('t', steer('a', 'received'))
    store.updateSession('t', { archived: true })
    // Half of the log is in the cold file when he brings the thread back.
    expect(store.moveToCold('t', 1)).toMatchObject({ moved: 1, done: false })
    store.appendEvent('steady', line('one'))
    await store.keepSteerPoint()
    store.moveToHot('t')
    store.updateSession('t', { archived: false })
    expect(db.prepare(`SELECT seq FROM events WHERE session_id = 't' ORDER BY rowid`).all()).toEqual([{ seq: 2 }, { seq: 1 }])
    expect(openIn('t')).toEqual([])
  })

  it('are those of the whole logs, whatever wrote the rows and wherever a point fell between them', async () => {
    let seed = 7
    const pick = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * n)
    }
    const ids = Array.from({ length: 6 }, (_, i) => `t${i}`)
    for (const id of [...ids, 'steady']) session(id)
    const states = ['queued', 'sent', 'received', 'failed'] as const
    const raw = (id: string, event: AgentEvent): void => {
      store.flushEvents()
      const at = db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM events WHERE session_id = ?').get(id) as { n: number }
      // Its keys in another order, or spaced: no reader may lean on how a row was written.
      const text = pick(2) ? JSON.stringify(Object.fromEntries(Object.entries(event).reverse())) : JSON.stringify(event, null, pick(2))
      db.prepare('INSERT INTO events (session_id, seq, ts, payload) VALUES (?, ?, 1, ?)').run(id, at.n, text)
      ;(store as unknown as { nextSeq: Map<string, number> }).nextSeq.delete(id)
    }
    /** Every steer whose newest row in its whole log is sent or queued, each row parsed, as boot read them before. */
    const whole = (id: string): string[] => {
      const table = store.isCold(id) ? 'cold.events' : 'events'
      const rows = db.prepare(`SELECT json_extract(payload, '$.steerId') AS id, json_extract(payload, '$.state') AS state FROM ${table} WHERE session_id = ? AND json_extract(payload, '$.type') = 'steer' ORDER BY seq`).all(id) as { id: string; state: string }[]
      return [...new Map(rows.map((r) => [r.id, r.state]))].filter(([, s]) => s === 'sent' || s === 'queued').map(([steerId]) => steerId).sort()
    }
    let open = 0
    let tailed = 0
    const step = (): void => {
      const id = ids[pick(ids.length)]!
      const what = pick(12)
      const archived = !!store.getSession(id)?.archived
      if (what < 5) store.appendEvent(id, steer(`s${pick(8)}`, states[pick(4)]!))
      // A thread that stays gives the point an anchor that stands.
      else if (what < 7) store.appendEvent(pick(2) ? id : 'steady', line('text'))
      // An older build's row: straight into the file.
      else if (what === 7) {
        if (!store.isCold(id)) raw(id, steer(`s${pick(8)}`, states[pick(4)]!))
      }
      // Archived, its rows moved to the cold file whole or in part.
      else if (what === 8 && !archived) {
        store.updateSession(id, { archived: true })
        store.moveToCold(id, pick(2) ? 2 : 0)
      } else if (what === 9 && archived) {
        // Unarchived, whole or with a chunk copied ahead.
        if (store.isCold(id) && pick(2)) store.warmToHot(id, 0, 2)
        store.updateSession(id, { archived: false })
        if (store.isCold(id)) store.moveToHot(id)
      } else if (what === 10 && !archived && !store.isCold(id)) {
        // Moved to another computer and back: its rows deleted, then landed in parts.
        store.flushEvents()
        const rows = db.prepare('SELECT seq, ts, payload FROM events WHERE session_id = ? ORDER BY seq').all(id) as { seq: number; ts: number; payload: string }[]
        db.prepare('DELETE FROM events WHERE session_id = ?').run(id)
        const land = db.prepare('INSERT OR REPLACE INTO main.events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)')
        for (const r of rows) land.run(id, r.seq, r.ts, r.payload)
      }
    }
    for (let n = 0; n < 600; n++) {
      step()
      if (n % 9 === 0) {
        store.flushEvents()
        // Rows land, move and go while the read behind the point is out; one in four dies before it ends.
        await keepSteerPoint(db, async (sql, params) => {
          const rows = db.prepare(sql).all(...params)
          step()
          store.flushEvents()
          if (pick(4) === 0) throw new Error('cut')
          return rows as never
        }, 7).catch(() => {})
      }
      const live = ids.filter((id) => !store.getSession(id)?.archived)
      const sql = sqlOf((fresh) => {
        store.flushEvents()
        const found = fresh.openSteers(live)
        for (const id of live) expect([id, [...(found.get(id) ?? [])].sort()]).toEqual([id, whole(id)])
        open += [...found.values()].flat().length
      })
      tailed += tails(sql).length
    }
    expect(open).toBeGreaterThan(500)
    expect(tailed).toBeGreaterThan(300)
  })

  it('are read from the recent logs when the point is far behind, with the same answer', async () => {
    session('t')
    session('idle')
    store.appendEvent('t', steer('old', 'sent'))
    await store.keepSteerPoint()
    for (let i = 0; i < 10; i++) store.appendEvent('t', line('text'))
    store.appendEvent('t', steer('new', 'queued'))
    store.flushEvents()
    const read = (farBehind: number): { sql: string[]; found: unknown } => {
      let found: unknown
      const sql = sqlOf(() => void (found = [...readOpenSteers(db, ['t', 'idle'], () => false, farBehind)]))
      return { sql, found }
    }
    const near = read(11)
    const far = read(10)
    expect([tails(near.sql).length, wholeLogs(near.sql).length]).toEqual([1, 0])
    expect([tails(far.sql).length, wholeLogs(far.sql).length]).toEqual([0, 2])
    expect([near.found, far.found]).toEqual([[['t', ['old', 'new']]], [['t', ['old', 'new']]]])
  })

  it('are found at a second start before the first kept a point, and at one right after it did', async () => {
    session('t')
    store.appendEvent('t', steer('a', 'sent'))
    store.flushEvents()
    await afterCrash(async (first, file) => {
      const again = new SessionRegistry(first)
      expect(again.settleSteersAtBoot()).toBe(1)
      first.flushEvents()
      expect(new SessionRegistry(new Store(file)).settleSteersAtBoot()).toBe(0)
      await keepSteerPoint(file, async (sql, params) => file.prepare(sql).all(...params) as never)
      expect(new SessionRegistry(new Store(file)).settleSteersAtBoot()).toBe(0)
      first.appendEvent('t', steer('b', 'queued'))
      first.flushEvents()
      expect(new SessionRegistry(new Store(file)).settleSteersAtBoot()).toBe(1)
    })
  })

  it('are left to the whole logs when the reader is gone', async () => {
    session('t')
    store.appendEvent('t', steer('a', 'sent'))
    await new Store(db).keepSteerPoint()
    expect(store.getSetting('steers.point')).toBeNull()
    expect(openIn('t')).toEqual(['a'])
  })
})

describe('the session rows at boot', () => {
  it('are read whole once: for the registry', async () => {
    for (let i = 0; i < 10; i++) session(`t${i}`, { archived: i % 2 === 0 })
    session('cut', { status: 'running' })
    session('asked', { status: 'waiting' })
    session('line', { status: 'queued' })
    await store.keepSteerPoint()
    let cut: string[] = []
    const sql = sqlOf((fresh) => {
      cut = fresh.sessionsIn(['starting', 'running', 'waiting']).map((s) => s.id).sort()
      const registry = new SessionRegistry(fresh)
      registry.resetStaleStatuses()
      registry.settleSteersAtBoot()
      fresh.flushEvents()
    })
    expect(cut).toEqual(['asked', 'cut'])
    expect(tableReads(sql)).toHaveLength(1)
  })
})
