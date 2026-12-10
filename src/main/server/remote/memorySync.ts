import { randomBytes, randomUUID, webcrypto } from 'node:crypto'
import { chmod, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join, relative, sep } from 'node:path'
import { legStatus, type SyncStatus } from '@shared/syncStatus'
import type { ClientRequest, ServerPush } from '@shared/contract'
import {
  MEMORY_FILES_FRAME_BYTES,
  MEMORY_FILES_PER_FRAME,
  MEMORY_MAX_WIRE_BYTES,
  type MemoryConflict,
  type MemoryEntry,
  type MemoryExchangeAnswer,
  type MemoryExchangeParams,
  type MemoryFile,
  type MemoryFilesAnswer,
  type MemoryFilesParams,
  type MemorySyncStatus
} from '@shared/contract-memory'
import type { SessionMeta } from '@shared/events'
import { KIND_RULES, type HostKind } from '@shared/computerKind'
import { shortEnvId } from '@shared/hostNames'
import { LIVE_STATUSES } from '@shared/session-lifecycle'
import { remapper, stripSlash, type HistoryMapping } from '../pathMap'
import { noteRequest } from '../stalls'
import { decodeText, manifestHash, sameFile, type HashEntry } from './harnessSet'
import { PersistedHashCache } from './hashCacheFile'
import { exists, hostPressure, once, PRESSURE_MARK, realSpellingOf, slicer, type Probe } from './offLoop'
import { decide, pruneTombstones, unionIndex, type Decision, type LedgerRow } from './memoryMerge'
import {
  MEMORY_INDEX,
  conflictName,
  invertMapping,
  listMemory,
  MEMORY_MAX_BYTES,
  mappingReadsForward,
  memoryRoot,
  memoryTranslatable,
  parseConflictName,
  stripConflict,
  translateMemoryPath
} from './memorySet'
import type { Peers } from './peers'

/**
 * Memory sync (docs/box.md "Memory: synced both ways"). The notes the
 * harnesses write for themselves (memorySet.ts) cross between every pair
 * of hosts that share an admin link, both ways, over the same peer links
 * the account and harness syncs use (peers.ts). The host holding the link
 * drives; the other decides (memoryMerge.ts):
 *
 *  - the driver, on link-up, every 5 minutes, when a thread here goes idle
 *    and when the other side nudges (a thread went idle there): lists its
 *    memory files (path, size, sha256, mode, mtime) and tombstones and
 *    sends `memory.exchange`; the receiver answers what it wants (`pull`),
 *    what the driver lands (`push`, its own files whose side won) and what
 *    the driver deletes (`remove`). The driver lands the pushes, deletes,
 *    then streams the pulls as `memory.files` frames, the last one `done`
 *    with the hashes of what it landed; the receiver lands them and
 *    answers the totals. `again` (a union result or a conflict copy the
 *    driver should have) runs one more round at once.
 *  - per file, last writer wins by mtime, with the content digest so a
 *    no-op never writes; when both sides changed since the last sync the
 *    newer wins and the other is kept beside it as `<name>.conflict-<host>-
 *    <time><ext>`, `<host>` the computer's one name and its short id
 *    (`copyHost`), and the status says so. MEMORY.md (Claude Code's index)
 *    is unioned instead. A deletion crosses as a tombstone (kept 30 days)
 *    unless the other side edited after it.
 *  - state: `<userData>/memory-sync/state.json`: per peer, the hashes both
 *    sides agreed on last time (the ledger); and this host's tombstones.
 *  - every relPath is checked on both ends (memoryRoot): inside the set,
 *    not a secret, not a transcript, no `..`, its real parent inside the
 *    real root. An encoded project dir is translated through the path map
 *    (memorySet.ts translateEncodedDir); text files have their paths
 *    translated the way the harness sync does.
 */

export const MEMORY_ENABLED_KEY = 'memory.sync.enabled'
export const MEMORY_STATUS_KEY = 'memory.sync.status'
export const MEMORY_PERIOD_MS = 5 * 60_000
const IDLE_DEBOUNCE_MS = 3_000
/** A settle (here, or a nudge from there) syncs a host at most this often:
 *  a fleet settles threads every few seconds, and each sync walks
 *  the whole set. The first goes after IDLE_DEBOUNCE_MS. */
export const SETTLE_GAP_MS = 30_000
/** The key the nudge to the hosts linked here coalesces under. */
const NUDGE_KEY = '\0nudge'
const REQUEST_TIMEOUT_MS = 120_000
const STATE_VERSION = 1
/** Rounds per trigger: the first, plus one for what the receiver made (a union, a conflict copy). */
const MAX_ROUNDS = 2
/** The most files one exchange takes: a set past it is refused whole, never walked on the host's loop. */
export const MEMORY_EXCHANGE_MAX_ENTRIES = 20_000
/** A receiver that will not take an exchange now (another is under way, the disk or memory is under pressure) says
 *  this, and the driver tries again at its next round, with no error shown. */
export const MEMORY_LATER = 'memory.exchange: later'
/** The share of the last ten seconds some task waited on the disk or on memory (/proc/pressure) past which an
 *  exchange waits: on 2026-12-07 one held the box's loop 27.5 s at a load of 100. */
export const MEMORY_PRESSURE_MARK = PRESSURE_MARK

type Why = 'manual' | 'periodic' | 'link-up' | 'idle' | 'nudge' | 'again'

interface State {
  version: number
  peers: Record<string, { files: Record<string, LedgerRow> }>
  tombstones: Record<string, { at: number }>
}

/** What the receiver planned for one file the driver sends. */
interface Landing {
  localRel: string
  entry: MemoryEntry
  as: 'file' | 'conflict' | 'union'
  /** 'file': this host's copy is kept beside first. */
  keepMine?: boolean
}

interface Generation {
  id: string
  from: string
  fromName: string
  mapping: HistoryMapping
  landings: Map<string, Landing>
  /** What this host sent, by its own relPath, with the hash sent: the ledger row waits for the driver's landed hash. */
  pushed: Map<string, string>
  staged: Map<string, { file: MemoryFile; data: Buffer }>
  deleted: number
  conflicts: number
  again: boolean
}

class MemoryTimings {
  readonly started = performance.now()
  statMs = 0
  hashMs = 0
  hashed = 0
  files = 0

  async hashWork<T>(run: () => Promise<T>): Promise<T> {
    const started = performance.now()
    try {
      return await run()
    } finally {
      this.hashMs += performance.now() - started
    }
  }

  note(): void {
    const elapsed = performance.now() - this.started
    noteRequest('stat', `${Math.round(this.statMs)}ms`)
    noteRequest('hash', `${Math.round(this.hashMs)}ms`)
    // The receiver has no network wait. This is the time to reconcile the peer's rows and save state.
    noteRequest('peer', `${Math.round(Math.max(0, elapsed - this.statMs - this.hashMs))}ms`)
    noteRequest('files', this.files)
    noteRequest('hashed', this.hashed)
  }
}

async function measureMemory<T>(run: (timings: MemoryTimings) => Promise<T>): Promise<T> {
  const timings = new MemoryTimings()
  try {
    return await run(timings)
  } finally {
    timings.note()
  }
}

interface EnvRecord {
  files: number | null
  syncedAt: number | null
  lastAttemptAt: number | null
  error: string | null
  conflicts: number
}

/** The last home and work root each peer named in an exchange, by environment id: the skills store's text map reads them (skills/skillText.ts). */
export const PEER_HOMES_KEY = 'memory-sync:peer-homes'
export interface PeerHome {
  environmentId: string
  home: string
  workRoot?: string
}

export interface MemorySyncDeps {
  environmentId: string
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  peers: Pick<Peers, 'get' | 'all'>
  /** <userData>: the state lives under memory-sync/. */
  dataDir: string
  /** The path map the harness sync uses (harnessSync.pathMap()): read forward or backward by who sends. */
  pathMap: () => HistoryMapping
  home?: () => string
  workRoot?: () => string
  /** This host's one name (hostLabel.ts); a conflict copy carries it with the short id. */
  hostName?: () => string
  /** Push a frame down every link another host's main process holds to this one (a receiver's nudge), but `except`'s. */
  nudgePeers?: (frame: ServerPush, except?: string) => void
  log?: (line: string) => void
  now?: () => number
  /** This host's platform (tests); process.platform otherwise. */
  platform?: NodeJS.Platform
  /** The host's disk and memory pressure, percent (tests); /proc/pressure otherwise. */
  pressure?: () => Promise<number | null>
}

/** A Windows host's memory never crosses (docs/agents/windows-host.md): the path map that rewrites a note's paths is POSIX only. */
export const MEMORY_NO_WINDOWS = 'memory sync takes no Windows host yet: its path map is POSIX only'

/**
 * Whether a computer linked here takes the nudge after a landing: one whose kind may sync memory (KIND_RULES
 * `harness`: the giver and `own`), or an old full key, which syncs it today. A given or managed computer, or one of
 * no kind, is never nudged: its round would be refused.
 */
export const takesMemoryNudge = (kind: HostKind | null): boolean => kind === 'admin' || (kind !== null && KIND_RULES[kind].harness)

/** A computer as a conflict copy names it: its one name and its short id, so two Macs of one name make two copies. */
export const copyHost = (name: string, environmentId: string): string => `${name}-${shortEnvId(environmentId)}`

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)

/** The file a walk checked, as it was then: its device and inode (the walk's stat follows a link it allowed), its size and time. */
export interface Walked {
  dev: number
  ino: number
  size: number
  mtimeMs: number
}

/**
 * The bytes at `path`, only if the file opened there is the one the walk checked. A read waits its turn after the
 * walk (two slots for every peer), and a transfer reads later still: a file swapped for a link in between would
 * otherwise send bytes from outside the memory set. Undefined when it is another file or is gone.
 */
type Opened = Awaited<ReturnType<typeof open>>
type Version = { dev: number; ino: number; size: number; mtimeMs: number }

/** At most the set's size read from an open file, and only if it is still the version it was before the read. */
async function readBounded(handle: Opened, before: Version): Promise<Buffer | undefined> {
  if (before.size > MEMORY_MAX_BYTES) return undefined
  const buf = Buffer.alloc(MEMORY_MAX_BYTES + 1)
  let got = 0
  for (;;) {
    const { bytesRead } = await handle.read(buf, got, buf.length - got, got)
    if (bytesRead === 0) break
    got += bytesRead
    if (got > MEMORY_MAX_BYTES) return undefined
  }
  const after = await handle.stat()
  if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs || got !== before.size) return undefined
  return buf.subarray(0, got)
}

/** Not a refusal: the file is not there. */
export class MissingFile extends Error {}

/**
 * A file at a landing's destination, read before it is replaced or kept beside (no walk checked it): never through a
 * link, only a regular file whose real path is under the root as it sits under the real home, the file opened, at most
 * the set's size and unchanged through the read. Throws `MissingFile` when it is not there, another error when it is
 * refused (the caller then leaves it as it is).
 */
export async function readInRoot(path: string, root: string, home: string): Promise<Buffer> {
  const link = await lstat(path).catch((err: NodeJS.ErrnoException) => {
    throw err.code === 'ENOENT' ? new MissingFile(path) : err
  })
  if (!link.isFile()) throw new Error('not a regular file')
  const [real, realHome] = await Promise.all([realpath(path), realpath(home)])
  // The root as it lies under the real home, never resolved again: a root swapped for a link fails here.
  const realRoot = join(realHome, relative(home, root))
  if (!within(real, realRoot)) throw new Error('outside the memory set')
  const handle = await open(path, 'r')
  try {
    const st = await handle.stat()
    if (!st.isFile() || st.dev !== link.dev || st.ino !== link.ino) throw new Error('changed while it was read')
    const data = await readBounded(handle, st)
    if (!data) throw new Error('too large for the memory set, or written while it was read')
    // After the read the path still resolves inside the root, to the file that was read: a parent swapped at any
    // moment of the read fails here.
    const again = await realpath(path)
    const there = await stat(again)
    if (!within(again, realRoot) || there.dev !== st.dev || there.ino !== st.ino) throw new Error('changed while it was read')
    return data
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * The bytes at `path`, only if the file opened there is the one the walk checked, as it was then: the same device and
 * inode (that binds the bytes to the checked file, whatever path led to it), size and time, unchanged through the
 * read. A read waits its turn after the walk (two slots for every peer), and a transfer reads later still: a file
 * swapped for a link in between would otherwise send bytes from outside the memory set. Undefined when it is another
 * file, another version, or gone.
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

export class MemorySync {
  /** Hashes by real path, kept on disk across restarts (hashCacheFile.ts). */
  private readonly cache: PersistedHashCache
  /** Each walk's files by relPath, kept with the manifest it made: a round's transfer reads by its own walk. */
  private readonly walkOf = new WeakMap<object, Map<string, Walked>>()
  /** The paths a landing dropped while a walk ran: only they lose the walk's hashes. */
  private droppedInScan: Set<string> | null = null
  private scanQueue: Promise<unknown> = Promise.resolve()
  // Reads and digests share two slots across all peers and scans on this host.
  private readonly contentSlots = [Promise.resolve(), Promise.resolve()]
  private nextContentSlot = 0
  private readonly syncing = new Map<string, Promise<void>>()
  private readonly again = new Set<string>()
  private readonly statuses = new Map<string, SessionMeta['status']>()
  private skipped = 0
  private periodTimer: NodeJS.Timeout | null = null
  /** Per host (and NUDGE_KEY): the settle-triggered sync waiting, and when the last one ran. */
  private settleTimers = new Map<string, NodeJS.Timeout>()
  private lastSettle = new Map<string, number>()
  private generation: Generation | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false

  private peerHomeMap: Record<string, { home: string; workRoot?: string }> | null = null
  private readonly peerHomeListeners = new Set<() => void>()

  constructor(private readonly deps: MemorySyncDeps) {
    this.cache = new PersistedHashCache(join(deps.dataDir, 'memory-sync', 'hash-cache.json'))
  }

  // ── the peers' homes ───────────────────────────────────────────────────

  private loadPeerHomes(): Record<string, { home: string; workRoot?: string }> {
    if (this.peerHomeMap) return this.peerHomeMap
    let map: Record<string, { home: string; workRoot?: string }> = {}
    try {
      const raw = JSON.parse(this.deps.store.getSetting(PEER_HOMES_KEY) ?? '{}') as unknown
      if (raw && typeof raw === 'object') map = raw as typeof map
    } catch {
      /* a bad value reads as none heard */
    }
    this.peerHomeMap = map
    return map
  }

  /** Every peer heard from in an exchange, either leg, with the home and work root it named last. */
  peerHomes(): PeerHome[] {
    return Object.entries(this.loadPeerHomes())
      .filter(([, v]) => typeof v?.home === 'string' && v.home.startsWith('/'))
      .map(([environmentId, v]) => ({ environmentId, home: v.home, ...(typeof v.workRoot === 'string' ? { workRoot: v.workRoot } : {}) }))
      .sort((a, b) => (a.environmentId < b.environmentId ? -1 : 1))
  }

  /** Called when a peer names a home or work root other than the one kept. */
  onPeerHome(fn: () => void): () => void {
    this.peerHomeListeners.add(fn)
    return () => this.peerHomeListeners.delete(fn)
  }

  private notePeerHome(environmentId: string, home: string, workRoot: string | undefined): void {
    const map = this.loadPeerHomes()
    const was = map[environmentId]
    if (was && was.home === home && was.workRoot === workRoot) return
    map[environmentId] = { home, ...(workRoot ? { workRoot } : {}) }
    this.deps.store.setSetting(PEER_HOMES_KEY, JSON.stringify(map))
    for (const fn of this.peerHomeListeners) {
      try {
        fn()
      } catch (err) {
        this.log(`peer home listener: ${(err as Error).message}`)
      }
    }
  }

  private home(): string {
    return this.deps.home?.() ?? homedir()
  }

  private hostName(): string {
    return this.deps.hostName?.() ?? hostname().split('.')[0]
  }

  /** This host as its own conflict copies name it. */
  private copyHost(): string {
    return copyHost(this.hostName(), this.deps.environmentId)
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[memory-sync] ${l}`)))(line)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  // ── settings and status ────────────────────────────────────────────────

  enabled(): boolean {
    if ((this.deps.platform ?? process.platform) === 'win32') return false
    const raw = this.deps.store.getSetting(MEMORY_ENABLED_KEY)
    return raw === null ? true : raw === 'true'
  }

  setSettings(patch: { enabled?: boolean }): void {
    if (patch.enabled !== undefined) {
      this.deps.store.setSetting(MEMORY_ENABLED_KEY, String(patch.enabled))
      if (patch.enabled) {
        this.start()
        void this.syncAll('manual')
      } else this.stop()
    }
  }

  private records(): Record<string, EnvRecord> {
    try {
      return JSON.parse(this.deps.store.getSetting(MEMORY_STATUS_KEY) ?? '{}') as Record<string, EnvRecord>
    } catch {
      return {}
    }
  }

  private record(id: string, patch: Partial<EnvRecord>): void {
    const all = this.records()
    const blank: EnvRecord = { files: null, syncedAt: null, lastAttemptAt: null, error: null, conflicts: 0 }
    all[id] = Object.assign(blank, all[id], patch)
    this.deps.store.setSetting(MEMORY_STATUS_KEY, JSON.stringify(all))
  }

  /** Its sync record of each link it holds (shared/syncStatus.ts), from the status it keeps: rides this host's facts. */
  syncRecords(): SyncStatus[] {
    const records = this.records()
    return this.deps.peers.all().map((link) => {
      const r = records[link.id]
      return legStatus({
        host: this.deps.environmentId,
        kind: 'memory',
        on: this.enabled(),
        connected: link.connected,
        running: this.syncing.has(link.id),
        at: r?.syncedAt ?? null,
        tried: r?.lastAttemptAt ?? null,
        error: r?.error ?? null, conflicts: r?.conflicts ?? 0
      })
    })
  }

  async status(): Promise<MemorySyncStatus> {
    const records = this.records()
    const conflicts = await this.conflicts()
    return {
      enabled: this.enabled(),
      skipped: this.skipped,
      environments: this.deps.peers.all().map((link) => {
        const r = records[link.id]
        return {
          id: link.id,
          name: link.env.name,
          connected: link.connected,
          running: this.syncing.has(link.id),
          files: r?.files ?? null,
          syncedAt: r?.syncedAt ?? null,
          lastAttemptAt: r?.lastAttemptAt ?? null,
          error: r?.error ?? null,
          conflicts: r?.conflicts ?? 0
        }
      }),
      conflicts
    }
  }

  /** Every conflict copy in the set here, newest first. */
  async conflicts(): Promise<MemoryConflict[]> {
    const home = this.home()
    const out: MemoryConflict[] = []
    for (const entry of (await this.manifest(home)).entries) {
      const parsed = parseConflictName(entry.relPath)
      if (!parsed) continue
      const of = join(dirname(entry.relPath), stripConflict(basename(entry.relPath)))
      out.push({ path: join(home, entry.relPath), of, host: parsed.host, at: parsed.at })
    }
    return out.sort((a, b) => b.at - a.at)
  }

  // ── triggers ───────────────────────────────────────────────────────────

  /** Sync every 5 minutes while on. */
  start(): void {
    if (this.closed || !this.enabled() || this.periodTimer) return
    this.periodTimer = setInterval(() => void this.syncAll('periodic'), MEMORY_PERIOD_MS)
    this.periodTimer.unref()
  }

  private stop(): void {
    if (this.periodTimer) clearInterval(this.periodTimer)
    this.periodTimer = null
    for (const t of this.settleTimers.values()) clearTimeout(t)
    this.settleTimers.clear()
  }

  /** Run `run` for `key` after the short quiet, or SETTLE_GAP_MS after its
   *  last run, whichever is later; asks meanwhile ride the one waiting. */
  private settleSoon(key: string, run: () => void): void {
    if (this.settleTimers.has(key)) return
    const wait = Math.max(IDLE_DEBOUNCE_MS, (this.lastSettle.get(key) ?? -Infinity) + SETTLE_GAP_MS - this.now())
    const timer = setTimeout(() => {
      this.settleTimers.delete(key)
      if (this.closed) return
      this.lastSettle.set(key, this.now())
      run()
    }, wait)
    timer.unref()
    this.settleTimers.set(key, timer)
  }

  /**
   * A thread's meta changed: when it settles from live to idle, memory was
   * probably just written. A driver syncs after a short quiet; a host with
   * no link of its own nudges the hosts linked to it. Each host at most
   * once per SETTLE_GAP_MS.
   */
  onSessionMeta(meta: Pick<SessionMeta, 'id' | 'status'>): void {
    const before = this.statuses.get(meta.id)
    this.statuses.set(meta.id, meta.status)
    if (meta.status !== 'idle' || before === undefined || !LIVE_STATUSES.has(before)) return
    this.statuses.delete(meta.id)
    if (!this.enabled()) return
    for (const link of this.deps.peers.all()) this.settleSoon(link.id, () => void this.syncWith(link.id, 'idle'))
    this.settleSoon(NUDGE_KEY, () => this.deps.nudgePeers?.({ push: 'memory.nudge', from: this.deps.environmentId }))
  }

  /** A push on a link this host holds: a nudge from the other side means a thread went idle there. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'memory.nudge') return false
    this.settleSoon(from, () => void this.syncWith(from, 'nudge'))
    return true
  }

  async syncAll(why: Why = 'manual'): Promise<void> {
    await Promise.all(this.deps.peers.all().map((l) => this.syncWith(l.id, why)))
  }

  syncWith(environmentId: string, why: Why = 'manual'): Promise<void> {
    if (!this.enabled() || this.closed) return Promise.resolve()
    const running = this.syncing.get(environmentId)
    if (running) {
      this.again.add(environmentId)
      return running
    }
    const run = this.rounds(environmentId, why).finally(() => {
      this.syncing.delete(environmentId)
      if (this.again.delete(environmentId)) void this.syncWith(environmentId, 'again')
    })
    this.syncing.set(environmentId, run)
    return run
  }

  private async rounds(environmentId: string, why: Why): Promise<void> {
    let conflicts = 0
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const out = await this.runSync(environmentId, round === 0 ? why : 'again', conflicts)
      if (!out) return
      conflicts = out.conflicts
    }
  }

  // ── state ──────────────────────────────────────────────────────────────

  private get syncDir(): string {
    return join(this.deps.dataDir, 'memory-sync')
  }

  private async loadState(): Promise<State> {
    try {
      const parsed = JSON.parse(await readFile(join(this.syncDir, 'state.json'), 'utf8')) as State
      if (parsed.version === STATE_VERSION && parsed.peers) return { version: STATE_VERSION, peers: parsed.peers, tombstones: parsed.tombstones ?? {} }
    } catch {
      /* none yet */
    }
    return { version: STATE_VERSION, peers: {}, tombstones: {} }
  }

  private async saveState(state: State): Promise<void> {
    await mkdir(this.syncDir, { recursive: true, mode: 0o700 })
    const path = join(this.syncDir, 'state.json')
    const tmp = `${path}.${randomBytes(4).toString('hex')}`
    await writeFile(tmp, JSON.stringify(state), { mode: 0o600 })
    await rename(tmp, path)
  }

  private ledgerOf(state: State, peer: string): Record<string, LedgerRow> {
    state.peers[peer] ??= { files: {} }
    return state.peers[peer].files
  }

  /**
   * Files the ledger says were synced with `peer` and are gone here are
   * this host's deletions: a tombstone each, dated by the dir that lost
   * them (or now), and the ledger row goes. A tombstone whose file is back
   * (the harness wrote it again) goes.
   */
  private async noticeDeletions(state: State, peer: string, present: Set<string>): Promise<void> {
    const ledger = this.ledgerOf(state, peer)
    const home = this.home()
    const now = this.now()
    const slice = slicer()
    state.tombstones = pruneTombstones(state.tombstones, now)
    for (const relPath of Object.keys(ledger)) {
      await slice()
      if (present.has(relPath)) continue
      if (await exists(join(home, relPath))) continue
      let at = now
      try {
        at = Math.min(now, Math.floor((await stat(dirname(join(home, relPath)))).mtimeMs))
      } catch {
        /* the dir went too */
      }
      state.tombstones[relPath] ??= { at }
      delete ledger[relPath]
    }
    for (const relPath of Object.keys(state.tombstones)) if (present.has(relPath)) delete state.tombstones[relPath]
  }

  /** The map a sender's paths land under: the harness map read forward or backward, plus the two homes and work roots. */
  translationFor(senderHome: string, senderWorkRoot?: string): HistoryMapping {
    const base = this.deps.pathMap()
    const home = stripSlash(this.home())
    const from = stripSlash(senderHome)
    const forward = mappingReadsForward(base, from, home)
    const mapped = forward ? base : invertMapping(base)
    const prefixes = { ...mapped.prefixes }
    const add = (src: string, dst: string): void => {
      if (src !== dst && !(src in prefixes) && !(src in mapped.roots)) prefixes[src] = dst
    }
    const work = this.deps.workRoot?.()
    if (forward) {
      if (work && stripSlash(work) !== home) {
        add(`${from}/IdeaProjects`, stripSlash(work))
        add(`${from}/Desktop/Websites`, stripSlash(work))
      }
    } else if (senderWorkRoot && stripSlash(senderWorkRoot) !== from) {
      // The other way round is ambiguous (IdeaProjects or Desktop/Websites); the map's roots name the known ones, IdeaProjects is the guess.
      add(stripSlash(senderWorkRoot), `${home}/IdeaProjects`)
    }
    add(from, home)
    return { roots: { ...mapped.roots }, prefixes }
  }

  /** The destination of a relPath here, or why it may not land. */
  /** `memo`: one pass's answers about the directories, shared by every file of the pass. */
  private async destination(relPath: string, memo?: Probe): Promise<{ path: string; root: string } | { refused: string }> {
    const root = memoryRoot(relPath)
    if (!root) return { refused: 'outside the memory set' }
    const home = this.home()
    const path = join(home, relPath)
    const rootAbs = join(home, root)
    const there = (dir: string): Promise<boolean> => once(memo, `there:${dir}`, () => exists(dir))
    const real = (dir: string): Promise<string> => once(memo, `real:${dir}`, () => realSpellingOf(dir))
    // A root that is not there yet (a project memory dir this host has not made) is checked at its nearest existing parent.
    let probe = dirname(path)
    while (!(await there(probe)) && within(probe, rootAbs) && probe !== rootAbs) probe = dirname(probe)
    if ((await there(rootAbs)) && !within(await real(probe), await real(rootAbs))) return { refused: 'a symlink out of the set' }
    return { path, root: rootAbs }
  }

  /** Write bytes into place with the sender's mtime; false when the path is in the way. */
  /** `own` learns what was written, for a round that sends it back (a conflict copy). */
  private async land(dest: string, data: Buffer, mode: number, mtime: number, own?: Map<string, Walked>): Promise<boolean> {
    const tmp = join(dirname(dest), `.${basename(dest)}.tc-sync-${randomBytes(4).toString('hex')}`)
    try {
      await mkdir(dirname(dest), { recursive: true, mode: 0o755 })
      await writeFile(tmp, data, { mode })
      await chmod(tmp, mode)
      const t = new Date(mtime)
      await utimes(tmp, t, t)
      // A conflict copy this round writes and sends counts as walked, for this round alone.
      const { dev, ino, size, mtimeMs } = await stat(tmp)
      await rename(tmp, dest)
      await this.dropHash(dest)
      const rel = relative(this.home(), dest).split(sep).join('/')
      if (own && !rel.startsWith('..')) own.set(rel, { dev, ino, size, mtimeMs })
      return true
    } catch (err) {
      await rm(tmp, { force: true })
      this.log(`could not land ${JSON.stringify(dest)} (${(err as Error).message})`)
      return false
    }
  }

  private async unlink(dest: { path: string; root: string }): Promise<boolean> {
    try {
      const st = await lstat(dest.path)
      if (!st.isFile() && !st.isSymbolicLink()) return false
      await this.dropHash(dest.path)
      await unlink(dest.path)
      // The dirs it leaves empty go too, up to its root (harnessSet.ts `pruneEmptyDirs`, off the loop).
      for (let dir = dirname(dest.path); within(dir, dest.root) && dir !== dest.root; dir = dirname(dir)) {
        if ((await readdir(dir)).length > 0) break
        await rmdir(dir)
      }
      return true
    } catch {
      return false
    }
  }

  /** The bytes as they land here: text files with the sender's paths translated. */
  private translated(relPath: string, data: Buffer, mapping: HistoryMapping): Buffer {
    if (!memoryTranslatable(relPath)) return data
    const text = decodeText(data)
    return text === null ? data : Buffer.from(remapper(mapping).text(text), 'utf8')
  }

  private async dropHash(path: string): Promise<void> {
    const real = await realSpellingOf(path)
    this.droppedInScan?.add(real)
    this.cache.delete(real)
  }

  private content<T>(run: () => Promise<T>): Promise<T> {
    const slot = this.nextContentSlot
    this.nextContentSlot = (slot + 1) % this.contentSlots.length
    const next = this.contentSlots[slot].then(run)
    this.contentSlots[slot] = next.then(() => {}, () => {})
    return next
  }

  private async digest(data: Buffer, timings?: MemoryTimings): Promise<string> {
    const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', data)).toString('hex')
    if (timings) timings.hashed++
    return hash
  }

  private hash(data: Buffer, timings?: MemoryTimings): Promise<string> {
    const run = () => this.content(() => this.digest(data, timings))
    return timings ? timings.hashWork(run) : run()
  }

  private readContent(path: string, root: string, timings: MemoryTimings): Promise<Buffer> {
    return timings.hashWork(() => this.content(() => readInRoot(path, root, this.home())))
  }

  /** The file to send, or undefined when it is no longer the file the walk checked (it goes next round). */
  private async fileOf(relPath: string, entry: MemoryEntry, walked: ReadonlyMap<string, Walked> | undefined, timings?: MemoryTimings): Promise<MemoryFile | undefined> {
    const run = () => this.content(async () => {
      const data = await readWalked(join(this.home(), relPath), walked?.get(relPath))
      if (!data) {
        this.log(`${JSON.stringify(relPath)} changed after the walk; it goes next round`)
        return undefined
      }
      const sha256 = await this.digest(data, timings)
      return { relPath, mtime: entry.mtime, sha256, mode: entry.mode & 0o777, dataBase64: data.toString('base64') }
    })
    return timings ? timings.hashWork(run) : run()
  }

  private manifest(home: string, timings?: MemoryTimings) {
    const scan = this.scanQueue.then(async () => {
      const started = performance.now()
      const hashBefore = timings?.hashMs ?? 0
      await this.cache.load()
      const dropped = (this.droppedInScan = new Set<string>())
      const next = new Map<string, HashEntry>()
      const walked = new Map<string, Walked>()
      const manifest = await listMemory(home, async (files) => {
        const hashes = new Array<HashEntry | undefined>(files.length)
        const needsHash: number[] = []
        for (const [index, file] of files.entries()) {
          const hit = this.cache.get(file.real)
          if (sameFile(hit, file.stat)) hashes[index] = hit
          else needsHash.push(index)
        }
        for (let i = 0; i < needsHash.length; i += 2) {
          const batch = needsHash.slice(i, i + 2)
          const run = async () => {
            await Promise.all(batch.map((index) => this.content(async () => {
              const file = files[index]
              const data = await readWalked(file.path, file.stat)
              if (data) hashes[index] = manifestHash(file.stat, data, await this.digest(data, timings))
            })))
          }
          if (timings) await timings.hashWork(run)
          else await run()
        }
        for (const [index, file] of files.entries()) {
          const hash = hashes[index]
          if (hash) next.set(file.real, hash)
          walked.set(file.relPath, { dev: file.stat.dev, ino: file.stat.ino, size: file.stat.size, mtimeMs: file.stat.mtimeMs })
        }
        return hashes
      })
      // A landing during the scan can preserve an old mtime: the hash read before that write is not kept for its
      // path. Every other file's hash stands.
      this.droppedInScan = null
      for (const real of dropped) next.delete(real)
      this.cache.replace(next)
      this.walkOf.set(manifest, walked)
      if (timings) {
        timings.statMs += performance.now() - started - (timings.hashMs - hashBefore)
        timings.files += manifest.entries.length
      }
      return manifest
    })
    this.scanQueue = scan.catch(() => {})
    return scan
  }

  // ── the driver ─────────────────────────────────────────────────────────

  /** One round with a peer: the conflict copies so far (this trigger's) when the receiver asked for another round, else null. */
  private async runSync(environmentId: string, why: Why, carried: number): Promise<{ conflicts: number } | null> {
    const link = this.deps.peers.get(environmentId)
    if (!link?.connected) return null
    const home = this.home()
    // Read the manifest before deciding or landing any of this round.
    const manifest = await this.manifest(home)
    const walked = this.walkOf.get(manifest)
    const state = await this.loadState()
    this.skipped = manifest.skipped.length
    const byPath = new Map(manifest.entries.map((e) => [e.relPath, e]))
    await this.noticeDeletions(state, environmentId, new Set(byPath.keys()))
    const tombstones = Object.entries(state.tombstones).map(([relPath, t]) => ({ relPath, at: t.at }))
    const generation = randomUUID()
    this.record(environmentId, { lastAttemptAt: this.now() })
    try {
      const answer = await link.request<MemoryExchangeAnswer>(
        'memory.exchange',
        {
          from: this.deps.environmentId,
          name: this.hostName(),
          home,
          ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}),
          generation,
          entries: manifest.entries,
          tombstones
        },
        { timeoutMs: REQUEST_TIMEOUT_MS }
      )
      const ledger = this.ledgerOf(state, environmentId)
      // What the receiver wants, read before its pushes land (a conflict pulls the copy its push replaces), in frames of at most 200 files or 2 MiB.
      const frames: MemoryFile[][] = [[]]
      let bytes = 0
      const slice = slicer()
      for (const relPath of answer.pull) {
        await slice()
        const entry = byPath.get(relPath)
        if (!entry) throw new Error(`${link.env.name} asked for ${relPath}, which is not in the manifest`)
        const file = await this.fileOf(relPath, entry, walked)
        if (!file) continue
        if (file.dataBase64.length > MEMORY_MAX_WIRE_BYTES * 2) continue
        if (frames[frames.length - 1].length >= MEMORY_FILES_PER_FRAME || bytes + file.dataBase64.length > MEMORY_FILES_FRAME_BYTES) {
          frames.push([])
          bytes = 0
        }
        frames[frames.length - 1].push(file)
        bytes += file.dataBase64.length
      }
      const { landed, removed, written } = await this.serial(async () => {
        // Land and remove in order, without interleaving another incoming commit.
        if (answer.home.startsWith('/')) this.notePeerHome(environmentId, answer.home, answer.workRoot)
        const mapping = this.translationFor(answer.home, answer.workRoot)
        const landed: Record<string, string> = {}
        let written = 0
        const slice = slicer()
        for (const file of answer.push) {
          await slice()
          const data = Buffer.from(file.dataBase64, 'base64')
          if (await this.hash(data) !== file.sha256) throw new Error(`${file.relPath} from ${link.env.name} does not match its hash`)
          const localRel = translateMemoryPath(file.relPath, mapping)
          const out = this.translated(localRel, data, mapping)
          const sha = await this.hash(out)
          const dest = await this.destination(localRel)
          if ('refused' in dest) {
            this.log(`refused ${JSON.stringify(file.relPath)} from ${link.env.name}: ${dest.refused}`)
            continue
          }
          const current = byPath.get(localRel)
          if (current?.sha256 === sha) {
            landed[file.relPath] = current.sha256
            ledger[localRel] = { remote: file.sha256, local: current.sha256 }
            continue
          }
          if (!await this.land(dest.path, out, file.mode & 0o777, file.mtime)) continue
          landed[file.relPath] = sha
          ledger[localRel] = { remote: file.sha256, local: sha }
          delete state.tombstones[localRel]
          byPath.set(localRel, { relPath: localRel, size: out.length, sha256: sha, mode: file.mode & 0o777, mtime: file.mtime })
          written++
        }
        const removed: string[] = []
        for (const relPath of answer.remove) {
          const dest = await this.destination(relPath)
          if ('refused' in dest) continue
          await this.unlink(dest)
          removed.push(relPath)
          delete ledger[relPath]
          byPath.delete(relPath)
          state.tombstones[relPath] ??= { at: this.now() }
        }
        return { landed, removed, written }
      })
      let done: MemoryFilesAnswer | null = null
      for (let i = 0; i < frames.length; i++) {
        const last = i === frames.length - 1
        const params: MemoryFilesParams = { generation, files: frames[i], done: last, ...(last ? { landed, removed } : {}) }
        const out = await link.request<MemoryFilesAnswer>('memory.files', params, { timeoutMs: REQUEST_TIMEOUT_MS })
        if (last) done = out
      }
      // The driver's ledger: what it has now, so a later deletion here is noticed.
      for (const [relPath, entry] of byPath) ledger[relPath] = { remote: ledger[relPath]?.remote ?? '', local: entry.sha256 }
      await this.serial(() => this.saveState(state))
      const result = done!
      const conflicts = carried + result.conflicts
      this.record(environmentId, { files: result.files, syncedAt: this.now(), error: null, conflicts })
      if (written || removed.length || result.written || result.deleted || result.conflicts || result.merged || answer.refused)
        this.log(
          `${link.env.name}: ${result.files} files; here ${written} written, ${removed.length} deleted; there ${result.written} written, ${result.deleted} deleted${result.merged ? `, ${result.merged} merged` : ''}${result.conflicts ? `, ${result.conflicts} conflict copies` : ''}${answer.refused ? `, ${answer.refused} refused there` : ''} (${why})`
        )
      return result.again ? { conflicts } : null
    } catch (err) {
      const message = (err as Error).message
      // A receiver that cannot take it now: the next round goes as usual, and nothing failed.
      if (message.includes(MEMORY_LATER)) {
        this.log(`${link.env.name}: later (${message.slice(message.indexOf(MEMORY_LATER) + MEMORY_LATER.length + 2)})`)
        return null
      }
      this.record(environmentId, { error: message })
      this.log(`${link.env.name}: sync failed (${message})`)
      return null
    }
  }

  // ── the receiver ───────────────────────────────────────────────────────

  private serial<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** The exchange under way or waiting here: one at a time, and a second is asked to come back later. */
  private exchanging = false

  async handleExchange(params: MemoryExchangeParams): Promise<MemoryExchangeAnswer> {
    if (params.entries.length > MEMORY_EXCHANGE_MAX_ENTRIES) throw new Error(`memory.exchange: ${params.entries.length} files is over the ${MEMORY_EXCHANGE_MAX_ENTRIES} one exchange takes`)
    if (this.exchanging) throw new Error(`${MEMORY_LATER}: another exchange is under way`)
    this.exchanging = true
    try {
      const pressure = await (this.deps.pressure ?? hostPressure)()
      if (pressure !== null && pressure >= MEMORY_PRESSURE_MARK) throw new Error(`${MEMORY_LATER}: the disk or memory is under pressure (${pressure}%)`)
      return await this.serial(() => measureMemory((timings) => this.exchange(params, timings)))
    } finally {
      this.exchanging = false
    }
  }

  private async exchange(params: MemoryExchangeParams, timings: MemoryTimings): Promise<MemoryExchangeAnswer> {
    if (/^[A-Za-z]:[\\/]/.test(params.home)) throw new Error(MEMORY_NO_WINDOWS)
    if (!params.home.startsWith('/')) throw new Error('memory.exchange: home must be absolute')
    this.generation = null
    const home = this.home()
    const myManifest = await this.manifest(home, timings)
    // This round's walk, and the conflict copies it writes itself (sent back in the same round).
    const walked = new Map(this.walkOf.get(myManifest) ?? [])
    const own = new Map<string, Walked>()
    const mine = new Map(myManifest.entries.map((e) => [e.relPath, e]))
    const state = await this.loadState()
    this.notePeerHome(params.from, params.home, params.workRoot)
    const mapping = this.translationFor(params.home, params.workRoot)
    await this.noticeDeletions(state, params.from, new Set(mine.keys()))
    const ledger = this.ledgerOf(state, params.from)
    const fromName = params.name ?? this.deps.peers.get(params.from)?.env.name ?? params.from
    // The driver's files and tombstones, by this host's spelling of each path.
    const theirs = new Map<string, MemoryEntry>()
    const theirTombs = new Map<string, number>()
    let refused = 0
    const memo: Probe = new Map()
    const slice = slicer()
    for (const entry of params.entries) {
      await slice()
      const localRel = translateMemoryPath(entry.relPath, mapping)
      const dest = memoryRoot(entry.relPath) && memoryRoot(localRel) ? await this.destination(localRel, memo) : { refused: 'outside the memory set' }
      if ('refused' in dest || entry.size > MEMORY_MAX_WIRE_BYTES) {
        refused++
        this.log(`refused ${JSON.stringify(entry.relPath)} from ${fromName}: ${'refused' in dest ? dest.refused : 'over 1 MiB'}`)
        continue
      }
      theirs.set(localRel, entry)
    }
    for (const t of params.tombstones) {
      if (!memoryRoot(t.relPath)) continue
      const localRel = translateMemoryPath(t.relPath, mapping)
      if (memoryRoot(localRel) && !theirs.has(localRel)) theirTombs.set(localRel, t.at)
    }
    const paths = new Set<string>([...theirs.keys(), ...mine.keys(), ...Object.keys(ledger), ...theirTombs.keys(), ...Object.keys(state.tombstones)])
    const g: Generation = { id: params.generation, from: params.from, fromName, mapping, landings: new Map(), pushed: new Map(), staged: new Map(), deleted: 0, conflicts: 0, again: false }
    const pull: string[] = []
    const push: MemoryFile[] = []
    const remove: string[] = []
    const now = this.now()
    const sendMine = async (localRel: string, entry: MemoryEntry): Promise<void> => {
      const file = await this.fileOf(localRel, entry, walked, timings)
      if (!file) return
      push.push(file)
      g.pushed.set(localRel, file.sha256)
    }
    for (const localRel of [...paths].sort()) {
      await slice()
      if (!memoryRoot(localRel)) continue
      const remote = theirs.get(localRel)
      const local = mine.get(localRel)
      const row = ledger[localRel]
      const d: Decision = decide({
        remote: remote ? { sha256: remote.sha256, mtime: remote.mtime } : undefined,
        remoteTombAt: theirTombs.get(localRel),
        local: local ? { sha256: local.sha256, mtime: local.mtime } : undefined,
        localTombAt: state.tombstones[localRel]?.at,
        ledger: row,
        index: MEMORY_INDEX.test(localRel)
      })
      switch (d.kind) {
        case 'nothing':
          if (remote && local) ledger[localRel] = { remote: remote.sha256, local: local.sha256 }
          else if (!remote && !local) delete ledger[localRel]
          break
        case 'pull':
          pull.push(remote!.relPath)
          g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'file', keepMine: d.keep === 'conflict' })
          delete state.tombstones[localRel]
          break
        case 'union':
          pull.push(remote!.relPath)
          g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'union' })
          break
        case 'push':
          await sendMine(localRel, local!)
          if (d.keep === 'conflict') {
            pull.push(remote!.relPath)
            g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'conflict' })
          }
          break
        case 'delete-local': {
          let dest = await this.destination(localRel)
          if ('refused' in dest) break
          if (d.keep === 'conflict') {
            const copy = conflictName(localRel, this.copyHost(), now)
            let data: Buffer | null = null
            try {
              data = await this.readContent(dest.path, dest.root, timings)
            } catch (err) {
              // Refused (a link, outside the set, too large, changing): no copy can be kept, so the file stays as it is.
              if (!(err instanceof MissingFile)) {
                this.log(`kept ${JSON.stringify(localRel)}: its copy could not be read (${(err as Error).message})`)
                break
              }
            }
            dest = await this.destination(localRel)
            if ('refused' in dest) break
            if (data && await this.land(join(home, copy), data, local!.mode & 0o777, local!.mtime, own)) {
              g.conflicts++
              const mine = own.get(copy)
              if (mine && !walked.has(copy)) walked.set(copy, mine)
              await sendMine(copy, { ...local!, relPath: copy })
            }
          }
          if (await this.unlink(dest)) g.deleted++
          delete ledger[localRel]
          state.tombstones[localRel] = { at: theirTombs.get(localRel) ?? now }
          break
        }
        case 'delete-remote':
          remove.push(remote!.relPath)
          delete ledger[localRel]
          if (d.keep === 'conflict') {
            pull.push(remote!.relPath)
            g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'conflict' })
          }
          break
      }
    }
    await this.saveState(state)
    this.generation = g
    if (g.deleted) this.log(`from ${fromName}: ${g.deleted} deleted here (its deletion won)`)
    return { generation: params.generation, name: this.hostName(), home, ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}), pull, push, remove, refused }
  }

  handleFiles(params: MemoryFilesParams): Promise<MemoryFilesAnswer> {
    return this.serial(() => measureMemory((timings) => this.files(params, timings)))
  }

  private async files(params: MemoryFilesParams, timings: MemoryTimings): Promise<MemoryFilesAnswer> {
    const g = this.generation
    if (!g || g.id !== params.generation) throw new Error('memory.files: not the current generation')
    for (const file of params.files) {
      if (!g.landings.has(file.relPath)) throw new Error(`memory.files: ${file.relPath} is not a file this generation asked for`)
      const data = Buffer.from(file.dataBase64, 'base64')
      if (await this.hash(data, timings) !== file.sha256) throw new Error(`memory.files: ${file.relPath} does not match its hash`)
      g.staged.set(file.relPath, { file, data })
    }
    if (!params.done) return { files: 0, written: 0, deleted: 0, conflicts: 0, merged: 0, again: false }
    try {
      return await this.commit(g, params, timings)
    } finally {
      this.generation = null
    }
  }

  private async commit(g: Generation, params: MemoryFilesParams, timings: MemoryTimings): Promise<MemoryFilesAnswer> {
    const home = this.home()
    const state = await this.loadState()
    const ledger = this.ledgerOf(state, g.from)
    const now = this.now()
    let written = 0
    let merged = 0
    const theirFiles = new Set<string>()
    for (const landing of g.landings.values()) theirFiles.add(landing.localRel)
    const slice = slicer()
    for (const [remoteRel, landing] of g.landings) {
      await slice()
      const staged = g.staged.get(remoteRel)
      if (!staged) {
        // The driver skipped it (changed under it, over the budget): the next round asks again.
        continue
      }
      const out = this.translated(landing.localRel, staged.data, g.mapping)
      const outSha = await this.hash(out, timings)
      const mode = staged.file.mode & 0o777
      const dest = await this.destination(landing.localRel)
      if ('refused' in dest) continue
      let current: Buffer | null = null
      try {
        current = await this.readContent(dest.path, dest.root, timings)
      } catch (err) {
        // Not there: nothing to keep. Refused (a link, outside the set, too large, changing): left as it is.
        if (!(err instanceof MissingFile)) {
          this.log(`left ${JSON.stringify(landing.localRel)} as it is: it could not be read (${(err as Error).message})`)
          continue
        }
        current = null
      }
      if (landing.as === 'conflict') {
        if ('refused' in await this.destination(landing.localRel)) continue
        const copy = join(home, conflictName(landing.localRel, copyHost(g.fromName, g.from), now))
        if (await this.land(copy, out, mode, staged.file.mtime)) {
          g.conflicts++
          g.again = true
        }
        continue
      }
      const currentSha = current ? await this.hash(current, timings) : null
      if ('refused' in await this.destination(landing.localRel)) continue
      if (currentSha === outSha) {
        // The same bytes once translated: a no-op, remembered as synced.
        ledger[landing.localRel] = { remote: staged.file.sha256, local: outSha }
        continue
      }
      if (landing.as === 'union') {
        const theirText = decodeText(out)
        const myText = current ? decodeText(current) : null
        if (theirText === null || myText === null) {
          // Not text: the newer wins, as for any other file.
          landing.as = 'file'
          landing.keepMine = true
        } else {
          const myMtime = current ? Math.floor((await stat(dest.path)).mtimeMs) : 0
          const dir = dirname(landing.localRel)
          // The index's links are checked against the dir as listed once, not a file call each.
          const here = new Set(await readdir(join(home, dir)).catch(() => [] as string[]))
          const exists = (file: string): boolean => here.has(file) || theirFiles.has(join(dir, file))
          const union = staged.file.mtime >= myMtime ? unionIndex(theirText, myText, exists) : unionIndex(myText, theirText, exists)
          const unionBuf = Buffer.from(union, 'utf8')
          const unionSha = await this.hash(unionBuf, timings)
          if (unionSha !== currentSha) {
            if ('refused' in await this.destination(landing.localRel)) continue
            if (!await this.land(dest.path, unionBuf, mode, Math.max(staged.file.mtime, myMtime, now))) continue
            written++
          }
          // The ledger says the driver's copy landed: the union on disk differs, so the next round sends it back.
          ledger[landing.localRel] = { remote: staged.file.sha256, local: unionSha === outSha ? unionSha : outSha }
          if (unionSha !== outSha) g.again = true
          merged++
          continue
        }
      }
      if (landing.keepMine && current) {
        const copy = join(home, conflictName(landing.localRel, this.copyHost(), now))
        const st = await stat(dest.path)
        if (await this.land(copy, current, st.mode & 0o777, Math.floor(st.mtimeMs))) {
          g.conflicts++
          g.again = true
        }
      }
      if (!await this.land(dest.path, out, mode, staged.file.mtime)) continue
      ledger[landing.localRel] = { remote: staged.file.sha256, local: outSha }
      delete state.tombstones[landing.localRel]
      written++
    }
    // What this host sent and the driver landed: synced at the driver's hash of its (translated) copy.
    for (const [localRel, sha] of g.pushed) {
      const landed = params.landed?.[localRel]
      if (landed) ledger[localRel] = { remote: landed, local: sha }
    }
    await this.saveState(state)
    // What landed here from one host is news to the others linked here (the box's other Macs): they sync soon, not at
    // their next 5-minute round. Coalesced per sender, as a settle is.
    if (written || g.deleted || g.conflicts || merged) this.settleSoon(`${NUDGE_KEY}${g.from}`, () => this.deps.nudgePeers?.({ push: 'memory.nudge', from: this.deps.environmentId }, g.from))
    const files = (await this.manifest(home, timings)).entries.length
    if (written || g.deleted || g.conflicts || merged) this.log(`from ${g.fromName}: ${written} written, ${g.deleted} deleted${merged ? `, ${merged} merged` : ''}${g.conflicts ? `, ${g.conflicts} conflict copies` : ''}`)
    return { files, written, deleted: g.deleted, conflicts: g.conflicts, merged, again: g.again }
  }

  close(): void {
    this.closed = true
    this.stop()
    void this.cache.close()
  }
}

/** The `memory.*` requests, for the server's dispatch. */
export async function handleMemory(req: ClientRequest, sync: MemorySync): Promise<{ handled: true; result: unknown } | { handled: false }> {
  switch (req.method) {
    case 'memory.exchange':
      return { handled: true, result: await sync.handleExchange(req.params) }
    case 'memory.files':
      return { handled: true, result: await sync.handleFiles(req.params) }
    case 'memory.status':
      return { handled: true, result: await sync.status() }
    case 'memory.sync':
      if (req.params?.environmentId) await sync.syncWith(req.params.environmentId, 'manual')
      else await sync.syncAll('manual')
      return { handled: true, result: await sync.status() }
    case 'memory.settings.set':
      sync.setSettings(req.params)
      return { handled: true, result: await sync.status() }
    default:
      return { handled: false }
  }
}
