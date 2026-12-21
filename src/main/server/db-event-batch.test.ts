import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { flushesLine, flushStallLog, setStallLog } from './stalls'
import { openDb, PIECE_FLUSH_MS, PIECE_FLUSH_ROWS, Store } from './db'
import { eventsPage, frameJson } from './wire'
import type { AgentEvent, SessionMeta } from '@shared/events'

/**
 * appendEvent hands out seqs from memory and lands the tick's rows in one
 * transaction; every reader flushes first. These pin: seq continuity across
 * a fresh Store (a relaunch) and after a delete, the flush order, that a
 * read mid-tick sees every row, and that a delta stream replays as before.
 */

type Counts = { run: Record<string, number>; exec: string[] }
let db: ReturnType<typeof openDb>
let store: Store
let counts: Counts

function counting(target: ReturnType<typeof openDb>): Counts {
  const c: Counts = { run: {}, exec: [] }
  const prepare = target.prepare.bind(target)
  const exec = target.exec.bind(target)
  const key = (sql: string): string => sql.trim().split(/\s+/).slice(0, 3).join(' ')
  ;(target as { prepare: typeof target.prepare }).prepare = ((sql: string) => {
    const st = prepare(sql)
    return new Proxy(st, {
      get(t, k, r) {
        if (k === 'run' || k === 'get' || k === 'all') {
          return (...args: unknown[]) => {
            c.run[key(sql)] = (c.run[key(sql)] ?? 0) + 1
            return (t[k] as (...a: unknown[]) => unknown).apply(t, args)
          }
        }
        return Reflect.get(t, k, r)
      }
    })
  }) as typeof target.prepare
  ;(target as { exec: typeof target.exec }).exec = ((sql: string) => {
    c.exec.push(sql.trim())
    return exec(sql)
  }) as typeof target.exec
  return c
}

beforeEach(() => {
  db = openDb(':memory:')
  counts = counting(db)
  store = new Store(db)
})
afterEach(() => db.close())

const meta = (id: string): SessionMeta => ({
  id, parentId: null, projectId: null, workspaceId: null, threadType: null, planPath: null,
  provider: 'claude', model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: '/tmp',
  status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false,
  busySince: null, pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits',
  nativeId: null, createdAt: 1, updatedAt: 1
})
const delta = (text: string): AgentEvent => ({ type: 'assistant-text', text, delta: true, msgId: 'm1', blockIndex: 0 })
const MAX_KEY = 'SELECT COALESCE(MAX(seq), 0)'
const tick = (): Promise<void> => new Promise((r) => setImmediate(() => setImmediate(r)))

describe('batched event log', () => {
  it('assigns consecutive seqs in memory, lands them in one transaction, and a read mid-tick sees them all', async () => {
    store.insertSession(meta('a'))
    const before = { ...counts.run }
    const rows = [store.appendEvent('a', { type: 'user-text', text: 'go' }), store.appendEvent('a', delta('x')), store.appendEvent('a', delta('y'))]
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3])
    // Nothing touched the table yet apart from the one seed read.
    expect((counts.run['INSERT INTO events'] ?? 0) - (before['INSERT INTO events'] ?? 0)).toBe(0)
    expect((counts.run[MAX_KEY] ?? 0) - (before[MAX_KEY] ?? 0)).toBe(1)
    // A reader in the same tick still sees every row, in order.
    expect(store.eventsAfter('a', 0).map((r) => [r.seq, r.event.type])).toEqual([[1, 'user-text'], [2, 'assistant-text'], [3, 'assistant-text']])
    expect(counts.exec.filter((s) => s === 'BEGIN')).toHaveLength(1)
    expect(counts.exec.filter((s) => s === 'COMMIT')).toHaveLength(1)
    expect(counts.run['INSERT INTO events']).toBe(3)
    await tick()
    // The scheduled flush found nothing left to do.
    expect(counts.exec.filter((s) => s === 'BEGIN')).toHaveLength(1)
  })

  it('counts each committed batch and its rows in the flush window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'flush-window-'))
    setStallLog(dir)
    try {
      store.insertSession(meta('a'))
      store.appendEvent('a', delta('x'))
      store.appendEvent('a', delta('y'))
      store.flushEvents()
      store.appendEvent('a', delta('z'))
      store.flushEvents()
      expect(flushesLine()).toMatch(/^flush n=2 rows=3 ser.p95=\d+ write.p95=\d+ commit.p95=\d+ max=\d+$/)
      expect(flushesLine()).toBeNull()
    } finally {
      await flushStallLog()
      setStallLog(null)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a full batch of deltas in a tick are one transaction and one seq read', async () => {
    store.insertSession(meta('a'))
    const base = { ...counts.run }
    for (let i = 0; i < PIECE_FLUSH_ROWS; i++) store.appendEvent('a', delta(`${i}`))
    await tick()
    expect(counts.exec.filter((s) => s === 'BEGIN')).toHaveLength(1)
    expect(counts.run['INSERT INTO events']).toBe(PIECE_FLUSH_ROWS)
    expect((counts.run[MAX_KEY] ?? 0) - (base[MAX_KEY] ?? 0)).toBe(1)
    expect(store.eventsAfter('a', PIECE_FLUSH_ROWS - 1)).toHaveLength(1)
    // eslint-disable-next-line no-console
    console.log(`[measure] ${PIECE_FLUSH_ROWS} deltas: statements=${counts.run['INSERT INTO events']} inserts + 1 MAX read, transactions=${counts.exec.filter((s) => s === 'BEGIN').length}, fold writes=${counts.run['INSERT INTO session_folds'] ?? 0}`)
  })

  it('seqs continue across a fresh Store and after a delete, and the flush survives a relaunch', async () => {
    store.insertSession(meta('a'))
    store.appendEvent('a', { type: 'user-text', text: 'one' })
    store.appendEvent('a', { type: 'user-text', text: 'two' })
    store.flushEvents()
    const again = new Store(db)
    expect(again.appendEvent('a', { type: 'user-text', text: 'three' }).seq).toBe(3)
    expect(again.eventsAfter('a', 0).map((r) => r.seq)).toEqual([1, 2, 3])
    // The first Store's counter is stale now (3 was taken by the second): a conflict re-seeds it.
    const dup = store.appendEvent('a', { type: 'user-text', text: 'four' })
    expect(dup.seq).toBe(3)
    expect(store.eventsAfter('a', 0).map((r) => r.seq)).toEqual([1, 2, 3, 4])
    expect(store.appendEvent('a', { type: 'user-text', text: 'five' }).seq).toBe(5)
    store.deleteSessionTree('a')
    store.insertSession(meta('a'))
    expect(store.appendEvent('a', { type: 'user-text', text: 'fresh' }).seq).toBe(1)
    expect(store.eventsAfter('a', 0).map((r) => [r.seq, (r.event as { text: string }).text])).toEqual([[1, 'fresh']])
  })

  it('a row that is no streamed piece is written at the tick after its append, with the pieces around it', async () => {
    store.insertSession(meta('a'))
    const ran = (): number => counts.run['INSERT INTO events'] ?? 0
    const before = ran()
    store.appendEvent('a', delta('w'))
    store.appendEvent('a', { type: 'user-text', text: 'go' })
    store.appendEvent('a', delta('x'))
    expect(ran() - before).toBe(0)
    // One turn of the loop: the prompt waits behind no timer, batch limit or other append.
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(ran() - before).toBe(3)
    expect(counts.exec.filter((sql) => sql === 'COMMIT')).toHaveLength(1)
  })

  describe('streamed pieces', () => {
    const begins = (): number => counts.exec.filter((sql) => sql === 'BEGIN').length
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
    afterEach(() => void vi.useRealTimers())

    it('wait for each other and land in one transaction, PIECE_FLUSH_MS after the first', async () => {
      store.insertSession(meta('a'))
      store.appendEvent('a', delta('x'))
      await tick()
      vi.advanceTimersByTime(PIECE_FLUSH_MS - 1)
      store.appendEvent('a', delta('y'))
      store.appendEvent('a', { type: 'thinking', text: 'z', delta: true, msgId: 'm1', blockIndex: 1 })
      await tick()
      expect(begins()).toBe(0)
      // The wait is counted from the first piece: a steady stream never holds a row longer.
      vi.advanceTimersByTime(1)
      expect(begins()).toBe(1)
      expect(counts.run['INSERT INTO events']).toBe(3)
      // The next piece starts a wait of its own.
      store.appendEvent('a', delta('again'))
      vi.advanceTimersByTime(PIECE_FLUSH_MS)
      expect(begins()).toBe(2)
    })

    it('a whole block, a tool call or any other row lands on the next tick and takes the waiting pieces', async () => {
      store.insertSession(meta('a'))
      const others: AgentEvent[] = [
        { type: 'assistant-text', text: 'xy', delta: false, msgId: 'm1', blockIndex: 0 },
        { type: 'tool-call', callId: 'c1', name: 'Bash', input: {} },
        { type: 'turn-complete', reason: 'done' } as AgentEvent,
        { type: 'status', status: 'idle' }
      ]
      for (const [i, other] of others.entries()) {
        store.appendEvent('a', delta('x'))
        store.appendEvent('a', other)
        await tick()
        expect(begins()).toBe(i + 1)
        expect(counts.run['INSERT INTO events']).toBe((i + 1) * 2)
      }
      // The pieces' timers were dropped with their batches.
      vi.advanceTimersByTime(PIECE_FLUSH_MS * 2)
      expect(begins()).toBe(others.length)
    })

    it(`${PIECE_FLUSH_ROWS} waiting pieces land on the next tick`, async () => {
      store.insertSession(meta('a'))
      for (let i = 1; i < PIECE_FLUSH_ROWS; i++) store.appendEvent('a', delta(`${i}`))
      await tick()
      expect(begins()).toBe(0)
      store.appendEvent('a', delta('last'))
      await tick()
      expect(begins()).toBe(1)
      expect(counts.run['INSERT INTO events']).toBe(PIECE_FLUSH_ROWS)
    })

    it('a read sees a waiting piece, and the timer then finds nothing to write', () => {
      store.insertSession(meta('a'))
      store.appendEvent('a', delta('x'))
      expect(store.eventsAfter('a', 0).map((r) => r.seq)).toEqual([1])
      expect(store.lastSeq('a')).toBe(1)
      expect(begins()).toBe(1)
      vi.advanceTimersByTime(PIECE_FLUSH_MS * 2)
      expect(begins()).toBe(1)
    })

    it('a write that must commit with the rows takes the waiting pieces into its transaction', () => {
      store.insertSession(meta('a'))
      store.appendEvent('a', delta('x'))
      let ran = 0
      expect(store.flushEvents(() => void ran++)).toBe(true)
      expect([ran, begins(), counts.run['INSERT INTO events']]).toEqual([1, 1, 1])
    })
  })

  it('a crash between a push and its commit: the reader that saw the lost rows starts over, and no seq keeps two rows', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(1_000_000)
      store.insertSession(meta('a'))
      for (const text of ['one', 'two', 'three']) store.appendEvent('a', { type: 'user-text', text })
      store.flushEvents()
      // Pushed to a window, never written: the process dies before the tick's flush.
      const seen = [store.appendEvent('a', delta('lost four')), store.appendEvent('a', delta('lost five'))]
      expect(seen.map((row) => row.seq)).toEqual([4, 5])
      // The next run of the host, some seconds on: it knows only what the disk holds, and gives 4 again.
      vi.setSystemTime(1_009_000)
      const next = new Store(db)
      const again = next.appendEvent('a', { type: 'user-text', text: 'after the restart' })
      expect(again.seq).toBe(4)
      next.flushEvents()
      // The window resumes from the last row it saw (seq 5, of the lost run): past the log, so it starts over.
      const past = eventsPage(next, { sessionId: 'a', afterSeq: 5, afterTs: seen[1]!.ts })
      expect(past.reset).toBe(true)
      expect(past.rows.map((row) => [row.seq, (row.event as { text: string }).text])).toEqual([[1, 'one'], [2, 'two'], [3, 'three'], [4, 'after the restart']])
      // A window that saw only the lost row 4 holds a seq the log now gives to another row: its time says so.
      const taken = eventsPage(next, { sessionId: 'a', afterSeq: 4, afterTs: seen[0]!.ts })
      expect(taken.reset).toBe(true)
      expect(taken.rows.at(-1)).toMatchObject({ seq: 4, event: { text: 'after the restart' } })
      // A window that saw nothing lost resumes in place: each row once.
      const kept = eventsPage(next, { sessionId: 'a', afterSeq: 3, afterTs: 1_000_000 })
      expect(kept.reset).toBe(false)
      expect(kept.rows.map((row) => row.seq)).toEqual([4])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a flush serializes nothing inside its transaction: each row was made text at its append', async () => {
    store.insertSession(meta('a'))
    const stringify = vi.spyOn(JSON, 'stringify')
    try {
      store.appendEvent('a', { type: 'user-text', text: 'go' })
      store.appendEvent('a', delta('x'))
      const atAppend = stringify.mock.calls.length
      expect(atAppend).toBeGreaterThanOrEqual(2)
      store.flushEvents()
      expect(stringify.mock.calls.length).toBe(atAppend)
    } finally {
      stringify.mockRestore()
    }
  })

  it('a delta stream followed by the full block replays exactly as before', async () => {
    store.insertSession(meta('a'))
    const events: AgentEvent[] = [
      { type: 'user-text', text: 'go' },
      delta('hel'), delta('lo'),
      { type: 'assistant-text', text: 'hello', delta: false, msgId: 'm1', blockIndex: 0 },
      { type: 'turn-complete', costUsd: 0.01 }
    ]
    for (const e of events) store.appendEvent('a', e)
    expect(store.events('a').map((r) => r.event)).toEqual(events)
    expect(store.events('a', { tail: 1 }).map((r) => r.seq)).toEqual([2, 3, 4, 5])
    expect(store.hasUserText('a')).toBe(true)
    expect(store.maxSeqs().get('a')).toBe(5)
    expect((await store.searchEvents({ query: 'hello' })).hits.map((h) => h.seq)).toEqual([4])
  })

  it("an appended row's wire JSON is the log's payload string, the same bytes as stringifying the row", () => {
    store.insertSession(meta('s'))
    const big: AgentEvent = { type: 'tool-result', callId: 'c', output: 'x'.repeat(200_000), isError: false }
    const row = store.appendEvent('s', big)
    const stringify = JSON.stringify
    let rowStringified = 0
    JSON.stringify = ((value: unknown, ...rest: unknown[]) => {
      if (value === row || value === big) rowStringified++
      return (stringify as (...a: unknown[]) => string)(value, ...rest)
    }) as typeof JSON.stringify
    let wire: string
    try {
      wire = frameJson({ push: 'events', sessionId: 's', rows: [row] })
      frameJson({ push: 'event', row })
    } finally {
      JSON.stringify = stringify
    }
    expect(rowStringified).toBe(0)
    expect(wire).toBe(JSON.stringify({ push: 'events', sessionId: 's', rows: [row] }))
    store.flushEvents()
    expect(store.eventsAfter('s', 0)[0].event).toEqual(big)
  })

  it('putFolds writes multiple fold rows in one SQLite transaction', () => {
    for (const id of ['f1', 'f2', 'f3']) store.insertSession(meta(id))
    const beginsBefore = counts.exec.filter((sql) => sql === 'BEGIN').length
    const folds = ['f1', 'f2', 'f3'].map((sessionId, idx) => ({
      sessionId,
      foldedSeq: idx + 1,
      foldVersion: 1,
      tasks: null,
      goal: null,
      canContinue: false,
      failure: null,
      todo: null
    }))
    store.putFolds(folds)
    expect(counts.exec.filter((sql) => sql === 'BEGIN').length - beginsBefore).toBe(1)
    expect(counts.exec.filter((sql) => sql === 'COMMIT').length).toBeGreaterThanOrEqual(1)
    expect(store.listFolds().find((f) => f.sessionId === 'f2')?.foldedSeq).toBe(2)
    // Empty batch is a no-op
    const beginsAfter = counts.exec.filter((sql) => sql === 'BEGIN').length
    store.putFolds([])
    expect(counts.exec.filter((sql) => sql === 'BEGIN').length).toBe(beginsAfter)
  })
})
