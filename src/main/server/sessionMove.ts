import { ticketBranch } from './work/links/rule'
import { builtInSector } from '@shared/work/ids'
import { workHomeOf } from './work/scope'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, posix, sep } from 'node:path'
import {
  SESSION_MOVE_FILE_CHUNK,
  SESSION_MOVE_PART_BYTES,
  type SessionImportBeginAnswer,
  type SessionMoveBlob,
  type SessionMoveBlobFrame,
  type SessionMoveBranchLanding,
  type SessionMoveBranchPlan,
  type SessionMoveFile,
  type SessionMoveFrame,
  type SessionMoveManifest,
  type SessionMovePart,
  type SessionMoveRowState
} from '@shared/contract-session-move'
import { projectPressRequired, projectThread } from '@shared/work/ids'
import { ONE_KIND_WITHHELD } from '@shared/work/scope'
import type { ByTool } from '@shared/contract-session-move'
import type { LinkFrom } from '@shared/events'
import type { WorkHome } from '@shared/contract-crosshost'
import type { EnsureLinkedArgs, ProjectLinkFacts } from '@shared/projectLinks'
import type { EnsureLinkedResult } from '@shared/wireSchemas'
import { stripSlash, type HistoryMapping } from './pathMap'
import { landedWorking } from './historyImport'
import { BlobLanding, landBranch, landProjectBranch, planProjectBranch, planBranchLanding, runGit, undoBranchLanding, type GitRunner, type PreparedBranch } from './sessionMoveBranch'
import { cleanCommand } from './childPriority'
import { hasAttachments } from './attachmentUploads'
import { LEFT_HERE } from './db'
import { IN_PLAIN_FOLDER, plainFolder } from './plainFolder'

/** The background jobs a thread's move ended, by thread, until it is told of them (sessions.ts `tellEnded`). */
export const ENDED_JOBS = 'move.ended.'

/**
 * Moving one thread between hosts: the data half (docs/box.md "Moving a
 * thread between hosts"). remote/sessionMover.ts drives a move over the peer
 * link; this file reads a thread out of one host's database and lands it in
 * another's, with no network and no registry, so the round trip is testable
 * on two temp databases.
 *
 *  - export: the subtree (root + every descendant by parent_id), its event
 *    rows from both tiers, its folds, its agent pages (html-renders/<id>)
 *    and its harness transcripts (Claude's projects/<slug(cwd)>/<id>.jsonl
 *    plus the <id>/ dir, Codex's sessions/**\/rollout-*-<id>.jsonl), cut into
 *    ordered parts: event rows in seq ranges of at most 2 MiB of JSON, files
 *    in 2 MiB chunks. Each frame carries the running digest of the bundle
 *    (a hash chain over each part's canonical bytes), so a receiver checks
 *    every frame as it lands and the commit compares one value.
 *  - import: the receiver remaps the sender's paths (pathMap.ts, its own
 *    `harness.sync.pathMap` plus the sender's home and work root, either
 *    direction), resolves its own workspace and project by the remapped path,
 *    refuses when no workspace holds the cwd or the cwd is missing, and lands
 *    the rows at once but hidden (`moving_from`), the files on commit. The
 *    landing becomes the thread on release; abort drops it.
 *  - tombstone: once the receiver echoed the digest, the source keeps only
 *    the sessions rows with `moved_to` and archived set, and drops the
 *    events, folds and pages. Checkpoints stay: they are baselines of this
 *    host's tree, and the result says undo history stayed here.
 *  - the branch (sessionMoveBranch.ts): the manifest names the source's
 *    working branch, commit and uncommitted changes; the receiver decides at
 *    begin where it lands (the rows land at that path) and, before any part,
 *    takes the blobs (`branchChunk`) and runs the step (`branchCommit`):
 *    fetch or unbundle, check out, apply the patch. A discarded landing
 *    undoes what that step made.
 *  - move modules (`registerMoveModule`): a part of the app that keeps rows
 *    or files per thread (Work's canvas items) rides along: its rows in the
 *    manifest's `modules`, its files as `module` entries, landed, dropped
 *    and claimed with the sessions rows.
 */

export interface MoveHost {
  /** Direct hello or registered peer offer for the other end, never just the carrier. */
  projectMoves?(id: string): boolean
  peerName?(id: string): string
  /** The folder whose branch and changes a move of a thread here carries, by this host's ledger (moveFolder.ts): null
   *  for the one it is recorded in. Throws in words when the thread stays. */
  moveFolder?(rootId: string, forLoad: boolean): Promise<string | null>
  /** The folder a job's thread works in with no checkout between (plainFolder.ts); null for any other thread. */
  plainFolder?(rootId: string): string | null
  /** Whether another computer has one of these projects (their link ids), by the facts it sent (shared/checkouts.ts); null when it sent none. */
  holdsProject?(peer: string, links: readonly string[]): Promise<boolean | null>
  /** The job's home says the repo is linked to the job a landing thread's mark names: throws in words when it does not.
   *  `workspaceLinkId`: the repo, by the id its copies share; it may not be here yet. */
  confirmCode?(job: Pick<LinkFrom, 'host' | 'workspaceId'>, workspaceLinkId: string): Promise<void>
  /** Whether another computer is a worker that takes a job's code thread without its job (work/peer.ts). */
  codeOnly?(id: string): Promise<boolean>
  /** Whether a move may clone a repo that is not here yet. */
  mayClone?(): boolean
  projectSites?(): Pick<import('./work/repoOpen').JobRepos, 'departure' | 'arrival'> | undefined
  db: DatabaseSync
  environmentId: string
  /** <userData>: html-renders/, checkpoints/ and the staging dir live under it. */
  dataDir: string
  home(): string
  workRoot(): string
  pathMap(): HistoryMapping
  /** Claude Code's config dir (CLAUDE_CONFIG_DIR, else ~/.claude). */
  claudeDir(): string
  /** Codex's home (CODEX_HOME, else ~/.codex). */
  codexDir(): string
  /** `git status --porcelain` paths of a cwd; [] when it is not a repo. */
  gitDirty?(cwd: string): Promise<string[]>
  exists?(path: string): boolean
  /** The store's caches over these ids are stale (seq counters, tiers). */
  forget?(ids: readonly string[]): void
  /** Runs git for the branch step (a test seam; the default is spawnBudget's). */
  git?: GitRunner
  /** The project's link facts, its link ids minted when missing (registry.projectLinkFacts). */
  projectLink?(projectId: string): ProjectLinkFacts | null
  /** This host's copy of a linked project (project.ensureLinked). */
  ensureLinked?(args: EnsureLinkedArgs): Promise<EnsureLinkedResult>
  /** A worktree the branch step made for the thread (the thread_resources ledger, when this host keeps one). */
  recordResource?(sessionId: string, resource: { kind: 'worktree'; path: string; branch: string | null; repo: string }): void
}

export const claudeConfigDir = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const codexHomeDir = (): string => process.env.CODEX_HOME || join(homedir(), '.codex')

// ── move modules ────────────────────────────────────────────────────────

/** A part of the app that keeps rows or files per thread and wants them to follow a move. */
export interface MoveModule {
  /** One word, unique ([a-z][a-z0-9-]*): the key of its rows in the manifest (`modules[id]`) and the first segment of its files' `rel`. */
  id: string
  /** Every row it keeps for these threads, as JSON its own `land` reads on the other host. */
  rows?(host: MoveHost, ids: readonly string[]): unknown[]
  /** The folder of files it keeps for one thread, under <userData>; the files in it ride the move. */
  dir?(dataDir: string, sessionId: string): string
  /** Receiver, at begin, inside the transaction that lands the sessions rows: put these rows in place (after dropping any it holds for the ids). `workspaceId` is the workspace the thread lands in here. */
  land?(host: MoveHost, rows: unknown[], ctx: { ids: readonly string[]; from: string; workspaceId: string | null; land(path: string): string }): void
  /** Drop every row it keeps for these ids: the source once the move finished (tombstone), the receiver when a landing is dropped (dropLanding) or replaced. */
  drop?(host: MoveHost, ids: readonly string[]): void
  /** Receiver: the landing became the thread (claimLanding). Must not throw into the move: the caller catches and logs. */
  claimed?(host: MoveHost, ids: readonly string[], from: string): void
}

const MOVE_MODULE_ID = /^[a-z][a-z0-9-]*$/
const moveModules = new WeakMap<DatabaseSync, Map<string, MoveModule>>()

/** Registers a module for the host that owns this database (a WeakMap by database: two hosts in one test process stay apart). Registering an id twice replaces it. Returns its off. */
export function registerMoveModule(db: DatabaseSync, module: MoveModule): () => void {
  if (!MOVE_MODULE_ID.test(module.id)) throw new Error(`move module ${JSON.stringify(module.id)}: an id is one lower-case word`)
  let mods = moveModules.get(db)
  if (!mods) moveModules.set(db, (mods = new Map()))
  mods.set(module.id, module)
  return () => {
    if (mods.get(module.id) === module) mods.delete(module.id)
  }
}

const modulesOf = (db: DatabaseSync): MoveModule[] => [...(moveModules.get(db)?.values() ?? [])]
/** The modules that hold rows of these threads. */
export const moduleRowsOf = (host: MoveHost, ids: readonly string[]): string[] => modulesOf(host.db).filter((m) => m.rows?.(host, ids).length).map((m) => m.id)

/** Each module's folder for each id, for clearing. */
function removeModuleDirs(host: MoveHost, ids: readonly string[]): void {
  for (const m of modulesOf(host.db)) if (m.dir) for (const id of ids) rmSync(m.dir(host.dataDir, id), { recursive: true, force: true })
}

/** A module whose whole state is one table with a `session_id` column: its rows ride, land with the receiver's workspace id when the table has a `workspace_id` column (only the columns the receiver's table has), and are dropped. */
export function tableMoveModule(id: string, table: string, extra?: Pick<MoveModule, 'dir' | 'claimed'>): MoveModule {
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new Error(`move module ${id}: bad table name ${JSON.stringify(table)}`)
  return {
    id,
    rows: (host, ids) => {
      const q = host.db.prepare(`SELECT * FROM ${table} WHERE session_id = ?`)
      return ids.flatMap((sid) => q.all(sid) as Row[])
    },
    land(host, rows, ctx) {
      const cols = tableColumns(host.db, table)
      for (const raw of rows) {
        const row = raw as Row
        const ok = !!row && typeof row === 'object' && Object.values(row).every((v) => v === null || typeof v === 'string' || typeof v === 'number')
        if (!ok || !ctx.ids.includes(String(row.session_id))) throw new MoveRefused(`the thread's ${id} rows are not this move's`)
        const landed: Row = cols.has('workspace_id') ? { ...row, workspace_id: ctx.workspaceId } : row
        const keys = Object.keys(landed).filter((k) => cols.has(k))
        // A plain insert: the move's own rows were dropped just before, so a clash is another thread's row, which a sender never replaces.
        try {
          host.db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => landed[k] ?? null))
        } catch (err) {
          throw new MoveRefused(`the thread's ${id} rows clash with rows this host holds: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    },
    drop(host, ids) {
      const st = host.db.prepare(`DELETE FROM ${table} WHERE session_id = ?`)
      for (const sid of ids) st.run(sid)
    },
    ...extra
  }
}

/** Claude Code's project dir name for a cwd (scripts/mac/copy-claude-projects.sh). */
export const claudeSlug = (cwd: string): string => cwd.replace(/[^A-Za-z0-9_-]/g, '-')

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
type Row = Record<string, string | number | null>
const MOVE_COLUMNS = new Set(['moving_to', 'moving_from', 'moved_to', 'move_id'])
const DIRTY_CAP = 200

// ── the subtree and its state ────────────────────────────────────────────

/** The root and every descendant, parent before child. Tombstones and landings included: callers filter. */
export function subtreeIds(db: DatabaseSync, rootId: string): string[] {
  const out: string[] = []
  const kids = db.prepare(`SELECT id FROM sessions WHERE parent_id = ? ORDER BY created_at`)
  const walk = (id: string): void => {
    out.push(id)
    for (const k of kids.all(id) as { id: string }[]) walk(k.id)
  }
  if (db.prepare(`SELECT 1 FROM sessions WHERE id = ?`).get(rootId)) walk(rootId)
  return out
}

/** Whether any of these sessions holds a user message, in either tier. */
export function hasUserText(db: DatabaseSync, ids: readonly string[]): boolean {
  const q = db.prepare(`SELECT 1 FROM main.events WHERE session_id = ?1 AND payload LIKE '%"user-text"%'
    UNION ALL SELECT 1 FROM cold.events WHERE session_id = ?1 AND payload LIKE '%"user-text"%' LIMIT 1`)
  return ids.some((id) => !!q.get(id))
}

interface MoveCols {
  id: string
  moving_to: string | null
  moving_from: string | null
  moved_to: string | null
  move_id: string | null
}

function moveCols(db: DatabaseSync, id: string): MoveCols | null {
  return (db.prepare(`SELECT id, moving_to, moving_from, moved_to, move_id FROM sessions WHERE id = ?`).get(id) as MoveCols | undefined) ?? null
}

export function rowState(cols: MoveCols | null, id: string): SessionMoveRowState {
  if (!cols) return { id, state: 'absent' }
  if (cols.moved_to) return { id, state: 'tombstone', peer: cols.moved_to }
  if (cols.moving_from) return { id, state: 'provisional', peer: cols.moving_from, moveId: cols.move_id }
  if (cols.moving_to) return { id, state: 'exporting', peer: cols.moving_to, moveId: cols.move_id }
  return { id, state: 'live' }
}

/** The settle pass's view of this host: the asked ids, plus every row moving to or from `peer`. */
export function moveStatus(db: DatabaseSync, peer: string, ids: readonly string[]): SessionMoveRowState[] {
  const seen = new Map<string, SessionMoveRowState>()
  for (const id of ids) seen.set(id, rowState(moveCols(db, id), id))
  const rows = db
    .prepare(`SELECT id, moving_to, moving_from, moved_to, move_id FROM sessions WHERE moving_to = ? OR moving_from = ?`)
    .all(peer, peer) as unknown as MoveCols[]
  for (const r of rows) seen.set(r.id, rowState(r, r.id))
  return [...seen.values()]
}

/** Freeze (or thaw, `to` null) a subtree's rows for a move. */
export function setMovingTo(db: DatabaseSync, ids: readonly string[], to: string | null, moveId: string | null): void {
  const st = db.prepare(`UPDATE sessions SET moving_to = ?, move_id = ? WHERE id = ? AND moved_to IS NULL AND moving_from IS NULL`)
  for (const id of ids) st.run(to, moveId, id)
}

/** The live subtree rows frozen toward `peer` (the root's ids, by move id when given). */
export function frozenIds(db: DatabaseSync, opts: { moveId?: string; sessionId?: string }): string[] {
  if (opts.moveId)
    return (db.prepare(`SELECT id FROM sessions WHERE move_id = ? AND moving_to IS NOT NULL`).all(opts.moveId) as { id: string }[]).map((r) => r.id)
  if (opts.sessionId) return subtreeIds(db, opts.sessionId).filter((id) => moveCols(db, id)?.moving_to)
  return []
}

// ── the hash chain ──────────────────────────────────────────────────────

export function chainStart(moveId: string, rootId: string): string {
  return sha256(`tc-session-move-v1\0${moveId}\0${rootId}`)
}

/** The bytes a part stands for, independent of how its JSON is spelled. */
export function partDigest(part: SessionMovePart): string {
  const h = createHash('sha256')
  if (part.kind === 'events') {
    h.update(`E\0${part.sessionId}\0`)
    for (const r of part.rows) h.update(`${r.seq}\0${r.ts}\0${r.payload}\n`)
  } else {
    h.update(`F\0${part.file}\0${part.chunk}\0${part.chunks}\0`)
    h.update(Buffer.from(part.dataBase64, 'base64'))
  }
  return h.digest('hex')
}

export const chainNext = (prev: string, part: SessionMovePart): string => sha256(prev + partDigest(part))

/** What the commit compares: the chain's end, bound to the manifest's ids, row counts and files. */
export function finalDigest(chain: string, m: Pick<SessionMoveManifest, 'sessions' | 'events' | 'files' | 'moveId' | 'modules' | 'workHomes'>): string {
  const ids = m.sessions.map((s) => String(s.id)).join(',')
  const events = Object.keys(m.events)
    .sort()
    .map((k) => `${k}=${m.events[k]}`)
    .join(',')
  const files = m.files.map((f) => `${f.kind}|${f.sessionId}|${f.rel}|${f.size}|${f.sha256}`).join('\n')
  // The move modules' rows are bound too, when there are any. A host from before the modules drops the manifest's
  // `modules` as an unknown key, so its digest is of a manifest without them and the commit fails on either side:
  // the thread stays where it was, whole, instead of landing without its rows.
  const carried = Object.keys(m.modules ?? {}).sort()
  const modules = carried.length ? `\0${sha256(JSON.stringify(carried.map((id) => [id, m.modules![id]])))}` : ''
  // And the job each Work thread is from, for the same reason: a host that does not know the key would land a Work
  // thread without checking whose workspace it lands in.
  // Bound whenever the bundle holds a Work thread, even when none has a home.
  const homes = m.workHomes ? `\0${sha256(JSON.stringify(Object.keys(m.workHomes).sort().map((id) => [id, ...homeKey(m.workHomes![id])])))}` : ''
  return sha256(`${chain}\0${m.moveId}\0${ids}\0${events}\0${files}${modules}${homes}`)
}

// ── Work: a thread keeps its job across a move ──────────────────────────
// The probe prepares the job before a row leaves. Check every Work row again
// on import so no thread gains another job’s add-ons or sector key.

const homeKey = (h: WorkHome): (string | null)[] => [h.sector, h.workspaceLinkId, h.workspaceName, h.workspacePath ?? null, ...(h.sectorOwner ? [h.sectorOwner] : [])]
const CHAT_HOME: WorkHome = { sector: null, workspaceLinkId: null, workspaceName: null, workspacePath: null }

/** The job each Work thread of these rows belongs to on this host: its Work workspace, all null for a Work Chat, no entry for one whose workspace is not Work's (work/scope.ts `workHomeOfSession`). */
export function workHomesOf(db: DatabaseSync, sessions: readonly Row[]): Record<string, WorkHome> {
  const out: Record<string, WorkHome> = {}
  const cols = tableColumns(db, 'workspaces')
  if (!cols.has('kind')) return out
  const ofProject = db.prepare(`SELECT workspace_id AS id FROM projects WHERE id = ?`)
  const workspace = db.prepare(`SELECT name, path, kind, sector, link_id FROM workspaces WHERE id = ?`)
  for (const s of sessions) {
    if (s.scope !== 'work') continue
    const wsId = (s.project_id ? (ofProject.get(s.project_id) as { id: string } | undefined)?.id : undefined) ?? s.workspace_id
    if (!wsId) {
      if (!s.project_id) out[String(s.id)] = CHAT_HOME
      continue
    }
    const w = workspace.get(wsId) as { name: string; path: string; kind: string; sector: string | null; link_id: string | null } | undefined
    if (w?.kind === 'work') out[String(s.id)] = workHomeOf({ ...w, id: String(wsId), kind: 'work', git: false, createdAt: 0, linkId: w.link_id })
  }
  return out
}

/** Check every Work row against the landing job. A custom sector also
 * needs the same LifeOS owner. Only two sectorless legacy rows can match by path. */
export function workLandingRefusal(
  home: WorkHome | undefined,
  landing: { name: string; path: string; sector: string | null; link_id: string | null; sectorOwner?: string },
  sameFolder: (senderPath: string) => boolean
): string | null {
  if (!home) return `the thread has no workspace for its job on the other host and would join ${landing.name} here`
  if (!home.sector && !home.workspaceLinkId && !home.workspaceName && !home.workspacePath) return `a chat outside every job would land in ${landing.name}, a job's workspace on this host`
  const job = home.sector ?? home.workspaceName ?? 'another job'
  const other = `the thread is from ${job} and would land in ${landing.name}, another job's workspace on this host`
  if (home.sector || landing.sector) {
    if (!home.sector || home.sector !== landing.sector) return other
    return builtInSector(home.sector) || (home.sectorOwner && home.sectorOwner === landing.sectorOwner) ? null : other
  }
  // Two legacy rows without a sector have no job key. They can never select a stand-in.
  return home.workspacePath && sameFolder(home.workspacePath) ? null : other
}

// ── export ──────────────────────────────────────────────────────────────

export const EVENTS_UNION = `SELECT seq, ts, payload FROM main.events WHERE session_id = ?1
  UNION ALL
  SELECT c.seq, c.ts, c.payload FROM cold.events c WHERE c.session_id = ?1
    AND NOT EXISTS (SELECT 1 FROM main.events h WHERE h.session_id = ?1 AND h.seq = c.seq)`

type PlanEntry =
  | { kind: 'events'; sessionId: string; fromSeq: number; toSeq: number }
  | { kind: 'file'; file: number; chunk: number; chunks: number }

/** Files of one tree, relative paths, skipping symlinks. */
function walkFiles(root: string, base = root): string[] {
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const e of entries) {
    const full = join(root, e.name)
    if (e.isDirectory()) out.push(...walkFiles(full, base))
    else if (e.isFile()) out.push(full.slice(base.length + 1))
  }
  return out.sort()
}

function fileEntry(kind: SessionMoveFile['kind'], sessionId: string, rel: string, full: string): SessionMoveFile {
  const data = readFileSync(full)
  return { kind, sessionId, rel, size: data.length, sha256: sha256(data) }
}

/** Codex rollouts by native id: sessions/YYYY/MM/DD/rollout-<ts>-<id>.jsonl. */
function findCodexRollouts(codexDir: string, ids: Set<string>): Map<string, string[]> {
  const found = new Map<string, string[]>()
  if (ids.size === 0) return found
  const root = join(codexDir, 'sessions')
  for (const rel of walkFiles(root)) {
    const name = rel.slice(rel.lastIndexOf(sep) + 1)
    const m = /^rollout-.*-([0-9a-fA-F-]{36})\.jsonl$/.exec(name)
    const id = m?.[1]
    if (id && ids.has(id)) found.set(id, [...(found.get(id) ?? []), rel])
  }
  return found
}

/** A Claude transcript's dir: under the cwd's slug, else whichever project dir holds it. */
function findClaudeDir(claudeDir: string, cwd: string, nativeId: string): string | null {
  const projects = join(claudeDir, 'projects')
  const first = join(projects, claudeSlug(cwd))
  if (existsSync(join(first, `${nativeId}.jsonl`))) return first
  let dirs: string[] = []
  try {
    dirs = readdirSync(projects)
  } catch {
    return null
  }
  for (const d of dirs) if (existsSync(join(projects, d, `${nativeId}.jsonl`))) return join(projects, d)
  return null
}

export function htmlDirOf(dataDir: string, sessionId: string): string {
  return join(dataDir, 'html-renders', sessionId)
}

const defaultGitDirty = (cwd: string): Promise<string[]> =>
  new Promise((resolve) => {
    const git = cleanCommand('git', ['-C', cwd, 'status', '--porcelain'])
    execFile(git.file, git.args, { timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([])
      resolve(
        String(stdout)
          .split('\n')
          .filter((l) => l.length > 3)
          .map((l) => l.slice(3))
      )
    })
  })

export class MoveExport {
  private next = 0
  private chain: string
  private last: SessionMoveFrame | null = null

  private constructor(
    private readonly host: MoveHost,
    readonly manifest: SessionMoveManifest,
    private readonly plan: PlanEntry[],
    /** Absolute source path per manifest file. */
    private readonly paths: string[],
    /** The branch step's source half; null when the cwd is not a git checkout. */
    readonly branch: PreparedBranch | null
  ) {
    this.chain = chainStart(manifest.moveId, manifest.rootId)
  }

  get ids(): string[] {
    return this.manifest.sessions.map((s) => String(s.id))
  }

  /** The bundle of a frozen subtree. The caller checked it is at rest, and prepared the branch (sessionMoveBranch.ts) when it wants it carried. */
  static async build(host: MoveHost, rootId: string, moveId: string, to: string, branch: PreparedBranch | null = null, bare?: BareMove): Promise<MoveExport> {
    const db = host.db
    const ids = subtreeIds(db, rootId).filter((id) => {
      const s = rowState(moveCols(db, id), id).state
      return s === 'live' || s === 'exporting'
    })
    if (ids.length === 0) throw new Error(`unknown session: ${rootId}`)
    const rowOf = db.prepare(`SELECT * FROM sessions WHERE id = ?`)
    const sessions: Row[] = ids.map((id) => {
      const row = { ...(rowOf.get(id) as Row) }
      for (const c of MOVE_COLUMNS) delete row[c]
      return bare ? bareRow(row, bare.home) : row
    })
    checkProjectMove(host, to, sessions)
    const root = sessions[0]
    if (privateProject(root) !== !!branch?.project || (sessions.some(privateProject) && !branch?.project))
      throw new MoveRefused("A job's thread in a repo must travel with its private checkout.")
    const folds = ids.flatMap((id) => {
      const f = db.prepare(`SELECT * FROM session_folds WHERE session_id = ?`).get(id) as Row | undefined
      return f ? [{ ...f }] : []
    })
    const project = root.project_id
      ? ((db.prepare(`SELECT id, cwd, workspace_id AS workspaceId FROM projects WHERE id = ?`).get(root.project_id) as
          | { id: string; cwd: string; workspaceId: string }
          | undefined) ?? null)
      : null
    const wsId = project?.workspaceId ?? (root.workspace_id as string | null)
    // A job's code thread in the repo itself is on no project: the repo's own row names the repo to the other computer.
    const linkOf = project?.id ?? (codeMark(root) && wsId ? (db.prepare('SELECT p.id FROM projects p JOIN workspaces w ON w.id = p.workspace_id WHERE w.id = ? AND p.cwd = w.path AND p.archived = 0 LIMIT 1').get(wsId) as { id: string } | undefined)?.id : undefined)
    const workspace = wsId
      ? ((db.prepare(`SELECT id, path, name FROM workspaces WHERE id = ?`).get(wsId) as { id: string; path: string; name: string } | undefined) ?? null)
      : null

    // Event rows: count, and seq ranges whose JSON stays under the part budget.
    const plan: PlanEntry[] = []
    const events: Record<string, number> = {}
    for (const id of ids) {
      let n = 0
      let from: number | null = null
      let to = 0
      let bytes = 0
      for (const r of db.prepare(`SELECT seq, payload FROM (${EVENTS_UNION}) ORDER BY seq`).iterate(id) as Iterable<{ seq: number; payload: string }>) {
        const size = JSON.stringify(r.payload).length + 48
        if (from !== null && bytes + size > SESSION_MOVE_PART_BYTES) {
          plan.push({ kind: 'events', sessionId: id, fromSeq: from, toSeq: to })
          from = null
          bytes = 0
        }
        if (from === null) from = r.seq
        to = r.seq
        bytes += size
        n++
      }
      if (from !== null) plan.push({ kind: 'events', sessionId: id, fromSeq: from, toSeq: to })
      events[id] = n
    }

    // Files: agent pages, then the harness transcripts.
    const files: SessionMoveFile[] = []
    const paths: string[] = []
    const add = (kind: SessionMoveFile['kind'], sessionId: string, rel: string, full: string): void => {
      files.push(fileEntry(kind, sessionId, rel, full))
      paths.push(full)
    }
    for (const id of ids) {
      const dir = htmlDirOf(host.dataDir, id)
      for (const rel of walkFiles(dir)) add('html', id, rel, join(dir, rel))
    }
    // Work: the job each Work thread is from, for the receiver to check where it lands.
    const workHomes = workHomesOf(db, sessions)
    // The move modules: their rows in the manifest, their files under `<id>/`.
    const modules: Record<string, unknown[]> = {}
    if (branch?.project) modules.project = [branch.project]
    for (const m of modulesOf(db)) {
      const rows = m.rows?.(host, ids) ?? []
      if (rows.length) modules[m.id] = rows
      if (!m.dir) continue
      for (const id of ids) {
        const dir = m.dir(host.dataDir, id)
        for (const rel of walkFiles(dir)) add('module', id, join(m.id, rel), join(dir, rel))
      }
    }
    const transcriptMissing: string[] = []
    const codexIds = new Set(sessions.filter((s) => s.provider === 'codex' && s.native_id).map((s) => String(s.native_id)))
    const rollouts = findCodexRollouts(host.codexDir(), codexIds)
    for (const s of sessions) {
      const id = String(s.id)
      const nativeId = s.native_id ? String(s.native_id) : null
      if (!nativeId) continue
      if (s.provider === 'claude') {
        const dir = findClaudeDir(host.claudeDir(), String(s.cwd), nativeId)
        if (!dir) {
          transcriptMissing.push(id)
          continue
        }
        add('claude', id, `${nativeId}.jsonl`, join(dir, `${nativeId}.jsonl`))
        for (const rel of walkFiles(join(dir, nativeId))) add('claude', id, join(nativeId, rel), join(dir, nativeId, rel))
      } else if (s.provider === 'codex') {
        const found = rollouts.get(nativeId)
        if (!found?.length) {
          transcriptMissing.push(id)
          continue
        }
        for (const rel of found) add('codex', id, rel, join(host.codexDir(), 'sessions', rel))
      } else {
        // Harnesses whose session store this app does not know: the dialogue replays on the destination.
        transcriptMissing.push(id)
      }
    }
    files.forEach((f, i) => {
      const chunks = Math.max(1, Math.ceil(f.size / SESSION_MOVE_FILE_CHUNK))
      for (let c = 0; c < chunks; c++) plan.push({ kind: 'file', file: i, chunk: c, chunks })
    })

    // With a branch the dirty list is the branch step's (what the patch carries); else `git status` as before.
    // An empty thread carries no changes, so it has none to say stayed behind.
    const dirtyAll = branch
      ? branch.inspection.dirty
      : hasUserText(db, ids)
        ? await (host.gitDirty ?? defaultGitDirty)(String(root.cwd)).catch(() => [] as string[])
        : []
    const checkpoints = ids.some((id) => existsSync(join(host.dataDir, 'checkpoints', id)))
    const manifest: SessionMoveManifest = {
      moveId,
      from: host.environmentId,
      to,
      home: host.home(),
      workRoot: host.workRoot(),
      rootId,
      sessions,
      folds,
      project,
      workspace,
      projectLink: linkOf && !branch?.project && root.scope !== 'work' ? (host.projectLink?.(linkOf) ?? null) : null,
      events,
      files,
      transcriptMissing,
      parts: plan.length,
      dirty: dirtyAll.slice(0, DIRTY_CAP),
      dirtyMore: Math.max(0, dirtyAll.length - DIRTY_CAP),
      checkpoints,
      ...(ids.some(hasAttachments) ? { filesStay: true } : {}),
      branch: branch?.descriptor ?? null,
      ...(Object.keys(modules).length ? { modules } : {}),
      // Present whenever a Work thread rides, so a receiver can tell "no home" from "a sender that does not say".
      ...(sessions.some((s) => s.scope === 'work') ? { workHomes } : {})
    }
    return new MoveExport(host, manifest, plan, paths, branch)
  }

  /** One chunk of the branch's bundle or patch. */
  branchFrame(blob: 'bundle' | 'patch', chunk: number): SessionMoveBlobFrame {
    if (!this.branch) throw new Error('this move carries no branch')
    return this.branch.frame(this.manifest.moveId, blob, chunk)
  }

  /** The source's blobs go. */
  dispose(): void {
    this.branch?.dispose()
  }

  /** Part `index`, in order; the last one again on a retry. */
  part(index: number): SessionMoveFrame {
    if (this.last && index === this.next - 1) return this.last
    if (index !== this.next) throw new Error(`session.export.part: expected part ${this.next}, asked ${index}`)
    const entry = this.plan[index]
    if (!entry) throw new Error(`session.export.part: no part ${index}`)
    let part: SessionMovePart
    if (entry.kind === 'events') {
      const rows = this.host.db
        .prepare(`SELECT seq, ts, payload FROM (${EVENTS_UNION}) WHERE seq BETWEEN ?2 AND ?3 ORDER BY seq`)
        .all(entry.sessionId, entry.fromSeq, entry.toSeq) as { seq: number; ts: number; payload: string }[]
      part = { kind: 'events', sessionId: entry.sessionId, rows: rows.map((r) => ({ seq: r.seq, ts: r.ts, payload: r.payload })) }
    } else {
      const path = this.paths[entry.file]
      const size = this.manifest.files[entry.file].size
      const start = entry.chunk * SESSION_MOVE_FILE_CHUNK
      const len = Math.max(0, Math.min(SESSION_MOVE_FILE_CHUNK, size - start))
      const buf = Buffer.alloc(len)
      const fd = openSync(path, 'r')
      try {
        let got = 0
        while (got < len) {
          const n = readSync(fd, buf, got, len - got, start + got)
          if (n === 0) break
          got += n
        }
      } finally {
        closeSync(fd)
      }
      part = { kind: 'file', file: entry.file, chunk: entry.chunk, chunks: entry.chunks, dataBase64: buf.toString('base64') }
    }
    this.chain = chainNext(this.chain, part)
    this.next++
    this.last = { moveId: this.manifest.moveId, index, sha: this.chain, part }
    return this.last
  }

  get done(): boolean {
    return this.next >= this.plan.length
  }

  digest(): string {
    if (!this.done) throw new Error('session move: not every part was sent')
    return finalDigest(this.chain, this.manifest)
  }
}

// ── path remap on landing ───────────────────────────────────────────────

/**
 * Where a sender's path lands here. Every rule that covers it is a
 * candidate, longest source first: the path map's roots and prefixes in
 * either direction (it is written Mac → box), the sender's work root and
 * IdeaProjects / Desktop/Websites against this host's, and the sender's home
 * against this one. The first candidate that exists wins; with no rule at
 * all the path stays as it is. A PC's paths (`C:\Users\name\…`) match in
 * one form, forward slashes and the drive upper-cased, so a thread moves
 * between a PC and a Mac or the box by the homes and work roots each names
 * (lane N5); a candidate is written in this host's own form.
 */
export function landingCandidates(
  path: string,
  ctx: { map: HistoryMapping; senderHome: string; senderWork: string; home: string; work: string }
): string[] {
  if (!isAbsolute(path) && !DRIVE.test(path)) return [path]
  const p = matchForm(path)
  const rules: [string, string][] = []
  const add = (from: string, to: string): void => {
    const f = matchForm(from)
    const t = matchForm(to)
    if (f !== t && f !== '/') rules.push([f, t])
  }
  for (const [f, t] of Object.entries(ctx.map.roots)) {
    add(f, t)
    add(t, f)
  }
  const sHome = stripSlash(ctx.senderHome)
  const sWork = stripSlash(ctx.senderWork)
  const home = stripSlash(ctx.home)
  const work = stripSlash(ctx.work)
  const homeWorkDirs = (h: string): string[] => [`${h}/IdeaProjects`, `${h}/Desktop/Websites`]
  if (work !== home) for (const d of homeWorkDirs(sHome)) add(d, work)
  if (sWork !== sHome) {
    if (work !== home) add(sWork, work)
    else for (const d of homeWorkDirs(home)) add(sWork, d)
  }
  for (const [f, t] of Object.entries(ctx.map.prefixes)) {
    add(f, t)
    add(t, f)
  }
  add(sHome, home)
  const under = (from: string): boolean => p === from || p.startsWith(from + '/')
  const matching = rules
    .map((r, order) => ({ r, order }))
    .filter(({ r }) => under(r[0]))
    .sort((a, b) => b.r[0].length - a.r[0].length || a.order - b.order)
  if (matching.length === 0) return [DRIVE.test(path) ? path : stripSlash(path)]
  const out: string[] = []
  for (const { r } of matching) {
    const c = normalize(r[1] + p.slice(r[0].length))
    if (!out.includes(c)) out.push(c)
  }
  return out
}

const DRIVE = /^[A-Za-z]:[\\/]/

/** A path as `landingCandidates` matches it: forward slashes, an upper-case drive, no trailing slash. */
export function matchForm(path: string): string {
  const windows = DRIVE.test(path) || sep === '\\'
  const slashed = windows ? path.replace(/\\/g, '/') : path
  const p = DRIVE.test(slashed) ? slashed[0].toUpperCase() + slashed.slice(1) : slashed
  return posix.normalize(p).replace(/\/+$/, '') || '/'
}

// ── import ──────────────────────────────────────────────────────────────

export class MoveRefused extends Error {}

const markOf = (row: Row) => typeof row.link_from === 'string' && row.link_from ? JSON.parse(row.link_from) : null
export const privateProject = (row: Row) => !!row.opened_repo || projectThread({ linkFrom: markOf(row) })

/** The mark of a job's code thread that carries no job here: its job is named, no sector is pinned. */
export const codeMark = (row: Row): LinkFrom | null => {
  const mark = markOf(row) as LinkFrom | null
  return mark?.by === 'thread' && mark.projectSector === undefined && row.scope !== 'work' ? mark : null
}

/** A move to a worker: `home`, the job of a project thread by its home's own ids, for its mark there; null for a thread that carries no job. */
export interface BareMove {
  home: Pick<LinkFrom, 'host' | 'workspaceId'> | null
}

/** A row as it goes to a worker: its mark names the job at its home and pins no sector, and its Work record stays. */
function bareRow(row: Row, home: BareMove['home']): Row {
  const mark = markOf(row) as LinkFrom | null
  const { projectSector: _sector, ...rest } = mark ?? ({} as LinkFrom)
  return { ...row, ...('working_json' in row ? { working_json: null } : {}), ...(mark && home ? { link_from: JSON.stringify({ ...rest, ...home }) } : {}) }
}

export const protectedMove = (row: Row) => !!row.opened_repo || !!row.project_press ||
  row.far_starter === 'project' || projectPressRequired({ linkFrom: markOf(row) })

/**
 * What a master's `move_thread` may move. As `true`, no protected thread. As `job` (a job's master he started), a
 * thread that carries a job and its helpers, by each row's own word: never one whose mark names no job, one in no job,
 * or one of a job that keeps its threads on their computer. `sectorOf` reads a Work row's job on the computer that holds
 * it; without it (rows another computer sent, which it judged) a Work row's job is not asked again.
 */
export function checkToolMove(rows: readonly Row[], byTool: ByTool, sectorOf?: (row: Row) => string | null): void {
  const held = (row: Row): boolean => {
    const mark = markOf(row)
    if (byTool !== 'job') return protectedMove(row) || mark?.by === 'thread'
    if (row.scope !== 'work' && mark?.by !== 'thread') return true
    const sector = row.scope === 'work' ? (sectorOf ? sectorOf(row) : undefined) : (mark.projectSector as string | undefined)
    return sector === null || (!!sector && ONE_KIND_WITHHELD.includes(sector))
  }
  if (rows.some(held)) throw new MoveRefused('Only the person can move this thread, from a window.')
}

/** The sector of the job a Work row's workspace is, on the computer that holds the row; null outside every job. */
export function rowSector(db: DatabaseSync, row: Row): string | null {
  const project = row.project_id ? (db.prepare('SELECT workspace_id FROM projects WHERE id = ?').get(row.project_id) as { workspace_id: string } | undefined) : undefined
  const id = project?.workspace_id ?? row.workspace_id
  const w = id ? (db.prepare('SELECT kind, sector FROM workspaces WHERE id = ?').get(id) as { kind: string | null; sector: string | null } | undefined) : undefined
  return w?.kind === 'work' ? w.sector : null
}

/** Older hosts discard the pinned job and the press requirement on delegated Work. */
export function checkProjectMove(host: MoveHost, peer: string, rows: readonly Row[]): void {
  if (rows.some(protectedMove) && !host.projectMoves?.(peer)) throw new MoveRefused(`Both computers must be able to run a job's threads in its repos. Update Docket on ${host.peerName?.(peer) ?? peer} and use one of your own computers.`)
}

interface BranchState {
  project?: PreparedBranch['project']
  plan: SessionMoveBranchPlan
  /** The checkout the branch lands in or under. */
  repo: string
  blobs: { bundle?: BlobLanding; patch?: BlobLanding }
  /** What the repo had checked out before the step (an abort goes back to it). */
  previousBranch: string | null
  landing: SessionMoveBranchLanding | null
}

interface Landing {
  manifest: SessionMoveManifest
  ids: string[]
  chain: string
  next: number
  received: Map<string, number>
  chunks: Map<number, Set<number>>
  staging: string
  /** Where each file lands here, by manifest index. */
  targets: string[]
  answer: SessionImportBeginAnswer
  /** The branch step, when the manifest carried a branch and this host has the repo. */
  branch: BranchState | null
}

const tableColumns = (db: DatabaseSync, table: string): Set<string> =>
  new Set((db.prepare(`PRAGMA main.table_info(${table})`).all() as { name: string }[]).map((r) => r.name))

const safeRel = (rel: string): boolean => !isAbsolute(rel) && !normalize(rel).split(/[\\/]/).includes('..') && normalize(rel) !== '.'

export class MoveImports {
  private readonly landings = new Map<string, Landing>()
  /** What the branch step has to tell the thread once it is live, by root id. */
  private readonly notes = new Map<string, string>()
  constructor(private readonly host: MoveHost) {}

  private exists(path: string): boolean {
    return (this.host.exists ?? existsSync)(path)
  }

  private get git(): GitRunner {
    return this.host.git ?? runGit
  }

  private stagingDir(moveId: string): string {
    return join(this.host.dataDir, 'session-move', moveId.replace(/[^A-Za-z0-9_-]/g, '_'))
  }

  /**
   * This host's copy of the sender's linked project: an existing one only (by
   * link id, else a same-named unlinked project in the linked workspace, which
   * gets stamped). A move never creates a project; null falls back to the path.
   */
  private async linkedCopy(facts: ProjectLinkFacts | null, senderWorkRoot: string): Promise<{ id: string; workspaceId: string; cwd: string; why?: undefined } | { why: string } | null> {
    if (!facts || !this.host.ensureLinked) return null
    const args: EnsureLinkedArgs = {
      projectLinkId: facts.linkId,
      workspaceLinkId: facts.workspaceLinkId,
      name: facts.name,
      branch: facts.branch,
      mode: facts.mode,
      callerWorkspacePath: facts.workspacePath,
      callerProjectCwd: facts.cwd,
      callerWorkRoot: senderWorkRoot,
      ...(facts.workspaceGithubRepo ? { workspaceGithubRepo: facts.workspaceGithubRepo } : {})
    }
    try {
      const probe = await this.host.ensureLinked({ ...args, dryRun: true })
      const clone = !probe.project
      if (clone && !this.host.mayClone?.()) return null
      // Found one: the real call returns the same copy, stamping a same-named one with the link. None: its repo is cloned.
      const copy = await this.host.ensureLinked(clone ? { ...args, clone: true, asRepo: true } : args)
      return copy.project ? { id: copy.project.id, workspaceId: copy.project.workspaceId, cwd: stripSlash(copy.project.cwd) } : clone && copy.note ? { why: copy.note } : null
    } catch (err) {
      return { why: err instanceof Error ? err.message : String(err) }
    }
  }

  /** Check, remap and resolve; land the rows hidden. Throws MoveRefused with the reason. */
  async begin(manifest: SessionMoveManifest): Promise<SessionImportBeginAnswer> {
    const db = this.host.db
    if (manifest.to !== this.host.environmentId) throw new MoveRefused(`this host is ${this.host.environmentId}, not ${manifest.to}`)
    checkProjectMove(this.host, manifest.from, manifest.sessions)
    const ids = manifest.sessions.map((s) => String(s.id))
    if (String(manifest.sessions[0].id) !== manifest.rootId) throw new MoveRefused('the manifest does not start with its root')
    // Ids name directories here (html-renders/<id>): the alphabet session.create allows, nothing else.
    for (const id of ids) if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new MoveRefused(`bad session id ${JSON.stringify(id)}`)
    for (const id of ids) {
      const state = rowState(moveCols(db, id), id)
      if (state.state === 'live' || state.state === 'exporting') throw new MoveRefused('the thread is already on this host')
    }
    for (const f of manifest.files) if (!safeRel(f.rel) || !ids.includes(f.sessionId)) throw new MoveRefused(`bad file entry ${JSON.stringify(f.rel)}`)
    // What a move module carried needs that module here: rows and files are refused out loud, never dropped.
    const mods = new Map(modulesOf(db).map((m) => [m.id, m]))
    const moduleFile = (rel: string): { module: MoveModule; rest: string } => {
      const at = rel.search(/[\\/]/)
      const id = at < 0 ? rel : rel.slice(0, at)
      const module = mods.get(id)
      if (!module?.dir) throw new MoveRefused(`this host has no ${id} to take the thread's files`)
      const rest = at < 0 ? '' : rel.slice(at + 1)
      if (!rest || !safeRel(rest)) throw new MoveRefused(`bad file entry ${JSON.stringify(rel)}`)
      return { module, rest }
    }
    for (const f of manifest.files) if (f.kind === 'module') moduleFile(f.rel)
    for (const id of Object.keys(manifest.modules ?? {})) if (!mods.get(id)?.land) throw new MoveRefused(`this host cannot take the thread's ${id} rows`)

    const ctx = {
      map: this.host.pathMap(),
      senderHome: manifest.home,
      senderWork: manifest.workRoot,
      home: this.host.home(),
      work: this.host.workRoot()
    }
    const land = (path: string): string => {
      const c = landingCandidates(path, ctx)
      return c.find((x) => this.exists(x)) ?? c[0]
    }
    const root = manifest.sessions[0]
    // The app's own move says why on the thread, unless the branch step has something he must know.
    if (manifest.why) this.notes.set(manifest.rootId, `Moved here to balance the load: ${manifest.why}`)
    // A job's code thread that comes without its job: the job's home says the repo is linked before anything is cloned.
    const code = codeMark(root)
    for (const s of manifest.sessions) {
      const mark = codeMark(s)
      if (mark && (!code || mark.host !== code.host || mark.workspaceId !== code.workspaceId)) throw new MoveRefused('The thread and its children must belong to the same job.')
    }
    if (code) {
      if (!manifest.projectLink || !this.host.confirmCode) throw new MoveRefused("the other computer does not say which repo of the job the thread works in")
      try {
        await this.host.confirmCode(code, manifest.projectLink.workspaceLinkId)
      } catch (err) {
        throw new MoveRefused(err instanceof Error ? err.message : String(err))
      }
    }
    const copied = await this.linkedCopy(manifest.projectLink ?? null, manifest.workRoot)
    const linked = copied && 'id' in copied ? copied : null
    const uncopied = copied && !linked ? ` (${copied.why})` : ''
    if (code && !linked) throw new MoveRefused(`this computer has no copy of the thread's repo${uncopied}`)
    // The branch: planned now, so the rows land at the path the thread will run in (a worktree may not exist yet).
    let branch: BranchState | null = null
    const carried = manifest.modules?.project?.[0] as PreparedBranch['project']
    if (!!carried !== privateProject(root) || (!carried && manifest.sessions.some(privateProject)))
      throw new MoveRefused('The private branch must travel with its thread.')
    const site = carried && await this.host.projectSites?.()?.arrival(carried.ticket)
    if (carried) {
      const descriptor = manifest.branch
      const t = site?.ticket
      if (!site || !t || t.id !== manifest.rootId || !descriptor || descriptor.head !== carried.head ||
          descriptor.branch !== ticketBranch(t) || descriptor.transport === 'origin' || descriptor.patch ||
          manifest.projectLink || t.opened !== !!root.opened_repo || t.opened !== (root.scope === 'work'))
        throw new MoveRefused('The destination could not verify the private branch for this thread.')
      for (const s of manifest.sessions) {
        const mark = markOf(s)
        const saved = s.opened_repo && JSON.parse(String(s.opened_repo))
        if (t.opened ? (s.scope !== 'work' || (saved && (s !== root || saved.linkId !== t.grant || saved.sector !== t.sector ||
          saved.target !== t.target)) || manifest.workHomes?.[String(s.id)]?.sector !== t.sector) :
          (s.scope === 'work' || !projectThread({ linkFrom: mark }) || mark.projectSector !== t.sector || saved))
          throw new MoveRefused('The thread and its children must belong to the same job and branch.')
      }
      const cwd = join(this.host.home(), '.temp-code', 'worktrees', `link-${t.id}-${randomUUID()}`)
      const plan = await planProjectBranch(site.base, cwd, this.git)
      branch = { plan, project: carried, repo: site.base, blobs: {}, previousBranch: null, landing: null }
    } else if (manifest.branch) {
      const repo = [manifest.branch.mainCheckout, manifest.project?.cwd, manifest.workspace?.path]
        .filter((p): p is string => !!p)
        .map(land)
        .find((p) => this.exists(p)) ?? linked?.cwd
      const plan = repo ? await planBranchLanding(repo, manifest.branch, this.git) : null
      if (repo && plan) branch = { plan, repo, blobs: {}, previousBranch: null, landing: null }
    }
    // The project: this host's linked copy when the sender's is linked (a folder can hold two projects).
    const job = root.scope === 'work' && manifest.workHomes?.[String(root.id)]
    const sector = job && job.sector
    const matched = sector && tableColumns(db, 'workspaces').has('kind')
      ? db.prepare("SELECT id, path FROM workspaces WHERE kind = 'work' AND sector = ?").get(sector) as { id: string; path: string } | undefined : undefined
    if (site?.ticket.opened && matched?.id !== site.job.id) throw new MoveRefused('The job changed during the move.')
    if (sector && !site && (branch || manifest.projectLink)) throw new MoveRefused("A job's thread cannot move by a repo's link or branch.")
    let rootCwd = matched?.path ?? (branch ? branch.plan.cwd : land(String(root.cwd)))
    // No branch to carry (an empty thread, or no checkout): a folder missing here is the linked copy's.
    if (!branch && !this.exists(rootCwd) && linked && this.exists(linked.cwd)) rootCwd = linked.cwd
    const inFolder = !!code && !manifest.branch && (await plainFolder(rootCwd))
    if (!branch && !this.exists(rootCwd)) throw new MoveRefused(`${rootCwd} does not exist on this host${uncopied}`)

    // The workspace: the linked copy's, else the one at the remapped workspace path, else the deepest one holding the cwd.
    const workspaces = db.prepare(`SELECT id, path FROM workspaces`).all() as { id: string; path: string }[]
    const byPath = new Map(workspaces.map((w) => [stripSlash(w.path), w.id]))
    let workspaceId: string | null = matched?.id ?? site?.code.id ?? linked?.workspaceId ?? null
    if (!workspaceId && manifest.workspace) {
      for (const c of landingCandidates(manifest.workspace.path, ctx)) {
        const hit = byPath.get(stripSlash(c))
        if (hit) {
          workspaceId = hit
          break
        }
      }
    }
    if (!workspaceId) {
      const holding = workspaces
        .filter((w) => rootCwd === stripSlash(w.path) || rootCwd.startsWith(stripSlash(w.path) + sep))
        .sort((a, b) => b.path.length - a.path.length)
      workspaceId = holding[0]?.id ?? null
    }
    if (!workspaceId) throw new MoveRefused(`no workspace on this host holds ${rootCwd}; add the workspace here first`)

    // Work: every row lands in that one workspace. When it is a Work workspace, each Work thread must be of its job.
    const work = manifest.sessions.filter((s) => s.scope === 'work')
    if (work.length && tableColumns(db, 'workspaces').has('kind')) {
      const landing = db.prepare(`SELECT name, path, kind, sector, link_id FROM workspaces WHERE id = ?`).get(workspaceId) as
        | { name: string; path: string; kind: string; sector: string | null; link_id: string | null }
        | undefined
      if (sector && landing?.kind !== 'work') throw new MoveRefused('This computer has no workspace for this job.')
      if (landing?.kind === 'work') {
        if (!manifest.workHomes) throw new MoveRefused(`the other host's build does not say which job a thread is from; update it, then move the thread`)
        const sameFolder = (senderPath: string): boolean => landingCandidates(senderPath, ctx).some((c) => stripSlash(c) === stripSlash(landing.path))
        const { sectorOwner } = workHomeOf({ ...landing, id: workspaceId, kind: 'work', git: false, createdAt: 0 })
        for (const s of work) {
          const why = workLandingRefusal(manifest.workHomes[String(s.id)], { ...landing, sectorOwner }, sameFolder)
          if (why) throw new MoveRefused(why)
        }
      }
    }

    const projects = db.prepare(`SELECT id, cwd FROM projects WHERE workspace_id = ?`).all(workspaceId) as { id: string; cwd: string }[]
    const projectAt = (cwd: string): string | null => projects.find((p) => stripSlash(p.cwd) === stripSlash(cwd))?.id ?? null
    const rootProject = matched ? null : site ? site.projectId : linked?.id ?? (manifest.project ? (projectAt(land(manifest.project.cwd)) ?? projectAt(rootCwd)) : projectAt(rootCwd))

    const missing = new Set(manifest.transcriptMissing)
    const cols = tableColumns(db, 'sessions')
    const foldCols = tableColumns(db, 'session_folds')
    const landed = new Map<string, string>()
    const rows: Row[] = manifest.sessions.map((s) => {
      const id = String(s.id)
      const cwd = site || matched || id === manifest.rootId || s.cwd === root.cwd ? rootCwd : land(String(s.cwd))
      landed.set(id, cwd)
      const plan = typeof s.plan_path === 'string' && isAbsolute(s.plan_path) ? land(s.plan_path) : s.plan_path
      const project =
        id === manifest.rootId
          ? rootProject
          : s.project_id && manifest.project && s.project_id === manifest.project.id
            ? rootProject
            : projectAt(cwd)
      return {
        ...s,
        ...(site && !site.ticket.opened ? { link_from: JSON.stringify({ ...markOf(s), host: this.host.environmentId, workspaceId: site.job.id }) } : {}),
        ...(site && s.opened_repo ? { opened_repo: JSON.stringify({ linkId: site.ticket.grant, sector: site.ticket.sector, workspaceId: site.code.id,
          projectId: site.projectId, target: site.ticket.target, base: site.base, cwd: branch!.plan.cwd }) } : {}),
        ...(site ? { project_press: 1 } : {}),
        cwd,
        plan_path: plan ?? null,
        project_id: site ? rootProject : project,
        workspace_id: workspaceId,
        native_id: missing.has(id) ? null : (s.native_id ?? null),
        cold: 0,
        busy_since: null,
        moving_to: null,
        moved_to: null,
        moving_from: manifest.from,
        move_id: manifest.moveId
      }
    })

    // Where the files land: pages under this host's html-renders, transcripts under the remapped cwd's slug.
    const nativeOf = new Map(manifest.sessions.map((s) => [String(s.id), s.native_id ? String(s.native_id) : null]))
    const targets = manifest.files.map((f) => {
      if (f.kind === 'html') return join(htmlDirOf(this.host.dataDir, f.sessionId), f.rel)
      if (f.kind === 'codex') return join(this.host.codexDir(), 'sessions', f.rel)
      if (f.kind === 'module') {
        const { module, rest } = moduleFile(f.rel)
        return join(module.dir!(this.host.dataDir, f.sessionId), rest)
      }
      const native = nativeOf.get(f.sessionId)
      if (!native || !(f.rel === `${native}.jsonl` || f.rel.startsWith(`${native}/`))) throw new MoveRefused(`bad transcript entry ${JSON.stringify(f.rel)}`)
      return join(this.host.claudeDir(), 'projects', claudeSlug(landed.get(f.sessionId)!), f.rel)
    })

    // A stale landing of an earlier attempt, or the tombstone this host kept when the thread left: replaced.
    const prior = this.landings.get(manifest.moveId)
    if (prior) await this.discard(prior)
    db.exec('BEGIN')
    try {
      // A retried import may replace a hidden landing with pending acts.
      const stale = ids.filter(id => moveCols(db, id)?.moving_from)
      if (stale.length) mods.get('project-held')?.drop?.(this.host, stale)
      // A tombstone replaced here is not put back if this move fails; its files on this host still have their thread.
      const left = db.prepare(`INSERT OR REPLACE INTO settings (key, value) SELECT ? || id, moved_to FROM sessions WHERE id = ? AND moved_to IS NOT NULL`)
      for (const id of ids) left.run(LEFT_HERE, id)
      dropRows(db, ids)
      db.prepare('DELETE FROM settings WHERE key = ?').run(ENDED_JOBS + manifest.rootId)
      db.prepare('DELETE FROM settings WHERE key = ?').run(IN_PLAIN_FOLDER + manifest.rootId)
      if (inFolder) db.prepare("INSERT INTO settings (key, value) VALUES (?, '1')").run(IN_PLAIN_FOLDER + manifest.rootId)
      if (manifest.ended?.length) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(ENDED_JOBS + manifest.rootId, JSON.stringify(manifest.ended))
      for (const row of rows) {
        // A Work subagent's record keeps only what means the same here (historyImport.ts `landedWorking`).
        if ('working_json' in row) row.working_json = landedWorking(row.working_json)
        const keys = Object.keys(row).filter((k) => cols.has(k))
        db.prepare(`INSERT INTO sessions (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k] ?? null))
      }
      if (site?.ticket.keyed) {
        const t = site.ticket
        db.prepare(`INSERT INTO session_repos (session_id, link_id, sector, workspace_id, project_id, base, target, cwd, mode, branch)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'write', ?)`).run(t.id, t.grant, t.sector, site.code.id, site.projectId,
            site.base, t.target, branch!.plan.cwd, ticketBranch(t))
      }
      for (const f of manifest.folds) {
        if (!ids.includes(String(f.session_id))) continue
        const keys = Object.keys(f).filter((k) => foldCols.has(k))
        db.prepare(`INSERT OR REPLACE INTO session_folds (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => f[k] ?? null))
      }
      for (const m of mods.values()) {
        m.drop?.(this.host, ids)
        const carried = manifest.modules?.[m.id]
        if (carried && m.land) m.land(this.host, carried, { ids, from: manifest.from, workspaceId, land })
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    this.host.forget?.(ids)
    const staging = this.stagingDir(manifest.moveId)
    rmSync(staging, { recursive: true, force: true })
    const answer: SessionImportBeginAnswer = { cwd: rootCwd, workspaceId, projectId: rootProject, branchPlan: branch?.plan ?? null }
    this.landings.set(manifest.moveId, {
      manifest,
      ids,
      chain: chainStart(manifest.moveId, manifest.rootId),
      next: 0,
      received: new Map(),
      chunks: new Map(),
      staging,
      targets,
      answer,
      branch
    })
    return answer
  }

  // ── the branch step, before any part ──────────────────────────────────

  branchChunk(frame: SessionMoveBlobFrame): { chunk: number } {
    const l = this.landing(frame.moveId)
    if (!l.branch) throw new Error('session.import.branch.chunk: this landing carries no branch')
    if (l.next > 0) throw new Error('session.import.branch.chunk: the parts already started')
    const landing = (l.branch.blobs[frame.blob] ??= new BlobLanding(join(l.staging, 'branch', frame.blob), frame.blob))
    landing.take(frame)
    return { chunk: frame.chunk }
  }

  /**
   * Fetch or unbundle, check out, apply the patch; the rows move to where
   * the branch landed when that differs from the plan. Throws when the
   * commit cannot be brought here (a BranchFetchFailed on an origin fetch:
   * the sender may bundle instead and call again).
   */
  async branchCommit(moveId: string, declared: { transport: 'origin' | 'bundle' | 'none'; bundle: SessionMoveBlob | null; patch: SessionMoveBlob | null }): Promise<SessionMoveBranchLanding> {
    const l = this.landing(moveId)
    const b = l.branch
    const m = l.manifest.branch
    if (!b || !m) throw new Error('session.import.branch.commit: this landing carries no branch')
    if (b.landing) return b.landing
    if (l.next > 0) throw new Error('session.import.branch.commit: the parts already started')
    const bundlePath = declared.transport === 'bundle' && declared.bundle ? (b.blobs.bundle?.finish(declared.bundle) ?? null) : null
    if (declared.transport === 'bundle' && !bundlePath) throw new Error('session.import.branch.commit: no bundle arrived')
    if (m.patch && (!declared.patch || declared.patch.sha256 !== m.patch.sha256)) throw new Error('session.import.branch.commit: the patch is not the one the manifest declared')
    const patchPath = declared.patch ? (b.blobs.patch?.finish(declared.patch) ?? null) : null
    if (declared.patch && !patchPath) throw new Error('session.import.branch.commit: the patch did not arrive whole')
    b.previousBranch = (await this.git(b.repo, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ({ stdout: '' }))).stdout.trim() || null
    if (b.project && (declared.transport === 'origin' || declared.patch)) throw new MoveRefused('Use the private project snapshot.')
    const landing = b.project ? await landProjectBranch(b.plan, b.project, bundlePath, this.git)
      : await landBranch({ projectCwd: b.repo, plan: b.plan, branch: m, transport: declared.transport, bundlePath, patchPath, git: this.git })
    b.landing = landing
    if (!b.project?.ticket.opened && landing.cwd !== l.answer.cwd) {
      const st = this.host.db.prepare(`UPDATE sessions SET cwd = ? WHERE id = ? AND cwd = ?`)
      for (const id of l.ids) st.run(landing.cwd, id, l.answer.cwd)
      l.answer = { ...l.answer, cwd: landing.cwd }
      this.host.forget?.(l.ids)
    }
    // One row on the thread only when the patch did not apply (the toast carries every other remark).
    if (landing.patch === 'kept' && landing.note) this.notes.set(l.manifest.rootId, `Moved here with branch ${landing.branch ?? landing.head.slice(0, 10)} at ${landing.cwd}. ${landing.note}.`)
    return landing
  }

  /** The note the branch step left for the thread, once; null when there is none. */
  takeNote(rootId: string): string | null {
    const n = this.notes.get(rootId) ?? null
    this.notes.delete(rootId)
    return n
  }

  /** The branch step's answer so far, for the result (the landing, once it ran). */
  branchLanding(moveId: string): SessionMoveBranchLanding | null {
    return this.landings.get(moveId)?.branch?.landing ?? null
  }

  private landing(moveId: string): Landing {
    const l = this.landings.get(moveId)
    if (!l) throw new Error(`no move ${moveId} in progress here`)
    return l
  }

  part(frame: SessionMoveFrame): { index: number } {
    const l = this.landing(frame.moveId)
    if (frame.index === l.next - 1) return { index: frame.index } // a retry of the last one
    if (frame.index !== l.next) throw new Error(`session.import.part: expected part ${l.next}, got ${frame.index}`)
    if (l.next === 0 && l.branch && !l.branch.landing) throw new Error('session.import.part: the branch step did not run')
    const chain = chainNext(l.chain, frame.part)
    if (chain !== frame.sha) throw new Error(`session.import.part: part ${frame.index} does not match its digest`)
    const part = frame.part
    if (part.kind === 'events') {
      if (!l.ids.includes(part.sessionId)) throw new Error('session.import.part: rows of a session outside the move')
      const db = this.host.db
      const insert = db.prepare(`INSERT OR REPLACE INTO main.events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)`)
      db.exec('BEGIN')
      try {
        for (const r of part.rows) insert.run(part.sessionId, r.seq, r.ts, r.payload)
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
      l.received.set(part.sessionId, (l.received.get(part.sessionId) ?? 0) + part.rows.length)
    } else {
      const f = l.manifest.files[part.file]
      if (!f) throw new Error('session.import.part: no such file')
      const expected = Math.max(1, Math.ceil(f.size / SESSION_MOVE_FILE_CHUNK))
      if (part.chunks !== expected || part.chunk >= expected) throw new Error('session.import.part: chunk out of range')
      const dir = join(l.staging, String(part.file))
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(dir, String(part.chunk)), Buffer.from(part.dataBase64, 'base64'), { mode: 0o600 })
      const got = l.chunks.get(part.file) ?? new Set<number>()
      got.add(part.chunk)
      l.chunks.set(part.file, got)
    }
    l.chain = chain
    l.next++
    return { index: frame.index }
  }

  /** Everything arrived and matches: the files go into place and the digest comes back. The rows stay hidden until release.
   *  `digest` null (a pull: the source compares on its own commit) skips the comparison here. */
  commit(moveId: string, digest: string | null): { digest: string } {
    const l = this.landing(moveId)
    const m = l.manifest
    if (l.next !== m.parts) throw new Error(`session.import.commit: ${l.next} of ${m.parts} parts arrived`)
    if (l.branch && !l.branch.landing) throw new Error('session.import.commit: the branch step did not run')
    const mine = finalDigest(l.chain, m)
    if (digest !== null && mine !== digest) throw new Error('session.import.commit: the digest does not match')
    const count = this.host.db.prepare(`SELECT count(*) AS n FROM main.events WHERE session_id = ?`)
    for (const id of l.ids) {
      const have = (count.get(id) as { n: number }).n
      if (have !== (m.events[id] ?? 0)) throw new Error(`session.import.commit: ${have} of ${m.events[id] ?? 0} rows of ${id}`)
    }
    // Every file whole and matching before any is put in place.
    const ready: Buffer[] = m.files.map((f, i) => {
      const chunks = Math.max(1, Math.ceil(f.size / SESSION_MOVE_FILE_CHUNK))
      if ((l.chunks.get(i)?.size ?? 0) !== chunks) throw new Error(`session.import.commit: ${f.rel} is incomplete`)
      const data = Buffer.concat(Array.from({ length: chunks }, (_, c) => readFileSync(join(l.staging, String(i), String(c)))))
      if (data.length !== f.size || sha256(data) !== f.sha256) throw new Error(`session.import.commit: ${f.rel} does not match its hash`)
      return data
    })
    for (const id of l.ids) rmSync(htmlDirOf(this.host.dataDir, id), { recursive: true, force: true })
    removeModuleDirs(this.host, l.ids)
    ready.forEach((data, i) => {
      const target = l.targets[i]
      mkdirSync(dirname(target), { recursive: true })
      const tmp = `${target}.tc-move-${process.pid}`
      writeFileSync(tmp, data)
      renameSync(tmp, target)
    })
    rmSync(l.staging, { recursive: true, force: true })
    this.landings.delete(moveId)
    // The worktree the branch step made is the thread's from here on (an abort before this point removed it).
    const bl = l.branch?.landing
    if (bl?.created && l.branch) this.host.recordResource?.(m.rootId, { kind: 'worktree', path: bl.cwd, branch: bl.branch, repo: l.branch.repo })
    return { digest: mine }
  }

  private async discard(l: Landing): Promise<void> {
    this.landings.delete(l.manifest.moveId)
    this.notes.delete(l.manifest.rootId)
    rmSync(l.staging, { recursive: true, force: true })
    const b = l.branch
    if (b?.landing) await undoBranchLanding(b.repo, b.landing, b.previousBranch, this.git).catch(() => undefined)
  }

  /** Forget a landing in memory and undo its branch step (the rows are dropped by dropLanding). */
  forget(moveId: string): Promise<void> {
    const l = this.landings.get(moveId)
    return l ? this.discard(l) : Promise.resolve()
  }

  get active(): string[] {
    return [...this.landings.keys()]
  }
}

/** Delete these rows and everything keyed by them (events, folds). */
function dropRows(db: DatabaseSync, ids: readonly string[]): void {
  for (const id of ids) {
    db.prepare(`DELETE FROM main.events WHERE session_id = ?`).run(id)
    db.prepare(`DELETE FROM cold.events WHERE session_id = ?`).run(id)
    db.prepare(`DELETE FROM session_folds WHERE session_id = ?`).run(id)
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id)
  }
}

/** The hidden landing of a subtree (by its root, or by move id): rows, events, folds and pages go. Returns the ids dropped. */
export function dropLanding(host: MoveHost, opts: { sessionId?: string; moveId?: string }): string[] {
  const db = host.db
  let ids: string[] = []
  if (opts.moveId) ids = (db.prepare(`SELECT id FROM sessions WHERE move_id = ? AND moving_from IS NOT NULL`).all(opts.moveId) as { id: string }[]).map((r) => r.id)
  else if (opts.sessionId) ids = subtreeIds(db, opts.sessionId).filter((id) => moveCols(db, id)?.moving_from)
  if (ids.length === 0) return []
  db.exec('BEGIN')
  try {
    for (const m of modulesOf(db)) m.drop?.(host, ids)
    dropRows(db, ids)
    for (const id of ids) db.prepare('DELETE FROM settings WHERE key = ?').run(ENDED_JOBS + id)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  for (const id of ids) rmSync(htmlDirOf(host.dataDir, id), { recursive: true, force: true })
  removeModuleDirs(host, ids)
  host.forget?.(ids)
  return ids
}

/** The landing becomes the thread. Returns the ids claimed. */
export function claimLanding(host: MoveHost, opts: { sessionId?: string; moveId?: string }): string[] {
  const db = host.db
  let ids: string[] = []
  if (opts.moveId) ids = (db.prepare(`SELECT id FROM sessions WHERE move_id = ? AND moving_from IS NOT NULL`).all(opts.moveId) as { id: string }[]).map((r) => r.id)
  if (ids.length === 0 && opts.sessionId) ids = subtreeIds(db, opts.sessionId).filter((id) => moveCols(db, id)?.moving_from)
  const from = ids.length ? (moveCols(db, ids[0])?.moving_from ?? '') : ''
  const st = db.prepare(`UPDATE sessions SET moving_from = NULL, move_id = NULL WHERE id = ?`)
  const back = db.prepare(`DELETE FROM settings WHERE key = ?`)
  for (const id of ids) {
    st.run(id)
    back.run(LEFT_HERE + id)
  }
  host.forget?.(ids)
  if (ids.length)
    for (const m of modulesOf(db)) {
      try {
        m.claimed?.(host, ids, from)
      } catch (err) {
        console.error(`[move] ${m.id} claimed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  return ids
}

/** The source's side of a finished move: rows kept as a tombstone pointing at `to`; events, folds and pages gone. */
export function tombstone(host: MoveHost, ids: readonly string[], to: string): void {
  const db = host.db
  db.exec('BEGIN')
  try {
    const st = db.prepare(`UPDATE sessions SET moved_to = ?, moving_to = NULL, move_id = NULL, archived = 1, cold = 0, busy_since = NULL WHERE id = ?`)
    for (const id of ids) {
      st.run(to, id)
      db.prepare(`DELETE FROM main.events WHERE session_id = ?`).run(id)
      db.prepare(`DELETE FROM cold.events WHERE session_id = ?`).run(id)
      db.prepare(`DELETE FROM session_folds WHERE session_id = ?`).run(id)
    }
    for (const m of modulesOf(db)) m.drop?.(host, ids)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  for (const id of ids) rmSync(htmlDirOf(host.dataDir, id), { recursive: true, force: true })
  removeModuleDirs(host, ids)
  host.forget?.(ids)
}

/** The ids of a landing in progress or held, by move id. */
export function landingIds(db: DatabaseSync, moveId: string): string[] {
  return (db.prepare(`SELECT id FROM sessions WHERE move_id = ? AND moving_from IS NOT NULL`).all(moveId) as { id: string }[]).map((r) => r.id)
}
