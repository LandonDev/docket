import { randomBytes, randomUUID, webcrypto } from 'node:crypto'
import { chmod, lstat, mkdir, open, readdir, realpath, rename, rm, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises'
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
import { KIND_RULES, type BoundKind, type HostKind } from '@shared/computerKind'
import { shortEnvId } from '@shared/hostNames'
import { LIVE_STATUSES } from '@shared/session-lifecycle'
import type { HistoryMapping } from '../pathMap'
import { outFile } from '../appRoot'
import { currentLag, noteRequest } from '../stalls'
import { decodeText, type Manifest } from './harnessSet'
import { localWalker, readBounded, readWalked, workerWalker, type MemoryWalker, type Walked } from './memoryWalk'
import { exists, hostPressure, once, PRESSURE_MARK, realSpellingOf, slicer, type Probe } from './offLoop'
import { decide, pruneTombstones, unionIndex, type Decision, type LedgerRow } from './memoryMerge'
import { pathKey } from '../pathMap'
import {
  MEMORY_INDEX,
  PROJECTS_DIR,
  conflictName,
  encodeProjectDir,
  memoryRoot,
  memoryTranslatable,
  parseConflictName,
  stripConflict
} from './memorySet'
import type { Peers } from './peers'
import { PeerHomes, mappableHome, memoryTranslation, onePathSender, pcSyncRefusal, syncKindHere, translationBetween, type MemoryTranslation, type PeerHome } from './peerHomes'
import { MANAGED_SYNC_REFUSAL } from '../devices/managedFence'
import type { SyncPolicyValue } from '@shared/syncPolicy'
import { JournalSync, type JournalPlace } from './journalSync'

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
 *    (`copyHost`), and the status says so. The side that has the older one
 *    keeps the copy, before it lands the newer one or deletes (`keepBeside`),
 *    and the copy crosses as a file of its own in the round after. MEMORY.md
 *    (Claude Code's index) is unioned instead. A deletion crosses as a
 *    tombstone (kept 30 days) unless the other side edited after it.
 *  - a file written since the walk the round was decided on is neither
 *    landed over nor deleted (`stillAs`): the next round decides again.
 *  - state: `<userData>/memory-sync/state.json`: per peer, the hashes both
 *    sides agreed on last time (the ledger); and this host's tombstones.
 *  - the journals of linked projects cross in the same exchange (journalSync.ts).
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
/** The host's own measure of being tight: its loop this far behind over the last second (stalls.ts `currentLag`), and
 *  an exchange waits, as it does for pressure. The thread starts and replies of 50 threads are what the loop is for. */
export const MEMORY_LAG_MARK_MS = 50
/** A busy host turns a computer's exchanges away for this long at most; then it takes one, so memory still crosses
 *  on a box that is busy all day. The walk is on a thread by then, and what is left on the loop works in turns of 20 ms. */
export const MEMORY_LAG_MAX_WAIT_MS = 15 * 60_000
/** A receiver's walk this young serves the next exchange too (the host sets it; a walk is asked for at once without
 *  it). Rounds come in bursts: the second round of a trigger, each Mac after a nudge. A file a thread wrote is older
 *  than this by the time its settle is told (IDLE_DEBOUNCE_MS), and what this host lands itself ends the reuse. */
export const MEMORY_WALK_REUSE_MS = 2_000
/** The longest an exchange or its landing may work on the host's loop before it gives the loop a turn. No code here
 *  reads it: `MEMORY_SLICE_MS` is what keeps to it, and scripts/bench-memory-sync.ts measures each round's longest
 *  stretch against it and fails when one is over. */
export const MEMORY_LOOP_BUDGET_MS = 20
/** How long its passes work between turns: under half the budget, so a slice and the one step after it fit in it. */
const MEMORY_SLICE_MS = 8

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
  /** This host's file as the exchange's walk saw it, null when it had none. */
  seen: Walked | null
}

interface Generation {
  id: string
  from: string
  fromName: string
  mapping: MemoryTranslation
  landings: Map<string, Landing>
  /** What this host sent, by its own relPath, with the hash sent: the ledger row waits for the driver's landed hash. */
  pushed: Map<string, string>
  staged: Map<string, { file: MemoryFile; data: Buffer }>
  /** The files here when the exchange walked: the round's count when it lands nothing here. */
  mine: ReadonlyMap<string, MemoryEntry>
  deleted: number
  conflicts: number
  again: boolean
  /** Journal lines this exchange brought here. */
  journal: number
}

class MemoryTimings {
  readonly started = performance.now()
  statMs = 0
  hashMs = 0
  hashed = 0
  files = 0
  /** Files of this host read to send to the driver: each is read and hashed again, whatever the cache holds. */
  sent = 0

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
    if (this.sent) noteRequest('sent', this.sent)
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

export { PEER_HOMES_KEY, type PeerHome } from './peerHomes'

export interface MemorySyncDeps {
  environmentId: string
  /** This computer is managed (devices/managedFence.ts): nothing of his is copied here. */
  fenced?: () => boolean
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  peers: Pick<Peers, 'get' | 'all'>
  /** This computer's sync option for this kind (remote/syncPolicy.ts): off runs no round, whatever the switch says. */
  policy?: () => SyncPolicyValue
  /** <userData>: the state lives under memory-sync/. */
  dataDir: string
  /** The path map the harness sync uses (harnessSync.pathMap()): read forward or backward by who sends. */
  pathMap: () => HistoryMapping
  home?: () => string
  workRoot?: () => string
  /** This host's one name (hostLabel.ts); a conflict copy carries it with the short id. */
  hostName?: () => string
  /** The record of each computer's home (peerHomes.ts); one of its own otherwise. */
  homes?: PeerHomes
  /** Push a frame down every link another host's main process holds to this one (a receiver's nudge), but `except`'s. */
  nudgePeers?: (frame: ServerPush, except?: string) => void
  /** The checkouts of this host's linked projects, whose journals cross too (journalSync.ts); none in a test without them. */
  journals?: () => JournalPlace[]
  log?: (line: string) => void
  now?: () => number
  /** This host's platform (tests); process.platform otherwise. */
  platform?: NodeJS.Platform
  /** This computer's kind as the giver gave it (devices/given.ts storedKind): a PC syncs memory only as `own`. */
  kind?: () => BoundKind | null
  /** On the box, a linked computer's kind: a PC's exchange is taken only from one of his own (pcSyncRefusal). */
  peerKind?: (environmentId: string) => HostKind | null
  /** The host's disk and memory pressure, percent (tests); /proc/pressure otherwise. */
  pressure?: () => Promise<number | null>
  /** How far the host's loop is behind, ms (tests); stalls.ts `currentLag().meanMs` otherwise. */
  lag?: () => number
  /** The walk (tests, the bench); a worker thread otherwise, and this thread's own in a test (memoryWalk.ts). */
  walker?: MemoryWalker
  /** How young a walk may be for an exchange to use it instead of walking again (MEMORY_WALK_REUSE_MS on a host). */
  walkReuseMs?: number
}

/**
 * Whether a computer linked here takes the nudge after a landing: one whose kind may sync memory (KIND_RULES
 * `harness`: the giver and `own`), or an old full key, which syncs it today. A given or managed computer, or one of
 * no kind, is never nudged: its round would be refused.
 */
export const takesMemoryNudge = (kind: HostKind | null): boolean => kind === 'admin' || (kind !== null && KIND_RULES[kind].harness)

/**
 * The nudge to each computer linked here that takes it (`except` the one a landing came from), spread evenly over
 * SETTLE_GAP_MS, the first at once. Sent together, every one walked its memory and sent its exchange together, and all
 * but the first were told to come back later (MEMORY_LATER); spread, the last goes before the next settle's nudge.
 */
export function nudgeInTurn(
  ids: readonly string[],
  kindOf: (id: string) => HostKind | null,
  send: (id: string) => void,
  except?: string,
  later: (run: () => void, ms: number) => void = (run, ms) => void setTimeout(run, ms).unref()
): void {
  const takers = ids.filter((id) => id !== except && takesMemoryNudge(kindOf(id)))
  const step = SETTLE_GAP_MS / Math.max(1, takers.length)
  takers.forEach((id, i) => (i === 0 ? send(id) : later(() => send(id), i * step)))
}

/** A computer as a conflict copy names it: its one name and its short id, so two Macs of one name make two copies. */
export const copyHost = (name: string, environmentId: string): string => `${name}-${shortEnvId(environmentId)}`

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)

export { readWalked, type Walked } from './memoryWalk'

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

export class MemorySync {
  /** The walk of this host's memory files, with its hashes by real path kept on disk across restarts (memoryWalk.ts). */
  private readonly walker: MemoryWalker
  /** Each walk's files by relPath, kept with the manifest it made: a round's transfer reads by its own walk. */
  private readonly walkOf = new WeakMap<object, Map<string, Walked>>()
  private scanQueue: Promise<unknown> = Promise.resolve()
  /** A walk asked for and not yet started: whoever asks before it starts shares it. */
  private queuedWalk: { home: string; run: Promise<{ manifest: Manifest; hashMs: number; hashed: number }> } | null = null
  /** The last walk, and how many files this host had written or removed when it started. */
  private lastWalk: { home: string; at: number; changes: number; manifest: Manifest } | null = null
  /** The last listing of this host's work root that was read (`checkoutNames`). */
  private listed: { workRoot: string; names: string[] } | null = null
  /** A manifest's files by path, for the receiver's pass. */
  private readonly byPath = new WeakMap<Manifest, Map<string, MemoryEntry>>()
  /** Files this host wrote or removed (dropHash): a walk from before one is not reused. */
  private changes = 0
  /** state.json as kept in memory: read once, each peer's ledger parsed when that peer first syncs, written only when it changed. */
  private kept: Promise<{ state: State; raw: Map<string, string>; tombs: string }> | null = null
  /** When each computer's exchange was last taken (since this started, before its first): a busy host turns one
   *  away only so long (MEMORY_LAG_MAX_WAIT_MS). */
  private readonly lastTaken = new Map<string, number>()
  private readonly startedAt: number
  /** Per peer, how many files were last held back because their paths fold there: logged when it changes. */
  private readonly folded = new Map<string, number>()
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

  /** A home per computer (peerHomes.ts), shared with harness sync and a far start's paths. */
  private readonly homes: PeerHomes
  private readonly journals: JournalSync

  constructor(private readonly deps: MemorySyncDeps) {
    this.journals = new JournalSync(() => deps.journals?.() ?? [], (line) => this.log(line))
    const cachePath = join(deps.dataDir, 'memory-sync', 'hash-cache.json')
    // A test walks in its own thread: its files are TypeScript, which a worker thread cannot load.
    this.walker = deps.walker ?? (process.env.VITEST || process.env.NODE_ENV === 'test' ? localWalker(cachePath) : workerWalker(cachePath, outFile('main', 'memoryWalkWorker.js'), (line) => this.log(line)))
    this.homes = deps.homes ?? new PeerHomes(deps.store)
    this.startedAt = this.now()
  }

  // ── the peers' homes ───────────────────────────────────────────────────

  /** Every peer heard with a POSIX home: the skills store's text map reads them (skills/skillText.ts). */
  peerHomes(): PeerHome[] {
    return this.homes.list()
  }

  /** Called when a peer names a home or work root other than the one kept. */
  onPeerHome(fn: () => void): () => void {
    return this.homes.onChange(fn)
  }

  private notePeerHome(environmentId: string, home: string, workRoot: string | undefined): void {
    this.homes.note(environmentId, home, workRoot)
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

  /** On here and in this computer's sync options. */
  private allowed(): boolean {
    return this.enabled() && (this.deps.policy?.() ?? 'edit') !== 'off'
  }

  enabled(): boolean {
    // A given or managed computer, or a PC that is not one of his own (Purdue's among them), keeps its memory to itself.
    if (this.deps.fenced?.()) return false
    const kind = syncKindHere(this.deps.kind?.() ?? null, this.deps.platform ?? process.platform)
    if (kind !== null && !KIND_RULES[kind].harness) return false
    const raw = this.deps.store.getSetting(MEMORY_ENABLED_KEY)
    return raw === null ? true : raw === 'true'
  }

  setSettings(patch: { enabled?: boolean }): void {
    if (patch.enabled && this.deps.fenced?.()) throw new Error(MANAGED_SYNC_REFUSAL)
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
        on: this.allowed(),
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
    if (!this.allowed()) return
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
    if (!this.allowed() || this.closed) return Promise.resolve()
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

  /**
   * The state, with `peer`'s ledger ready. state.json holds a ledger per peer, 9 MB on the box: it is read once, on
   * the walk's thread, and comes back as one JSON text per peer; a peer's text is parsed when it first syncs (1 MB,
   * a few ms). Every round of every peer works on this one copy.
   */
  private async loadState(peer: string): Promise<State> {
    this.kept ??= this.walker.readState(join(this.syncDir, 'state.json')).then((split) => ({
      state: { version: STATE_VERSION, peers: {}, tombstones: split?.tombstones ?? {} },
      raw: new Map(Object.entries(split?.peers ?? {})),
      tombs: JSON.stringify(split?.tombstones ?? {})
    }))
    const { state, raw } = await this.kept
    if (!state.peers[peer]) {
      let parsed: { files?: Record<string, LedgerRow> } | null = null
      try {
        parsed = JSON.parse(raw.get(peer) ?? 'null') as { files?: Record<string, LedgerRow> } | null
      } catch {
        /* a bad ledger reads as none */
      }
      state.peers[peer] = { files: parsed?.files ?? {} }
    }
    return state
  }

  /**
   * Write the state when `peer`'s ledger or the tombstones changed in this round; an idle round writes nothing. What
   * was written is remembered only once the file is in place: a write that failed (a full disk) is tried again by the
   * next round, which would otherwise find nothing changed and leave the old ledger on disk for a restart to read.
   */
  private async saveState(state: State, peer: string): Promise<void> {
    const kept = await this.kept
    if (!kept) return
    const text = JSON.stringify(state.peers[peer] ?? { files: {} })
    const tombs = JSON.stringify(state.tombstones)
    if (kept.raw.get(peer) === text && kept.tombs === tombs) return
    // The other peers' ledgers go as the texts they were read as: only this peer's is made again.
    const next = new Map(kept.raw).set(peer, text)
    const peers = [...next].map(([id, json]) => `${JSON.stringify(id)}:${json}`).join(',')
    const path = join(this.syncDir, 'state.json')
    const tmp = `${path}.${randomBytes(4).toString('hex')}`
    try {
      await mkdir(this.syncDir, { recursive: true, mode: 0o700 })
      await writeFile(tmp, `{"version":${STATE_VERSION},"peers":{${peers}},"tombstones":${tombs}}`, { mode: 0o600 })
      await rename(tmp, path)
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => {})
      throw err
    }
    kept.raw.set(peer, text)
    kept.tombs = tombs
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
  private async noticeDeletions(state: State, peer: string, present: { has(relPath: string): boolean }): Promise<void> {
    const ledger = this.ledgerOf(state, peer)
    const home = this.home()
    const now = this.now()
    const slice = slicer(MEMORY_SLICE_MS)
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

  /** How memory's own files and folder names land here: under a home that is also the work root a checkout reads as
   *  under the work root, and what lives in a home as under the home (peerHomes.ts memoryTranslation). */
  private async memoryMapFor(senderHome: string, senderWorkRoot?: string): Promise<MemoryTranslation> {
    const sender = { home: senderHome, ...(senderWorkRoot ? { workRoot: senderWorkRoot } : {}) }
    const here = { home: this.home(), ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}) }
    // For a sender whose one path is home and work root, the names at the top of this host's work root settle a
    // folder name that could be a checkout or a folder of the home (`Desktop-site`). One listing a round.
    const checkouts = here.workRoot && onePathSender(sender, here) ? await this.checkoutNames(here.workRoot) : []
    return memoryTranslation(this.deps.pathMap(), sender, here, checkouts)
  }

  /**
   * The names at the top of this host's work root. A work root that is not there has none. A listing that fails any
   * other way (no leave to read it, a disk fault) is never read as "no checkouts": that one round would pair a
   * checkout's folder with the home and make the second folder the rule is there to prevent. The last listing that
   * was read stands in; with none yet the round fails, and the driver tries it again at its next.
   */
  private async checkoutNames(workRoot: string): Promise<string[]> {
    try {
      const names = await readdir(workRoot)
      this.listed = { workRoot, names }
      return names
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      if (this.listed?.workRoot === workRoot) return this.listed.names
      throw new Error(`memory sync: the work root ${JSON.stringify(workRoot)} could not be listed (${(err as Error).message})`)
    }
  }

  /** The map a sender's paths land under (peerHomes.ts translationBetween): the skills store's text map reads it. */
  translationFor(senderHome: string, senderWorkRoot?: string): HistoryMapping {
    return translationBetween(
      this.deps.pathMap(),
      { home: senderHome, ...(senderWorkRoot ? { workRoot: senderWorkRoot } : {}) },
      { home: this.home(), ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}) }
    )
  }

  /** The name, among this computer's `projects/` folders, that a folder of another computer's memory lands under; null while its home is not known. */
  folderHere(environmentId: string, path: string): string | null {
    const sender = this.homes.of(environmentId)
    if (!sender) return null
    const map = memoryTranslation(this.deps.pathMap(), sender, { home: this.home(), ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}) })
    return map.path(`${PROJECTS_DIR}/${encodeProjectDir(pathKey(path))}/memory/MEMORY.md`).split('/').at(-3) ?? null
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
  /** `own` learns what was written, for a round that sends it back (a conflict copy). `seen`: what may be replaced
   *  (`stillAs`), looked at last. */
  private async land(dest: string, data: Buffer, mode: number, mtime: number, own?: Map<string, Walked>, seen?: Walked | null): Promise<boolean> {
    const tmp = join(dirname(dest), `.${basename(dest)}.tc-sync-${randomBytes(4).toString('hex')}`)
    try {
      await mkdir(dirname(dest), { recursive: true, mode: 0o755 })
      await writeFile(tmp, data, { mode })
      await chmod(tmp, mode)
      const t = new Date(mtime)
      await utimes(tmp, t, t)
      // A conflict copy this round writes and sends counts as walked, for this round alone.
      const { dev, ino, size, mtimeMs } = await stat(tmp)
      if (seen !== undefined && !(await this.stillAs(dest, seen))) throw new Error('written since the walk; the next round decides again')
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

  /** Whether `path` is still the file the walk saw (`seen`; null: no file): asked just before it is replaced or removed. */
  private async stillAs(path: string, seen: Walked | null): Promise<boolean> {
    const st = await stat(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!st || !seen) return st === seen
    return st.dev === seen.dev && st.ino === seen.ino && st.size === seen.size && st.mtimeMs === seen.mtimeMs
  }

  /**
   * This host's edit that lost, kept beside its file before anything replaces or deletes it. A copy with the same
   * bytes that is there already (`files`, the walk) is that copy: a round cut between the copy and the landing makes no
   * second one. Null when it could not be kept: the file then stays as it is.
   */
  private async keepBeside(entry: MemoryEntry, data: Buffer, files: ReadonlyMap<string, MemoryEntry>, own?: Map<string, Walked>): Promise<{ copy: string; made: boolean } | null> {
    for (const { relPath, sha256 } of files.values())
      if (sha256 === entry.sha256 && relPath !== entry.relPath && dirname(relPath) === dirname(entry.relPath) && stripConflict(basename(relPath)) === basename(entry.relPath) && (await exists(join(this.home(), relPath))))
        return { copy: relPath, made: false }
    const copy = conflictName(entry.relPath, this.copyHost(), this.now())
    return (await this.land(join(this.home(), copy), data, entry.mode & 0o777, entry.mtime, own, null)) ? { copy, made: true } : null
  }

  /** `seen`: the file as the walk saw it; one written since stays. */
  private async unlink(dest: { path: string; root: string }, seen: Walked | null): Promise<boolean> {
    try {
      const st = await lstat(dest.path)
      if (!st.isFile() && !st.isSymbolicLink()) return false
      // Its real spelling while it is there, and the drop only once it is gone: a walk that starts before the file
      // goes may still list it, and must not count as a walk from after the change (`manifest`'s reuse).
      const real = await realSpellingOf(dest.path)
      if (!(await this.stillAs(dest.path, seen))) return false
      await unlink(dest.path)
      this.dropReal(real)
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
  private translated(relPath: string, data: Buffer, mapping: MemoryTranslation): Buffer {
    if (!memoryTranslatable(relPath)) return data
    const text = decodeText(data)
    return text === null ? data : Buffer.from(mapping.text(text), 'utf8')
  }

  private async dropHash(path: string): Promise<void> {
    this.dropReal(await realSpellingOf(path))
  }

  /** A file this host wrote or removed, by its real path: its kept hash goes, and no walk from before is reused. */
  private dropReal(real: string): void {
    this.changes++
    this.walker.drop(real)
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
  private async fileOf(relPath: string, entry: MemoryEntry, walked: { get(relPath: string): Walked | undefined } | undefined, timings?: MemoryTimings): Promise<MemoryFile | undefined> {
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

  /**
   * This host's memory files. The walk runs on its thread (memoryWalk.ts), one at a time; whoever asks while one
   * waits to start shares it, and with `maxAgeMs` a walk that young is used as it is, unless this host has written
   * or removed a memory file since it started.
   */
  private async manifest(home: string, timings?: MemoryTimings, maxAgeMs = 0): Promise<Manifest> {
    const last = this.lastWalk
    if (maxAgeMs > 0 && last && last.home === home && last.changes === this.changes && performance.now() - last.at < maxAgeMs) {
      if (timings) timings.files += last.manifest.entries.length
      return last.manifest
    }
    const started = performance.now()
    let queued = this.queuedWalk?.home === home ? this.queuedWalk : null
    if (!queued) {
      const mine: NonNullable<MemorySync['queuedWalk']> = (queued = { home, run: null as never })
      mine.run = this.scanQueue.then(async () => {
        if (this.queuedWalk === mine) this.queuedWalk = null
        const changes = this.changes
        const at = performance.now()
        const { manifest, walked, hashMs, hashed } = await this.walker.walk(home)
        this.walkOf.set(manifest, walked)
        this.lastWalk = { home, at, changes, manifest }
        return { manifest, hashMs, hashed }
      })
      this.queuedWalk = mine
      this.scanQueue = mine.run.catch(() => {})
    }
    const { manifest, hashMs, hashed } = await queued.run
    if (timings) {
      timings.hashMs += hashMs
      timings.hashed += hashed
      timings.statMs += Math.max(0, performance.now() - started - hashMs)
      timings.files += manifest.entries.length
    }
    return manifest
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
    const state = await this.loadState(environmentId)
    this.skipped = manifest.skipped.length
    const byPath = new Map(manifest.entries.map((e) => [e.relPath, e]))
    await this.noticeDeletions(state, environmentId, new Set(byPath.keys()))
    const tombstones = Object.entries(state.tombstones).map(([relPath, t]) => ({ relPath, at: t.at }))
    const generation = randomUUID()
    this.record(environmentId, { lastAttemptAt: this.now() })
    try {
      if (why === 'link-up') this.journals.linkUp(environmentId)
      const journals = await this.journals.offer(environmentId)
      const answer = await link.request<MemoryExchangeAnswer>(
        'memory.exchange',
        {
          from: this.deps.environmentId,
          name: this.hostName(),
          home,
          ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}),
          generation,
          entries: manifest.entries,
          tombstones,
          ...(journals.length ? { journals } : {})
        },
        { timeoutMs: REQUEST_TIMEOUT_MS }
      )
      await this.journals.settle(environmentId, journals, answer.journals)
      const ledger = this.ledgerOf(state, environmentId)
      const mapping = await this.memoryMapFor(answer.home, answer.workRoot)
      // Both changed and the receiver's side won: it asks for this host's file and sends its own (or the deletion). The
      // file is kept beside here, before the landing, and crosses as a file of its own in the round after.
      const wanted = new Set(answer.pull)
      const lost = new Set([...answer.push.map((file) => mapping.path(file.relPath)), ...answer.remove].filter((relPath) => wanted.has(relPath)))
      // A copy the receiver has us delete in this same round is no copy to lean on.
      const beside = new Map(byPath)
      for (const relPath of answer.remove) beside.delete(relPath)
      let kept = 0
      const keep = async (relPath: string): Promise<boolean> => {
        const data = await readWalked(join(home, relPath), walked?.get(relPath))
        const copy = data ? await this.keepBeside(byPath.get(relPath)!, data, beside) : null
        if (copy?.made) kept++
        else if (!copy) this.log(`left ${JSON.stringify(relPath)} as it is: its copy could not be kept, or it was written since the walk`)
        return copy !== null
      }
      // What the receiver wants, in frames of at most 200 files or 2 MiB.
      const frames: MemoryFile[][] = [[]]
      let bytes = 0
      const slice = slicer()
      for (const relPath of answer.pull) {
        await slice()
        if (lost.has(relPath)) continue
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
        const landed: Record<string, string> = {}
        let written = 0
        const slice = slicer()
        for (const file of answer.push) {
          await slice()
          const data = Buffer.from(file.dataBase64, 'base64')
          if (await this.hash(data) !== file.sha256) throw new Error(`${file.relPath} from ${link.env.name} does not match its hash`)
          const localRel = mapping.path(file.relPath)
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
          if (lost.has(localRel) && !(await keep(localRel))) continue
          if (!await this.land(dest.path, out, file.mode & 0o777, file.mtime, undefined, walked?.get(localRel) ?? null)) continue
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
          if (lost.has(relPath) && !(await keep(relPath))) continue
          // One written since the walk stays, with no tombstone past the next walk: that round weighs it as new.
          await this.unlink(dest, walked?.get(relPath) ?? null)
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
      await this.serial(() => this.saveState(state, environmentId))
      const result = done!
      const conflicts = carried + result.conflicts + kept
      this.record(environmentId, { files: result.files, syncedAt: this.now(), error: null, conflicts })
      if (written || removed.length || result.written || result.deleted || result.conflicts || kept || result.merged || answer.refused)
        this.log(
          `${link.env.name}: ${result.files} files; here ${written} written, ${removed.length} deleted; there ${result.written} written, ${result.deleted} deleted${result.merged ? `, ${result.merged} merged` : ''}${result.conflicts + kept ? `, ${result.conflicts + kept} conflict copies` : ''}${answer.refused ? `, ${answer.refused} refused there` : ''} (${why})`
        )
      return result.again || kept ? { conflicts } : null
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
      // The host's own measure: a loop that is behind is serving threads, and this can wait a round.
      const lag = (this.deps.lag ?? (() => currentLag().meanMs))()
      if (lag >= MEMORY_LAG_MARK_MS && this.now() - (this.lastTaken.get(params.from) ?? this.startedAt) < MEMORY_LAG_MAX_WAIT_MS) throw new Error(`${MEMORY_LATER}: the host is busy (its loop is ${Math.round(lag)} ms behind)`)
      this.lastTaken.set(params.from, this.now())
      return await this.serial(() => measureMemory((timings) => this.exchange(params, timings)))
    } finally {
      this.exchanging = false
    }
  }

  private async exchange(params: MemoryExchangeParams, timings: MemoryTimings): Promise<MemoryExchangeAnswer> {
    if (!mappableHome(params.home)) throw new Error('memory.exchange: home must be absolute')
    const notOwn = pcSyncRefusal(params.home, this.deps.peerKind?.(params.from) ?? null)
    if (notOwn) throw new Error(`memory.exchange: ${notOwn}`)
    this.generation = null
    const home = this.home()
    // One clock for the whole pass: every step below that touches each file gives the loop a turn first when
    // MEMORY_SLICE_MS has gone by, so no stretch of it passes MEMORY_LOOP_BUDGET_MS.
    const slice = slicer(MEMORY_SLICE_MS)
    const myManifest = await this.manifest(home, timings, this.deps.walkReuseMs ?? 0)
    await slice()
    // This round's walk, and the conflict copies it writes itself (sent back in the same round).
    const base = this.walkOf.get(myManifest)
    const own = new Map<string, Walked>()
    const walked = { get: (relPath: string): Walked | undefined => base?.get(relPath) ?? own.get(relPath) }
    // The walk's files by path, made once for a manifest: an unchanged walk is the same manifest, round after round.
    let mine = this.byPath.get(myManifest)
    if (!mine) this.byPath.set(myManifest, (mine = new Map(myManifest.entries.map((e) => [e.relPath, e]))))
    await slice()
    const state = await this.loadState(params.from)
    await slice()
    this.notePeerHome(params.from, params.home, params.workRoot)
    const mapping = await this.memoryMapFor(params.home, params.workRoot)
    // How the driver lands this host's files, to tell a path that folds there (the `push` case below: a path that
    // does not come back as itself is not sent).
    const toDriver = memoryTranslation(
      this.deps.pathMap(),
      { home, ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}) },
      { home: params.home, ...(params.workRoot ? { workRoot: params.workRoot } : {}) }
    )
    let folded = 0
    await this.noticeDeletions(state, params.from, mine)
    const ledger = this.ledgerOf(state, params.from)
    const fromName = params.name ?? this.deps.peers.get(params.from)?.env.name ?? params.from
    // The driver's files and tombstones, by this host's spelling of each path.
    const theirs = new Map<string, MemoryEntry>()
    const theirTombs = new Map<string, number>()
    let refused = 0
    const memo: Probe = new Map()
    for (const entry of params.entries) {
      await slice()
      const localRel = mapping.path(entry.relPath)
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
      const localRel = mapping.path(t.relPath)
      if (memoryRoot(localRel) && !theirs.has(localRel)) theirTombs.set(localRel, t.at)
    }
    await slice()
    const paths = new Set<string>([...theirs.keys(), ...mine.keys(), ...Object.keys(ledger), ...theirTombs.keys(), ...Object.keys(state.tombstones)])
    await slice()
    const sorted = [...paths].sort()
    const g: Generation = { id: params.generation, from: params.from, fromName, mapping, landings: new Map(), pushed: new Map(), staged: new Map(), mine, deleted: 0, conflicts: 0, again: false, journal: 0 }
    const pull: string[] = []
    const push: MemoryFile[] = []
    const remove: string[] = []
    const now = this.now()
    const sendMine = async (localRel: string, entry: MemoryEntry): Promise<void> => {
      const file = await this.fileOf(localRel, entry, walked, timings)
      if (!file) return
      timings.sent++
      push.push(file)
      g.pushed.set(localRel, file.sha256)
    }
    for (const localRel of sorted) {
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
          g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'file', keepMine: d.keep === 'conflict', seen: walked.get(localRel) ?? null })
          delete state.tombstones[localRel]
          break
        case 'union':
          pull.push(remote!.relPath)
          g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'union', seen: walked.get(localRel) ?? null })
          break
        case 'push':
          // A file whose path does not come back from the driver as itself: sent, it would land there on the path
          // of another file and come back as that file, a second copy here, to be sent again every round after.
          if (!remote) {
            const back = mapping.path(toDriver.path(localRel))
            if (back !== localRel) {
              folded++
              break
            }
          }
          await sendMine(localRel, local!)
          // Not when this host's file was written since the walk and does not go: nothing is replaced there.
          if (d.keep === 'conflict' && g.pushed.has(localRel)) {
            pull.push(remote!.relPath)
            g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'conflict', seen: null })
          }
          break
        case 'delete-local': {
          let dest = await this.destination(localRel)
          if ('refused' in dest) break
          if (d.keep === 'conflict') {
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
            if (data) {
              const kept = await this.keepBeside(local!, data, mine, own)
              if (!kept) break
              if (kept.made) {
                g.conflicts++
                await sendMine(kept.copy, { ...local!, relPath: kept.copy })
              }
            }
          }
          if (await this.unlink(dest, walked.get(localRel) ?? null)) g.deleted++
          delete ledger[localRel]
          state.tombstones[localRel] = { at: theirTombs.get(localRel) ?? now }
          break
        }
        case 'delete-remote':
          remove.push(remote!.relPath)
          delete ledger[localRel]
          if (d.keep === 'conflict') {
            pull.push(remote!.relPath)
            g.landings.set(remote!.relPath, { localRel, entry: remote!, as: 'conflict', seen: null })
          }
          break
      }
    }
    await slice()
    await this.saveState(state, params.from)
    this.generation = g
    if (folded !== (this.folded.get(params.from) ?? 0)) {
      this.folded.set(params.from, folded)
      if (folded) this.log(`${fromName}: ${folded} ${folded === 1 ? 'file here is' : 'files here are'} not sent: there each would land on the path of another file (two folders here are one folder there)`)
    }
    if (g.deleted) this.log(`from ${fromName}: ${g.deleted} deleted here (its deletion won)`)
    const journals = params.journals ? await this.journals.answer(params.from, params.journals) : null
    g.journal = journals?.took ?? 0
    return { generation: params.generation, name: this.hostName(), home, ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}), pull, push, remove, refused, ...(journals ? { journals: journals.rows } : {}) }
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
    const state = await this.loadState(g.from)
    const ledger = this.ledgerOf(state, g.from)
    const now = this.now()
    let written = 0
    let merged = 0
    const theirFiles = new Set<string>()
    for (const landing of g.landings.values()) theirFiles.add(landing.localRel)
    const slice = slicer(MEMORY_SLICE_MS)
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
      const read = await stat(dest.path).catch(() => null)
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
            if (!await this.land(dest.path, unionBuf, mode, Math.max(staged.file.mtime, myMtime, now), undefined, read)) continue
            written++
          }
          // The ledger says the driver's copy landed: the union on disk differs, so the next round sends it back.
          ledger[landing.localRel] = { remote: staged.file.sha256, local: unionSha === outSha ? unionSha : outSha }
          if (unionSha !== outSha) g.again = true
          merged++
          continue
        }
      }
      if (landing.keepMine && current && read && currentSha && (await this.stillAs(dest.path, landing.seen))) {
        const kept = await this.keepBeside({ relPath: landing.localRel, size: current.length, sha256: currentSha, mode: read.mode, mtime: Math.floor(read.mtimeMs) }, current, g.mine)
        if (!kept) continue
        if (kept.made) {
          g.conflicts++
          g.again = true
        }
      }
      if (!await this.land(dest.path, out, mode, staged.file.mtime, undefined, landing.seen)) continue
      ledger[landing.localRel] = { remote: staged.file.sha256, local: outSha }
      delete state.tombstones[landing.localRel]
      written++
    }
    // What this host sent and the driver landed: synced at the driver's hash of its (translated) copy.
    for (const [localRel, sha] of g.pushed) {
      const landed = params.landed?.[localRel]
      if (landed) ledger[localRel] = { remote: landed, local: sha }
    }
    await this.saveState(state, g.from)
    // What landed here from one host is news to the others linked here (the box's other Macs): they sync soon, not at
    // their next 5-minute round. Coalesced per sender, as a settle is.
    if (written || g.deleted || g.conflicts || merged || g.journal) this.settleSoon(`${NUDGE_KEY}${g.from}`, () => this.deps.nudgePeers?.({ push: 'memory.nudge', from: this.deps.environmentId }, g.from))
    // A round that changed no file here has the count its exchange walked; any other walks again.
    const changed = written || g.deleted || g.conflicts || merged
    const files = changed ? (await this.manifest(home, timings)).entries.length : g.mine.size
    if (!changed) timings.files += files
    if (written || g.deleted || g.conflicts || merged) this.log(`from ${g.fromName}: ${written} written, ${g.deleted} deleted${merged ? `, ${merged} merged` : ''}${g.conflicts ? `, ${g.conflicts} conflict copies` : ''}`)
    return { files, written, deleted: g.deleted, conflicts: g.conflicts, merged, again: g.again }
  }

  close(): void {
    this.closed = true
    this.stop()
    void this.walker.close()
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
