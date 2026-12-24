import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { cleanCommand, spawnLowered } from '../childPriority'

/**
 * An attempt's scratch copy (docs/agents/model-tests.md "The scratch copy"):
 * its own clone of the task's repo at the commit, with no remote, no branch of
 * his and no hooks, under the app's own folder and outside every repo. A clone
 * and not a worktree: a worktree shares his repo's branches, remotes and
 * config, so a push from it would reach his origin. `node_modules` is never
 * linked from his checkout; the task's setup command installs its own.
 */

/**
 * A path by its real name, whether or not it exists yet: the nearest folder that exists is resolved and the rest
 * joined on. A folder named before it is made and again after must read the same, or the trials root's hash moves
 * (macOS shows /var as /private/var once the folder exists, and Remove then looked in another root).
 */
export const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(real(parent), basename(path))
  }
}

/** The root of one app instance's scratch copies, keyed by its data folder as the gate's trees are (mergeBranch.ts `treesRootOf`). */
export function scratchRootOf(dataDir: string): string {
  return join(real(join(homedir(), '.temp-code')), 'trials', createHash('sha256').update(real(dataDir)).digest('hex').slice(0, 8))
}

/** The empty git and gh config a trial's harness reads in place of his (fence.ts `trialEnv`). */
export function emptyConfigOf(root: string): { dir: string; file: string } {
  const dir = join(root, 'empty', 'gh')
  const file = join(root, 'empty', 'gitconfig')
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, '')
  return { dir, file }
}

/** git with no config of his and no prompt: the host's own reads and writes of a scratch copy. */
const GIT_ENV = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' })

export function git(cwd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; maxBuffer?: number } = {}): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    const c = cleanCommand('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd })
    execFile(c.file, c.args, { cwd, env: opts.env ?? GIT_ENV(), maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout), err: String(stderr) })
    )
  })
}

export class ScratchError extends Error {}

/**
 * A clone of `repo` at `commit` in `dir`, standing alone: no remote, no local branch, detached at the commit.
 * `--shared` borrows his object store read-only through git's alternates, so a large repo is a copy of its files
 * alone; git never writes into an alternate. A store the walls may not show (`keep.mayShare`, wall.ts
 * `storeRefusal`), or one that borrows from another in turn, makes a full copy (`--no-local`: every object packed into
 * the clone, nothing borrowed) instead.
 *
 * `keep`: where the host keeps its own copy of the clone's config, and its record of the stores the clone reads
 * through. The walls bind back that record and capture puts it back; the attempt's own alternates file is never read.
 */
export async function makeScratch(repo: string, commit: string, dir: string, keep?: { config: string; store: string; mayShare(path: string): boolean }): Promise<string> {
  const known = await git(repo, ['cat-file', '-e', `${commit}^{commit}`])
  if (!known.ok) throw new ScratchError(`${commit} is not a commit of ${repo}`)
  const full = (await git(repo, ['rev-parse', `${commit}^{commit}`])).out.trim()
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, '..'), { recursive: true })
  const clone = async (how: string): Promise<void> => {
    const cloned = await git(join(dir, '..'), ['clone', '--quiet', how, '--no-checkout', '--no-tags', real(repo), dir])
    if (!cloned.ok) throw new ScratchError(`could not copy ${repo}: ${cloned.err.trim().split('\n').pop()}`)
  }
  await clone('--shared')
  // Read now, as git wrote it, before any attempt has the folder.
  let store = alternatesIn(dir).map(real)
  // A store that itself borrows from another (chained alternates) would need its chain in the walls too: copy instead.
  if (keep && store.some((path) => !keep.mayShare(path) || alternatesOfStore(path).length)) {
    rmSync(dir, { recursive: true, force: true })
    await clone('--no-local')
    store = []
  }
  const steps: string[][] = [['checkout', '--quiet', '--detach', full]]
  for (const step of steps) {
    const r = await git(dir, step)
    if (!r.ok) throw new ScratchError(`could not check out ${full}: ${r.err.trim().split('\n').pop()}`)
  }
  for (const remote of (await git(dir, ['remote'])).out.split('\n').filter(Boolean)) await git(dir, ['remote', 'remove', remote])
  for (const branch of (await git(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).out.split('\n').filter(Boolean)) await git(dir, ['branch', '-D', branch])
  // An attempt's commits are its own: authored by no one of his.
  await git(dir, ['config', 'user.name', 'Model test'])
  await git(dir, ['config', 'user.email', 'model-test@localhost'])
  // The host's own copy of the clone's config, where the attempt cannot reach it: capture puts it back (`sealForCapture`).
  if (keep) {
    mkdirSync(dirname(keep.config), { recursive: true })
    copyFileSync(join(dir, '.git', 'config'), keep.config)
    mkdirSync(dirname(keep.store), { recursive: true })
    writeFileSync(keep.store, store.join('\n'))
  }
  return full
}

const alternatesOfStore = (objects: string): string[] => {
  try {
    return readFileSync(join(objects, 'info', 'alternates'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  } catch {
    return []
  }
}
const alternatesIn = (dir: string): string[] => alternatesOfStore(join(dir, '.git', 'objects'))

/**
 * Before the host runs git in a folder the model had: its git dir must still be the clone's own folder (not a
 * `gitdir:` pointer or a link to another repo), its config and alternates go back to the host's record, and what
 * could make git run a command or read elsewhere goes (attributes, hooks, a common dir). A reason when it cannot be
 * made safe.
 */
export function sealForCapture(dir: string, keptConfig: string | null, keptStore: readonly string[] = []): string | null {
  const gitDir = join(dir, '.git')
  try {
    if (!lstatSync(gitDir).isDirectory()) return 'the attempt replaced its .git with a pointer elsewhere'
  } catch {
    return 'the attempt removed its .git'
  }
  for (const name of ['info/attributes', 'hooks', 'commondir', 'gitdir', 'config.worktree']) rmSync(join(gitDir, name), { recursive: true, force: true })
  if (keptConfig) {
    rmSync(join(gitDir, 'config'), { recursive: true, force: true })
    copyFileSync(keptConfig, join(gitDir, 'config'))
    // The stores the host cloned from, and no other: an alternate the model wrote would have git read his folders.
    for (const name of ['alternates', 'http-alternates']) rmSync(join(gitDir, 'objects', 'info', name), { recursive: true, force: true })
    try {
      if (!lstatSync(join(gitDir, 'objects')).isDirectory()) return 'the attempt replaced its object store with a link'
    } catch {
      return 'the attempt removed its object store'
    }
    if (keptStore.length) {
      mkdirSync(join(gitDir, 'objects', 'info'), { recursive: true })
      writeFileSync(join(gitDir, 'objects', 'info', 'alternates'), keptStore.join('\n') + '\n')
    }
  }
  return null
}

/** git as capture runs it in a folder the model had: no fsmonitor, transport, hook, pager or external diff. */
export const CAPTURE_GIT: readonly string[] = ['-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', '-c', 'core.hooksPath=/dev/null', '-c', 'core.pager=cat', '-c', 'diff.external=', '-c', 'core.attributesFile=/dev/null']
const DIFF_SAFE: readonly string[] = ['--no-ext-diff', '--no-textconv']

/** The task's setup command in the scratch copy, under the host's own environment, lowered; its exit and last lines. */
export function runSetup(dir: string, command: string, env: NodeJS.ProcessEnv, timeoutMs = 20 * 60_000): Promise<{ exit: number | null; tail: string }> {
  return runCommand(dir, command, env, timeoutMs)
}

/**
 * One shell line in `dir`, cut at `timeoutMs`: its exit (null when cut) and its last 40 lines. A job like any other
 * (childPriority.ts): an install, a build, or tests over code a model wrote, for up to 20 minutes. It starts lowered
 * and, on the box, in the jobs group, under that group's throttle and cap and at the default OOM score.
 */
export function runCommand(dir: string, command: string, env: NodeJS.ProcessEnv, timeoutMs: number, wall: readonly string[] = []): Promise<{ exit: number | null; tail: string }> {
  return new Promise((resolve) => {
    // `wall`: the bubblewrap argv a command the model wrote runs inside (wall.ts `checkWall`).
    const [file, ...args] = [...wall, '/bin/bash', '-c', command]
    const child = spawnLowered('job')(file, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    let out = ''
    const take = (b: Buffer): void => {
      out = (out + b.toString()).slice(-64_000)
    }
    child.stdout!.on('data', take)
    child.stderr!.on('data', take)
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        /* gone */
      }
    }, timeoutMs)
    const done = (exit: number | null): void => {
      clearTimeout(timer)
      resolve({ exit, tail: out.split('\n').slice(-40).join('\n') })
    }
    child.on('error', () => done(null))
    child.on('close', (code, signal) => done(signal ? null : code))
  })
}

export interface ScratchDiff {
  patch: string
  files: number
  additions: number
  deletions: number
  /** The branch or worktree the change was found on, when the folder itself held none. */
  from?: string
  /** Each file it adds or changes, by path. */
  names: string[]
}

const statOf = (numstat: string): { files: number; additions: number; deletions: number } => {
  let files = 0
  let additions = 0
  let deletions = 0
  for (const line of numstat.split('\n').filter(Boolean)) {
    const [a, d] = line.split('\t')
    files++
    additions += Number(a) || 0
    deletions += Number(d) || 0
  }
  return { files, additions, deletions }
}

const namesOf = (out: string): string[] => out.split('\0').filter(Boolean)

/** A file's bytes as a branch of the clone holds it, read as capture reads git; null when it is over `max` or not there. Its size either way. */
export async function blobOf(dir: string, ref: string, path: string, max: number, env: NodeJS.ProcessEnv): Promise<{ size: number; bytes: Buffer | null } | null> {
  const safe = { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }
  const size = Number((await git(dir, [...CAPTURE_GIT, 'cat-file', '-s', `refs/heads/${ref}:${path}`], { env: safe })).out.trim() || NaN)
  if (!Number.isFinite(size)) return null
  if (size > max) return { size, bytes: null }
  const c = cleanCommand('git', [...CAPTURE_GIT, 'cat-file', 'blob', `refs/heads/${ref}:${path}`], { cwd: dir })
  return new Promise((resolve) => execFile(c.file, c.args, { cwd: dir, env: safe, maxBuffer: max + 1024, encoding: 'buffer' }, (error, stdout) => resolve({ size, bytes: error ? null : stdout })))
}

/** Harness files that say which app made the change: never part of a result (the judge is blind). */
export const HARNESS_PATHS: readonly string[] = ['.claude', '.codex', '.agy', '.agents', '.temp-code', '.docket', 'node_modules']
const pathspec = (): string[] => ['--', '.', ...HARNESS_PATHS.map((p) => `:(exclude,glob)**/${p}/**`), ...HARNESS_PATHS.map((p) => `:(exclude)${p}`)]

/**
 * The change against `base`: commits, staged and unstaged work and new files, through a throwaway index so the
 * thread's own is never touched. A folder that holds none takes the largest change of a branch or a worktree the
 * thread made inside the clone, and says which.
 */
export async function diffOf(dir: string, base: string, env: NodeJS.ProcessEnv = GIT_ENV()): Promise<ScratchDiff> {
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) => git(dir, [...CAPTURE_GIT, ...args], { env: { ...env, ...extra, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } })
  const scratchIndex = join(mkdtempSync(join(tmpdir(), 'trial-index-')), 'index')
  try {
    const withIndex = { GIT_INDEX_FILE: scratchIndex }
    await run(['read-tree', base], withIndex)
    await run(['add', '-A', ...pathspec()], withIndex)
    const patch = (await run(['diff', ...DIFF_SAFE, '--cached', '--binary', base, ...pathspec()], withIndex)).out
    const stat = statOf((await run(['diff', ...DIFF_SAFE, '--cached', '--numstat', base, ...pathspec()], withIndex)).out)
    if (stat.files) return { patch, ...stat, names: namesOf((await run(['diff', ...DIFF_SAFE, '--cached', '--name-only', '-z', '--diff-filter=d', base, ...pathspec()], withIndex)).out) }
  } finally {
    rmSync(join(scratchIndex, '..'), { recursive: true, force: true })
  }
  let best: ScratchDiff | null = null
  const refs = (await run(['for-each-ref', '--format=%(refname)', 'refs/heads'])).out.split('\n').filter(Boolean)
  for (const ref of refs) {
    const stat = statOf((await run(['diff', ...DIFF_SAFE, '--numstat', `${base}..${ref}`, ...pathspec()])).out)
    if (stat.files && (!best || stat.additions + stat.deletions > best.additions + best.deletions)) {
      best = { patch: (await run(['diff', ...DIFF_SAFE, '--binary', `${base}..${ref}`, ...pathspec()])).out, ...stat, from: ref.replace(/^refs\/heads\//, ''), names: namesOf((await run(['diff', ...DIFF_SAFE, '--name-only', '-z', '--diff-filter=d', `${base}..${ref}`, ...pathspec()])).out) }
    }
  }
  return best ?? { patch: '', files: 0, additions: 0, deletions: 0, names: [] }
}

/** The scratch copy goes. Never throws. */
export function dropScratch(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    /* a file still held: the run's remove tries again */
  }
}
