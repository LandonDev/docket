import { createHash } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { manifestHash, sameFile, sha256Off, type HashEntry, type Manifest } from './harnessSet'
import { PersistedHashCache } from './hashCacheFile'
import { listMemory, MEMORY_MAX_BYTES } from './memorySet'
import { slicer } from './offLoop'

/**
 * The memory sync's walk of this host's memory files (docs/box.md "Memory: synced both ways", "The walk runs on a
 * thread"): every file's lstat and real path, the read and digest of each file whose hash is not kept, and the first
 * read of `state.json`. On the box one walk is 5,600 files and 11,000 file calls; on the host's loop each of those
 * waited its turn behind every thread's events, and a walk that takes 0.3 s alone took a minute at 50 threads.
 *
 * `MemoryWalk` is the walk itself, with the hash cache it keeps. It runs in a worker thread (`workerWalker`, over
 * out/main/memoryWalkWorker.js) and in the caller's own thread where there is no worker (`localWalker`: a test, a
 * worker that failed to start). The checks are the same in both: harnessSet's walk (the set's rules, links only where
 * `reachableUnderHome` allows), `readWalked`'s identity check and the 1 MiB cap.
 */

/** The file a walk checked, as it was then: its device and inode (the walk's stat follows a link it allowed), its size and time. */
export interface Walked {
  dev: number
  ino: number
  size: number
  mtimeMs: number
}

type Opened = Awaited<ReturnType<typeof open>>

/** At most the set's size read from an open file, and only if it is still the version it was before the read. */
export async function readBounded(handle: Opened, before: Walked): Promise<Buffer | undefined> {
  if (before.size > MEMORY_MAX_BYTES) return undefined
  // A file's own size, with one byte over to notice one that grew; never more than the set's cap.
  const buf = Buffer.allocUnsafe(Math.min(before.size, MEMORY_MAX_BYTES) + 1)
  let got = 0
  for (;;) {
    const { bytesRead } = await handle.read(buf, got, buf.length - got, got)
    if (bytesRead === 0) break
    got += bytesRead
    if (got > before.size) return undefined
  }
  const after = await handle.stat()
  if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs || got !== before.size) return undefined
  return buf.subarray(0, got)
}

/**
 * The bytes at `path`, only if the file opened there is the one the walk checked, as it was then: the same device and
 * inode (that binds the bytes to the checked file, whatever path led to it), size and time, unchanged through the
 * read. A transfer reads after the walk: a file swapped for a link in between would otherwise send bytes from outside
 * the memory set. Undefined when it is another file, another version, or gone.
 */
export async function readWalked(path: string, walked: Walked | undefined): Promise<Buffer | undefined> {
  if (!walked) return undefined
  const handle = await open(path, 'r').catch(() => undefined)
  if (!handle) return undefined
  try {
    const st = await handle.stat()
    if (!st.isFile() || st.dev !== walked.dev || st.ino !== walked.ino || st.size !== walked.size || st.mtimeMs !== walked.mtimeMs) return undefined
    return await readBounded(handle, st)
  } catch {
    return undefined
  } finally {
    await handle.close().catch(() => {})
  }
}

/** One walk: the manifest, each file as it was checked, and what the walk cost. */
export interface WalkResult {
  manifest: Manifest
  walked: Map<string, Walked>
  /** Time reading and hashing the files whose hash was not kept, and how many. */
  hashMs: number
  hashed: number
}

/** `state.json` in parts: each peer's ledger as its own JSON text, parsed only when that peer syncs. */
export interface SplitState {
  tombstones: Record<string, { at: number }>
  peers: Record<string, string>
}

const STATE_VERSION = 1

/** `state.json` read and split by peer; null when there is none, or it is not this version's. */
export async function readSplitState(path: string): Promise<SplitState | null> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as { version?: unknown; peers?: Record<string, unknown>; tombstones?: Record<string, { at: number }> }
    if (parsed.version !== STATE_VERSION || !parsed.peers || typeof parsed.peers !== 'object') return null
    const peers: Record<string, string> = {}
    for (const [id, peer] of Object.entries(parsed.peers)) peers[id] = JSON.stringify(peer)
    return { tombstones: parsed.tombstones ?? {}, peers }
  } catch {
    return null
  }
}

/** The walk and the hash cache it keeps (hashCacheFile.ts), in whichever thread runs it. */
export class MemoryWalk {
  private readonly cache: PersistedHashCache
  /** The paths a landing dropped while a walk ran: only they lose the walk's hashes. */
  private droppedInWalk: Set<string> | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(cachePath: string) {
    this.cache = new PersistedHashCache(cachePath)
  }

  /** How many hashes are kept. */
  get size(): number {
    return this.cache.size
  }

  /** A file this host wrote or removed, by its real path: its kept hash is no longer true. */
  drop(real: string): void {
    this.droppedInWalk?.add(real)
    // After the table is read from disk: a drop before the first walk would otherwise be undone by that read.
    void this.cache.load().then(() => this.cache.delete(real))
  }

  /** One walk at a time. */
  walk(home: string): Promise<WalkResult> {
    const run = this.queue.then(() => this.walkNow(home))
    this.queue = run.catch(() => {})
    return run
  }

  private async walkNow(home: string): Promise<WalkResult> {
    await this.cache.load()
    const dropped = (this.droppedInWalk = new Set<string>())
    const next = new Map<string, HashEntry>()
    const walked = new Map<string, Walked>()
    const slice = slicer()
    let hashMs = 0
    let hashed = 0
    const manifest = await listMemory(home, async (files) => {
      const hashes = new Array<HashEntry | undefined>(files.length)
      for (const [index, file] of files.entries()) {
        const hit = this.cache.get(file.real)
        if (sameFile(hit, file.stat)) hashes[index] = hit
        else {
          await slice()
          const started = performance.now()
          const data = await readWalked(file.path, file.stat)
          if (data) {
            hashes[index] = manifestHash(file.stat, data, await sha256Off(data))
            hashed++
          }
          hashMs += performance.now() - started
        }
        const hash = hashes[index]
        if (hash) next.set(file.real, hash)
        walked.set(file.relPath, { dev: file.stat.dev, ino: file.stat.ino, size: file.stat.size, mtimeMs: file.stat.mtimeMs })
      }
      return hashes
    })
    // A landing during the walk can preserve an old mtime: the hash read before that write is not kept for its
    // path. Every other file's hash stands.
    this.droppedInWalk = null
    for (const real of dropped) next.delete(real)
    // A walk that found every file as it was writes nothing: the table, and its file on disk, stand.
    if (hashed || dropped.size || next.size !== this.cache.size) this.cache.replace(next)
    return { manifest, walked, hashMs, hashed }
  }

  close(): Promise<void> {
    return this.cache.close()
  }
}

/** What memory sync asks of its walk, wherever it runs. */
export interface MemoryWalker {
  walk(home: string): Promise<WalkResult>
  drop(real: string): void
  readState(path: string): Promise<SplitState | null>
  /** Done when the hash table is on disk and the thread, if any, has ended. */
  close(): Promise<void>
}

/** The walk in the caller's own thread. */
export function localWalker(cachePath: string): MemoryWalker {
  const core = new MemoryWalk(cachePath)
  return {
    walk: (home) => core.walk(home),
    drop: (real) => core.drop(real),
    readState: (path) => readSplitState(path),
    close: () => core.close()
  }
}

// ── the worker thread ────────────────────────────────────────────────────

type Ask =
  | { id: number; op: 'walk'; home: string }
  | { id: number; op: 'state'; path: string }
  | { op: 'drop'; real: string }
  | { op: 'close' }

type Answer =
  | { id: number; ok: true; op: 'walk'; same: boolean; manifest?: Manifest; walked?: [string, Walked][]; hashMs: number; hashed: number }
  | { id: number; ok: true; op: 'state'; state: SplitState | null }
  | { id: number; ok: false; error: string }

/** The port the walk is served on: a worker's `parentPort`, or a test's own. */
export interface WalkPort {
  on(event: 'message', listener: (message: unknown) => void): unknown
  postMessage(message: unknown): void
}

/**
 * The worker's side (memoryWalkWorker.ts): answer walks, state reads and drops from the port. A walk that found
 * what the last one it answered found says only `same`: the host keeps the manifest it has, and nothing of 5,600
 * rows crosses or is built again on its loop.
 */
export function serveMemoryWalk(port: WalkPort, cachePath: string): void {
  const core = new MemoryWalk(cachePath)
  let last: string | null = null
  port.on('message', (message: unknown) => {
    const ask = message as Ask
    if (ask.op === 'drop') return core.drop(ask.real)
    if (ask.op === 'close') return void core.close().then(() => port.postMessage({ closed: true }), () => port.postMessage({ closed: true }))
    const fail = (err: unknown): void => port.postMessage({ id: ask.id, ok: false, error: (err as Error)?.message ?? String(err) } satisfies Answer)
    if (ask.op === 'state') {
      readSplitState(ask.path).then((state) => port.postMessage({ id: ask.id, ok: true, op: 'state', state } satisfies Answer), fail)
      return
    }
    core.walk(ask.home).then(({ manifest, walked, hashMs, hashed }) => {
      const rows = [...walked]
      const print = createHash('sha256').update(ask.home).update(JSON.stringify([manifest, rows])).digest('hex')
      const same = print === last
      last = print
      port.postMessage({ id: ask.id, ok: true, op: 'walk', same, ...(same ? {} : { manifest, walked: rows }), hashMs, hashed } satisfies Answer)
    }, fail)
  })
}

/** How long the walk stays in the host's own thread after its worker failed, before a new worker is tried; doubled at each failure in a row. */
export const WALK_WORKER_RETRY_MS = 3 * 60_000
/** New workers tried after failures in a row; past it the walk stays in the host's own thread until a restart. */
export const WALK_WORKER_RETRIES = 4
/** A worker that ran this long before it failed counts as a first failure again. */
export const WALK_WORKER_STEADY_MS = 10 * 60_000

/**
 * The walk in a worker thread, started at the first ask. A worker that cannot start, fails or exits hands the asks
 * to a walk in this thread: sync goes on, slower, on the host's loop. Not for good: a thread fails to start for lack
 * of memory or tasks, most often on the loaded host this is for, and the load passes. After `WALK_WORKER_RETRY_MS`
 * (3 min, then 6, 12, 24) the next walk writes this thread's hash table to disk and tries a new worker, which reads
 * it; after `WALK_WORKER_RETRIES` failures in a row the walk stays here until a restart. One log line a change.
 */
export function workerWalker(
  cachePath: string,
  workerFile: string,
  log: (line: string) => void = () => {},
  opts: { now?: () => number; retryMs?: number; retries?: number; steadyMs?: number } = {}
): MemoryWalker {
  const now = opts.now ?? (() => performance.now())
  const retryMs = opts.retryMs ?? WALK_WORKER_RETRY_MS
  const retries = opts.retries ?? WALK_WORKER_RETRIES
  const steadyMs = opts.steadyMs ?? WALK_WORKER_STEADY_MS
  let worker: Worker | null = null
  let local: MemoryWalker | null = null
  let closed = false
  let nextId = 1
  /** Failures in a row, when the worker now running started, and when a new one may be tried (null: never). */
  let failures = 0
  let startedAt = 0
  let retryAt: number | null = null
  /** A new worker is being tried after a failure: said once it answers. */
  let trying = false
  /** The switch back to a worker under way, and the drops that came during it: the new worker is told them. */
  let switching: Promise<void> | null = null
  let late: string[] = []
  const waiting = new Map<number, { resolve: (answer: Answer) => void; reject: (err: Error) => void }>()
  /** The last full walk the worker sent: what `same` stands for. */
  let kept: { manifest: Manifest; walked: Map<string, Walked> } | null = null

  const fallBack = (why: string): MemoryWalker => {
    if (!local) {
      // A worker that ran well for a while and then failed starts the count again.
      if (worker && now() - startedAt >= steadyMs) failures = 0
      failures++
      const hold = failures <= retries ? retryMs * 2 ** (failures - 1) : null
      retryAt = hold === null ? null : now() + hold
      trying = false
      if (!closed)
        log(
          hold === null
            ? `the walk's worker thread failed ${failures} times in a row (${why}): the walk stays on the host's own thread until a restart`
            : `the walk runs on the host's own thread (${why}); a worker thread is tried again in ${Math.round(hold / 60_000)} min`
        )
      local = localWalker(cachePath)
      const gone = worker
      worker = null
      kept = null
      for (const ask of waiting.values()) ask.reject(new Error(`memory walk worker: ${why}`))
      waiting.clear()
      void gone?.terminate().catch(() => {})
    }
    return local
  }

  const start = (): Worker | null => {
    if (worker || local) return worker
    try {
      const made = new Worker(workerFile, { workerData: { cachePath }, name: 'memory-walk' })
      made.unref()
      made.on('message', (answer: Answer | { closed: true }) => {
        if ('closed' in answer) return void made.terminate().catch(() => {})
        const ask = waiting.get(answer.id)
        waiting.delete(answer.id)
        ask?.resolve(answer)
      })
      made.on('error', (err) => made === worker && fallBack(err.message))
      made.on('exit', (code) => made === worker && fallBack(`it exited with ${code}`))
      worker = made
      startedAt = now()
    } catch (err) {
      fallBack((err as Error).message)
    }
    return worker
  }

  /** The hold is over: this thread's hash table goes to disk, and a new worker starts from it. */
  const tryWorkerAgain = (): Promise<void> =>
    (switching ??= (async () => {
      const old = local
      late = []
      await old?.close().catch(() => {})
      local = null
      retryAt = null
      trying = true
      const made = start()
      for (const real of late) made?.postMessage({ op: 'drop', real } satisfies Ask)
      late = []
      switching = null
    })())

  const ask = <T extends Answer>(message: Record<string, unknown>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++
      waiting.set(id, { resolve: (answer) => (answer.ok ? resolve(answer as T) : reject(new Error(answer.error))), reject })
      worker!.postMessage({ id, ...message })
    })

  return {
    async walk(home) {
      if (local && !closed && retryAt !== null && now() >= retryAt) await tryWorkerAgain()
      else if (switching) await switching
      if (!start()) return fallBack('no worker').walk(home)
      let answer: Extract<Answer, { op: 'walk' }>
      try {
        answer = await ask({ op: 'walk', home })
      } catch (err) {
        // The worker went while this walk waited: walk here. Any other failure is the walk's own.
        if (local) return local.walk(home)
        throw err
      }
      if (trying) {
        trying = false
        if (!closed) log('the walk is back on its worker thread')
      }
      if (!answer.same || !kept) {
        if (!answer.manifest || !answer.walked) return fallBack('it answered `same` with no walk kept here').walk(home)
        kept = { manifest: answer.manifest, walked: new Map(answer.walked) }
      }
      return { manifest: kept.manifest, walked: kept.walked, hashMs: answer.hashMs, hashed: answer.hashed }
    },
    drop(real) {
      if (switching) late.push(real)
      if (local) local.drop(real)
      else worker?.postMessage({ op: 'drop', real } satisfies Ask)
    },
    async readState(path) {
      // The state is read once a start, and a busy start is when a worker is most likely to fail: read here then.
      if (local || !start()) return readSplitState(path)
      try {
        return (await ask<Extract<Answer, { op: 'state' }>>({ op: 'state', path })).state
      } catch {
        return readSplitState(path)
      }
    },
    async close() {
      closed = true
      if (switching) await switching
      await local?.close()
      const gone = worker
      worker = null
      if (!gone) return
      // The worker writes its hash table, says so and is ended; one that does not answer is ended after 3 s.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => void gone.terminate().catch(() => {}), 3_000)
        timer.unref()
        gone.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
        gone.postMessage({ op: 'close' } satisfies Ask)
      })
    }
  }
}
