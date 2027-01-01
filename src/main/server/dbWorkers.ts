/**
 * SQLite work that leaves the main process loop (T3 Code's recipe,
 * pingdotgg/t3code 5fc1c5cb4 and 4cd0076ec, both 2026-10-14):
 *
 * - The checkpoint worker owns a second read-write connection on the hot
 *   and cold files and runs their WAL checkpoints. The writer used to do
 *   this inline every 1000 frames: copy up to 4 MB of pages into a 4 GB
 *   file and fsync it, on the loop that serves every renderer request.
 *   With the worker up the writer keeps a 10,000-frame backstop only.
 * - The reader workers (EventReader) each own a read-only connection on
 *   both files and answer thread pages, status-fact backfills and session
 *   search, a json_extract walk of `events` that held the loop for 0.2–9 s
 *   on a 4 GB file. The protocol is a plain SQL executor; the writer runs
 *   the same SQL itself when no reader is up. There are up to three,
 *   started as the load asks, and a read a person waits on goes ahead of
 *   the scans: with one worker a thread's page sat behind a search for
 *   7 s (box, 2026-12-07).
 *
 * The workers are inline source strings started with `eval: true`: no
 * bundler worker entry, nothing for vitest to resolve, the same bytes in
 * the packaged bundle. The host side is small and hands the work back to
 * the writer the moment a worker dies.
 */
import { Worker } from 'node:worker_threads'
import type { DatabaseSync } from 'node:sqlite'
import { coldPathFor } from './db'
import { recordCheckpoint, recordReaderStill, recordReaderWait, type ReadKind } from './stalls'
import { nameThreadLine } from './threadName'

/** The writer never checkpoints while the worker is up: an inline checkpoint
 *  copies every waiting frame into the file and fsyncs it on the loop. Until
 *  2026-11-24 the writer kept a 10,000-frame backstop; with the disk held by an
 *  agent's flush storm the worker's checkpoint fell behind, a commit on the
 *  loop crossed the backstop and ran the copy itself, and the loop stopped for
 *  82 s (box stalls.log 23:59:09Z: about 10,000 page writes at the 227 the disk
 *  managed a second). A worker that falls behind now leaves a longer WAL,
 *  told in the log (`walWatch`), never a frozen loop. */
export const WRITER_WITH_WORKER_FRAMES = 0
/** WAL frames past which the host says, once per doubling, that the worker is behind. */
export const WAL_BEHIND_FRAMES = 20_000
/** SQLite's default: what the writer runs when no worker is checkpointing. */
export const WRITER_DEFAULT_FRAMES = 1_000
/** Frames waiting in a WAL before the worker checkpoints it. Each checkpoint that empties the WAL makes the
 *  writer's next commit start the file again and fsync its header, on the loop: at 1,000 frames that was the
 *  `event flush` of 50 to 676 ms the box logged 368 times in 50 hours. At 8,000 (about 32 MB of 4 KiB pages) the writer pays it
 *  an eighth as often, the worker's copy is still seconds at most, and WAL_BEHIND_FRAMES stays well above. */
export const CHECKPOINT_FRAMES = 8_000
export const CHECKPOINT_POLL_MS = 100
/** Backoff when the WAL did not grow since the previous check: 1 Hz instead of 10 Hz at rest. */
export const CHECKPOINT_IDLE_POLL_MS = 1_000

export type CheckpointMessage =
  | { type: 'ready' }
  | { type: 'unavailable'; reason: string }
  | { type: 'checkpoint'; schema: string; frames: number; ms: number }
  | { type: 'poll'; active: boolean; moved: boolean; nextMs: number }
  | { type: 'error'; message: string }

/**
 * Runs in the worker. `PRAGMA wal_checkpoint(NOOP)` (SQLite 3.51+) reports
 * `{log, checkpointed}` without checkpointing; a PASSIVE checkpoint runs
 * when a thousand frames wait, or when writes paused with a long WAL left
 * half done so the writer's next commit cannot restart it. PASSIVE takes
 * no lock the writer waits on, and two checkpoints racing answer busy=1
 * rather than throwing.
 */
const CHECKPOINT_WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const { DatabaseSync } = require('node:sqlite')
const { file, cold, frames, pollMs, idlePollMs, reportPolls } = workerData
const post = (m) => parentPort.postMessage(m)
try {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout = 5000')
  // Plain fsync, as the writer's own inline checkpoints always used. With
  // checkpoint_fullfsync ON the worker copied 250 MB/s and fell behind a
  // 200k-row burst, so the writer's 10,000-frame backstop ran inline for
  // 250 ms; without it the worker keeps up and the loop never sees one.
  db.prepare('ATTACH DATABASE ? AS cold').run(cold)
  const version = db.prepare('SELECT sqlite_version() AS v').get().v
  const [major, minor] = version.split('.').map(Number)
  if (major < 3 || (major === 3 && minor < 51)) {
    post({ type: 'unavailable', reason: 'sqlite ' + version + ' reads NOOP as PASSIVE' })
    db.close()
  } else {
    const noop = { main: db.prepare('PRAGMA main.wal_checkpoint(NOOP)'), cold: db.prepare('PRAGMA cold.wal_checkpoint(NOOP)') }
    const passive = { main: db.prepare('PRAGMA main.wal_checkpoint(PASSIVE)'), cold: db.prepare('PRAGMA cold.wal_checkpoint(PASSIVE)') }
    const lastLog = { main: -1, cold: -1 }
    // Returns { moved, active }: moved means a checkpoint made progress (drain immediately);
    // active means the WAL grew since the last poll (stay at pollMs; otherwise back off to idlePollMs).
    const poll = () => {
      let moved = false
      let active = false
      for (const schema of ['main', 'cold']) {
        const { log, checkpointed } = noop[schema].get()
        if (log !== lastLog[schema] && lastLog[schema] !== -1) active = true
        const waiting = log - checkpointed
        const stalled = log === lastLog[schema] && log >= frames && checkpointed < log
        lastLog[schema] = log
        if (waiting < frames && !stalled) continue
        active = true
        const at = performance.now()
        const done = passive[schema].get()
        // A WAL pinned by a reader's snapshot makes no progress; say nothing
        // until it does (the next poll tries again).
        if (done.checkpointed > checkpointed) {
          moved = true
          post({ type: 'checkpoint', schema, frames: done.checkpointed - checkpointed, ms: performance.now() - at })
        }
      }
      return { moved, active }
    }
    let timer = null
    const schedule = (ms) => {
      timer = setTimeout(safely, ms)
      timer.unref()
    }
    const safely = () => {
      timer = null
      try {
        const { moved, active } = poll()
        const nextMs = moved ? 0 : active ? pollMs : idlePollMs
        if (reportPolls) post({ type: 'poll', active, moved, nextMs })
        if (moved) setImmediate(safely)
        else schedule(nextMs)
      } catch (e) {
        if (timer) clearTimeout(timer)
        post({ type: 'error', message: String(e && e.message || e) })
        db.close()
      }
    }
    schedule(pollMs)
    parentPort.on('message', () => {})
    post({ type: 'ready' })
  }
} catch (e) {
  post({ type: 'error', message: String(e && e.message || e) })
}
`

export interface CheckpointWorker {
  /** Resolves true once the worker checkpoints, false when it could not start. */
  ready: Promise<boolean>
  stop(): Promise<void>
}

export const WAL_WATCH_MS = 30_000

export interface CheckpointWorkerOptions {
  frames?: number
  pollMs?: number
  /** Poll cadence when the WAL did not grow since the previous check (CHECKPOINT_IDLE_POLL_MS). */
  idlePollMs?: number
  /** How often the writer looks at the WAL's length (WAL_WATCH_MS). */
  watchMs?: number
  /** Every checkpoint the worker ran; defaults to the stall log. */
  onCheckpoint?: (schema: string, frames: number, ms: number) => void
  /** Optional test hook reporting each poll's active state and scheduled delay. */
  onPoll?: (info: { active: boolean; moved: boolean; nextMs: number }) => void
  log?: (line: string) => void
}

/**
 * Starts the checkpoint worker beside `db`, the writer opened on `path`.
 * On `ready` the writer's autocheckpoint is turned off (one PRAGMA covers hot
 * and cold: the setting is per connection; WRITER_WITH_WORKER_FRAMES says why)
 * and the writer looks at the WAL's length every WAL_WATCH_MS; on any end of
 * the worker it goes back to SQLite's default, once. Nothing starts for an
 * in-memory database or when workers cannot be created.
 */
export function startCheckpointWorker(
  db: DatabaseSync,
  path: string,
  options: CheckpointWorkerOptions = {}
): CheckpointWorker {
  const none: CheckpointWorker = { ready: Promise.resolve(false), stop: async () => {} }
  if (path === ':memory:') return none
  const log = options.log ?? ((line) => console.log(line))
  const onCheckpoint = options.onCheckpoint ?? recordCheckpoint
  let worker: Worker
  try {
    worker = new Worker(nameThreadLine('checkpoint') + CHECKPOINT_WORKER_SOURCE, {
      eval: true,
      workerData: {
        file: path,
        cold: coldPathFor(path),
        frames: options.frames ?? CHECKPOINT_FRAMES,
        pollMs: options.pollMs ?? CHECKPOINT_POLL_MS,
        idlePollMs: Math.max(options.pollMs ?? CHECKPOINT_POLL_MS, options.idlePollMs ?? CHECKPOINT_IDLE_POLL_MS),
        reportPolls: Boolean(options.onPoll)
      }
    })
  } catch (error) {
    log(`[db] checkpoint worker not started: ${(error as Error).message}`)
    return none
  }
  const setAutocheckpoint = (frames: number): void => {
    try {
      db.exec(`PRAGMA wal_autocheckpoint = ${frames}`)
    } catch (error) {
      // The writer is already closed: nothing left to hand back to.
      if ((error as NodeJS.ErrnoException).code !== 'ERR_INVALID_STATE') throw error
    }
  }
  let handedBack = false
  let stopping = false
  let watch: ReturnType<typeof setInterval> | null = null
  const handBack = (why: string): void => {
    if (handedBack) return
    handedBack = true
    if (watch) clearInterval(watch)
    setAutocheckpoint(WRITER_DEFAULT_FRAMES)
    if (!stopping) log(`[db] checkpoint worker ${why}; the writer checkpoints again`)
  }
  let resolveReady!: (ok: boolean) => void
  const ready = new Promise<boolean>((resolve) => {
    resolveReady = resolve
  })
  worker.on('message', (message: CheckpointMessage) => {
    switch (message.type) {
      case 'ready': {
        setAutocheckpoint(WRITER_WITH_WORKER_FRAMES)
        const told: Record<string, { at: number }> = { main: { at: 0 }, cold: { at: 0 } }
        watch = setInterval(() => {
          for (const schema of ['main', 'cold']) {
            try {
              const { log: frames } = db.prepare(`PRAGMA ${schema}.wal_checkpoint(NOOP)`).get() as { log: number }
              const line = walBehind(frames, told[schema])
              if (line) log(`${line} (${schema})`)
            } catch {
              // closed, or a SQLite before NOOP: nothing to watch
            }
          }
        }, options.watchMs ?? WAL_WATCH_MS)
        watch.unref()
        resolveReady(true)
        return
      }
      case 'checkpoint':
        onCheckpoint(message.schema, message.frames, message.ms)
        return
      case 'poll':
        options.onPoll?.({ active: message.active, moved: message.moved, nextMs: message.nextMs })
        return
      case 'unavailable':
        handBack(message.reason)
        resolveReady(false)
        return
      case 'error':
        handBack(`failed: ${message.message}`)
        resolveReady(false)
        return
    }
  })
  worker.on('error', (error) => {
    handBack(`crashed: ${error.message}`)
    resolveReady(false)
  })
  worker.on('exit', () => {
    handBack('exited')
    resolveReady(false)
  })
  // A checkpoint in progress never holds the process open.
  worker.unref()
  let stopped: Promise<void> | null = null
  return {
    ready,
    stop: () =>
      (stopped ??= (async () => {
        stopping = true
        if (watch) clearInterval(watch)
        await worker.terminate()
      })())
  }
}

// ── reader ──────────────────────────────────────────────────────────────

/**
 * Runs in each reader worker: a read-only connection on the hot file with
 * cold attached, answering `{ id, sql, params }` with `{ id, rows }` or
 * `{ id, error }`. Statements are cached by SQL in a small LRU (search has
 * four shapes). A non-WAL reader's shared lock would block the writer's
 * commits, so anything but WAL reports unavailable.
 *
 * It never ends by itself, not even when it cannot open its file: the host
 * ends it. A worker whose own loop runs empty waits for the engine's helper
 * threads, and once those are stuck it waits for good, with its memory; a
 * terminate() that comes after that does nothing. One that fails to open is
 * tried again every READER_RESTART_MS, so those would pile up.
 */
const READER_WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const { DatabaseSync } = require('node:sqlite')
const { file, cold, cacheSize } = workerData
const post = (m) => parentPort.postMessage(m)
// Listening keeps the loop alive until the host's terminate().
parentPort.on('message', () => {})
try {
  const db = new DatabaseSync(file, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 5000')
  db.prepare('ATTACH DATABASE ? AS cold').run(cold)
  const mode = db.prepare('PRAGMA journal_mode').get().journal_mode
  if (mode !== 'wal') {
    post({ type: 'unavailable', reason: 'journal_mode is ' + mode })
    db.close()
  } else {
    const cache = new Map()
    const statement = (sql) => {
      let st = cache.get(sql)
      if (st) {
        cache.delete(sql)
      } else {
        st = db.prepare(sql)
        if (cache.size >= cacheSize) cache.delete(cache.keys().next().value)
      }
      cache.set(sql, st)
      return st
    }
    parentPort.on('message', ({ id, sql, params }) => {
      try {
        post({ id, rows: statement(sql).all(...params) })
      } catch (e) {
        post({ id, error: { message: String(e && e.message || e), code: e && e.code } })
      }
    })
    // Its number among the process's threads (Linux), as the watchdog's loop-threads line gives it.
    let thread
    try { thread = Number(require('node:fs').readlinkSync('/proc/thread-self').split('/').pop()) } catch {}
    post({ type: 'ready', thread })
  }
} catch (e) {
  post({ type: 'error', message: String(e && e.message || e) })
}
`

type ReaderMessage =
  | { type: 'ready'; thread?: number }
  | { type: 'unavailable'; reason: string }
  | { type: 'error'; message: string }
  | { id: number; rows: unknown[] }
  | { id: number; error: { message: string; code?: string } }

export type SqlParam = string | number | bigint | null | Uint8Array

/** The most reader workers at once. Each holds a page cache of its own and
 *  reads the same disk, so the pool stays small. */
export const READER_POOL_MAX = 3
/** An extra worker idle this long is put down, and its page cache with it. */
export const READER_IDLE_MS = 60_000
/** A read still running after this long gets a line then (stalls.ts `recordReaderStill`), one at each mark. */
export const READER_STILL_AT_MS: readonly number[] = [5_000, 30_000]
/** How often the reads under way are looked at while there are any. */
const READER_SWEEP_MS = 1_000

/** `interactive`: a read a person waits on (the thread on screen). `bulk`:
 *  a scan or a backfill, which may take seconds. */
export type ReaderPriority = 'interactive' | 'bulk'

export interface ReaderStats {
  /** Workers started: answering, or still opening the file. */
  workers: number
  /** Workers running a statement. */
  busy: number
  /** Queries waiting for a worker. */
  queued: number
}

export interface ReaderOptions {
  cacheSize?: number
  /** The most workers (READER_POOL_MAX). */
  max?: number
  /** How long an extra worker idles before it is put down (READER_IDLE_MS). */
  idleMs?: number
  /** Every answered query's wait and run time; defaults to the stall log, which keeps the slow ones. */
  onQuery?: (priority: ReaderPriority, waitMs: number, runMs: number, pool: ReaderStats, read: ReadKind, n: number) => void
  /** When a read still running is told of, for a test (READER_STILL_AT_MS). */
  stillAtMs?: readonly number[]
  /** For a test (READER_SWEEP_MS). */
  sweepMs?: number
  log?: (line: string) => void
}

interface ReaderJob {
  id: number
  sql: string
  params: SqlParam[]
  priority: ReaderPriority
  read: ReadKind
  /** How many of the marks of a long read it has had its line for. */
  told: number
  /** When query() took it, and when it went to a worker. */
  at: number
  posted: number
  resolve: (rows: unknown[]) => void
  reject: (error: Error) => void
}

interface ReaderSlot {
  worker: Worker
  /** It answered `ready` and has not ended. */
  up: boolean
  ended: boolean
  /** The one statement it runs. */
  job: ReaderJob | null
  retire: ReturnType<typeof setTimeout> | null
  /** The worker's thread: Linux's number for it, else Node's. */
  thread: number
}

/**
 * The host side of the reader workers: a lazy pool of at most
 * READER_POOL_MAX, each on a read-only connection of its own. Started
 * after the writer opened WAL: the read-only open needs the `-shm` file
 * the writer creates.
 *
 * - One worker starts with the reader. Another is started only when a
 *   query waits that a new worker could run, every started worker is busy
 *   and the pool is under its maximum; an idle pool never grows. An extra
 *   worker idle for READER_IDLE_MS is put down; the first stays.
 * - A worker runs one statement at a time and the rest wait here, so the
 *   order is the host's: a free worker takes the oldest `interactive`
 *   query before any `bulk` one.
 * - Bulk queries run on at most `max - 1` workers at once (two of three),
 *   whatever the pool's size. A scan therefore never holds every worker of
 *   a full pool, a lone bulk query still runs on a pool of one, and an
 *   interactive read that finds every worker busy waits for another
 *   interactive read or for a new worker's start, never for a scan.
 * - `available` is true while a worker answers. A worker that dies rejects
 *   its statement (the Store answers that one from the writer); what waits
 *   goes to the workers left, or rejects with the last of them. No worker
 *   is added for READER_RESTART_MS after a failure, and a pool left empty
 *   starts one again after that long.
 */
export class EventReader {
  private slots: ReaderSlot[] = []
  private queue: Record<ReaderPriority, ReaderJob[]> = { interactive: [], bulk: [] }
  private nextId = 1
  private stopped: Promise<void> | null = null
  readonly ready: Promise<boolean>
  private restart: ReturnType<typeof setTimeout> | null = null
  /** No worker is added before this time: a failure holds growth as it holds the restart. */
  private growAfter = 0
  private readonly max: number
  private readonly onQuery: NonNullable<ReaderOptions['onQuery']>
  /** The one look at the reads under way (`sweep`); null while none has been for a sweep's time. */
  private sweeper: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly path: string, private readonly options: ReaderOptions = {}) {
    this.max = Math.max(1, options.max ?? READER_POOL_MAX)
    this.onQuery = options.onQuery ?? recordReaderWait
    if (path === ':memory:') {
      this.ready = Promise.resolve(false)
      return
    }
    let resolveReady!: (ok: boolean) => void
    this.ready = new Promise<boolean>((resolve) => {
      resolveReady = resolve
    })
    this.start(resolveReady)
  }

  /** The first worker: the one kept when the rest are put down. */
  private get worker(): Worker | null {
    return this.slots[0]?.worker ?? null
  }

  private start(resolveReady: (ok: boolean) => void = () => {}): void {
    if (this.stopped) return
    const log = this.options.log ?? ((line: string) => console.log(line))
    // After a failure nothing is added for the backoff; at its end an empty
    // pool gets its worker again, and one with workers left looks at what waits.
    const failed = (): void => {
      this.growAfter = performance.now() + READER_RESTART_MS
      if (this.stopped) return
      // A second failure moves the backoff's end, and the timer with it.
      if (this.restart) clearTimeout(this.restart)
      this.restart = setTimeout(() => {
        this.restart = null
        this.growAfter = 0
        if (this.slots.length === 0) this.start()
        else this.pump()
      }, READER_RESTART_MS)
      this.restart.unref()
    }
    let worker: Worker
    try {
      worker = new Worker(nameThreadLine('reader') + READER_WORKER_SOURCE, {
        eval: true,
        workerData: { file: this.path, cold: coldPathFor(this.path), cacheSize: this.options.cacheSize ?? 20 }
      })
    } catch (error) {
      log(`[db] reader worker not started: ${(error as Error).message}`)
      failed()
      resolveReady(false)
      return
    }
    const slot: ReaderSlot = { worker, up: false, ended: false, job: null, retire: null, thread: worker.threadId }
    this.slots.push(slot)
    const gone = (why: string): void => {
      if (slot.ended) return
      slot.ended = true
      const was = slot.up
      slot.up = false
      this.slots.splice(this.slots.indexOf(slot), 1)
      if (slot.retire) clearTimeout(slot.retire)
      resolveReady(false)
      const error = new Error(`reader worker ${why}`)
      slot.job?.reject(error)
      slot.job = null
      if (!this.available) for (const job of this.drain()) job.reject(error)
      if (was && !this.stopped) log(`[db] reader worker ${why}; ${this.slots.length ? 'the others answer' : 'retrying in 5 s'}`)
      void worker.terminate()
      failed()
      this.pump()
    }
    worker.on('message', (message: ReaderMessage) => {
      if (slot.ended) return
      if ('id' in message) {
        const job = slot.job
        if (!job || job.id !== message.id) return
        slot.job = null
        this.onQuery(job.priority, job.posted - job.at, performance.now() - job.posted, this.stats(), job.read, job.id)
        if ('rows' in message) job.resolve(message.rows)
        else {
          const error = new Error(message.error.message) as Error & { code?: string }
          error.code = message.error.code
          job.reject(error)
        }
        this.pump()
        this.rest(slot)
        return
      }
      switch (message.type) {
        case 'ready':
          slot.up = true
          if (message.thread) slot.thread = message.thread
          resolveReady(true)
          this.pump()
          this.rest(slot)
          return
        case 'unavailable':
          log(`[db] reader worker unavailable: ${message.reason}; reads run on the writer`)
          gone(`unavailable: ${message.reason}`)
          return
        case 'error':
          gone(`failed: ${message.message}`)
          return
      }
    })
    worker.on('error', (error) => gone(`crashed: ${error.message}`))
    worker.on('exit', () => gone('exited'))
    worker.unref()
  }

  /** True while a worker answers; a caller with other means checks this first. */
  get available(): boolean {
    return this.slots.some((slot) => slot.up)
  }

  /** The pool now, for the doctor and the stall log. */
  stats(): ReaderStats {
    return {
      workers: this.slots.length,
      busy: this.slots.filter((slot) => slot.job).length,
      queued: this.queue.interactive.length + this.queue.bulk.length
    }
  }

  /** Runs `sql` with `params` on a reader, `bulk` unless told otherwise; `read` is the word its lines in the stall log carry;
   *  rejects when no worker answers, when its worker dies under it or the
   *  statement fails (a write: "attempt to write a readonly database"). */
  query<T>(sql: string, params: SqlParam[], opts: { priority?: ReaderPriority; read?: ReadKind } = {}): Promise<T[]> {
    if (!this.available) return Promise.reject(new Error('reader worker not available'))
    const priority = opts.priority ?? 'bulk'
    return new Promise<T[]>((resolve, reject) => {
      this.queue[priority].push({ id: this.nextId++, sql, params, priority, read: opts.read ?? 'other', told: 0, at: performance.now(), posted: 0, resolve: resolve as (rows: unknown[]) => void, reject })
      this.pump()
    })
  }

  /** Whether a bulk query may start: they hold at most `max - 1` workers, and one where the maximum is one. */
  private bulkFits(): boolean {
    return this.slots.filter((slot) => slot.job?.priority === 'bulk').length < Math.max(1, this.max - 1)
  }

  /** The next query to run: the oldest interactive one, else the oldest bulk one the cap lets through. */
  private take(): ReaderJob | undefined {
    return this.queue.interactive.shift() ?? (this.bulkFits() ? this.queue.bulk.shift() : undefined)
  }

  /** Everything waiting, taken out of the queue. */
  private drain(): ReaderJob[] {
    const jobs = [...this.queue.interactive, ...this.queue.bulk]
    this.queue = { interactive: [], bulk: [] }
    return jobs
  }

  /** Gives the free workers what waits, the first worker first so the extras
   *  fall idle, then starts another when a query still waits for one. */
  private pump(): void {
    for (const slot of this.slots) {
      while (slot.up && !slot.job) {
        const job = this.take()
        if (!job) break
        if (slot.retire) clearTimeout(slot.retire)
        slot.retire = null
        slot.job = job
        job.posted = performance.now()
        try {
          slot.worker.postMessage({ id: job.id, sql: job.sql, params: job.params })
          this.sweep()
        } catch (error) {
          // A parameter that cannot be cloned: that query's failure alone.
          slot.job = null
          job.reject(error as Error)
          this.rest(slot)
        }
      }
    }
    const waits = this.queue.interactive.length > 0 || (this.queue.bulk.length > 0 && this.bulkFits())
    if (!waits || this.slots.length >= this.max || performance.now() < this.growAfter) return
    // A worker still opening its file is not busy: it takes what waits once it is ready.
    if (this.slots.every((slot) => slot.job)) this.start()
  }

  /**
   * Says of each read that has passed a mark that it still runs. One timer for them all, set by the first read and
   * again while there are any, so a short read sets none of its own. It is this thread's timer: a loop that has
   * stopped writes nothing here, and the watchdog's `loop-threads` line (loopWatch.ts) covers that. The first look
   * after such a stop may tell of a read whose answer is waiting to be heard; its end line then follows.
   */
  private sweep(): void {
    this.sweeper ??= setTimeout(() => {
      this.sweeper = null
      const marks = this.options.stillAtMs ?? READER_STILL_AT_MS
      let running = false
      for (const { job, thread } of this.slots) {
        if (!job) continue
        running = true
        const ran = performance.now() - job.posted
        const passed = marks.filter((at) => ran >= at).length
        if (passed > job.told) recordReaderStill(job.read, job.id, ran, thread, job.priority)
        job.told = passed
      }
      if (running) this.sweep()
    }, this.options.sweepMs ?? READER_SWEEP_MS).unref()
  }

  /** Starts the idle clock of an extra worker with nothing to run. */
  private rest(slot: ReaderSlot): void {
    if (slot.job || slot.ended || slot.retire || slot.worker === this.worker) return
    slot.retire = setTimeout(() => {
      slot.retire = null
      // It may have become the first since: the first stays.
      if (slot.job || slot.ended || slot.worker === this.worker) return
      slot.ended = true
      slot.up = false
      this.slots.splice(this.slots.indexOf(slot), 1)
      void slot.worker.terminate()
    }, this.options.idleMs ?? READER_IDLE_MS)
    slot.retire.unref()
  }

  /** Rejects what waits and what is in flight (the Store answers those
   *  from the writer) and terminates every worker. terminate() cannot
   *  interrupt a statement running in SQLite, so the wait is capped: a
   *  search over the cold file can run for seconds, and shutdown does not
   *  sit behind it. */
  stop(): Promise<void> {
    return (this.stopped ??= (async () => {
      if (this.restart) clearTimeout(this.restart)
      this.restart = null
      const slots = this.slots
      this.slots = []
      const error = new Error('reader worker stopped')
      for (const slot of slots) {
        slot.ended = true
        slot.up = false
        if (slot.retire) clearTimeout(slot.retire)
        slot.job?.reject(error)
        slot.job = null
      }
      for (const job of this.drain()) job.reject(error)
      if (slots.length > 0) {
        await Promise.race([Promise.all(slots.map((slot) => slot.worker.terminate())), new Promise((r) => setTimeout(r, STOP_WAIT_MS).unref())])
      }
    })())
  }
}

/** How long stop() waits for the readers' current statements to end. */
export const STOP_WAIT_MS = 2000

/** After a reader fails: how long before the pool adds a worker, or starts one again when it has none. */
export const READER_RESTART_MS = 5_000

/**
 * A WAL the worker is behind on, told once per doubling past WAL_BEHIND_FRAMES:
 * `PRAGMA wal_checkpoint(NOOP)` takes no lock and copies nothing, so asking it
 * on the loop costs a read of the WAL index. Answers the line to log, or null.
 */
export function walBehind(log: number, told: { at: number }): string | null {
  if (log < WAL_BEHIND_FRAMES) {
    told.at = 0
    return null
  }
  if (told.at && log < told.at * 2) return null
  told.at = log
  return `[db] the WAL holds ${log} frames: the checkpoint worker is behind (a slow disk); the writer does not checkpoint on the loop`
}
