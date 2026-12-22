/**
 * A clean tree of a release's commit, made for one run and removed after it (docs/agents/releases.md "A publish from
 * a clean tree"). The app's publish on a Mac (hostJobs.ts `Publisher`) and the Windows files built on the box
 * (publishWin.ts) both run their script in one, never in the person's own checkout: that checkout holds untracked
 * files that are his to keep (PROJECT.md, editor locks, other threads' worktrees), the release script refuses a
 * dirty tree, and electron-builder's `files` is a deny-list, so a stray file at the root would be packed into the app.
 *
 *   1. what an earlier run left (the host restarted under it, a kill) goes first;
 *   2. the disk is asked: a tree with its install and its dist is 5 to 6 GB, and a full disk fails the pack late;
 *   3. `git worktree add --detach` at the commit, in a folder of the app's own, off the repo's object store, so
 *      nothing is cloned and the checkout's own files and branches are not touched;
 *   4. the tree is read back: at that commit, with nothing changed and nothing untracked.
 *
 * One tree at a time for each root: a second is refused while the first is held. The one tree that gives way is the
 * night's (nightProofs.ts, made with `yields`): a publish that needs the slot tells it to stop and takes it once it
 * is gone, so the computer proofs of an old release never hold up a new one.
 */
import { execFile } from 'node:child_process'
import { cleanCommand } from './childPriority'
import { readdir, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'

export interface TreeAsk {
  /** the checkout whose repository the tree is made from: only its objects and its worktree list are used */
  repo: string
  /** the commit the tree is at, whole */
  sha: string
  /** the tree's folder name under the root: `publish-1.0.544`, `windows-1.0.544`, `night-1.0.544` */
  name: string
  /** this tree gives way: called when another tree is asked for; its holder stops its run and drops the tree */
  yields?: () => void
  /** the least free space the run needs, in bytes (TREE_MIN_FREE_BYTES when unset) */
  minFreeBytes?: number
}

export interface ReleaseTree {
  dir: string
  /** the tree removed, from the disk and from the repository's list; never throws */
  drop: () => Promise<void>
}

export interface ReleaseTreesLike {
  make(ask: TreeAsk): Promise<ReleaseTree>
  sweep(repo: string): Promise<void>
}

export interface ReleaseTreesDeps {
  /** where trees are made: a folder of the app's own, on the disk that must hold them */
  root: string
  /** `git <args>` in `cwd` → stdout */
  git?: (args: string[], cwd: string) => Promise<string>
  remove?: (dir: string) => Promise<void>
  /** the folders in the root now */
  list?: (root: string) => Promise<string[]>
  /** bytes free for this user on the disk that holds `dir`, the nearest folder that exists; null when it cannot be read */
  freeBytes?: (dir: string) => Promise<number | null>
  /** how long a tree that gives way is waited for (TREE_YIELD_MS) */
  yieldMs?: number
}

/** What a publish needs free before it starts: its tree is 5 to 6 GB, and the Mac's disk once filled mid-pack. */
export const TREE_MIN_FREE_BYTES = 15 * 1024 ** 3

/** The names a tree may have: what `sweep` removes, and nothing else in the root. */
const TREE_NAME = /^(?:publish|windows|night)-1\.0\.\d+$/

/** How long a tree that gives way has to be gone before the one asking is refused: its run gets ten seconds to end
 *  (nightProofs.ts), and its packages and build, gigabytes, are then removed. Five minutes is many times that. */
export const TREE_YIELD_MS = 5 * 60_000

const GB = 1024 ** 3
const gb = (bytes: number): string => `${(bytes / GB).toFixed(1)} GB`

export class ReleaseTrees implements ReleaseTreesLike {
  /** the tree in use: one at a time */
  private held: { dir: string; yields?: () => void; gone: Promise<void>; left: () => void } | null = null
  private yieldMs: number

  constructor(private readonly deps: ReleaseTreesDeps) {
    this.yieldMs = deps.yieldMs ?? TREE_YIELD_MS
  }

  private git(args: string[], cwd: string): Promise<string> {
    return (this.deps.git ?? runGit)(args, cwd)
  }

  private async remove(dir: string, repo: string): Promise<void> {
    await this.git(['worktree', 'remove', '--force', dir], repo).catch(() => undefined)
    await (this.deps.remove ?? ((d: string) => rm(d, { recursive: true, force: true })))(dir).catch(() => undefined)
    await this.git(['worktree', 'prune'], repo).catch(() => undefined)
  }

  /** One at a time through the folder: a sweep and a make never remove and add beside each other. */
  private queue: Promise<unknown> = Promise.resolve()
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** Every tree an earlier run left in the root, removed; the one in use stays. Never throws. */
  sweep(repo: string): Promise<void> {
    return this.inTurn(() => this.sweepNow(repo))
  }

  private async sweepNow(repo: string): Promise<void> {
    const names = await (this.deps.list ?? listDirs)(this.deps.root).catch(() => [] as string[])
    for (const name of names) {
      const dir = join(this.deps.root, name)
      if (!TREE_NAME.test(name) || dir === this.held?.dir) continue
      await this.remove(dir, repo)
    }
  }

  make(ask: TreeAsk): Promise<ReleaseTree> {
    return this.inTurn(() => this.makeNow(ask))
  }

  private async makeNow(ask: TreeAsk): Promise<ReleaseTree> {
    if (!TREE_NAME.test(ask.name)) throw new Error(`"${ask.name}" is not a release tree's name`)
    if (!/^[a-f0-9]{40}$/i.test(ask.sha)) throw new Error('a release tree is made at a whole commit id')
    if (this.held?.yields) {
      // The night's tree: its run is told to stop, and this one waits for it to be gone.
      const holder = this.held
      holder.yields!()
      let timer: NodeJS.Timeout | undefined
      await Promise.race([holder.gone, new Promise<void>((resolve) => ((timer = setTimeout(resolve, this.yieldMs)), timer.unref?.()))]).finally(() => clearTimeout(timer))
    }
    if (this.held) throw new Error(`another release tree is in use here (${this.held.dir}): one at a time`)
    const dir = join(this.deps.root, ask.name)
    let left!: () => void
    const mine = { dir, ...(ask.yields ? { yields: ask.yields } : {}), gone: new Promise<void>((resolve) => (left = resolve)), left: () => left() }
    this.held = mine
    const drop = async (): Promise<void> => {
      await this.remove(dir, ask.repo)
      if (this.held === mine) this.held = null
      mine.left()
    }
    try {
      await this.sweepNow(ask.repo)
      await this.remove(dir, ask.repo)
      const need = ask.minFreeBytes ?? TREE_MIN_FREE_BYTES
      const free = await (this.deps.freeBytes ?? freeBytesAt)(this.deps.root)
      if (free !== null && free < need)
        throw new Error(`only ${gb(free)} free on the disk that holds ${this.deps.root}, and a release tree needs ${gb(need)}: free some space, then run it again`)
      await this.git(['worktree', 'add', '--detach', '--force', dir, ask.sha], ask.repo)
      const head = (await this.git(['rev-parse', 'HEAD'], dir)).trim()
      if (head.toLowerCase() !== ask.sha.toLowerCase()) throw new Error(`the tree is at ${head.slice(0, 10)}, not ${ask.sha.slice(0, 10)}`)
      const changed = (await this.git(['status', '--porcelain', '--untracked-files=all'], dir)).trim()
      if (changed) throw new Error(`the tree is not clean: ${changed.split('\n')[0]}`)
      return { dir, drop }
    } catch (err) {
      await drop()
      throw new Error(`no clean tree at ${ask.sha.slice(0, 10)}: ${lastLine(err instanceof Error ? err.message : String(err))}`)
    }
  }
}

export const lastLine = (text: string): string =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1) ?? text

const listDirs = async (root: string): Promise<string[]> => (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)

/** Free bytes on the disk that holds `dir`: asked of the nearest folder above it that exists. */
export async function freeBytesAt(dir: string): Promise<number | null> {
  let at = dir
  for (;;) {
    try {
      const s = await statfs(at)
      return Number(s.bavail) * Number(s.bsize)
    } catch {
      const up = join(at, '..')
      if (up === at) return null
      at = up
    }
  }
}

const runGit = (args: string[], cwd: string): Promise<string> =>
  new Promise((resolve, reject) => {
    // Up to five minutes of git over a whole tree: on the box, in the jobs group (childPriority.ts).
    const c = cleanCommand('git', args, { cwd })
    execFile(c.file, c.args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 5 * 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) =>
      err ? reject(new Error(`${err.message}${stderr ? `\n${stderr}` : ''}`)) : resolve(stdout)
    )
  })
