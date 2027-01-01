import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { coldPathFor, openDb } from './db'
import { CHECKPOINT_IDLE_POLL_MS, EventReader, READER_POOL_MAX, READER_RESTART_MS, startCheckpointWorker, type ReaderOptions, type ReaderPriority } from './dbWorkers'
import { flushStallLog, READ_KINDS, setStallLog } from './stalls'

/**
 * The reader pool (dbWorkers.ts `EventReader`): one worker until queries
 * overlap, three at most, an interactive read ahead of the bulk ones that
 * wait, bulk on at most two workers, and what a dead worker or a stop does
 * to the queries in flight and waiting. What the readers answer is pinned
 * in db-reader.test.ts. Nothing here asserts a time: a slow query is a
 * recursive count, and the tests read order and counts.
 */

let root: string
let path: string
let db: ReturnType<typeof openDb>
const readers: EventReader[] = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-reader-pool-'))
  path = join(root, 'test.db')
  db = openDb(path)
})
afterEach(async () => {
  vi.useRealTimers()
  for (const r of readers.splice(0)) await r.stop()
  await flushStallLog()
  setStallLog(null)
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const start = async (options: ReaderOptions = {}): Promise<EventReader> => {
  const r = new EventReader(path, { log: () => {}, onQuery: () => {}, ...options })
  readers.push(r)
  await r.ready
  return r
}
/** A statement that keeps its worker for a while: about 0.1 s a million. */
const slow = (rows = 1_000_000): string => `WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < ${rows}) SELECT count(*) AS n FROM c`
const as = (priority: ReaderPriority): { priority: ReaderPriority } => ({ priority })
type Slot = { worker: Worker; up: boolean; job: { priority: ReaderPriority } | null }
const slotsOf = (reader: EventReader): Slot[] => (reader as unknown as { slots: Slot[] }).slots
const workersOf = (reader: EventReader): Worker[] => slotsOf(reader).map((slot) => slot.worker)
/** A pool of two workers, both ready and idle: two reads that overlap start the second. */
const startTwo = async (options: ReaderOptions = {}): Promise<EventReader> => {
  const reader = await start(options)
  await Promise.all([reader.query(slow(100_000), [], as('interactive')), reader.query(slow(100_000), [], as('interactive'))])
  await vi.waitFor(() => expect(slotsOf(reader).map((slot) => slot.up)).toEqual([true, true]), { timeout: 10_000 })
  return reader
}

it('starts one worker, adds one only while queries overlap, and never passes three', async () => {
  const reader = await start()
  expect(reader.stats()).toEqual({ workers: 1, busy: 0, queued: 0 })
  for (let i = 0; i < 5; i++) expect(await reader.query('SELECT ? AS n', [i])).toEqual([{ n: i }])
  expect(reader.stats().workers).toBe(1)
  const seen: number[] = []
  const all = Array.from({ length: 9 }, () => reader.query(slow(), [], as('interactive')).then(() => seen.push(reader.stats().workers)))
  // The second query waits with the one worker busy: that starts a second, and no third before it is ready.
  expect(reader.stats()).toEqual({ workers: 2, busy: 1, queued: 8 })
  await Promise.all(all)
  expect(Math.max(...seen)).toBe(READER_POOL_MAX)
  expect(reader.stats()).toEqual({ workers: READER_POOL_MAX, busy: 0, queued: 0 })
  // Idle, it stays as it is.
  await reader.query('SELECT 1', [])
  expect(reader.stats().workers).toBe(READER_POOL_MAX)
})

it('a free worker takes the oldest interactive query before any bulk one', async () => {
  const reader = await start({ max: 1 })
  const order: string[] = []
  const run = (name: string, sql: string, priority?: ReaderPriority): Promise<unknown> =>
    reader.query(sql, [], priority ? { priority } : undefined).then(() => order.push(name))
  // A lone bulk query runs on a pool of one; the rest wait behind it.
  const all = [run('scan', slow()), run('bulk-1', 'SELECT 1'), run('bulk-2', 'SELECT 2'), run('page-1', 'SELECT 3', 'interactive'), run('page-2', 'SELECT 4', 'interactive')]
  expect(reader.stats()).toEqual({ workers: 1, busy: 1, queued: 4 })
  await Promise.all(all)
  expect(order).toEqual(['scan', 'page-1', 'page-2', 'bulk-1', 'bulk-2'])
})

it('bulk queries hold two workers at most: the third is an interactive read\'s', async () => {
  const reader = await startTwo()
  const order: string[] = []
  const scanning: number[] = []
  const scans = Array.from({ length: 8 }, (_, i) =>
    reader.query(slow(), []).then(() => {
      order.push(`scan-${i}`)
      scanning.push(slotsOf(reader).filter((slot) => slot.job?.priority === 'bulk').length)
    })
  )
  // Six scans wait and no worker is added for them; a page read gets the third at once.
  expect(reader.stats()).toEqual({ workers: 2, busy: 2, queued: 6 })
  const page = reader.query<{ n: number }>('SELECT 7 AS n', [], as('interactive')).then((rows) => {
    order.push('page')
    return rows
  })
  expect(reader.stats().workers).toBe(3)
  expect(await page).toEqual([{ n: 7 }])
  await Promise.all(scans)
  expect(order.indexOf('page')).toBeLessThan(order.indexOf('scan-7'))
  expect(Math.max(...scanning)).toBe(2)
  expect(reader.stats()).toEqual({ workers: 3, busy: 0, queued: 0 })
})

it('a killed worker rejects its own query; what waits goes to the worker left, and none is added during the backoff', async () => {
  const reader = await startTwo({ max: 2 })
  const rejected = expect(reader.query(slow(), [], as('interactive'))).rejects.toThrow(/reader worker (exited|crashed)/)
  const beside = reader.query(slow(), [], as('interactive'))
  const waiting = reader.query('SELECT 9 AS n', [], as('interactive'))
  expect(reader.stats()).toEqual({ workers: 2, busy: 2, queued: 1 })
  await workersOf(reader)[0].terminate()
  await rejected
  expect(reader.available).toBe(true)
  expect(await beside).toEqual([{ n: 1_000_000 }])
  expect(await waiting).toEqual([{ n: 9 }])
  const two = [reader.query(slow(100_000), [], as('interactive')), reader.query(slow(100_000), [], as('interactive'))]
  expect(reader.stats()).toEqual({ workers: 1, busy: 1, queued: 1 })
  await Promise.all(two)
})

it('the backoff over, a query still waiting gets its worker with no new query to ask for it', async () => {
  const reader = await startTwo({ max: 2 })
  const rejected = expect(reader.query(slow(), [], as('interactive'))).rejects.toThrow(/reader worker/)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await workersOf(reader)[0].terminate()
  await rejected
  const two = [reader.query(slow(3_000_000), [], as('interactive')), reader.query(slow(100_000), [], as('interactive'))]
  expect(reader.stats()).toEqual({ workers: 1, busy: 1, queued: 1 })
  await vi.advanceTimersByTimeAsync(READER_RESTART_MS)
  expect(reader.stats().workers).toBe(2)
  vi.useRealTimers()
  await Promise.all(two)
})

it('the last worker dying rejects what runs and what waits; one is started again after the backoff', async () => {
  const reader = await start({ max: 1 })
  const running = expect(reader.query(slow(), [])).rejects.toThrow(/reader worker/)
  const waiting = expect(reader.query('SELECT 1', [], as('interactive'))).rejects.toThrow(/reader worker/)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await workersOf(reader)[0].terminate()
  await running
  await waiting
  expect(reader.available).toBe(false)
  expect(reader.stats()).toEqual({ workers: 0, busy: 0, queued: 0 })
  await expect(reader.query('SELECT 1', [])).rejects.toThrow(/not available/)
  await vi.advanceTimersByTimeAsync(READER_RESTART_MS)
  vi.useRealTimers()
  await vi.waitFor(() => expect(reader.available).toBe(true), { timeout: 10_000 })
  expect(await reader.query('SELECT 5 AS n', [])).toEqual([{ n: 5 }])
})

it('stop() rejects the queries in flight and the ones waiting, and ends every worker', async () => {
  const reader = await start()
  const all = [reader.query(slow(), []), reader.query(slow(), []), reader.query(slow(), []), reader.query('SELECT 1', [], as('interactive'))]
  const rejected = all.map((query) => expect(query).rejects.toThrow(/reader worker stopped/))
  const workers = workersOf(reader)
  expect(workers.length).toBeGreaterThan(1)
  const exits = workers.map((worker) => new Promise((resolve) => worker.once('exit', resolve)))
  await reader.stop()
  await Promise.all(rejected)
  await Promise.all(exits)
  expect(reader.available).toBe(false)
  expect(reader.stats()).toEqual({ workers: 0, busy: 0, queued: 0 })
  await expect(reader.query('SELECT 1', [])).rejects.toThrow(/not available/)
})

it('an extra worker left idle is put down; the first stays', async () => {
  const reader = await start({ idleMs: 40 })
  const first = workersOf(reader)[0]
  const both = [reader.query(slow(100_000), [], as('interactive')), reader.query(slow(100_000), [], as('interactive'))]
  expect(reader.stats().workers).toBe(2)
  await Promise.all(both)
  await vi.waitFor(() => expect(reader.stats().workers).toBe(1), { timeout: 10_000 })
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(workersOf(reader)).toEqual([first])
  expect(reader.available).toBe(true)
  expect(await reader.query('SELECT 3 AS n', [])).toEqual([{ n: 3 }])
})

it.each(['missing', 'not in WAL'])('a reader that cannot open its file (%s) stays until the host ends it', async (why) => {
  // One that ends by itself waits for the engine's helper threads first, and for good once those are stuck.
  let file = join(root, 'missing', 'nested.db')
  if (why !== 'missing') {
    file = join(root, 'plain.db')
    for (const f of [file, coldPathFor(file)]) new DatabaseSync(f).close()
  }
  const reader = new EventReader(file, { log: () => {} })
  readers.push(reader)
  const [worker] = workersOf(reader)
  const end = worker.terminate.bind(worker)
  const told = vi.spyOn(worker, 'terminate').mockResolvedValue(0)
  let ended = false
  worker.once('exit', () => (ended = true))
  expect(await reader.ready).toBe(false)
  expect(told).toHaveBeenCalledTimes(1)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(ended).toBe(false)
  await end()
  expect(ended).toBe(true)
})

it('times the wait apart from the run, and the stall log keeps an interactive read that waited', async () => {
  const timings: { priority: ReaderPriority; waitMs: number; runMs: number; queued: number }[] = []
  const timedReader = await start({ max: 1, onQuery: (priority, waitMs, runMs, pool) => timings.push({ priority, waitMs, runMs, queued: pool.queued }) })
  await Promise.all([timedReader.query(slow(), []), timedReader.query('SELECT 1', [], as('interactive'))])
  expect(timings.map((t) => t.priority)).toEqual(['bulk', 'interactive'])
  // The page read's wait is the scan's run, and its own run is next to nothing.
  expect(timings[1].waitMs).toBeGreaterThan(timings[1].runMs)
  expect(timings[0].waitMs).toBeLessThan(timings[0].runMs)
  expect(timings[0].queued).toBe(1)

  // The default recorder is the stall log: a quick lone read writes nothing, a read that waited does.
  setStallLog(root)
  const reader = await start({ max: 1, onQuery: undefined })
  await reader.query('SELECT 1', [], as('interactive'))
  await flushStallLog()
  expect(existsSync(join(root, 'stalls.log'))).toBe(false)
  await Promise.all([reader.query(slow(3_000_000), [], as('interactive')), reader.query('SELECT 1', [], as('interactive'))])
  await flushStallLog()
  expect(readFileSync(join(root, 'stalls.log'), 'utf8')).toMatch(/ reader-wait priority=interactive lock_wait_ms=\d+ run_ms=\d+ queued=0 busy=0 workers=1 read=other n=\d+ inflight=/)
})

it('says of a long read that it still runs, while it runs, with the word its caller gave and nothing of what it asked', async () => {
  setStallLog(root)
  const lines = async (): Promise<string[]> => {
    await flushStallLog()
    return existsSync(join(root, 'stalls.log')) ? readFileSync(join(root, 'stalls.log'), 'utf8').split('\n').filter((l) => l.includes(' reader-')) : []
  }
  const reader = await start({ max: 1, onQuery: undefined, stillAtMs: [150, 300], sweepMs: 20 })
  // Short reads one after another, longer than a mark in all: each is judged by itself.
  for (let i = 0; i < 20; i++) {
    await reader.query('SELECT ? AS q', ['Jane Example'], { read: 'search' })
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  expect(await lines()).toEqual([])

  let ended = false
  // Long enough on a quiet machine too: the line at its end is written from READER_SLOW_MS on.
  const long = reader.query(`${slow(20_000_000)} WHERE ? != ''`, ['Jane Example'], { read: 'eta' }).then(() => (ended = true))
  await vi.waitFor(async () => expect(await lines()).toHaveLength(2), { timeout: 10_000 })
  expect(ended).toBe(false)
  await long
  const [first, second, end, ...more] = await lines()
  expect(more).toEqual([])
  const still = / reader-still read=(\S+) n=(\d+) run_ms=(\d+) reader=(\d+) priority=bulk inflight=/
  const [, word, n, ms, thread] = still.exec(first)!
  expect(word).toBe('eta')
  expect(READ_KINDS).toContain(word)
  expect(Number(ms)).toBeGreaterThanOrEqual(150)
  if (process.platform === 'linux') expect(existsSync(`/proc/${process.pid}/task/${thread}`)).toBe(true)
  // its second mark, then its end: the same read by its number
  expect(still.exec(second)!.slice(1, 3)).toEqual(['eta', n])
  expect(Number(still.exec(second)![3])).toBeGreaterThanOrEqual(300)
  expect(end).toMatch(new RegExp(` reader-wait priority=bulk .* read=eta n=${n} inflight=`))
  for (const line of [first, second, end]) expect(line).not.toMatch(/Jane|Example|SELECT|RECURSIVE/)

  // One that never ends leaves its line and no end.
  const never = reader.query('WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c) SELECT count(*) FROM c', [], { read: 'away-history' }).catch(() => 'ended with the reader')
  await vi.waitFor(async () => expect((await lines()).at(-1)).toMatch(/ reader-still read=away-history n=\d+ /), { timeout: 10_000 })
  await reader.stop()
  expect(await never).toBe('ended with the reader')
  expect((await lines()).filter((l) => l.includes('away-history') && l.includes('reader-wait'))).toEqual([])
}, 30_000)

it('checkpoint worker backs off to idlePollMs when quiet and snaps back to pollMs when WAL grows', async () => {
  expect(CHECKPOINT_IDLE_POLL_MS).toBeGreaterThanOrEqual(1_000)
  // Drain schema creation frames before starting the worker so the WAL begins quiet.
  db.exec('CREATE TABLE IF NOT EXISTS cp_test (id INTEGER PRIMARY KEY, body TEXT)')
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  const checkpoints: { schema: string; frames: number }[] = []
  const polls: { active: boolean; moved: boolean; nextMs: number }[] = []
  const worker = startCheckpointWorker(db, path, {
    frames: 8,
    pollMs: 25,
    idlePollMs: 200,
    onCheckpoint: (schema, frames) => checkpoints.push({ schema, frames }),
    onPoll: (info) => polls.push(info)
  })
  try {
    expect(await worker.ready).toBe(true)
    // Sit quiet past one idle cycle: worker backs off to idlePollMs (200 ms) rather than polling every 25 ms.
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(polls.length).toBeGreaterThanOrEqual(1)
    expect(polls.length).toBeLessThanOrEqual(4)
    expect(polls.every((p) => !p.active && p.nextMs === 200)).toBe(true)

    // Small write below the checkpoint threshold: worker sees WAL growth and snaps back to pollMs (25 ms).
    const beforeSmall = polls.length
    db.prepare('INSERT INTO cp_test (body) VALUES (?)').run('small')
    await vi.waitFor(() => expect(polls.slice(beforeSmall).some((p) => p.active && p.nextMs === 25)).toBe(true), { timeout: 5_000 })

    // Larger burst crossing frames=8: worker checkpoints promptly, then returns to idlePollMs once quiet.
    const ins = db.prepare('INSERT INTO cp_test (body) VALUES (?)')
    db.exec('BEGIN')
    for (let i = 0; i < 40; i++) ins.run('x'.repeat(2048))
    db.exec('COMMIT')
    await vi.waitFor(() => expect(checkpoints.some((c) => c.schema === 'main' && c.frames > 0)).toBe(true), { timeout: 5_000 })
    const afterCp = polls.length
    await vi.waitFor(() => expect(polls.slice(afterCp).some((p) => !p.active && p.nextMs === 200)).toBe(true), { timeout: 5_000 })
  } finally {
    await worker.stop()
  }
})
