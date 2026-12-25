import { execFileBudgeted, statusBudget, withBudget } from './spawnBudget'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative as relativePath, resolve, sep } from 'node:path'
import type { CheckpointFile, CheckpointStatus } from '@shared/contract-checkpoint'
import type { GitChangedFile } from '@shared/contract-fsgit'
import { leftOutBy, leftOutOf, readLeftOut, writeLeftOut, type LeftOut } from './checkpointNames'
import { blobAt, bornSince, changedAfter, inProject, keepsBirths, markOf, namesIn, sameFile, sameMark, seenAt, sizesOf, standing, type Seen } from './checkpointSend'
import { gitDiffIndex, gitHeadFiles, gitWholeIndex, restIgnored, type WholeIndex } from './gitops'
import { keepBeforeUndo, keepMore, sweepUndoCopies, type UndoChange, type UndoHeld } from './undoCopies'

/**
 * Per-session undo checkpoints (port of the donor's checkpoint.rs).
 *
 * `ensure` runs before every turn of a session: the first time it snapshots
 * every path already dirty against HEAD (its bytes, or its absence) so the
 * user's own edits survive an undo; each later time it refreshes that
 * baseline with the paths that became dirty since and that no turn touched,
 * which is what the person did by hand between turns (one `git status`
 * listing per send, a snapshot per new path, one write of the manifest).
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
 * A file HEAD has not is undone only when the manifest knows the agent `made`
 * it, that is, when it was not there at the send (checkpointSend.ts): that
 * git does not list it, or lists it as new now, says nothing of that. Else it
 * is left and counted. What the person changes between two turns is read
 * again at the send, told from the turn's own work by how its settle left it
 * (`marks`); with no send yet, Undo leaves it and counts it (`isFree`). While
 * the turn runs, and in a record of a version that marked nothing, there is
 * nothing to tell it by.
 * `status` lists touched paths that still differ from their baseline and
 * counts the `skipped` ones a turn changed, which Undo leaves (`left`);
 * `undo` restores bytes, missing state or HEAD and resets the index entry,
 * once all that stands in its way is copied aside (undoCopies.ts, `kept`);
 * it reads the whole checkout first, and with no whole answer from git it
 * throws and changes nothing; a path that changed while the copies were made
 * is passed by and counted, and keeps its part of the checkpoint;
 * `keep` advances the baseline (one path) or drops the checkpoint (all).
 *
 * Layout: `<root>/<sessionId>/manifest.json` plus `files/<relative>` blobs,
 * and `there`, the names git left out at the send (checkpointNames.ts).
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
  /** What the last send found; undefined until a send of a version that notes it. */
  send?: Send
  /** The names its look found beside git's list; undefined when they are not known: then nothing is new for sure. */
  there?: LeftOut
  /** Each path Undo may act on, as the last settle left it, or as the send after it found it (`markOf`). */
  marks: Map<string, string>
  /** A settle has marked them since the last send. */
  settled?: boolean
}
interface Send {
  /** When its look began. */
  at: number
  /** HEAD then; undefined outside a repository, `(initial)` with no commit. */
  commit?: string
  /** How many names it wrote beside the manifest (checkpointNames.ts); undefined when they are not known. */
  there?: number
  /** The size, by name, of each file whose bytes nobody holds: the ignored ones, not those in an ignored folder. */
  sizes: Record<string, number>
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
  send?: Send
  marks?: Record<string, string>
  settled?: boolean
}

/** A repo-relative path a turn touched, and whether HEAD has it (null: not asked yet). */
export interface TouchedPath {
  relative: string
  inHead: boolean | null
  /** The file before the tool's write: false when there was none, else what it was (true: not known); absent when nobody could look in time. */
  there?: boolean | Seen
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
  /** Touched paths it made and removed again (`forget`), since the host started. */
  forgotten: Set<string>
}
const indexed = (manifest: Manifest, forgotten = new Set<string>()): IndexedManifest => ({
  root: expandHome(manifest.cwd),
  touched: new Set(manifest.touched),
  forgotten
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
      const existing = await loadManifest(dir)
      if (existing && (await sameCwd(existing.cwd, cwd))) return this.refresh(sessionId, dir, root, existing)
      if (existing) await this.drop(sessionId)
      await mkdir(join(dir, 'files'), { recursive: true })
      const manifest: Manifest = { cwd: root, files: new Map(), touched: new Set(), tracked: new Set(), complete: false, made: new Set(), marks: new Map() }
      await this.refresh(sessionId, dir, root, manifest)
    })
  }

  /** A later send: a path dirty now that the manifest knows neither as a
   *  snapshot nor as touched became dirty between turns, by the person's
   *  hand. It is snapshotted as their baseline, so the settle's sync never
   *  claims it and Undo never removes it. What was there and git leaves out
   *  is noted too (`there`). With no whole list from git what the person
   *  changed is not known, and the manifest says so (`complete`, `outside`),
   *  over a restart too. */
  private async refresh(sessionId: string, dir: string, root: string, manifest: Manifest): Promise<void> {
    // Touched with no snapshot where there was no repository: nobody knows whose, whatever git says of it from here on.
    if (manifest.outside) for (const relative of manifest.touched) if (!manifest.files.has(relative) && !manifest.made.has(relative)) manifest.files.set(relative, 'skipped')
    const at = Date.now()
    await rereadChanged(dir, root, manifest)
    const index = await wholeIndex(root, true).catch(() => undefined)
    const fresh = repoPaths(index?.files ?? []).filter((relative) => !manifest.files.has(relative) && !manifest.touched.has(relative))
    await snapshotBaseline(dir, root, manifest, fresh)
    // A message into a live turn: the turn began at the earlier one, and what was there at either is the person's.
    const live = manifest.settled === false ? manifest.send : undefined
    const { there, single } = await leftOut(root, manifest, index, !!live)
    const skipped = [...manifest.files].filter(([, kind]) => kind === 'skipped').map(([relative]) => relative)
    const sizes = { ...live?.sizes, ...(await sizesOf(root, [...skipped, ...single])) }
    const send: Send = { at, commit: index?.commit, ...live, sizes }
    manifest.send = { ...send, there: there && (await writeLeftOut(dir, send.at, there)) }
    manifest.complete = index !== undefined
    if (index !== undefined) manifest.outside = index === null
    manifest.settled = false
    await this.save(sessionId, manifest)
  }

  /** The paths that stand as the last settle left them (`standing`); undefined with no settle since the last send. */
  stands(sessionId: string, cwd: string): Promise<ReadonlySet<string> | undefined> {
    return this.serialized(sessionId, async () => {
      const manifest = await readManifest(this.sessionDir(sessionId))
      return manifest?.settled && (await sameCwd(manifest.cwd, cwd)) ? standing(await projectRoot(cwd), manifest.marks) : undefined
    })
  }

  /**
   * The paths a turn touched, merged into the manifest with at most one
   * write; with `sync`, also the newly dirty paths no other session in the
   * project has claimed; `again`: paths known before that a tool wrote in a
   * turn no send began; `stood`: the paths that stood as the settle before had
   * marked them when such a turn began (`stands`): a change in those is the
   * turn's, one in any other is not, whoever wrote it; `forget` drops paths a
   * turn touched that it also removed (nothing to show or undo). Answers what
   * the manifest knows (its touched paths and the person's baseline paths), or
   * null when the session has no checkpoint for this cwd.
   */
  record(
    sessionId: string,
    cwd: string,
    touched: readonly TouchedPath[],
    options: { sync?: boolean; forget?: readonly string[]; again?: readonly string[]; stood?: ReadonlySet<string> | undefined } = {}
  ): Promise<ManifestPaths | null> {
    return this.serialized(sessionId, async () => {
      const manifest = await this.loadMatching(sessionId, cwd)
      if (!manifest) return null
      const root = await projectRoot(cwd)
      let dirty = await markTouched(root, manifest, touched)
      for (const relative of options.forget ?? []) {
        if (manifest.touched.delete(relative)) {
          ;(await this.index()).get(sessionId)?.forgotten.add(relative)
          dirty = true
        }
        manifest.made.delete(relative)
        if (manifest.files.get(relative) === 'missing' && manifest.files.delete(relative)) dirty = true
      }
      const written = new Set([...touched.map((path) => path.relative), ...(options.again ?? [])])
      if (options.sync) {
        await this.claimDirty(sessionId, cwd, root, manifest, touched)
        await markAll(root, manifest, options.stood ?? written)
        dirty = true
      } else if (manifest.settled) {
        for (const relative of written) if (manifest.marks.has(relative) && options.stood?.has(relative) !== false) manifest.marks.set(relative, await markOf(join(root, relative), manifest.send?.at ?? 0))
        if (options.again?.length) dirty = true
      }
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

  /**
   * A turn's end: what it wrote that no tool named, of the paths dirty now
   * that no other session in the project has claimed, and which of its files
   * are its own (`made`). A path git's list left out at the send is the
   * person's, whatever the list says now, and one nobody is sure of is
   * `skipped` (`owners`). Of the `touched` paths this record named, one the
   * index was told to hide (assume-unchanged) may hold the person's own
   * change, which git's list never named: it is `skipped` too. Nothing is
   * claimed while the manifest may lack a path that was dirty at the send, or
   * was made outside the repository there is now.
   */
  private async claimDirty(sessionId: string, cwd: string, root: string, manifest: Manifest, touched: readonly TouchedPath[]): Promise<void> {
    const index = manifest.complete && manifest.outside === false ? await listing(root).catch(() => null) : null
    const listed = new Map(index?.files.map((file) => [file.relative, file]))
    const dir = this.sessionDir(sessionId)
    const foreign = await this.foreignTouchedPaths(cwd, sessionId)
    const forgotten = await this.foreignTouchedPaths(cwd, sessionId, 'forgotten')
    // One the baseline holds that is gone: Undo gives it back, whoever removed it, unless another session had it for its own.
    for (const [relative, kind] of manifest.files) {
      if (kind === 'contents' && !foreign.has(relative) && !forgotten.has(relative) && !(await present(join(root, relative)))) manifest.touched.add(relative)
    }
    const looks = new Map(touched.filter((path) => path.there !== undefined).map((path) => [path.relative, path.there]))
    const whose = await settleOwners(dir, root, manifest, index, { looks })
    if (!index) return
    const gitDirty = new Set(listed.keys())
    const candidates: string[] = []
    for (const file of index.files) {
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
    const theirs = leftOutBy(root, manifest.there)
    for (const relative of candidates) {
      if (!(await fileDiffers(dir, root, manifest, relative, gitDirty, head))) continue
      if (head.has(relative)) {
        manifest.tracked.add(relative)
        if (await whose.isMoved(relative)) manifest.files.set(relative, 'skipped')
      } else if (noCommitHas(listed.get(relative)!)) {
        if (await whose.isNew(relative)) manifest.made.add(relative)
        // One of theirs that git had left out and lists now: nothing to say of it unless the turn changed it.
        else if ((await theirs(relative)) && !(await changedAfter(join(root, relative), manifest.send?.at ?? 0))) continue
        else manifest.files.set(relative, 'skipped')
      }
      touch(relative)
    }
    const quiet = touched.filter(({ relative, inHead }) => inHead && !gitDirty.has(relative) && !manifest.files.has(relative))
    for (const relative of await hiddenMany(root, quiet.map((path) => path.relative))) manifest.files.set(relative, 'skipped')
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
      const held = await onlyHere(dir, root, manifest, plan, one === null).catch(unchanged(root))
      let kept = await keepBeforeUndo(this.copies, root, [...(await changesOf(root, plan)), ...held])
      await rm(join(dir, STAGED), { recursive: true, force: true })
      const passed = await restoreAll(dir, root, manifest, plan).catch((error: Error) => {
        throw kept ? new Error(`${error.message}. The files as they were are in ${kept}`) : error
      })
      // The next message reads such a file anew, over the bytes we hold: the copies take those too.
      const back = passed.filter((path) => manifest.files.get(path) === 'contents').map((path) => heldAt(dir, path))
      if (back.length) kept = await keepMore(this.copies, root, kept, back).catch(() => kept)
      if (kept) void this.sweepCopies()
      const copied = kept ? { kept } : {}
      if (one !== null) return { ...(await this.statusUnlocked(sessionId, cwd)), ...copied }
      if (!passed.length) {
        await this.drop(sessionId)
        return { ...empty(), ...copied }
      }
      await this.keepOnly(sessionId, manifest, new Set(passed))
      return { ...empty(), left: passed.length, ...copied }
    })
  }

  /** After an Undo of all that passed these by: the checkpoint is theirs alone, and claims nothing until the next send. */
  private async keepOnly(sessionId: string, manifest: Manifest, paths: ReadonlySet<string>): Promise<void> {
    const dir = this.sessionDir(sessionId)
    for (const [relative, kind] of manifest.files) if (kind === 'contents' && !paths.has(relative)) await rm(blobPath(dir, relative), { force: true })
    for (const known of [manifest.files, manifest.touched, manifest.tracked, manifest.made, manifest.marks]) for (const relative of known.keys()) if (!paths.has(relative)) known.delete(relative)
    manifest.complete = false
    await this.save(sessionId, manifest)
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
    const files = await sharedDiffIndex(root)
    // While the turn runs, what it made so far; its settle writes it down.
    if (manifest.settled === false) await settleOwners(this.sessionDir(sessionId), root, manifest, { files, commit: manifest.send?.commit }, { quick: true })
    return diffFromManifest(this.sessionDir(sessionId), root, manifest, files)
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
    const manifest = await loadManifest(this.sessionDir(sessionId))
    if (!manifest || !(await sameCwd(manifest.cwd, cwd))) return null
    return manifest
  }

  /** Paths already claimed by another live session in the same project; `forgotten`: those it claimed and let go. */
  private async foreignTouchedPaths(cwd: string, exceptSessionId: string, which: 'touched' | 'forgotten' = 'touched'): Promise<Set<string>> {
    const paths = new Set<string>()
    const root = expandHome(cwd.trim())
    for (const [sessionId, entry] of await this.index()) {
      if (sessionId === exceptSessionId || entry.root !== root) continue
      for (const path of entry[which]) paths.add(path)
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
    const index = await this.index()
    index.set(sessionId, indexed(manifest, index.get(sessionId)?.forgotten))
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
    .then(async (index) => (await inProject(root, index)).files)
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
  index: readonly GitChangedFile[],
  inHead: (root: string, relatives: string[]) => Promise<Set<string>> = inHeadMany
): Promise<CheckpointStatus> {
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
    const file = byRelative.get(relative)
    const listed = !!file
    const known = head.has(relative) || (!manifest.outside && (file ? !noCommitHas(file) : manifest.tracked.has(relative)))
    if (kind === 'skipped' || (!kind && !known && !manifest.made.has(relative))) {
      if (listed || hidden.has(relative) || (!known && (await exists(join(root, relative))))) left++
      continue
    }
    if (!(await fileDiffers(dir, root, manifest, relative, gitDirty, head))) continue
    if (!(await isFree(root, manifest, relative))) {
      left++
      continue
    }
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
  /** Made by the thread (`made`), and git says HEAD has none of them. */
  toRemove: string[]
  /** Of these, the ones whose staged bytes are neither HEAD's nor on disk. */
  staged: string[]
}

/** What Undo does, of every file the thread changed or of `one`, from whole answers of git's alone; it changes nothing. */
async function planUndo(dir: string, root: string, manifest: Manifest, one: string | null): Promise<UndoPlan> {
  const index = await wholeIndex(root)
  // What the turn touched may be committed files, and there is nobody to ask.
  if (!index && !manifest.outside) throw new Error('it has no repository now')
  if (manifest.settled === false) await settleOwners(dir, root, manifest, index)
  const headFiles = async (r: string, relatives: string[]): Promise<Set<string>> => (index ? gitHeadFiles(r, relatives) : new Set())
  const changed = (await diffFromManifest(dir, root, manifest, index?.files ?? [], headFiles)).files.map((file) => file.relative)
  const paths = one === null ? changed : changed.filter((relative) => relative === one)
  // One the agent made outside a repository goes back to the commit it has since been given, if any.
  const others = paths.filter((relative) => !manifest.files.has(relative) || (manifest.outside && manifest.files.get(relative) === 'missing'))
  const head = await headFiles(root, others)
  const toSnapshot = paths.filter((relative) => manifest.files.has(relative) && !head.has(relative))
  const staged = (index?.files ?? []).filter((file) => file.staged && file.unstaged && paths.includes(file.relative)).map((file) => file.relative)
  return { toHead: others.filter((relative) => head.has(relative)), toSnapshot, toRemove: others.filter((relative) => !head.has(relative) && manifest.made.has(relative)), staged }
}

const STAGED = 'staged'
/** The person's bytes as we hold them, for the copies. */
const heldAt = (dir: string, relative: string): UndoHeld => ({ relative: `(at the message)/${relative}`, from: blobPath(dir, relative) })
/** Versions of a file that stand nowhere in the project and are gone after this Undo, for its copies: what was staged,
 *  since a path put back is unstaged; and with the whole checkpoint, which goes (`all`), the person's bytes it does not put back. */
async function onlyHere(dir: string, root: string, manifest: Manifest, plan: UndoPlan, all: boolean): Promise<UndoHeld[]> {
  const held: UndoHeld[] = []
  if (all) {
    const back = new Set(plan.toSnapshot)
    for (const [relative, kind] of manifest.files) {
      if (kind === 'missing' || back.has(relative)) continue
      const bytes = await readFile(blobPath(dir, relative)).catch(() => null)
      if (bytes && !sameState({ kind: 'contents', bytes }, await readWorktree(root, relative))) held.push(heldAt(dir, relative))
    }
  }
  // One in a conflict has its commits' versions there, and no single one.
  const torn = plan.staged.length ? (await git(root, ['ls-files', '-u', '-z', '--', ...plan.staged])).split('\0').map((entry) => entry.slice(entry.indexOf('\t') + 1)) : []
  const staged = plan.staged.filter((relative) => !torn.includes(relative))
  if (staged.length) {
    const from = join(dir, STAGED)
    await rm(from, { recursive: true, force: true })
    await git(root, ['checkout-index', '-f', `--prefix=${from}/`, '--', ...staged])
    held.push({ relative: '(staged)', from })
  }
  return held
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

/** git first and in one child: when it fails, the disk is as it was. What follows asks git for nothing it needs. Answers
 *  the paths it passed by: each is looked at once more just before it is written, since the copies took their time. */
async function restoreAll(dir: string, root: string, manifest: Manifest, plan: UndoPlan): Promise<string[]> {
  const passed: string[] = []
  const free = async (relative: string): Promise<boolean> => (await isFree(root, manifest, relative)) || (passed.push(relative), false)
  const toHead: string[] = []
  for (const relative of plan.toHead) if (await free(relative)) toHead.push(relative)
  if (toHead.length) await git(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--no-recurse-submodules', '--', ...toHead]).catch(unchanged(root))
  for (const relative of plan.toSnapshot) if (await free(relative)) await restoreSnapshot(dir, root, relative, manifest.files.get(relative)!)
  for (const relative of plan.toRemove) {
    if (!(await free(relative))) continue
    await git(root, ['reset', '-q', 'HEAD', '--', relative]).catch(() => {})
    await removeWorktree(root, relative)
  }
  return passed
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

/** Add `touched` to the manifest; true when anything changed. No snapshot is taken here: a late mark must never freeze
 *  the agent's write as the baseline, and a tracked file keeps HEAD as its own. One that was not there before the
 *  write, nor at the send, is `made`; a settle looks at the rest. */
async function markTouched(root: string, manifest: Manifest, touched: readonly TouchedPath[]): Promise<boolean> {
  const touch = toucher(manifest)
  const theirs = leftOutBy(root, manifest.there)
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
    if (manifest.files.has(relative) || manifest.made.has(relative) || manifest.marks.has(relative)) continue
    const absent = there === false || (there === undefined && inHead === false && !(await exists(join(root, relative))))
    if (!absent || !manifest.there || (await theirs(relative))) continue
    manifest.made.add(relative)
    dirty = true
  }
  return dirty
}

/** Whether a changed file is one HEAD has not, by git's list. */
const noCommitHas = (file: GitChangedFile): boolean => file.status === 'added' || (file.status === 'untracked' && !file.staged)

/** What is there at a send that the baseline does not hold: the ignored, a repository inside, and, unless the turn is
 *  still open (`live`), a file of an earlier turn that nobody could say was the agent's. */
async function leftOut(root: string, manifest: Manifest, index: Listing | null | undefined, live: boolean): Promise<ReturnType<typeof leftOutOf>> {
  const since = live ? { there: manifest.there, touched: manifest.touched } : undefined
  if (index === null) {
    const more = await namesIn(root)
    return more ? leftOutOf({ more, live: since }) : { single: [] }
  }
  if (!index?.ignored) return { single: [] }
  const unsure = (file: GitChangedFile): boolean => !live && noCommitHas(file) && !manifest.files.has(file.relative) && !manifest.made.has(file.relative)
  const more = index.files.filter((file) => file.relative.endsWith('/') || unsure(file)).map((file) => file.relative)
  const found = leftOutOf({ ignored: index.ignored, prefix: index.prefix, more, live: since })
  // Not where only the names of a live turn's first message are missing.
  if (!found.there && (!since || since.there)) restIgnored(root)
  return found
}

/** What decides whose a file is, for one look at the checkout (`owners`). */
interface Owners {
  /** Whether a path that has a file now had none at the send, nor the person's bytes under another name; no for any doubt.
   *  `there` is what a look before the tool's write saw. */
  isNew(relative: string, there?: TouchedPath['there']): Promise<boolean>
  /** Whether a path holds bytes older than the send that came to it since, moved: the person's, where only they may be. */
  isMoved(relative: string): Promise<boolean>
}

/** `commit`: HEAD now, since one that moved may have dropped files the send's still held. `quick` does not look for the
 *  ignored files that are gone: for a list on screen, never for what Undo does. */
async function owners(root: string, manifest: Manifest, commit: string | undefined, quick: boolean): Promise<Owners> {
  if (!manifest.send) return { isNew: async () => false, isMoved: async () => false }
  const { at, commit: before, sizes } = manifest.send
  const theirs = leftOutBy(root, manifest.there)
  const births = await keepsBirths(root)
  // Whether an ignored file of that size is gone since: only those of the size are looked at.
  const lost = async (size: number): Promise<boolean> => {
    for (const name in sizes) if (sizes[name] === size && !manifest.made.has(name) && !(await present(join(root, name)))) return true
    return false
  }
  const looked = new Map<number, Promise<boolean>>()
  const gone = (size: number): Promise<boolean> | false => !quick && (looked.get(size) ?? looked.set(size, lost(size)).get(size)!)
  // The agent's own files as its last turn left them: one it moves is still its own.
  const own = new Set([...manifest.made].map((relative) => sameFile(manifest.marks.get(relative))))
  // What the send's commit holds, by path and by bytes; null when git does not say: a repository made anew has it not.
  let asked: Promise<{ paths: Set<string>; blobs: Set<string> } | null> | undefined
  const committed = () =>
    (asked ??= !before || before === '(initial)' ? Promise.resolve({ paths: new Set<string>(), blobs: new Set<string>() }) : committedAt(root, before).catch(() => null))
  const kept = async (file: Seen, relative: string): Promise<boolean> => {
    if (own.has(sameFile(file))) return true
    const blob = file.blob ?? (await blobAt(join(root, relative)))
    return !!blob && !!(await committed())?.blobs.has(blob)
  }
  return {
    async isNew(relative, there) {
      if (!manifest.complete || !manifest.there || there === true || (await theirs(relative))) return false
      if (before !== commit && (await committed())?.paths.has(relative) !== false) return false
      const file = await seenAt(join(root, relative)).catch(() => undefined)
      if (!file) return file === null && there === false
      const was = there || file
      if ((await gone(file.size)) || (was.size !== file.size && (await gone(was.size)))) return false
      return (births ? bornSince(was, at) : there === false) || kept(was, relative)
    },
    async isMoved(relative) {
      const file = await seenAt(join(root, relative)).catch(() => null)
      if (!file || file.written >= at || sameFile(manifest.marks.get(relative)) === sameFile(file)) return false
      return !(await kept(file, relative))
    }
  }
}

async function committedAt(root: string, commit: string): Promise<{ paths: Set<string>; blobs: Set<string> }> {
  const entries = (await git(root, ['ls-tree', '-r', '-z', commit])).split('\0').filter(Boolean)
  return { paths: new Set(entries.map((entry) => entry.slice(entry.indexOf('\t') + 1))), blobs: new Set(entries.map((entry) => entry.slice(0, entry.indexOf('\t')).split(' ')[2]!)) }
}

/**
 * Of the paths this turn touched, which are its own new files (`made`), and which hold a file of the person's moved onto
 * them (`skipped`). Answers the questions themselves, for the paths nobody named.
 */
async function settleOwners(
  dir: string,
  root: string,
  manifest: Manifest,
  index: { files: GitChangedFile[]; commit?: string } | null,
  { looks = new Map(), quick = false }: { looks?: ReadonlyMap<string, TouchedPath['there']>; quick?: boolean } = {}
): Promise<Owners> {
  const whose = await owners(root, manifest, index?.commit, quick)
  const listed = new Map(index?.files.map((file) => [file.relative, file]))
  for (const relative of manifest.touched) {
    const kind = manifest.files.get(relative)
    if (kind === 'skipped') continue
    if (await whose.isMoved(relative)) {
      const same = kind && sameState(await readWorktree(root, relative), await readSnapshot(dir, relative, kind))
      if (!same) manifest.files.set(relative, 'skipped')
      continue
    }
    // An earlier settle has said whose it is.
    if (kind === 'contents' || manifest.marks.get(relative)) continue
    if (kind) {
      if ((await present(join(root, relative))) && !(await whose.isNew(relative, looks.get(relative)))) manifest.files.set(relative, 'skipped')
      continue
    }
    const file = listed.get(relative)
    const absent = manifest.made.has(relative) && !manifest.marks.has(relative)
    // One git does not list has only the look before its write to go by.
    const unheld = file ? noCommitHas(file) : (absent || looks.has(relative)) && (manifest.outside || !manifest.tracked.has(relative))
    if (unheld && (await whose.isNew(relative, absent ? false : looks.get(relative)))) manifest.made.add(relative)
    else manifest.made.delete(relative)
  }
  return whose
}

/** The paths whose state a later send, or Undo, must be able to tell the person's change by. With no send since the
 *  settle before, a change in a path that is not the `turns` (one a tool wrote, or one that stood as the turn began) is
 *  not known to be the thread's: its mark stays. */
async function markAll(root: string, manifest: Manifest, turns: ReadonlySet<string>): Promise<void> {
  const paths = [...new Set([...manifest.files.keys(), ...manifest.touched])].filter((relative) => manifest.files.get(relative) !== 'skipped')
  const { marks } = manifest
  manifest.marks = new Map()
  for (const relative of paths) {
    const path = join(root, relative)
    const before = marks.get(relative)
    const same = before && (await sameMark(path, before))
    // One that is gone keeps no mark of its own: its baseline stays, whoever removed it.
    const theirs = manifest.settled && before !== undefined && !turns.has(relative) && (await present(path))
    manifest.marks.set(relative, same || (theirs ? before : await markOf(path, manifest.send?.at ?? 0)))
  }
  manifest.settled = true
}

/**
 * At a send: a file the person changed since the last turn settled is theirs as it stands now, whoever wrote it before;
 * one that is as the settle left it keeps the baseline it has, since any change in it is the turn's. With no settle
 * since the last send the turn is still open and its changes are the agent's. A record that never marked anything
 * cannot say: a baseline that is not on disk as it was is left.
 */
async function rereadChanged(dir: string, root: string, manifest: Manifest): Promise<void> {
  if (manifest.settled) {
    const changed: string[] = []
    for (const [relative, mark] of manifest.marks) {
      const path = join(root, relative)
      const same = await sameMark(path, mark)
      if (same === null && manifest.files.get(relative) !== 'skipped') changed.push(relative)
      manifest.marks.set(relative, same ?? (await markOf(path, Infinity)))
    }
    for (const relative of changed) {
      manifest.files.delete(relative)
      manifest.made.delete(relative)
    }
    if (changed.length) await snapshotBaseline(dir, root, manifest, changed)
  } else if (!manifest.send) {
    manifest.made.clear()
    for (const [relative, kind] of manifest.files) {
      if (kind !== 'skipped' && !sameState(await readWorktree(root, relative), await readSnapshot(dir, relative, kind))) manifest.files.set(relative, 'skipped')
    }
  }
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

/** Every changed file of the project, by its own names. Throws when git gave no whole answer. */
type Listing = WholeIndex & { prefix: string }
const listing = async (root: string, ignored = false): Promise<Listing> => inProject(root, await gitWholeIndex(root, { ignored }))

/** Every changed file of the checkout, null outside a repository. Throws when git gave no whole answer in one. */
async function wholeIndex(root: string, ignored = false): Promise<Listing | null> {
  return listing(root, ignored).catch(async (error: unknown) => {
    if (await outsideRepository(root)) return null
    throw error
  })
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

/** Whether Undo may write to a path, or clear it: nothing else has the file's place, no write there would reach another
 *  file through a link, and what is there is as the last settle left it. Where nothing is, nothing can be lost. */
async function isFree(root: string, manifest: Manifest, relative: string): Promise<boolean> {
  if (await inTheWay(root, relative)) return false
  const path = join(root, relative)
  const meta = await lstat(path).catch(() => null)
  if (!meta || meta.isDirectory()) return true
  if (manifest.files.get(relative) === 'contents' && (meta.isSymbolicLink() || meta.nlink > 1)) return false
  const mark = manifest.settled ? manifest.marks.get(relative) : undefined
  return mark === undefined || (await sameMark(path, mark)) !== null
}

async function writeWorktree(path: string, bytes: Buffer): Promise<void> {
  if (await isDir(path)) throw new Error(`${path} is a directory`)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
}

/** Whether something else has the place of the file, which Undo, or git for it, would have to clear first: a folder (not
 *  a submodule's), or a file or a link where a folder above it was. Nobody knows whose that is. */
async function inTheWay(root: string, relative: string): Promise<boolean> {
  const parts = relative.split('/')
  for (let i = 1; i <= parts.length; i++) {
    const path = join(root, ...parts.slice(0, i))
    const meta = await lstat(path).catch(() => null)
    if (!meta) return false
    if (i < parts.length ? !meta.isDirectory() : meta.isDirectory() && !(await present(join(path, '.git')))) return true
  }
  return false
}

/** Takes the file at a path away. Never a folder: nobody knows whose the files in it are. */
async function removeWorktree(root: string, relative: string): Promise<void> {
  const abs = join(root, relative)
  const meta = await lstat(abs).catch(() => null)
  if (meta && !meta.isDirectory()) await unlink(abs)
}

function blobPath(dir: string, relative: string): string {
  return join(dir, 'files', repoPath(relative))
}

// ── manifest ─────────────────────────────────────────────────────────

/** The manifest with the names its send found, for whoever asks more of it than what it has touched. */
async function loadManifest(dir: string): Promise<Manifest | null> {
  const manifest = await readManifest(dir)
  if (manifest?.send?.there !== undefined) manifest.there = await readLeftOut(dir, manifest.send.at, manifest.send.there)
  return manifest
}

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
    made: new Set(json.made ?? []),
    send: json.send,
    marks: new Map(Object.entries(json.marks ?? {})),
    settled: json.settled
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
    ...(manifest.made.size ? { made: sorted(manifest.made) } : {}),
    send: manifest.send,
    ...(manifest.marks.size ? { marks: Object.fromEntries(manifest.marks) } : {}),
    settled: manifest.settled
  }
  const dest = join(dir, 'manifest.json')
  const tmp = join(dir, 'manifest.json.tmp')
  await writeFile(tmp, JSON.stringify(json))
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

/** Whether anything is at the path itself, a link to nowhere too. */
const present = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false)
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
