import { execFileBudgeted, statusBudget, withBudget } from './spawnBudget'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative as relativePath, resolve, sep } from 'node:path'
import type { CheckpointFile, CheckpointStatus } from '@shared/contract-checkpoint'
import type { GitChangedFile } from '@shared/contract-fsgit'
import { gitDiffIndex, gitHeadFiles } from './gitops'
import { keepBeforeUndo, sweepUndoCopies, type UndoChange } from './undoCopies'

/**
 * Per-session undo checkpoints (port of the donor's checkpoint.rs).
 *
 * `ensure` runs before every turn of a session: the first time it snapshots
 * every path already dirty against HEAD (its bytes, or its absence) so the
 * user's own edits survive an undo; each later time it refreshes that
 * baseline with the paths that became dirty since and that no turn touched,
 * which is what the person did by hand between turns (one `git diff`
 * listing per send, a snapshot per new path, no write when nothing is new).
 * A baseline path is never shown and never undone unless a turn's write
 * tool edits it, and then Undo restores the person's bytes. `record` marks
 * the paths a turn touches (snapshotting only files that do not exist yet,
 * so a late record can never freeze the agent's write as the baseline) and,
 * with `sync`, claims newly dirty paths that no other session in the same
 * project has claimed and that are not the person's baseline;
 * checkpointTurns.ts drives it from the host's own turn events.
 * A path dirty at a send whose bytes are not kept (one past
 * MAX_SNAPSHOT_FILES, a large or unreadable one) is still written down, as
 * `skipped`: it is never claimed and never undone, whoever changes it next.
 * A send git gives no whole answer to leaves the manifest not `complete`:
 * until a send has the whole list, nothing new is claimed or undone. One
 * outside a repository (`outside`) has no list either: a repository made
 * during the turn calls the person's files new, so a sync claims none.
 * A touched file that neither HEAD nor git's list names (an ignored one, any
 * one outside a repository) may be the person's: it is undone only when the
 * manifest knows the agent `made` it, because the look before the tool's
 * write (`there`) found none or a sync claimed it, else left and counted.
 * `status` lists touched paths that still differ from their baseline and
 * counts the `skipped` ones a turn changed, which Undo leaves (`left`);
 * `undo` restores bytes, missing state or HEAD and resets the index entry,
 * once all that stands in its way is copied aside (undoCopies.ts, `kept`);
 * it reads the whole checkout first, and with no whole answer from git it
 * throws and changes nothing;
 * `keep` advances the baseline (one path) or drops the checkpoint (all).
 *
 * Layout: `<root>/<sessionId>/manifest.json` plus `files/<relative>` blobs.
 */

/** Files whose bytes a baseline keeps, and touched paths Undo offers. Never how many paths a manifest knows. */
export const MAX_SNAPSHOT_FILES = 500
const MAX_TEXT_FILE_BYTES = 8 * 1024 * 1024

type SnapshotKind = 'contents' | 'missing' | 'skipped'
type FileState = { kind: 'contents'; bytes: Buffer } | { kind: 'missing' } | { kind: 'skipped' }

interface Manifest {
  cwd: string
  files: Map<string, SnapshotKind>
  touched: Set<string>
  tracked: Set<string>
  /** `files` names every path that was dirty at the last send. */
  complete: boolean
  /** The last send found no repository here; undefined until a send of a version that asks. */
  outside?: boolean
  /** Touched paths known to be the agent's own new files. */
  made: Set<string>
}
interface ManifestJson {
  cwd: string
  files: Record<string, SnapshotKind>
  touched?: string[]
  tracked?: string[]
  /** Absent in a manifest of the versions that stopped at the first MAX_SNAPSHOT_FILES dirty paths; false after a send git gave no whole answer to. */
  complete?: boolean
  outside?: boolean
  made?: string[]
}

/** A repo-relative path a turn touched, and whether HEAD has it (null: not asked yet). */
export interface TouchedPath {
  relative: string
  inHead: boolean | null
  /** Whether the file was there before the tool's write; absent when nobody could look in time. */
  there?: boolean
}

/** What a session's manifest knows: the paths its turns touched, and the
 *  paths it holds only as the person's baseline (dirty at a send, touched
 *  by no turn). */
export interface ManifestPaths {
  touched: Set<string>
  baseline: Set<string>
}
const manifestPaths = (manifest: Manifest): ManifestPaths => ({
  touched: new Set(manifest.touched),
  baseline: new Set([...manifest.files.keys()].filter((relative) => !manifest.touched.has(relative)))
})

const empty = (): CheckpointStatus => ({ files: [] })

/** What sync needs to know about every other session's manifest. */
interface IndexedManifest {
  root: string
  touched: Set<string>
}
const indexed = (manifest: Manifest): IndexedManifest => ({
  root: expandHome(manifest.cwd),
  touched: new Set(manifest.touched)
})

export class CheckpointStore {
  private readonly chains = new Map<string, Promise<unknown>>()
  /** Every manifest under root by session, read once and kept current by
   *  this store's own saves and drops. sync asks after every turn what the
   *  other sessions in the project have claimed; reading thousands of
   *  manifest dirs off disk for each answer was most of its cost. */
  private manifests: Promise<Map<string, IndexedManifest>> | null = null
  /** Where Undo's copies stand, beside the checkpoints: dropping a checkpoint leaves them. */
  private readonly copies: string

  constructor(readonly root: string) {
    this.copies = join(dirname(root), 'undone')
  }

  /** Before a turn: the session's baseline in this cwd, made at the first
   *  send and refreshed at every later one (`refresh`). */
  ensure(sessionId: string, cwd: string): Promise<void> {
    return this.serialized(sessionId, async () => {
      const root = await projectRoot(cwd)
      const dir = this.sessionDir(sessionId)
      const existing = await readManifest(dir)
      if (existing && (await sameCwd(existing.cwd, cwd))) return this.refresh(sessionId, dir, root, existing)
      if (existing) await this.drop(sessionId)
      await mkdir(join(dir, 'files'), { recursive: true })
      const manifest: Manifest = { cwd: root, files: new Map(), touched: new Set(), tracked: new Set(), complete: false, made: new Set() }
      await this.refresh(sessionId, dir, root, manifest)
    })
  }

  /** A later send: a path dirty now that the manifest knows neither as a
   *  snapshot nor as touched became dirty between turns, by the person's
   *  hand. It is snapshotted as their baseline, so the settle's sync never
   *  claims it and Undo never removes it; a send with nothing new writes
   *  nothing. With no whole list from git what the person changed is not
   *  known, and the manifest says so (`complete`, `outside`), over a restart
   *  too. */
  private async refresh(sessionId: string, dir: string, root: string, manifest: Manifest): Promise<void> {
    // Touched with no snapshot where there was no repository: nobody knows whose, whatever git says of it from here on.
    if (manifest.outside) for (const relative of manifest.touched) if (!manifest.files.has(relative) && !manifest.made.has(relative)) manifest.files.set(relative, 'skipped')
    const index = await wholeIndex(root).catch(() => undefined)
    const fresh = repoPaths(index ?? []).filter((relative) => !manifest.files.has(relative) && !manifest.touched.has(relative))
    const outside = index === null
    if (index !== undefined && fresh.length === 0 && manifest.complete && manifest.outside === outside) return
    await snapshotBaseline(dir, root, manifest, fresh)
    manifest.complete = index !== undefined
    if (index !== undefined) manifest.outside = outside
    await this.save(sessionId, manifest)
  }

  /**
   * The paths a turn touched, merged into the manifest with at most one
   * write; with `sync`, also the newly dirty paths no other session in the
   * project has claimed; `forget` drops paths a turn touched that it also
   * removed (nothing to show or undo). Answers what the manifest knows
   * (its touched paths and the person's baseline paths), or null when the
   * session has no checkpoint for this cwd.
   */
  record(
    sessionId: string,
    cwd: string,
    touched: readonly TouchedPath[],
    options: { sync?: boolean; forget?: readonly string[] } = {}
  ): Promise<ManifestPaths | null> {
    return this.serialized(sessionId, async () => {
      const manifest = await this.loadMatching(sessionId, cwd)
      if (!manifest) return null
      const root = await projectRoot(cwd)
      let dirty = await markTouched(root, manifest, touched)
      for (const relative of options.forget ?? []) {
        if (manifest.touched.delete(relative)) dirty = true
        manifest.made.delete(relative)
        if (manifest.files.get(relative) === 'missing' && manifest.files.delete(relative)) dirty = true
      }
      if (options.sync && (await this.claimDirty(sessionId, cwd, root, manifest, touched))) dirty = true
      if (dirty) await this.save(sessionId, manifest)
      return manifestPaths(manifest)
    })
  }

  /** Mark paths touched, asking HEAD about all of them in one git child. */
  capture(sessionId: string, cwd: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return Promise.resolve()
    return this.serialized(sessionId, async () => {
      const manifest = await this.loadMatching(sessionId, cwd)
      if (!manifest) return
      const root = await projectRoot(cwd)
      const relatives = [...new Set(paths.map((path) => relativeToRoot(root, path)))].filter((r): r is string => r !== null)
      const head = await inHeadMany(root, relatives)
      const touched = relatives.map((relative) => ({ relative, inHead: head.has(relative) }))
      if (await markTouched(root, manifest, touched)) await this.save(sessionId, manifest)
    })
  }

  async sync(sessionId: string, cwd: string): Promise<void> {
    await this.record(sessionId, cwd, [], { sync: true })
  }

  /** Claim the paths dirty now that were clean at the send (a baseline
   *  path is the person's), untouched so far and unclaimed by any other
   *  session in the project; none while the manifest may lack a path that
   *  was dirty at the send, or was made outside the repository there is now.
   *  Of the `touched` paths this record named, one the index was told to hide
   *  (assume-unchanged) may hold the person's own change, which git's list
   *  never named: it is marked `skipped`. */
  private async claimDirty(sessionId: string, cwd: string, root: string, manifest: Manifest, touched: readonly TouchedPath[]): Promise<boolean> {
    if (!manifest.complete || manifest.outside !== false) return false
    const index = (await gitDiffIndex(root, { whole: true }).catch(() => null))?.files
    if (!index) return false
    const foreign = await this.foreignTouchedPaths(cwd, sessionId)
    const gitDirty = new Set(index.map((file) => file.relative))
    const candidates: string[] = []
    for (const file of index) {
      const relative = tryRepoPath(file.relative)
      // Dirty at a send (snapshotted as the baseline): only a record may mark these.
      if (relative === null || foreign.has(relative) || manifest.files.has(relative)) continue
      if (!manifest.touched.has(relative)) candidates.push(relative)
    }
    const head = await inHeadMany(
      root,
      candidates.filter((relative) => !manifest.tracked.has(relative)).slice(0, MAX_SNAPSHOT_FILES)
    )
    const touch = toucher(manifest)
    let dirty = false
    for (const relative of candidates) {
      if (!(await fileDiffers(this.sessionDir(sessionId), root, manifest, relative, gitDirty, head))) continue
      if (head.has(relative)) manifest.tracked.add(relative)
      else manifest.made.add(relative)
      touch(relative)
      dirty = true
    }
    const quiet = touched.filter(({ relative, inHead }) => inHead && !gitDirty.has(relative) && !manifest.files.has(relative))
    for (const relative of await hiddenMany(root, quiet.map((path) => path.relative))) {
      manifest.files.set(relative, 'skipped')
      dirty = true
    }
    return dirty
  }

  /** A status already on its way for this session answers every caller
   *  that asks meanwhile (one review panel per pane, reconnects, the
   *  git-changed nudges), and its git runs on the panels' own budget. */
  private readonly statusInFlight = new Map<string, Promise<CheckpointStatus>>()

  status(sessionId: string, cwd: string): Promise<CheckpointStatus> {
    const key = `${sessionId}\0${cwd}`
    const inFlight = this.statusInFlight.get(key)
    if (inFlight) return inFlight
    const run = withBudget(statusBudget, () =>
      this.serialized(sessionId, () => this.statusUnlocked(sessionId, cwd))
    ).finally(() => {
      if (this.statusInFlight.get(key) === run) this.statusInFlight.delete(key)
    })
    this.statusInFlight.set(key, run)
    return run
  }

  undo(sessionId: string, cwd: string, relative?: string | null): Promise<CheckpointStatus> {
    return this.serialized(sessionId, async () => {
      const manifest = await this.loadMatching(sessionId, cwd)
      if (!manifest) return empty()
      const root = await projectRoot(cwd)
      const dir = this.sessionDir(sessionId)
      const one = relative == null ? null : repoPath(relative)
      const plan = await planUndo(dir, root, manifest, one).catch(unchanged(root))
      const kept = await keepBeforeUndo(this.copies, root, await changesOf(root, plan))
      await restoreAll(dir, root, manifest, plan).catch((error: Error) => {
        throw kept ? new Error(`${error.message}. The files as they were are in ${kept}`) : error
      })
      if (kept) void this.sweepCopies()
      const copied = kept ? { kept } : {}
      if (one !== null) return { ...(await this.statusUnlocked(sessionId, cwd)), ...copied }
      await this.drop(sessionId)
      return { ...empty(), ...copied }
    })
  }

  /** Drops the copies whose time is up; the host asks as it starts and daily, and each Undo after its own. */
  sweepCopies(): Promise<void> {
    return sweepUndoCopies(this.copies).catch(() => {})
  }

  keep(sessionId: string, cwd: string, relative?: string | null): Promise<CheckpointStatus> {
    return this.serialized(sessionId, async () => {
      const manifest = await this.loadMatching(sessionId, cwd)
      if (!manifest) return empty()
      const root = await projectRoot(cwd)
      const dir = this.sessionDir(sessionId)
      if (relative == null) {
        await this.drop(sessionId)
        return empty()
      }
      const rel = repoPath(relative)
      manifest.files.set(rel, await snapshotFile(dir, root, rel))
      await this.save(sessionId, manifest)
      return this.statusUnlocked(sessionId, cwd)
    })
  }

  private async statusUnlocked(sessionId: string, cwd: string): Promise<CheckpointStatus> {
    const manifest = await this.loadMatching(sessionId, cwd)
    if (!manifest) return empty()
    const root = await projectRoot(cwd)
    return diffFromManifest(this.sessionDir(sessionId), root, manifest, sharedDiffIndex)
  }

  /** One session's operations run in order; the manifest is never raced. */
  private serialized<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const prior = this.chains.get(sessionId) ?? Promise.resolve()
    const next = prior.then(fn, fn)
    const settled = next.then(
      () => undefined,
      () => undefined
    )
    this.chains.set(sessionId, settled)
    void settled.then(() => {
      if (this.chains.get(sessionId) === settled) this.chains.delete(sessionId)
    })
    return next
  }

  private sessionDir(sessionId: string): string {
    return join(this.root, sessionId)
  }

  private async loadMatching(sessionId: string, cwd: string): Promise<Manifest | null> {
    const manifest = await readManifest(this.sessionDir(sessionId))
    if (!manifest || !(await sameCwd(manifest.cwd, cwd))) return null
    return manifest
  }

  /** Paths already claimed by another live session in the same project. */
  private async foreignTouchedPaths(cwd: string, exceptSessionId: string): Promise<Set<string>> {
    const paths = new Set<string>()
    const root = expandHome(cwd.trim())
    for (const [sessionId, entry] of await this.index()) {
      if (sessionId === exceptSessionId || entry.root !== root) continue
      for (const path of entry.touched) paths.add(path)
    }
    return paths
  }

  private index(): Promise<Map<string, IndexedManifest>> {
    this.manifests ??= (async () => {
      const map = new Map<string, IndexedManifest>()
      for (const sessionId of await readdir(this.root).catch(() => [] as string[])) {
        const manifest = await readManifest(join(this.root, sessionId)).catch(() => null)
        if (manifest) map.set(sessionId, indexed(manifest))
      }
      return map
    })()
    return this.manifests
  }

  private async save(sessionId: string, manifest: Manifest): Promise<void> {
    await writeManifest(this.sessionDir(sessionId), manifest)
    ;(await this.index()).set(sessionId, indexed(manifest))
  }

  /** Forget a session's snapshot dir: what archiving a thread does, since
   *  undo means nothing for a thread nobody will send to without reviving
   *  it first (and the dirs were most of 17 GB on one machine). Runs on
   *  the session's chain so an in-flight record cannot recreate it. */
  discard(sessionId: string): Promise<void> {
    return this.serialized(sessionId, () => this.drop(sessionId))
  }

  private async drop(sessionId: string): Promise<void> {
    await rm(this.sessionDir(sessionId), { recursive: true, force: true })
    ;(await this.index()).delete(sessionId)
  }
}

// ── status ───────────────────────────────────────────────────────────

/** One `git diff` per checkout per moment, shared by every status that
 *  asks while it runs: ten panels on the same repo cost one child. Only
 *  statuses share — ensure and record read the index fresh, since
 *  they run right after a write and must see it. */
const indexInFlight = new Map<string, Promise<GitChangedFile[]>>()
function sharedDiffIndex(root: string): Promise<GitChangedFile[]> {
  const inFlight = indexInFlight.get(root)
  if (inFlight) return inFlight
  const run = gitDiffIndex(root)
    .then((index) => index.files)
    .finally(() => {
      if (indexInFlight.get(root) === run) indexInFlight.delete(root)
    })
  indexInFlight.set(root, run)
  return run
}

async function diffFromManifest(
  dir: string,
  root: string,
  manifest: Manifest,
  readIndex: (root: string) => Promise<GitChangedFile[]>,
  inHead: (root: string, relatives: string[]) => Promise<Set<string>> = inHeadMany
): Promise<CheckpointStatus> {
  const index = await readIndex(root)
  const byRelative = new Map(index.map((file) => [file.relative, file]))
  const gitDirty = new Set(byRelative.keys())
  // One git child answers "is it in HEAD" for every path that needs asking
  // (clean against the index, not yet known tracked), not one per file: a
  // status with sixty touched files used to queue sixty spawns behind the
  // app's shared child budget.
  const head = await inHead(
    root,
    [...manifest.touched].filter((relative) => (manifest.outside && !manifest.files.has(relative)) || (!gitDirty.has(relative) && !manifest.tracked.has(relative)))
  )
  const hidden = await hiddenMany(root, [...manifest.touched].filter((relative) => manifest.files.get(relative) === 'skipped' && !gitDirty.has(relative)))
  const files: CheckpointFile[] = []
  let left = 0
  for (const relative of manifest.touched) {
    const kind = manifest.files.get(relative)
    const listed = gitDirty.has(relative)
    const known = head.has(relative) || (!manifest.outside && (listed || manifest.tracked.has(relative)))
    if (kind === 'skipped' || (!kind && !known && !manifest.made.has(relative))) {
      if (listed || hidden.has(relative) || (!known && (await exists(join(root, relative))))) left++
      continue
    }
    if (!(await fileDiffers(dir, root, manifest, relative, gitDirty, head))) continue
    files.push(await describeChange(root, relative, byRelative.get(relative)))
  }
  files.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0))
  return left ? { files, left } : { files }
}

/** `head` must hold the answer for every path that is clean against the
 *  index and not in manifest.tracked (inHeadMany over that set). */
async function fileDiffers(
  dir: string,
  root: string,
  manifest: Manifest,
  relative: string,
  gitDirty: Set<string>,
  head: Set<string>
): Promise<boolean> {
  // Once a tracked path is clean against HEAD, its session change was
  // committed (or otherwise resolved) and no longer needs review.
  if (!gitDirty.has(relative) && (manifest.tracked.has(relative) || head.has(relative))) return false
  const kind = manifest.files.get(relative)
  if (kind === 'skipped') return false
  if (kind) return !sameState(await readWorktree(root, relative), await readSnapshot(dir, relative, kind))
  return gitDirty.has(relative) || ((await isFile(join(root, relative))) && !head.has(relative))
}

async function describeChange(root: string, relative: string, git: GitChangedFile | undefined): Promise<CheckpointFile> {
  if (git) {
    const { path, status, additions, deletions } = git
    return { path, relative: git.relative, status, additions, deletions }
  }
  const path = join(root, relative)
  return { path, relative, status: (await exists(path)) ? 'modified' : 'deleted', additions: 0, deletions: 0 }
}

// ── restore ──────────────────────────────────────────────────────────

/** The words the person reads when git failed before Undo had touched a file. */
const unchanged = (root: string) => (error: unknown): never => {
  throw new Error(`Git failed in ${basename(root)}, so nothing there was changed (${error instanceof Error ? error.message : String(error)})`)
}

interface UndoPlan {
  /** Back to HEAD, by git. */
  toHead: string[]
  /** Back to the person's bytes, or their absence. */
  toSnapshot: string[]
  /** Made by the thread: git says HEAD has none of them. */
  toRemove: string[]
}

/** What Undo does, of every file the thread changed or of `one`, from whole answers of git's alone; it changes nothing. */
async function planUndo(dir: string, root: string, manifest: Manifest, one: string | null): Promise<UndoPlan> {
  const index = await wholeIndex(root)
  // What the turn touched may be committed files, and there is nobody to ask.
  if (!index && !manifest.outside) throw new Error('it has no repository now')
  const headFiles = async (r: string, relatives: string[]): Promise<Set<string>> => (index ? gitHeadFiles(r, relatives) : new Set())
  const changed = (await diffFromManifest(dir, root, manifest, async () => index ?? [], headFiles)).files.map((file) => file.relative)
  const paths = one === null ? changed : changed.filter((relative) => relative === one)
  // One the agent made outside a repository goes back to the commit it has since been given, if any.
  const others = paths.filter((relative) => !manifest.files.has(relative) || (manifest.outside && manifest.files.get(relative) === 'missing'))
  const head = await headFiles(root, others)
  const toSnapshot = paths.filter((relative) => manifest.files.has(relative) && !head.has(relative))
  return { toHead: others.filter((relative) => head.has(relative)), toSnapshot, toRemove: others.filter((relative) => !head.has(relative) && !manifest.files.has(relative)) }
}

/** Every path the plan writes or removes. A submodule's commit is put back in the index alone (`restoreAll`), so its
 *  folder stays as it is and needs no copy. */
async function changesOf(root: string, plan: UndoPlan): Promise<UndoChange[]> {
  const folders: string[] = []
  for (const relative of plan.toHead) if (await isDir(join(root, relative))) folders.push(relative)
  const modules = new Set<string>()
  if (folders.length) for (const entry of (await git(root, ['ls-tree', '-z', 'HEAD', '--', ...folders]).catch(unchanged(root))).split('\0')) if (entry.startsWith('160000 ')) modules.add(entry.slice(entry.indexOf('\t') + 1))
  return [
    ...plan.toHead.filter((relative) => !modules.has(relative)).map((relative) => ({ relative, git: true })),
    ...[...plan.toSnapshot, ...plan.toRemove].map((relative) => ({ relative, git: false }))
  ]
}

/** git first and in one child: when it fails, the disk is as it was. What follows asks git for nothing it needs. */
async function restoreAll(dir: string, root: string, manifest: Manifest, plan: UndoPlan): Promise<void> {
  if (plan.toHead.length) await git(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--no-recurse-submodules', '--', ...plan.toHead]).catch(unchanged(root))
  for (const relative of plan.toSnapshot) await restoreSnapshot(dir, root, relative, manifest.files.get(relative)!)
  for (const relative of plan.toRemove) {
    await git(root, ['reset', '-q', 'HEAD', '--', relative]).catch(() => {})
    await removeWorktree(root, relative)
  }
}

async function restoreSnapshot(dir: string, root: string, relative: string, kind: SnapshotKind): Promise<void> {
  if (kind === 'skipped') return
  if (kind === 'missing') {
    await git(root, ['reset', '-q', 'HEAD', '--', relative]).catch(() => {})
    return removeWorktree(root, relative)
  }
  const state = await readSnapshot(dir, relative, kind)
  if (state.kind !== 'contents') return
  await writeWorktree(join(root, relative), state.bytes)
  await git(root, ['reset', '-q', 'HEAD', '--', relative]).catch(() => {})
}

// ── snapshots ────────────────────────────────────────────────────────

/** Marks a path touched. One whose bytes from before the turn nobody holds and that cannot be taken for the agent's
 *  (past MAX_SNAPSHOT_FILES, or missing from an incomplete manifest, where it may be the person's) is marked `skipped`
 *  too, so Undo leaves it and `status` counts it. */
function toucher(manifest: Manifest): (relative: string) => void {
  let held = [...manifest.touched].filter((relative) => manifest.files.get(relative) !== 'skipped').length
  return (relative) => {
    manifest.touched.add(relative)
    const kind = manifest.files.get(relative)
    if (kind === 'skipped') return
    if (!kind && (held >= MAX_SNAPSHOT_FILES || !manifest.complete)) manifest.files.set(relative, 'skipped')
    else held++
  }
}

/** Add `touched` to the manifest; true when anything changed. The only
 *  snapshot taken here is `missing`, for a path neither HEAD nor the disk
 *  has: a late mark must never freeze the agent's write as the baseline,
 *  and a missing tracked file keeps HEAD as its baseline. */
async function markTouched(root: string, manifest: Manifest, touched: readonly TouchedPath[]): Promise<boolean> {
  const touch = toucher(manifest)
  let dirty = false
  for (const { relative, inHead, there } of touched) {
    if (!manifest.touched.has(relative)) {
      touch(relative)
      dirty = true
    }
    if (inHead && !manifest.tracked.has(relative)) {
      manifest.tracked.add(relative)
      dirty = true
    }
    if (manifest.files.has(relative)) continue
    if (there === false && !manifest.made.has(relative)) {
      manifest.made.add(relative)
      dirty = true
    }
    if (inHead !== false || there !== undefined || (await exists(join(root, relative)))) continue
    manifest.files.set(relative, 'missing')
    dirty = true
  }
  return dirty
}

/** Whether no `.git` stands at `root` or above it, as git looks for one. One that is there, readable or not, is a
 *  repository, and a look that fails says nothing, so it throws: gitDirs answers null to both. */
async function outsideRepository(root: string): Promise<boolean> {
  for (let at = await realpath(root); ; at = dirname(at)) {
    const found = await lstat(join(at, '.git')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      throw error
    })
    if (found) return false
    if (dirname(at) === at) return true
  }
}

/** Every changed file of the checkout, null outside a repository. Throws when git gave no whole answer in one. */
async function wholeIndex(root: string): Promise<GitChangedFile[] | null> {
  return gitDiffIndex(root, { whole: true }).then(
    (index) => index.files,
    async (error: unknown) => {
      if (await outsideRepository(root)) return null
      throw error
    }
  )
}

const repoPaths = (files: readonly GitChangedFile[]): string[] =>
  files.map((file) => tryRepoPath(file.relative)).filter((relative): relative is string => relative !== null)

/** Snapshot `relatives` as the person's baseline (bytes, or their absence)
 *  and note which of them HEAD has, from one git child for all of them.
 *  The bytes of at most MAX_SNAPSHOT_FILES are kept; every path past them is
 *  written down all the same, `skipped` when it is on disk. */
async function snapshotBaseline(dir: string, root: string, manifest: Manifest, relatives: readonly string[]): Promise<void> {
  const head = await inHeadMany(root, relatives.slice(0, MAX_SNAPSHOT_FILES))
  let kept = [...manifest.files.values()].filter((kind) => kind === 'contents').length
  for (const relative of relatives) {
    if (head.has(relative)) manifest.tracked.add(relative)
    const kind = await snapshotFile(dir, root, relative, kept < MAX_SNAPSHOT_FILES)
    if (kind === 'contents') kept++
    manifest.files.set(relative, kind)
  }
}

/** `missing` only for a path that is not there. One whose bytes are not kept (`keep` false, too large, no file, not to
 *  be read) is `skipped`: a failure on one path never loses the rest of the baseline. */
async function snapshotFile(dir: string, root: string, relative: string, keep = true): Promise<SnapshotKind> {
  const abs = join(root, relative)
  try {
    // lstat first: a link to nowhere is there.
    await lstat(abs)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'skipped'
  }
  if (!keep) return 'skipped'
  try {
    const meta = await stat(abs)
    if (!meta.isFile() || meta.size > MAX_TEXT_FILE_BYTES) return 'skipped'
    const blob = blobPath(dir, relative)
    await mkdir(dirname(blob), { recursive: true })
    await writeFile(blob, await readFile(abs))
    return 'contents'
  } catch {
    return 'skipped'
  }
}

async function readSnapshot(dir: string, relative: string, kind: SnapshotKind): Promise<FileState> {
  if (kind !== 'contents') return { kind }
  const bytes = await readFile(blobPath(dir, relative)).catch(() => null)
  return bytes ? { kind: 'contents', bytes } : { kind: 'missing' }
}

async function readWorktree(root: string, relative: string): Promise<FileState> {
  const abs = join(root, relative)
  const meta = await stat(abs).catch(() => null)
  if (!meta) return { kind: 'missing' }
  if (!meta.isFile()) return { kind: 'skipped' }
  if (meta.size > MAX_TEXT_FILE_BYTES) return { kind: 'skipped' }
  const bytes = await readFile(abs).catch(() => null)
  return bytes ? { kind: 'contents', bytes } : { kind: 'missing' }
}

function sameState(a: FileState, b: FileState): boolean {
  if (a.kind !== b.kind) return false
  return a.kind !== 'contents' || b.kind !== 'contents' || a.bytes.equals(b.bytes)
}

async function writeWorktree(path: string, bytes: Buffer): Promise<void> {
  if (await isDir(path)) throw new Error(`${path} is a directory`)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
}

async function removeWorktree(root: string, relative: string): Promise<void> {
  const abs = join(root, relative)
  const meta = await lstat(abs).catch(() => null)
  if (!meta) return
  if (meta.isFile() || meta.isSymbolicLink()) {
    await unlink(abs)
    return
  }
  if (meta.isDirectory()) {
    await git(root, ['clean', '-fd', '--', relative]).catch(() => {})
    if (await exists(abs)) await rm(abs, { recursive: true, force: true })
  }
}

function blobPath(dir: string, relative: string): string {
  return join(dir, 'files', repoPath(relative))
}

// ── manifest ─────────────────────────────────────────────────────────

async function readManifest(dir: string): Promise<Manifest | null> {
  const path = join(dir, 'manifest.json')
  if (!(await isFile(path))) return null
  const json = JSON.parse(await readFile(path, 'utf8')) as ManifestJson
  if (typeof json?.cwd !== 'string' || typeof json.files !== 'object' || json.files === null) {
    throw new Error('Invalid checkpoint manifest')
  }
  const manifest: Manifest = {
    cwd: json.cwd,
    files: new Map(Object.entries(json.files)),
    touched: new Set(json.touched ?? []),
    tracked: new Set(json.tracked ?? []),
    complete: json.complete === true,
    outside: json.outside,
    made: new Set(json.made ?? [])
  }
  if (json.complete !== undefined) return manifest
  // A listing that was cut left MAX_SNAPSHOT_FILES paths or more here, so a smaller manifest is whole.
  manifest.complete = new Set([...manifest.files.keys(), ...manifest.touched]).size < MAX_SNAPSHOT_FILES
  // Of a cut one's touched paths, those with no snapshot may be the person's, claimed at a settle: Undo leaves them.
  if (!manifest.complete) for (const relative of manifest.touched) if (!manifest.files.has(relative)) manifest.files.set(relative, 'skipped')
  return manifest
}

async function writeManifest(dir: string, manifest: Manifest): Promise<void> {
  await mkdir(dir, { recursive: true })
  const sorted = (values: Iterable<string>): string[] => [...values].sort()
  const json: ManifestJson = {
    cwd: manifest.cwd,
    files: Object.fromEntries(sorted(manifest.files.keys()).map((key) => [key, manifest.files.get(key)!])),
    touched: sorted(manifest.touched),
    tracked: sorted(manifest.tracked),
    complete: manifest.complete,
    outside: manifest.outside,
    ...(manifest.made.size ? { made: sorted(manifest.made) } : {})
  }
  const dest = join(dir, 'manifest.json')
  const tmp = join(dir, 'manifest.json.tmp')
  await writeFile(tmp, JSON.stringify(json, null, 2))
  await rename(tmp, dest)
}

// ── paths ────────────────────────────────────────────────────────────

function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith(`~${sep}`)) return join(homedir(), path.slice(2))
  return resolve(path)
}

/** The cwd a session's checkpoint lives under: the row's (the work cwd the
 *  thread was created in), or null when it has none to snapshot. */
export function checkpointCwd(session: { cwd?: string } | null | undefined): string | null {
  const cwd = session?.cwd?.trim()
  return cwd && cwd !== '~' ? cwd : null
}

/** The directory a checkpoint cwd names, the key its manifest is saved under. */
export const checkpointRoot = (cwd: string): string => expandHome(cwd.trim())

async function projectRoot(cwd: string): Promise<string> {
  const trimmed = cwd.trim()
  if (!trimmed || trimmed === '~') throw new Error('cwd is required')
  const root = expandHome(trimmed)
  if (!(await isDir(root))) throw new Error(`${root}: Not a directory`)
  return root
}

async function sameCwd(saved: string, cwd: string): Promise<boolean> {
  const [left, right] = await Promise.all([projectRoot(saved).catch(() => null), projectRoot(cwd).catch(() => null)])
  return left !== null && left === right
}

/** A repo-relative path with no empty, `.` or `..` segments; throws otherwise. */
export function repoPath(relative: string): string {
  const rel = relative.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!rel || rel.startsWith('/') || rel.includes('\0') || rel.split('/').some((part) => !part || part === '..')) {
    throw new Error('Invalid path')
  }
  return rel
}
function tryRepoPath(relative: string): string | null {
  try {
    return repoPath(relative)
  } catch {
    return null
  }
}

/** Absolute or `~` paths become repo-relative; paths outside the project are skipped. */
export function relativeToRoot(root: string, path: string): string | null {
  const trimmed = path.trim()
  if (!trimmed) return null
  const expanded = trimmed === '~' || trimmed.startsWith('~/') ? expandHome(trimmed) : trimmed
  if (isAbsolute(expanded)) {
    const rel = relativePath(root, expanded)
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
    return tryRepoPath(rel.split(sep).join('/'))
  }
  return tryRepoPath(expanded)
}

export function validateSessionId(value: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid session id')
}

// ── fs and git helpers ───────────────────────────────────────────────

const exists = async (path: string): Promise<boolean> => (await stat(path).catch(() => null)) !== null
const isFile = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isFile() ?? false
const isDir = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isDirectory() ?? false

async function git(root: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileBudgeted('git', ['--no-pager', '-C', root, ...args], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' }
    })
    return stdout
  } catch (error) {
    const e = error as Error & { stdout?: string; stderr?: string }
    throw new Error(String(e.stderr ?? '').trim() || String(e.stdout ?? '').trim() || e.message)
  }
}

/** Which of `relatives` exist in HEAD, from one git child; none without a HEAD. */
export async function inHeadMany(root: string, relatives: string[]): Promise<Set<string>> {
  if (relatives.length === 0) return new Set()
  const out = await git(root, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...relatives]).catch(() => '')
  return new Set(out.split('\0').filter(Boolean))
}

/** Which of `relatives` the index was told to hide from git's list (assume-unchanged, skip-worktree); one git child, for any. */
async function hiddenMany(root: string, relatives: string[]): Promise<Set<string>> {
  if (relatives.length === 0) return new Set()
  const out = await git(root, ['ls-files', '-v', '-z', '--', ...relatives]).catch(() => '')
  return new Set(out.split('\0').filter((entry) => /^[a-zS] /.test(entry)).map((entry) => entry.slice(2)))
}

/** Every path the index tracks under `root`, from one git child; none outside a repo. */
export async function listTracked(root: string): Promise<Set<string>> {
  const out = await git(root, ['ls-files', '-z']).catch(() => '')
  return new Set(out.split('\0').filter(Boolean))
}
