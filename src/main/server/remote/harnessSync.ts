import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { legStatus, type SyncStatus } from '@shared/syncStatus'
import type { ClientRequest, ServerPush } from '@shared/contract'
import { KIND_RULES, type BoundKind, type HostKind } from '@shared/computerKind'
import { shortEnvId } from '@shared/hostNames'
import {
  HARNESS_CHUNK_BYTES,
  type HarnessClaudeJson,
  type HarnessCommitAnswer,
  type HarnessEntry,
  type HarnessFileParams,
  type HarnessManifestAnswer,
  type HarnessManifestParams,
  type HarnessPullAnswer,
  type HarnessPullRow,
  type HarnessSyncStatus
} from '@shared/contract-harness'
import historyMap from '../../../../scripts/box/history-map.json'
import { parseMapping, remapper, type HistoryMapping } from '../pathMap'
import { PersistedHashCache } from './hashCacheFile'
import { hostPressure, once, PRESSURE_MARK, realSpellingOf, slicer, type Probe } from './offLoop'
import {
  CLAUDE_JSON,
  HARNESS_CLAUDE_KEYS,
  HARNESS_SET,
  buildManifest,
  decodeText,
  isMachO,
  isSecretPath,
  missingHookExecutables,
  isRetired,
  markUnrunnableHooks,
  ruleFor,
  ruleRoot,
  setCounts,
  sha256,
  sha256Off,
  translatable,
  type SetRule
} from './harnessSet'
import type { Peers } from './peers'
import { mappableHome, pcSyncRefusal, syncKindHere, translationBetween, type PeerHomes } from './peerHomes'
import { MANAGED_SYNC_REFUSAL } from '../devices/managedFence'
import { noteWatchFailure } from '../watchGuard'
import type { SyncPolicyValue } from '@shared/syncPolicy'

/**
 * Harness config sync (docs/box.md "Harness config: newest file wins, through the box").
 * What the user configured for Claude Code, Codex and Muse (harnessSet.ts) is
 * kept in step across the giver and every one of his own computers, through
 * the box (decision 12 of plan t4GVIlDpPqu2, lane C3). The box keeps who wrote
 * each file and when; the newest file wins.
 *
 *  - a sender (the giver, an `own` computer), on link-up, on a debounced watch
 *    of the set, on the box's nudge and every 15 minutes: builds the manifest
 *    {relPath, size, sha256, mode, mtime}, each entry with the box's hash it was
 *    last in step with (`base`) and whether it is unchanged since (`same`), and
 *    the files it took or sent and has since deleted (`gone`); streams what the
 *    box asks for as `harness.file` chunks and commits. Then it pulls: the rows
 *    of the box's ledger changed since it last asked (`harness.pull`), each file
 *    fetched as the writer sent it (`harness.pull.file`) and translated from the
 *    writer's home onto its own. On the giver a file another computer wrote
 *    waits for his press (`harness.take`, Settings → Sync).
 *  - the box: a ledger row per file (the writer's hash, what landed here, who
 *    wrote it, from which home, its time, a deletion mark, a sequence number for
 *    pulls). A sender's file lands when it is new, when the sender wrote the
 *    last version, when it changed on top of the box's last version, or, when two
 *    computers changed it apart, when it is the newer; the older one is kept
 *    under `<userData>/harness-sync/conflicts/`. A file is deleted only by the
 *    computer that wrote it, or by one that deleted the box's last version. Each
 *    file is kept as sent under `harness-sync/store/<hash>`, so another computer
 *    takes the writer's bytes and a box edit is put back from it. After a change
 *    the box nudges every other computer that sends.
 *  - every relPath is checked on both ends: inside the set, not a secret,
 *    no `..`, not absolute, and its real parent inside the real rule root
 *    (no landing through a symlink that points out). A refusal is logged
 *    and the file never lands. A Mach-O file (isMachO) is left out of the
 *    manifest and refused again on landing: a macOS binary runs nowhere else.
 */

export const ENABLED_KEY = 'harness.sync.enabled'

/** Whether a computer of this kind sends and takes harness config: the giver or an old full key (no kind), or `own`. */
export const sendsHarness = (kind: BoundKind | null): boolean => kind === null || KIND_RULES[kind].harness

/**
 * Sending is on by default on the giver and his own computers, a PC among them (decided by kind, syncKindHere); the
 * box relays and sends nothing, and a given or managed computer, or a PC on an old full key, neither sends nor takes.
 */
export function harnessSyncDefault(headless: boolean, platform: NodeJS.Platform = process.platform, kind: BoundKind | null = null): boolean {
  return !headless && sendsHarness(syncKindHere(kind, platform))
}
export const STATUS_KEY = 'harness.sync.status'
export const PATH_MAP_KEY = 'harness.sync.pathMap'
export const PERIOD_MS = 15 * 60_000
const WATCH_DEBOUNCE_MS = 2_000
/** A nudge from the box waits this long, so a burst of its landings is one pull. */
const NUDGE_DEBOUNCE_MS = 3_000
/** A chunk is up to 2 MiB over a tunnel; the default 30 s is short for that. */
const CHUNK_TIMEOUT_MS = 120_000
const MANIFEST_TIMEOUT_MS = 120_000
const LEDGER_VERSION = 2
/** The most files one manifest takes: a set past it is refused whole, never checked on the host's loop. */
export const HARNESS_MAX_ENTRIES = 20_000
/** A receiver that will not take a sync now (one is under way, the disk or memory is under pressure) says this, and
 *  the sender tries again at its next round with no error shown. */
export const HARNESS_LATER = 'harness.manifest: later'
/** A key of ~/.claude.json as a row: `.claude.json#enabledPlugins`. */
const KEY_ROW = `${CLAUDE_JSON}#`
const keyRow = (key: string): string => `${KEY_ROW}${key}`
const keyOf = (relPath: string): string | null => (relPath.startsWith(KEY_ROW) ? relPath.slice(KEY_ROW.length) : null)
const valueHash = (value: unknown): string => sha256(JSON.stringify(value))

export const DEFAULT_PATH_MAP: HistoryMapping = parseMapping(JSON.stringify(historyMap))

/** One file (or key of ~/.claude.json) on the box: as its writer sent it, as it landed here, and who wrote it when. */
interface Row {
  /** The writer's hash of the file (of the key's value); for a deletion, the version deleted. */
  src: string
  /** The hash of what landed here (differs from src when translated); '' for a deletion. */
  landed: string
  size: number
  mtimeMs: number
  mode: number
  /** The translation it landed under ('' when copied byte for byte). */
  tx: string
  /** The size of the writer's bytes, as the box keeps them. */
  sent?: number
  from: string
  /** The writer's home and work root then ('' before this build: such a row is not offered to a pull). */
  home: string
  workRoot?: string
  /** The writer's time of the file; a deletion's is when the box heard it. */
  at: number
  /** The ledger's sequence when the row last changed: a pull asks for what is past its own. */
  seq: number
  deleted?: true
  /** A key's value as sent. */
  value?: unknown
}

interface Ledger {
  version: number
  /** A new ledger is a new epoch: a computer that kept another's reads it whole. */
  epoch: string
  seq: number
  files: Record<string, Row>
  claude: Record<string, Row>
}

/** A sender's record of one link: what it is in step with there, and what it holds for his press. */
interface LinkState {
  epoch: string | null
  since: number
  /** By relPath (and `.claude.json#<key>`): the box's hash it is in step with, and its own hash of that version. */
  files: Record<string, { src: string; landed: string }>
  /** On the giver: rows another computer wrote, waiting for Take. */
  held: Record<string, HarnessPullRow>
}

export type Verdict = 'need' | 'win' | 'same' | 'behind'

/**
 * What the box does with one entry of `from`'s manifest against its row: take it (`need`), take it as the newer
 * side of a clash and keep the box's copy as the loser (`win`), nothing (`same`), or nothing because the box holds a
 * newer version another computer wrote, which `from` takes on its pull (`behind`).
 */
export function judge(entry: { sha256: string; mtime: number; base?: string; same?: boolean }, row: Row | undefined, from: string): Verdict {
  if (!row) return 'need'
  if (row.deleted) {
    if (entry.same) return 'behind'
    if (row.from === from || entry.mtime > row.at) return 'need'
    return 'behind'
  }
  if (entry.sha256 === row.src) return 'same'
  if (entry.same) return entry.base === row.src ? 'same' : 'behind'
  if (row.from === from || entry.base === row.src) return 'need'
  return entry.mtime > row.at ? 'win' : 'behind'
}

interface Generation {
  id: string
  from: string
  home: string
  workRoot?: string
  entries: Map<string, HarnessEntry>
  need: Set<string>
  win: Set<string>
  /** In step, but the box's copy was edited here or landed under another map: put back from the store. */
  reland: string[]
  remove: string[]
  claude: { key: string; value: unknown; sha: string; win: boolean }[]
  claudeDrop: string[]
  claudeAt: number
  dir: string
  chunks: Map<string, { total: number; got: Set<number> }>
}

interface EnvRecord {
  files: number | null
  /** Files per set label in the last manifest the host committed. */
  sets: Record<string, number> | null
  syncedAt: number | null
  lastAttemptAt: number | null
  error: string | null
}

export interface HarnessSyncDeps {
  environmentId: string
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  peers: Pick<Peers, 'get' | 'all'>
  /** This computer's sync option for this kind (remote/syncPolicy.ts): off runs no round, whatever the switch says;
   *  follow takes what the box holds and sends nothing. */
  policy?: () => SyncPolicyValue
  /** <userData>: the ledgers, the store and staging live under harness-sync/. */
  dataDir: string
  /** Sending is on unless the setting says otherwise; a headless host defaults to off (it receives). Read at each ask
   *  when a function: a PC's default moves when the giver makes it his own (harnessSyncDefault by kind). */
  defaultEnabled: boolean | (() => boolean)
  /** This computer's kind as the giver gave it (devices/given.ts storedKind): a given or managed one never sends or takes. */
  kind?: () => BoundKind | null
  /** Whether files another computer wrote wait for his press on this link: this computer is the giver. */
  holds?: (environmentId: string) => boolean
  /** Each computer's home (peerHomes.ts): a manifest names its sender's. */
  homes?: Pick<PeerHomes, 'note' | 'of'>
  /** On the box, a linked computer's kind: a PC sends and takes only as `own` (pcSyncRefusal). */
  peerKind?: (environmentId: string) => HostKind | null
  /** This host's platform (tests); process.platform otherwise. */
  platform?: NodeJS.Platform
  /** Whether a path a hook names is there (tests, a PC's drive paths); existsSync otherwise. */
  exists?: (path: string) => boolean
  /** A computer's name for words (the hold's "Take 3 files from Mac mini"). */
  nameOf?: (environmentId: string) => string | null
  /** Push a frame down the link of every computer registered here that sends harness config, but `except`'s. */
  nudgePeers?: (frame: ServerPush, except: string) => void
  /** This computer is managed (devices/managedFence.ts): nothing of his is copied here. */
  fenced?: () => boolean
  home?: () => string
  /** Where the receiver's workspaces live (workRoot.ts): IdeaProjects/X and Desktop/Websites/X land under it. */
  workRoot?: () => string
  rules?: readonly SetRule[]
  log?: (line: string) => void
  now?: () => number
  /** The PATH the receiver checks hook executables against. */
  pathEnv?: () => string | undefined
  /** The host's disk and memory pressure, percent (tests); /proc/pressure otherwise. */
  pressure?: () => Promise<number | null>
}

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)

/** `yyyymmddThhmmss` of an instant, for a conflict folder's name. */
const stamp = (at: number): string => new Date(at).toISOString().replace(/[-:]/g, '').slice(0, 15)

const safeId = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_')

/** A loopback address in the sender's `env` (its own proxy or shim) reaches nothing on this host; the CLI's own default is right here. */
const LOOPBACK = /(^|[^\w.])(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])([^\w.]|$)/i

/** `settings.json` without the `env` entries that point at the sender's loopback; the text as it was when nothing is dropped. */
export function stripHostBoundEnv(text: string): { text: string; dropped: string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { text, dropped: [] }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { text, dropped: [] }
  const settings = parsed as Record<string, unknown>
  const env = settings.env
  if (!env || typeof env !== 'object' || Array.isArray(env)) return { text, dropped: [] }
  const kept: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
    if (typeof value === 'string' && LOOPBACK.test(value)) dropped.push(key)
    else kept[key] = value
  }
  if (!dropped.length) return { text, dropped }
  if (Object.keys(kept).length) settings.env = kept
  else delete settings.env
  return { text: JSON.stringify(settings, null, 2) + '\n', dropped }
}

/** `config.toml` without top-level `*base_url` lines that point at the sender's loopback (Aliax's shim); the per-thread URL the driver passes is right here. Lines only: a TOML parse is not needed for a key = "string" at the top level. */
export function stripHostBoundToml(text: string): { text: string; dropped: string[] } {
  const dropped: string[] = []
  const lines = text.split('\n')
  let inTable = false
  const kept = lines.filter((line) => {
    const t = line.trim()
    if (t.startsWith('[')) inTable = true
    if (inTable) return true
    const m = t.match(/^([A-Za-z0-9_]*base_url)\s*=\s*"([^"]*)"/)
    if (m && LOOPBACK.test(m[2])) {
      dropped.push(m[1])
      return false
    }
    return true
  })
  return dropped.length ? { text: kept.join('\n'), dropped } : { text, dropped }
}

/** How many landed files a manifest checks at once. */
const INTACT_BATCH = 32

export class HarnessSync {
  /** The sender's hashes by real path, kept on disk across restarts (hashCacheFile.ts). */
  private readonly cache: PersistedHashCache
  private readonly syncing = new Map<string, Promise<void>>()
  private readonly again = new Set<string>()
  /** Per host, the digest of the last manifest it committed: a watch event with nothing new sends nothing. */
  private readonly lastDigest = new Map<string, string>()
  /** Per host, Take was pressed: the round lands what was held. */
  private readonly taking = new Set<string>()
  private readonly nudgeTimers = new Map<string, NodeJS.Timeout>()
  private skipped = 0
  private watchers: FSWatcher[] = []
  private watchTimer: NodeJS.Timeout | null = null
  private periodTimer: NodeJS.Timeout | null = null
  private generation: Generation | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(private readonly deps: HarnessSyncDeps) {
    this.cache = new PersistedHashCache(join(deps.dataDir, 'harness-sync', 'hash-cache.json'))
  }

  private get rules(): readonly SetRule[] {
    return this.deps.rules ?? HARNESS_SET
  }

  private home(): string {
    return this.deps.home?.() ?? homedir()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[harness-sync] ${l}`)))(line)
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
    // A given or managed computer neither sends nor takes, whatever the setting says; a managed one by the box's word too.
    if (this.deps.fenced?.() || !sendsHarness(syncKindHere(this.deps.kind?.() ?? null, this.deps.platform ?? process.platform))) return false
    const raw = this.deps.store.getSetting(ENABLED_KEY)
    const fallback = this.deps.defaultEnabled
    return raw === null ? (typeof fallback === 'function' ? fallback() : fallback) : raw === 'true'
  }

  pathMap(): HistoryMapping {
    const raw = this.deps.store.getSetting(PATH_MAP_KEY)
    if (!raw) return DEFAULT_PATH_MAP
    try {
      return parseMapping(raw)
    } catch (err) {
      this.log(`${PATH_MAP_KEY} is not a mapping (${(err as Error).message}); using the shipped map`)
      return DEFAULT_PATH_MAP
    }
  }

  setSettings(patch: { enabled?: boolean; pathMap?: Partial<HistoryMapping> | null }): void {
    if (patch.pathMap !== undefined) {
      // parseMapping throws on anything but absolute → absolute: the caller hears why.
      this.deps.store.setSetting(PATH_MAP_KEY, patch.pathMap === null ? null : JSON.stringify(parseMapping(JSON.stringify(patch.pathMap))))
    }
    if (patch.enabled && this.deps.fenced?.()) throw new Error(MANAGED_SYNC_REFUSAL)
    if (patch.enabled !== undefined) {
      this.deps.store.setSetting(ENABLED_KEY, String(patch.enabled))
      if (patch.enabled) {
        this.start()
        void this.syncAll('manual')
      } else this.stopWatching()
    }
  }

  private records(): Record<string, EnvRecord> {
    try {
      return JSON.parse(this.deps.store.getSetting(STATUS_KEY) ?? '{}') as Record<string, EnvRecord>
    } catch {
      return {}
    }
  }

  private record(id: string, patch: Partial<EnvRecord>): void {
    const all = this.records()
    const blank: EnvRecord = { files: null, sets: null, syncedAt: null, lastAttemptAt: null, error: null }
    all[id] = Object.assign(blank, all[id], patch)
    this.deps.store.setSetting(STATUS_KEY, JSON.stringify(all))
  }

  /** What each link holds for his press, read once per status (the link files are small). */
  private heldOf: Record<string, { files: number; from: string[] }> = {}
  /** Each link's state as last read or written, so a round that changed nothing does not write it again. */
  private readonly linkJson = new Map<string, string>()

  /** Its sync record of each link it holds (shared/syncStatus.ts), from the status it keeps: rides this host's facts. */
  syncRecords(): SyncStatus[] {
    const records = this.records()
    return this.deps.peers.all().map((link) => {
      const r = records[link.id]
      return legStatus({
        host: this.deps.environmentId,
        kind: 'harness',
        on: this.allowed(),
        connected: link.connected,
        running: this.syncing.has(link.id),
        at: r?.syncedAt ?? null,
        tried: r?.lastAttemptAt ?? null,
        error: r?.error ?? null
      })
    })
  }

  status(): HarnessSyncStatus {
    const records = this.records()
    return {
      enabled: this.enabled(),
      pathMap: this.pathMap(),
      skipped: this.skipped,
      environments: this.deps.peers.all().map((link) => {
        const r = records[link.id]
        return {
          id: link.id,
          name: link.env.name,
          connected: link.connected,
          running: this.syncing.has(link.id),
          files: r?.files ?? null,
          sets: r?.sets ?? null,
          syncedAt: r?.syncedAt ?? null,
          lastAttemptAt: r?.lastAttemptAt ?? null,
          error: r?.error ?? null,
          held: this.heldOf[link.id] ?? { files: 0, from: [] }
        }
      })
    }
  }

  // ── the sender ─────────────────────────────────────────────────────────

  /** Watch the set and sync every 15 minutes while sending is on. */
  start(): void {
    // A receiver forgets the skill files it landed before the store took skills over (the files stay).
    this.serial(() => this.dropRetired()).catch(() => {})
    // What each link holds for his press, for the first status.
    for (const link of this.deps.peers.all()) void this.loadLink(link.id).then((s) => this.noteHeld(link.id, s)).catch(() => {})
    if (this.closed || !this.enabled()) return
    if (!this.periodTimer) {
      this.periodTimer = setInterval(() => {
        this.armWatchers()
        void this.syncAll('periodic')
      }, PERIOD_MS)
      this.periodTimer.unref()
    }
    this.armWatchers()
  }

  private stopWatching(): void {
    for (const w of this.watchers) w.close()
    this.watchers = []
    if (this.periodTimer) clearInterval(this.periodTimer)
    this.periodTimer = null
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = null
  }

  /** One watcher per rule root (recursive) and per file rule's dir, plus HOME for ~/.claude.json; a root that appears later is picked up on the next period. */
  private armWatchers(): void {
    for (const w of this.watchers) w.close()
    this.watchers = []
    const home = this.home()
    const targets = new Map<string, { recursive: boolean; names: Set<string> | null }>()
    for (const rule of this.rules) {
      if (rule.kind === 'tree') targets.set(join(home, rule.root), { recursive: true, names: null })
      else {
        const dir = join(home, dirname(rule.path))
        const t = targets.get(dir) ?? { recursive: false, names: new Set<string>() }
        t.names?.add(basename(rule.path))
        targets.set(dir, t)
      }
    }
    const homeTarget = targets.get(home) ?? { recursive: false, names: new Set<string>() }
    homeTarget.names?.add(CLAUDE_JSON)
    targets.set(home, homeTarget)
    for (const [dir, t] of targets) {
      if (!existsSync(dir)) continue
      try {
        const w = watch(dir, { recursive: t.recursive, persistent: false }, (_event, name) => {
          if (t.names && (!name || !t.names.has(String(name)))) return
          this.onWatch()
        })
        w.on('error', () => w.close())
        this.watchers.push(w)
      } catch (err) {
        noteWatchFailure(dir, 'the 15-minute sync covers it', err)
      }
    }
  }

  private onWatch(): void {
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null
      void this.syncAll('watch')
    }, WATCH_DEBOUNCE_MS)
    this.watchTimer.unref()
  }

  /** A push on a link this host holds: the box's nudge means another computer's file changed there. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'harness.nudge') return false
    const was = this.nudgeTimers.get(from)
    if (was) clearTimeout(was)
    const timer = setTimeout(() => {
      this.nudgeTimers.delete(from)
      void this.syncWith(from, 'nudge')
    }, NUDGE_DEBOUNCE_MS)
    timer.unref()
    this.nudgeTimers.set(from, timer)
    return true
  }

  async syncAll(why: Why = 'manual'): Promise<void> {
    await Promise.all(this.deps.peers.all().map((l) => this.syncWith(l.id, why)))
  }

  syncWith(environmentId: string, why: Why = 'manual'): Promise<void> {
    if (!this.allowed()) return Promise.resolve()
    const running = this.syncing.get(environmentId)
    if (running) {
      // A change while a sync runs may have missed its manifest: one more run after it.
      if (why === 'watch' || why === 'nudge') this.again.add(environmentId)
      return running
    }
    const run = this.runSync(environmentId, why).finally(() => {
      this.syncing.delete(environmentId)
      if (this.again.delete(environmentId)) void this.syncWith(environmentId, 'watch')
    })
    this.syncing.set(environmentId, run)
    return run
  }

  /** His press on the giver: the files held for one host (or every one) land now. */
  async take(environmentId?: string): Promise<void> {
    const ids = environmentId ? [environmentId] : this.deps.peers.all().map((l) => l.id)
    for (const id of ids) {
      await this.syncing.get(id)
      this.taking.add(id)
      try {
        await this.syncWith(id, 'take')
      } finally {
        this.taking.delete(id)
      }
    }
  }

  private linkPath(id: string): string {
    return join(this.syncDir, 'links', `${safeId(id)}.json`)
  }

  private async loadLink(id: string): Promise<LinkState> {
    try {
      const parsed = JSON.parse(await readFile(this.linkPath(id), 'utf8')) as Partial<LinkState>
      if (parsed && typeof parsed === 'object' && parsed.files) {
        const state: LinkState = { epoch: parsed.epoch ?? null, since: parsed.since ?? 0, files: parsed.files, held: parsed.held ?? {} }
        this.linkJson.set(id, JSON.stringify(state))
        return state
      }
    } catch {
      /* none yet */
    }
    this.linkJson.delete(id)
    return { epoch: null, since: 0, files: {}, held: {} }
  }

  private async saveLink(id: string, state: LinkState): Promise<void> {
    const json = JSON.stringify(state)
    // A round that changed nothing of the link writes nothing.
    if (this.linkJson.get(id) === json) return this.noteHeld(id, state)
    await mkdir(dirname(this.linkPath(id)), { recursive: true, mode: 0o700 })
    const tmp = `${this.linkPath(id)}.${randomBytes(4).toString('hex')}`
    await writeFile(tmp, json, { mode: 0o600 })
    await rename(tmp, this.linkPath(id))
    this.linkJson.set(id, json)
    this.noteHeld(id, state)
  }

  private noteHeld(id: string, state: LinkState): void {
    const rows = Object.values(state.held)
    this.heldOf[id] = { files: rows.length, from: [...new Set(rows.map((r) => r.fromName))].sort() }
  }

  private async walk(home: string): Promise<Awaited<ReturnType<typeof buildManifest>>> {
    await this.cache.load()
    const walk = this.cache.walking()
    const manifest = await buildManifest(home, { rules: this.rules, cache: walk.cache })
    walk.done()
    this.skipped = manifest.skipped.length
    return manifest
  }

  private claudeAt(home: string): Promise<number> {
    return stat(join(home, CLAUDE_JSON)).then((st) => Math.floor(st.mtimeMs), () => this.now())
  }

  private async runSync(environmentId: string, why: Why): Promise<void> {
    const link = this.deps.peers.get(environmentId)
    if (!link?.connected) return
    const home = this.home()
    let manifest = await this.walk(home)
    const digest = sha256(JSON.stringify([manifest.entries, manifest.claudeJson ?? null]))
    // A watch event that changed nothing in the set (a write the set filters out) sends nothing.
    if (why === 'watch' && this.lastDigest.get(environmentId) === digest) return
    const generation = randomUUID()
    this.record(environmentId, { lastAttemptAt: this.now() })
    try {
      const state = await this.loadLink(environmentId)
      // Following: the box's files land here as any taker's do, and nothing of this computer's goes up.
      if ((this.deps.policy?.() ?? 'edit') === 'follow') {
        const byPath = new Map(manifest.entries.map((e) => [e.relPath, e]))
        await this.pull(environmentId, link, state, byPath, manifest.claudeJson, await this.claudeAt(home), state.epoch === null)
        this.record(environmentId, { files: manifest.entries.length, sets: setCounts(manifest.entries, this.rules), syncedAt: this.now(), error: null })
        return
      }
      // A computer's first round takes what the box holds before it sends: a file of its own that differs loses and is
      // kept, so a new Mac's fresh defaults never replace his settings everywhere.
      if (state.epoch === null) {
        const byPath = new Map(manifest.entries.map((e) => [e.relPath, e]))
        if (await this.pull(environmentId, link, state, byPath, manifest.claudeJson, await this.claudeAt(home), true)) manifest = await this.walk(home)
      }
      const claudeAt = await this.claudeAt(home)
      // A link that came back, or the box's nudge, with the set as the last whole round on this link left it: the box
      // holds every file of it, so nothing is listed or committed again and only what another computer wrote since is
      // taken. A reconnect used to cost the box a whole manifest (2,000 files checked) and a commit for nothing, and a
      // box whose loop stalls drops its links, so each stall bought more of them. A file changed on the box itself is
      // put back by the next whole round (a change here, the 15 minutes, his press).
      if ((why === 'link-up' || why === 'nudge') && state.epoch !== null && this.lastDigest.get(environmentId) === digest) {
        const epoch = state.epoch
        const byPath = new Map(manifest.entries.map((e) => [e.relPath, e]))
        const pulled = await this.pull(environmentId, link, state, byPath, manifest.claudeJson, claudeAt, false)
        // Another ledger answered (the box's was made again): it holds nothing of this computer's, and the round goes on whole.
        if (state.epoch === epoch) {
          this.lastDigest.set(environmentId, pulled ? '' : digest)
          this.record(environmentId, { syncedAt: this.now(), error: null })
          return
        }
        if (pulled) manifest = await this.walk(home)
      }
      // Each entry with the box's version it was last in step with, and whether it is unchanged since.
      const entries = manifest.entries.map((e): HarnessEntry => {
        const led = state.files[e.relPath]
        return led ? { ...e, base: led.src, ...(led.landed === e.sha256 ? { same: true } : {}) } : e
      })
      const claudeMeta: Record<string, { base?: string; same?: boolean }> = {}
      for (const key of HARNESS_CLAUDE_KEYS) {
        const led = state.files[keyRow(key)]
        const value = manifest.claudeJson?.[key]
        if (led && value !== undefined) claudeMeta[key] = { base: led.src, ...(valueHash(value) === led.landed ? { same: true } : {}) }
      }
      // What it was in step with and has since deleted: not listed, not left out for size or form, and a key gone from a file it read.
      const listed = new Set(manifest.entries.map((e) => e.relPath))
      const left = new Set(manifest.skipped.map((s) => s.relPath))
      const gone = Object.entries(state.files)
        .filter(([relPath]) => {
          const key = keyOf(relPath)
          if (key) return manifest.claudeJson !== undefined && manifest.claudeJson[key as keyof HarnessClaudeJson] === undefined
          return !listed.has(relPath) && !left.has(relPath)
        })
        .map(([relPath, led]) => ({ relPath, base: led.src }))
      const answer = await link.request<HarnessManifestAnswer>(
        'harness.manifest',
        {
          from: this.deps.environmentId,
          home,
          ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}),
          generation,
          entries,
          ...(manifest.claudeJson ? { claudeJson: manifest.claudeJson, claudeMeta, claudeAt } : {}),
          ...(gone.length ? { gone } : {})
        },
        { timeoutMs: MANIFEST_TIMEOUT_MS }
      )
      const byPath = new Map(manifest.entries.map((e) => [e.relPath, e]))
      for (const relPath of answer.need) {
        const entry = byPath.get(relPath)
        if (!entry) throw new Error(`${link.env.name} asked for ${relPath}, which is not in the manifest`)
        const data = await readFile(join(home, relPath))
        // Changed since the manifest: the watch sends a fresh one shortly.
        if (sha256(data) !== entry.sha256) throw new Error(`${relPath} changed during the sync`)
        const chunks = Math.max(1, Math.ceil(data.length / HARNESS_CHUNK_BYTES))
        for (let i = 0; i < chunks; i++) {
          const dataBase64 = data.subarray(i * HARNESS_CHUNK_BYTES, (i + 1) * HARNESS_CHUNK_BYTES).toString('base64')
          await link.request('harness.file', { generation, relPath, chunkIndex: i, chunks, dataBase64 }, { timeoutMs: CHUNK_TIMEOUT_MS })
        }
      }
      const done = await link.request<HarnessCommitAnswer>('harness.commit', { generation }, { timeoutMs: MANIFEST_TIMEOUT_MS })
      // In step now with what the box took or already had; a file it holds newer waits for the pull.
      const behind = new Set(answer.behind ?? [])
      for (const e of entries) if (!behind.has(e.relPath) && !e.same) state.files[e.relPath] = { src: e.sha256, landed: e.sha256 }
      for (const key of HARNESS_CLAUDE_KEYS) {
        const value = manifest.claudeJson?.[key]
        if (value === undefined || behind.has(keyRow(key)) || claudeMeta[key]?.same) continue
        state.files[keyRow(key)] = { src: valueHash(value), landed: valueHash(value) }
      }
      for (const relPath of answer.remove) delete state.files[relPath]
      await this.saveLink(environmentId, state)
      if (done.written || done.deleted || done.claudeJson || answer.refused)
        this.log(`${link.env.name}: ${done.files} files, ${done.written} written, ${done.deleted} deleted${done.claudeJson ? ', ~/.claude.json keys merged' : ''}${answer.refused ? `, ${answer.refused} refused there` : ''} (${why})`)
      const pulled = await this.pull(environmentId, link, state, byPath, manifest.claudeJson, claudeAt, false)
      this.lastDigest.set(environmentId, pulled ? '' : digest)
      this.record(environmentId, { files: done.files, sets: setCounts(manifest.entries, this.rules), syncedAt: this.now(), error: null })
    } catch (err) {
      const message = (err as Error).message
      this.lastDigest.delete(environmentId)
      // A receiver that cannot take it now: the next round goes as usual, and nothing failed.
      if (message.includes(HARNESS_LATER)) {
        this.log(`${link.env.name}: later (${message.slice(message.indexOf(HARNESS_LATER) + HARNESS_LATER.length + 2)})`)
        return
      }
      this.record(environmentId, { error: message })
      this.log(`${link.env.name}: sync failed (${message})`)
    }
  }

  // ── the taker: what another computer wrote, from the box ──────────────

  /** The rows changed on the box since the last pull, each taken, held or left; the number that changed a file here. */
  private async pull(
    environmentId: string,
    link: NonNullable<ReturnType<Peers['get']>>,
    state: LinkState,
    local: Map<string, HarnessEntry>,
    claudeJson: HarnessClaudeJson | undefined,
    claudeAt: number,
    joining: boolean
  ): Promise<number> {
    const answer = await link.request<HarnessPullAnswer>(
      'harness.pull',
      { from: this.deps.environmentId, ...(state.epoch ? { epoch: state.epoch } : {}), since: state.since },
      { timeoutMs: MANIFEST_TIMEOUT_MS }
    )
    const taking = this.taking.has(environmentId)
    const holds = !taking && (this.deps.holds?.(environmentId) ?? false)
    if (answer.epoch !== state.epoch) {
      // Another ledger: everything is read again, and nothing held from the old one stays.
      state.held = {}
      state.epoch = answer.epoch
    }
    const rows = new Map<string, HarnessPullRow>()
    if (taking) for (const [relPath, row] of Object.entries(state.held)) rows.set(relPath, row)
    for (const row of answer.rows) rows.set(row.relPath, row)
    let changed = 0
    for (const row of rows.values()) {
      const key = keyOf(row.relPath)
      if (key && !(HARNESS_CLAUDE_KEYS as readonly string[]).includes(key)) continue
      const mine = key
        ? claudeJson?.[key as keyof HarnessClaudeJson] !== undefined
          ? { sha256: valueHash(claudeJson[key as keyof HarnessClaudeJson]), mtime: claudeAt }
          : undefined
        : local.get(row.relPath)
      const led = state.files[row.relPath]
      const edited = !!mine && mine.sha256 !== row.src && (!led || led.landed !== mine.sha256)
      // A change of its own newer than the box's: its next push takes it there (never at the first round).
      if (edited && !joining && mine!.mtime > row.at) {
        delete state.held[row.relPath]
        continue
      }
      if (row.deleted) {
        if (!mine) {
          delete state.files[row.relPath]
          delete state.held[row.relPath]
          continue
        }
      } else if (mine && (mine.sha256 === row.src || (led?.src === row.src && led.landed === mine.sha256))) {
        state.files[row.relPath] = { src: row.src, landed: mine.sha256 }
        delete state.held[row.relPath]
        continue
      }
      if (holds && row.from !== this.deps.environmentId) {
        state.held[row.relPath] = row
        continue
      }
      try {
        const landed = await this.takeRow(link, row, edited)
        if (landed === null) delete state.files[row.relPath]
        else if (landed !== undefined) state.files[row.relPath] = { src: row.src, landed }
        delete state.held[row.relPath]
        changed++
      } catch (err) {
        this.log(`${link.env.name}: could not take ${JSON.stringify(row.relPath)} (${(err as Error).message})`)
      }
    }
    state.since = answer.seq
    await this.saveLink(environmentId, state)
    if (changed) this.log(`${link.env.name}: took ${changed} change${changed === 1 ? '' : 's'} another computer made`)
    return changed
  }

  /** One row landed here: its hash as it lands, null for a deletion, undefined when it was refused. `keepMine`: this computer's version loses and is kept. */
  private async takeRow(link: NonNullable<ReturnType<Peers['get']>>, row: HarnessPullRow, keepMine: boolean): Promise<string | null | undefined> {
    const remap = remapper(this.translationFor(row.home, row.workRoot))
    const key = keyOf(row.relPath)
    if (key) {
      if (keepMine) await this.keepLoser(row.relPath, this.deps.environmentId, async () => {
        const current = await readFile(join(this.home(), CLAUDE_JSON), 'utf8').catch(() => '{}')
        return Buffer.from(JSON.stringify((JSON.parse(current) as Record<string, unknown>)[key] ?? null, null, 2))
      })
      const value = row.deleted ? undefined : JSON.parse(remap.text(JSON.stringify(row.value)))
      await this.writeClaudeKeys(row.deleted ? {} : { [key]: value }, row.deleted ? [key] : [])
      return row.deleted ? null : valueHash(value)
    }
    const dest = await this.destination(row.relPath)
    if ('refused' in dest) {
      this.log(`refused ${JSON.stringify(row.relPath)} from ${row.fromName}: ${dest.refused}`)
      return undefined
    }
    if (keepMine) await this.keepLoser(row.relPath, this.deps.environmentId, () => readFile(dest.path))
    if (row.deleted) {
      await this.unlinkLanded(dest)
      return null
    }
    const parts: Buffer[] = []
    for (let i = 0, chunks = 1; i < chunks; i++) {
      const part = await link.request<{ chunks: number; dataBase64: string }>('harness.pull.file', { src: row.src, chunkIndex: i }, { timeoutMs: CHUNK_TIMEOUT_MS })
      chunks = part.chunks
      parts.push(Buffer.from(part.dataBase64, 'base64'))
    }
    const data = Buffer.concat(parts)
    if (data.length !== row.size || sha256(data) !== row.src) throw new Error('the bytes do not match their hash')
    if (isMachO(data)) {
      this.log(`refused ${JSON.stringify(row.relPath)} from ${row.fromName}: a macOS binary`)
      return undefined
    }
    const out = this.translated(row.relPath, data, remap).out
    await this.writeFileAt(dest.path, out, row.mode & 0o777, row.at)
    if (row.relPath === '.claude/settings.json') this.reportHooks(out.toString('utf8'))
    return sha256(out)
  }

  // ── the box ───────────────────────────────────────────────────────────

  private get syncDir(): string {
    return join(this.deps.dataDir, 'harness-sync')
  }

  private async loadLedger(): Promise<Ledger> {
    try {
      const parsed = JSON.parse(await readFile(join(this.syncDir, 'ledger.json'), 'utf8')) as Record<string, unknown>
      if (parsed.version === LEDGER_VERSION && parsed.files) return parsed as unknown as Ledger
      // The one-sender ledger before C3: every row its one sender's, no home known, nothing kept as sent yet.
      if (parsed.version === 1 && parsed.files) {
        const from = typeof parsed.from === 'string' ? parsed.from : ''
        const files: Record<string, Row> = {}
        for (const [relPath, r] of Object.entries(parsed.files as Record<string, Omit<Row, 'from' | 'home' | 'at' | 'seq'>>))
          files[relPath] = { ...r, from, home: '', at: r.mtimeMs, seq: 0 }
        const claude: Record<string, Row> = {}
        for (const key of (parsed.claudeKeys as string[] | undefined) ?? [])
          claude[key] = { src: '', landed: '', size: 0, mtimeMs: 0, mode: 0, tx: '', from, home: '', at: 0, seq: 0 }
        return { version: LEDGER_VERSION, epoch: randomUUID(), seq: 0, files, claude }
      }
    } catch {
      /* none yet */
    }
    return { version: LEDGER_VERSION, epoch: randomUUID(), seq: 0, files: {}, claude: {} }
  }

  private async saveLedger(ledger: Ledger): Promise<void> {
    await mkdir(this.syncDir, { recursive: true, mode: 0o700 })
    const path = join(this.syncDir, 'ledger.json')
    const tmp = `${path}.${randomBytes(4).toString('hex')}`
    await writeFile(tmp, JSON.stringify(ledger), { mode: 0o600 })
    await rename(tmp, path)
  }

  private storePath(src: string): string {
    return join(this.syncDir, 'store', src)
  }

  /** A file as its writer sent it, by its hash; null when the box keeps none. */
  private async stored(src: string): Promise<Buffer | null> {
    if (!/^[0-9a-f]{64}$/.test(src)) return null
    return readFile(this.storePath(src)).catch(() => null)
  }

  private async keep(src: string, data: Buffer): Promise<void> {
    await mkdir(join(this.syncDir, 'store'), { recursive: true, mode: 0o700 })
    if (await stat(this.storePath(src)).catch(() => null)) return
    const tmp = `${this.storePath(src)}.${randomBytes(4).toString('hex')}`
    await writeFile(tmp, data, { mode: 0o600 })
    await rename(tmp, this.storePath(src))
  }

  /** The store keeps what a live row names, nothing more. */
  private async pruneStore(ledger: Ledger): Promise<void> {
    const live = new Set(Object.values(ledger.files).filter((r) => !r.deleted).map((r) => r.src))
    const names = await readdir(join(this.syncDir, 'store')).catch(() => [] as string[])
    for (const name of names) if (!live.has(name)) await rm(join(this.syncDir, 'store', name), { force: true })
  }

  /** The loser of a clash, kept: `conflicts/<time>-<computer>/<relPath>` (a key of ~/.claude.json as `.claude.json#<key>.json`). */
  private async keepLoser(relPath: string, writer: string, bytes: () => Promise<Buffer | null>): Promise<void> {
    try {
      const data = await bytes()
      if (!data) return
      const path = join(this.syncDir, 'conflicts', `${stamp(this.now())}-${shortEnvId(writer || 'unknown')}`, keyOf(relPath) ? `${relPath}.json` : relPath)
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, data, { mode: 0o600 })
      this.log(`kept the older ${JSON.stringify(relPath)} (${shortEnvId(writer || 'unknown')}'s) under harness-sync/conflicts`)
    } catch (err) {
      this.log(`could not keep the older ${JSON.stringify(relPath)} (${(err as Error).message})`)
    }
  }

  /** The map a writer's files land under here (peerHomes.ts): its home and work root onto this host's. */
  translationFor(senderHome: string, senderWorkRoot?: string, pathMap: HistoryMapping = this.pathMap()): HistoryMapping {
    return translationBetween(
      pathMap,
      { home: senderHome, ...(senderWorkRoot ? { workRoot: senderWorkRoot } : {}) },
      { home: this.home(), ...(this.deps.workRoot ? { workRoot: this.deps.workRoot() } : {}) }
    )
  }

  /**
   * Each writer's map, its hash and its remapper, worked out once a round: the path map is a setting read, and a
   * manifest of thousands of landed files asks for a writer's hash at each one.
   */
  private translations(): { tx(home: string, workRoot?: string): string; remap(home: string, workRoot?: string): ReturnType<typeof remapper> } {
    const pathMap = this.pathMap()
    const byWriter = new Map<string, { mapping: HistoryMapping; tx: string; remap?: ReturnType<typeof remapper> }>()
    const of = (home: string, workRoot?: string) => {
      const key = `${home}\0${workRoot ?? ''}`
      let got = byWriter.get(key)
      if (!got) {
        const mapping = this.translationFor(home, workRoot, pathMap)
        got = { mapping, tx: sha256(JSON.stringify(mapping)) }
        byWriter.set(key, got)
      }
      return got
    }
    return {
      tx: (home, workRoot) => of(home, workRoot).tx,
      remap: (home, workRoot) => {
        const got = of(home, workRoot)
        return (got.remap ??= remapper(got.mapping))
      }
    }
  }

  /** A file's bytes as they land here: paths translated in a text file, a loopback the writer named dropped. */
  private translated(relPath: string, data: Buffer, remap: { text: (t: string) => string }, tx = 'x'): { out: Buffer; tx: string } {
    let out = data
    let usedTx = ''
    if (translatable(relPath, data.length)) {
      const text = decodeText(data)
      if (text !== null) {
        out = Buffer.from(remap.text(text), 'utf8')
        usedTx = tx
      }
    }
    if (relPath === '.claude/settings.json') {
      const stripped = stripHostBoundEnv(out.toString('utf8'))
      if (stripped.dropped.length) {
        out = Buffer.from(stripped.text, 'utf8')
        this.log(`settings.json: dropped env ${stripped.dropped.join(', ')} (a loopback address on the sender means nothing here)`)
      }
      // On a PC a hook naming a path it lacks is kept, marked and never run; elsewhere a PC's marks come off.
      const pc = (this.deps.platform ?? process.platform) === 'win32'
      const kept = this.rules.flatMap((r) => (r.kind === 'tree' ? [r.root] : []))
      const hooks = markUnrunnableHooks(out.toString('utf8'), { pc, home: this.home(), kept, ...(this.deps.exists ? { exists: this.deps.exists } : {}) })
      if (hooks.text !== out.toString('utf8')) out = Buffer.from(hooks.text, 'utf8')
      if (hooks.skipped.length) this.log(`settings.json: ${hooks.skipped.length} hook${hooks.skipped.length === 1 ? '' : 's'} skipped, naming a path this PC lacks: ${hooks.skipped.join(' | ')}`)
    }
    if (relPath === '.codex/config.toml') {
      const stripped = stripHostBoundToml(out.toString('utf8'))
      if (stripped.dropped.length) {
        out = Buffer.from(stripped.text, 'utf8')
        this.log(`config.toml: dropped ${stripped.dropped.join(', ')} (a loopback address on the sender means nothing here)`)
      }
    }
    return { out, tx: usedTx }
  }

  /** Swapped into place with a rename, its mode and time set first. */
  private async writeFileAt(path: string, data: Buffer, mode: number, mtime: number): Promise<void> {
    const tmp = join(dirname(path), `.${basename(path)}.tc-sync-${randomBytes(4).toString('hex')}`)
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o755 })
      await writeFile(tmp, data, { mode })
      await chmod(tmp, mode)
      const at = new Date(mtime)
      await utimes(tmp, at, at)
      await rename(tmp, path)
    } catch (err) {
      await rm(tmp, { force: true })
      throw err
    }
  }

  /** A landed file removed, and the dirs it leaves empty up to its root. */
  private async unlinkLanded(dest: { path: string; root: string }): Promise<boolean> {
    try {
      const st = await lstat(dest.path)
      if (!st.isFile() && !st.isSymbolicLink()) return false
      await unlink(dest.path)
      for (let dir = dirname(dest.path); within(dir, dest.root) && dir !== dest.root; dir = dirname(dir)) {
        if ((await readdir(dir)).length > 0) break
        await rmdir(dir)
      }
      return true
    } catch {
      return false
    }
  }

  /** The destination of a relPath, or why it may not land: outside the set, a secret, or a real parent outside the real rule root. */
  /** `memo`: one pass's answers about the directories, shared by every file of the pass. */
  private async destination(relPath: string, memo?: Probe): Promise<{ path: string; root: string } | { refused: string }> {
    const rule = ruleFor(relPath, this.rules)
    if (!rule) return { refused: isSecretPath(relPath) ? 'a secret' : 'outside the set' }
    const home = this.home()
    const root = join(home, ruleRoot(rule))
    const path = join(home, relPath)
    const real = (dir: string): Promise<string> => once(memo, dir, () => realSpellingOf(dir))
    if (!within(await real(dirname(path)), await real(root))) return { refused: 'a symlink out of the set' }
    return { path, root }
  }

  private serial<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** A manifest under way here: one at a time, and a second is asked to come back later. */
  private receiving = false
  /** A ledger entry took a touched file's new time during this manifest. */
  private restamped = false

  async handleManifest(params: HarnessManifestParams): Promise<HarnessManifestAnswer> {
    if (params.entries.length > HARNESS_MAX_ENTRIES) throw new Error(`harness.manifest: ${params.entries.length} files is over the ${HARNESS_MAX_ENTRIES} one sync takes`)
    if (this.receiving) throw new Error(`${HARNESS_LATER}: another sync is under way`)
    this.receiving = true
    try {
      const pressure = await (this.deps.pressure ?? hostPressure)()
      if (pressure !== null && pressure >= PRESSURE_MARK) throw new Error(`${HARNESS_LATER}: the disk or memory is under pressure (${pressure}%)`)
      return await this.serial(() => this.manifest(params))
    } finally {
      this.receiving = false
    }
  }

  /** On the box: the files and ~/.claude.json keys a computer wrote last that are still here, for Remove's list (devices/farewell.ts). */
  async wroteBy(envId: string): Promise<string[]> {
    const ledger = await this.serial(() => this.loadLedger())
    const live = (rows: Record<string, Row>): string[] => Object.entries(rows).flatMap(([k, r]) => (r.from === envId && !r.deleted ? [k] : []))
    return [...live(ledger.files).map((k) => `harness file ${k}`), ...live(ledger.claude).map((k) => `~/.claude.json ${k}`)]
  }

  /**
   * Drop every ledger entry under a retired skill root. The file itself
   * stays where it is: nothing deletes a skill folder, and with no entry a
   * later manifest can never list it for removal.
   */
  private async dropRetired(): Promise<Ledger> {
    const ledger = await this.loadLedger()
    const gone = Object.keys(ledger.files).filter(isRetired)
    if (gone.length === 0) return ledger
    for (const relPath of gone) delete ledger.files[relPath]
    await this.saveLedger(ledger)
    this.log(`forgot ${gone.length} landed files under the retired skill roots; they stay on disk (skills come from the store)`)
    return ledger
  }

  private async manifest(params: HarnessManifestParams): Promise<HarnessManifestAnswer> {
    if (!mappableHome(params.home)) throw new Error('harness.manifest: home must be absolute')
    this.refusePc(params.from, params.home)
    await this.discardGeneration()
    this.deps.homes?.note(params.from, params.home, params.workRoot)
    const ledger = await this.dropRetired()
    const memo: Probe = new Map()
    const tx = this.translations()
    const slice = slicer()
    const entries = new Map<string, HarnessEntry>()
    let refused = 0
    let retired = 0
    for (const entry of params.entries) {
      await slice()
      // An older sender still lists its skill folders: neither needed nor refused, said once below.
      if (isRetired(entry.relPath)) {
        retired++
        continue
      }
      const dest = await this.destination(entry.relPath, memo)
      if ('refused' in dest) {
        refused++
        this.log(`refused ${JSON.stringify(entry.relPath)} from ${params.from}: ${dest.refused}`)
        continue
      }
      entries.set(entry.relPath, entry)
    }
    const need: string[] = []
    const win = new Set<string>()
    const behind: string[] = []
    const reland: string[] = []
    // What the box keeps as sent, read once: a row whose bytes it lost is taken again from a writer that has them.
    const kept = new Set(await readdir(join(this.syncDir, 'store')).catch(() => [] as string[]))
    // Each landed file's lstat in batches: one at a time, 3,000 of them held a manifest over a second on the box.
    const listed = [...entries]
    for (let i = 0; i < listed.length; i += INTACT_BATCH) {
      await slice()
      const batch = listed.slice(i, i + INTACT_BATCH)
      const verdicts = await Promise.all(batch.map(async ([relPath, entry]): Promise<Verdict | 'reland'> => {
        const had = ledger.files[relPath]
        const verdict = judge(entry, had, params.from)
        if (verdict !== 'same' || !had) return verdict
        // Its writer sent the same bytes with a new mode, or the box keeps no copy as sent yet (a ledger from before C3): taken again.
        if (entry.sha256 === had.src && (had.from === params.from || !had.home) && (had.mode !== (entry.mode & 0o777) || !had.home || !kept.has(had.src))) return 'need'
        const wantTx = translatable(relPath, had.size) && had.home ? tx.tx(had.home, had.workRoot) : ''
        return (wantTx && had.tx !== wantTx) || !(await this.intact(relPath, had)) ? 'reland' : 'same'
      }))
      batch.forEach(([relPath], k) => {
        const v = verdicts[k]
        if (v === 'need' || v === 'win') need.push(relPath)
        if (v === 'win') win.add(relPath)
        if (v === 'behind') behind.push(relPath)
        if (v === 'reland') reland.push(relPath)
      })
    }
    if (this.restamped) {
      this.restamped = false
      await this.saveLedger(ledger)
    }
    if (retired) this.log(`${retired} files under retired skill roots ignored (skills come from the store)`)
    // Deleted: a file this sender wrote last and lists no more, or the box's last version it says it deleted.
    const goneBase = new Map((params.gone ?? []).map((g) => [g.relPath, g.base]))
    const remove = Object.entries(ledger.files)
      .filter(([relPath, row]) => !row.deleted && !entries.has(relPath) && (row.from === params.from || goneBase.get(relPath) === row.src))
      .map(([relPath]) => relPath)
    // The two keys of ~/.claude.json, each its own row.
    const claude: Generation['claude'] = []
    const claudeDrop: string[] = []
    const claudeAt = params.claudeAt ?? this.now()
    for (const key of HARNESS_CLAUDE_KEYS) {
      const had = ledger.claude[key]
      const value = params.claudeJson?.[key]
      if (value !== undefined) {
        const sha = valueHash(value)
        const verdict = judge({ sha256: sha, mtime: claudeAt, ...params.claudeMeta?.[key] }, had, params.from)
        if (verdict === 'need' || verdict === 'win') claude.push({ key, value, sha, win: verdict === 'win' })
        if (verdict === 'behind') behind.push(keyRow(key))
      } else if (had && !had.deleted && params.claudeJson && (had.from === params.from || goneBase.get(keyRow(key)) === had.src)) {
        claudeDrop.push(key)
        remove.push(keyRow(key))
      }
    }
    const dir = join(this.syncDir, 'staging', params.generation.replace(/[^A-Za-z0-9-]/g, '_'))
    this.generation = {
      id: params.generation,
      from: params.from,
      home: params.home,
      ...(params.workRoot ? { workRoot: params.workRoot } : {}),
      entries,
      need: new Set(need),
      win,
      reland,
      remove: remove.filter((r) => !keyOf(r)),
      claude,
      claudeDrop,
      claudeAt,
      dir,
      chunks: new Map()
    }
    return { need, remove, refused, behind }
  }

  /** Whether the file the ledger says landed is still on disk as it landed (size and mtime, else its hash). */
  private async intact(relPath: string, had: Row): Promise<boolean> {
    let st
    try {
      st = await lstat(join(this.home(), relPath))
    } catch {
      return false
    }
    if (!st.isFile()) return false
    if (st.size === had.size && Math.floor(st.mtimeMs) === Math.floor(had.mtimeMs)) return true
    try {
      if ((await sha256Off(await readFile(join(this.home(), relPath)))) !== had.landed) return false
      // Touched, not changed: the entry takes the file's new time, so the next manifest reads it no more.
      had.size = st.size
      had.mtimeMs = st.mtimeMs
      this.restamped = true
      return true
    } catch {
      return false
    }
  }

  private async discardGeneration(): Promise<void> {
    this.generation = null
    await rm(join(this.syncDir, 'staging'), { recursive: true, force: true })
  }

  async handleFile(params: HarnessFileParams): Promise<{ received: number }> {
    const g = this.generation
    if (!g || g.id !== params.generation) throw new Error('harness.file: not the current generation')
    if (!g.need.has(params.relPath)) throw new Error('harness.file: not a file this generation needs')
    if (params.chunkIndex >= params.chunks) throw new Error('harness.file: chunk index out of range')
    const state = g.chunks.get(params.relPath) ?? { total: params.chunks, got: new Set<number>() }
    if (state.total !== params.chunks) throw new Error('harness.file: chunk count changed')
    const data = Buffer.from(params.dataBase64, 'base64')
    const fileDir = join(g.dir, sha256(params.relPath))
    await mkdir(fileDir, { recursive: true, mode: 0o700 })
    await writeFile(join(fileDir, String(params.chunkIndex)), data, { mode: 0o600 })
    state.got.add(params.chunkIndex)
    g.chunks.set(params.relPath, state)
    return { received: state.got.size }
  }

  handleCommit(params: { generation: string }): Promise<HarnessCommitAnswer> {
    return this.serial(() => this.commit(params.generation))
  }

  private async commit(generation: string): Promise<HarnessCommitAnswer> {
    const g = this.generation
    if (!g || g.id !== generation) throw new Error('harness.commit: not the current generation')
    const slice = slicer()
    const memo: Probe = new Map()
    try {
      // Every file whole and matching its hash before anything is swapped in.
      const ready = new Map<string, Buffer>()
      for (const relPath of g.need) {
        await slice()
        const state = g.chunks.get(relPath)
        if (!state || state.got.size !== state.total) throw new Error(`harness.commit: ${relPath} is incomplete`)
        const fileDir = join(g.dir, sha256(relPath))
        const data = Buffer.concat(await Promise.all(Array.from({ length: state.total }, (_, i) => readFile(join(fileDir, String(i))))))
        const entry = g.entries.get(relPath)!
        if (data.length !== entry.size || sha256(data) !== entry.sha256) throw new Error(`harness.commit: ${relPath} does not match its hash`)
        ready.set(relPath, data)
      }
      const ledger = await this.loadLedger()
      const writers = this.translations()
      const tx = writers.tx(g.home, g.workRoot)
      const remap = writers.remap(g.home, g.workRoot)
      let written = 0
      const failed: string[] = []
      const land = async (relPath: string, data: Buffer, row: Omit<Row, 'landed' | 'size' | 'mtimeMs' | 'tx'>, map: { text: (t: string) => string }, mapTx: string): Promise<boolean> => {
        const dest = await this.destination(relPath, memo)
        if ('refused' in dest) {
          this.log(`refused ${JSON.stringify(relPath)} from ${row.from}: ${dest.refused}`)
          return false
        }
        if (isMachO(data)) {
          this.log(`refused ${JSON.stringify(relPath)} from ${row.from}: a macOS binary`)
          return false
        }
        const { out, tx: usedTx } = this.translated(relPath, data, map, mapTx)
        try {
          await this.writeFileAt(dest.path, out, row.mode, row.at)
        } catch (err) {
          // One file in the way (a dir where the sender has a file) does not hold the rest back.
          failed.push(relPath)
          this.log(`could not land ${JSON.stringify(relPath)} (${(err as Error).message})`)
          return false
        }
        const st = await stat(dest.path)
        ledger.files[relPath] = { ...row, landed: sha256(out), size: st.size, mtimeMs: st.mtimeMs, tx: usedTx }
        if (relPath === '.claude/settings.json') this.reportHooks(out.toString('utf8'))
        return true
      }
      for (const [relPath, data] of ready) {
        await slice()
        const entry = g.entries.get(relPath)!
        const was = ledger.files[relPath]
        // Two computers changed it apart and this one's is newer: the box's version is kept as the loser.
        if (g.win.has(relPath) && was) await this.keepLoser(relPath, was.from, async () => (await this.stored(was.src)) ?? (await readFile(join(this.home(), relPath)).catch(() => null)))
        await this.keep(entry.sha256, data)
        const row = { src: entry.sha256, sent: data.length, mode: entry.mode & 0o777, from: g.from, home: g.home, ...(g.workRoot ? { workRoot: g.workRoot } : {}), at: entry.mtime, seq: ledger.seq + 1 }
        if (await land(relPath, data, row, remap, tx)) {
          ledger.seq++
          written++
        }
      }
      // In step, but edited here or landed under another map: put back from the writer's bytes, its row unchanged.
      for (const relPath of g.reland) {
        await slice()
        const row = ledger.files[relPath]
        const data = row && (await this.stored(row.src))
        if (!row || !data) continue
        const { landed: _l, size: _s, mtimeMs: _m, tx: _t, ...keep } = row
        if (await land(relPath, data, keep, writers.remap(row.home, row.workRoot), writers.tx(row.home, row.workRoot))) written++
      }
      let deleted = 0
      for (const relPath of g.remove) {
        await slice()
        const row = ledger.files[relPath]
        if (!row) continue
        ledger.files[relPath] = { ...row, landed: '', size: 0, mtimeMs: 0, tx: '', from: g.from, at: this.now(), seq: ++ledger.seq, deleted: true }
        const dest = await this.destination(relPath)
        if (!('refused' in dest) && (await this.unlinkLanded(dest))) deleted++
      }
      // The keys of ~/.claude.json, each newest wins.
      const sets: Record<string, unknown> = {}
      for (const c of g.claude) {
        const was = ledger.claude[c.key]
        if (c.win && was && !was.deleted) await this.keepLoser(keyRow(c.key), was.from, async () => Buffer.from(JSON.stringify(was.value ?? null, null, 2)))
        sets[c.key] = JSON.parse(remap.text(JSON.stringify(c.value)))
        ledger.claude[c.key] = { src: c.sha, landed: valueHash(sets[c.key]), size: 0, mtimeMs: 0, mode: 0, tx, from: g.from, home: g.home, ...(g.workRoot ? { workRoot: g.workRoot } : {}), at: g.claudeAt, seq: ++ledger.seq, value: c.value }
      }
      for (const key of g.claudeDrop) {
        const was = ledger.claude[key]
        if (was) ledger.claude[key] = { ...was, landed: '', from: g.from, at: this.now(), seq: ++ledger.seq, deleted: true, value: undefined }
      }
      const claudeJson = g.claude.length || g.claudeDrop.length ? await this.writeClaudeKeys(sets, g.claudeDrop) : false
      // A round with nothing to land, put back or drop leaves the ledger and the store as they are.
      if (g.need.size || g.reland.length || g.remove.length || g.claude.length || g.claudeDrop.length) {
        await this.saveLedger(ledger)
        await this.pruneStore(ledger)
      }
      const changed = written > g.reland.length || deleted > 0 || g.claude.length > 0 || g.claudeDrop.length > 0
      // Every other computer that sends takes the change at once.
      if (changed) this.deps.nudgePeers?.({ push: 'harness.nudge', from: this.deps.environmentId }, g.from)
      if (failed.length) throw new Error(`harness.commit: ${failed.length} file(s) did not land here, first ${failed[0]}`)
      if (written || deleted || claudeJson) this.log(`from ${g.from}: ${written} written, ${deleted} deleted${claudeJson ? ', ~/.claude.json keys merged' : ''}`)
      return { files: g.entries.size, written, deleted, claudeJson }
    } finally {
      await this.discardGeneration()
    }
  }

  /** A PC (a Windows home) that is not one of his own is turned away (peerHomes.ts pcSyncRefusal). */
  private refusePc(from: string, home: string | undefined): void {
    const why = home ? pcSyncRefusal(home, this.deps.peerKind?.(from) ?? null) : null
    if (why) throw new Error(`harness: ${why}`)
  }

  /** The rows changed since a computer last asked (every row under another epoch), with who wrote each. */
  async handlePull(params: { from: string; epoch?: string; since: number }): Promise<HarnessPullAnswer> {
    this.refusePc(params.from, this.deps.homes?.of(params.from)?.home)
    const ledger = await this.serial(() => this.loadLedger())
    const since = params.epoch === ledger.epoch ? params.since : 0
    const rows: HarnessPullRow[] = []
    const add = (relPath: string, row: Row): void => {
      // A row from before C3 names no home: it is offered once its writer has sent it again.
      if (row.seq <= since || !row.home) return
      rows.push({
        relPath,
        src: row.src,
        size: row.size,
        mode: row.mode,
        at: row.at,
        from: row.from,
        fromName: this.deps.nameOf?.(row.from) ?? row.from,
        home: row.home,
        ...(row.workRoot ? { workRoot: row.workRoot } : {}),
        ...(row.deleted ? { deleted: true } : {}),
        ...(row.value !== undefined ? { value: row.value } : {})
      })
    }
    // A pull takes the bytes as sent: a row's size is the writer's, not what landed here.
    for (const [relPath, row] of Object.entries(ledger.files)) add(relPath, { ...row, size: row.sent ?? row.size })
    for (const [key, row] of Object.entries(ledger.claude)) add(keyRow(key), row)
    return { epoch: ledger.epoch, seq: ledger.seq, rows }
  }

  /** One chunk of a file the box keeps as sent. */
  async handlePullFile(params: { src: string; chunkIndex: number }): Promise<{ chunks: number; dataBase64: string }> {
    const data = await this.stored(params.src)
    if (!data) throw new Error('harness.pull.file: the box no longer keeps that file')
    const chunks = Math.max(1, Math.ceil(data.length / HARNESS_CHUNK_BYTES))
    if (params.chunkIndex >= chunks) throw new Error('harness.pull.file: chunk index out of range')
    return { chunks, dataBase64: data.subarray(params.chunkIndex * HARNESS_CHUNK_BYTES, (params.chunkIndex + 1) * HARNESS_CHUNK_BYTES).toString('base64') }
  }

  /** Keys set and dropped in this host's own ~/.claude.json; every other key stays as it is. */
  private async writeClaudeKeys(sets: Record<string, unknown>, drops: string[]): Promise<boolean> {
    const path = join(this.home(), CLAUDE_JSON)
    let current: Record<string, unknown> = {}
    let raw: string | null = null
    const was = await stat(path).catch(() => null)
    if (was) {
      try {
        raw = await readFile(path, 'utf8')
        const parsed = JSON.parse(raw) as unknown
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
        current = parsed as Record<string, unknown>
      } catch (err) {
        this.log(`~/.claude.json here is not readable JSON (${(err as Error).message}); its keys are left alone`)
        return false
      }
    }
    const next = { ...current, ...sets }
    for (const key of drops) delete next[key]
    if (JSON.stringify(next) === JSON.stringify(current) && raw !== null) return false
    const mode = was ? was.mode & 0o777 : 0o600
    const tmp = `${path}.tc-sync-${randomBytes(4).toString('hex')}`
    await writeFile(tmp, JSON.stringify(next, null, 2), { mode })
    await rename(tmp, path)
    return true
  }

  private reportHooks(settingsText: string): void {
    const missing = missingHookExecutables(settingsText, { PATH: this.deps.pathEnv?.() ?? process.env.PATH, home: this.home() })
    this.log(missing.length ? `settings.json landed; hook commands not on this host's PATH: ${missing.join(', ')}` : 'settings.json landed')
  }

  close(): void {
    this.closed = true
    this.stopWatching()
    for (const t of this.nudgeTimers.values()) clearTimeout(t)
    this.nudgeTimers.clear()
    void this.cache.close()
  }
}

type Why = 'manual' | 'watch' | 'periodic' | 'link-up' | 'nudge' | 'take'

/** The `harness.*` requests, for the server's dispatch. */
export async function handleHarness(req: ClientRequest, sync: HarnessSync): Promise<{ handled: true; result: unknown } | { handled: false }> {
  switch (req.method) {
    case 'harness.manifest':
      return { handled: true, result: await sync.handleManifest(req.params) }
    case 'harness.file':
      return { handled: true, result: await sync.handleFile(req.params) }
    case 'harness.commit':
      return { handled: true, result: await sync.handleCommit(req.params) }
    case 'harness.pull':
      return { handled: true, result: await sync.handlePull(req.params) }
    case 'harness.pull.file':
      return { handled: true, result: await sync.handlePullFile(req.params) }
    case 'harness.status':
      return { handled: true, result: sync.status() }
    case 'harness.sync':
      if (req.params?.environmentId) await sync.syncWith(req.params.environmentId, 'manual')
      else await sync.syncAll('manual')
      return { handled: true, result: sync.status() }
    case 'harness.take':
      await sync.take(req.params?.environmentId)
      return { handled: true, result: sync.status() }
    case 'harness.settings.set':
      sync.setSettings(req.params)
      return { handled: true, result: sync.status() }
    default:
      return { handled: false }
  }
}
