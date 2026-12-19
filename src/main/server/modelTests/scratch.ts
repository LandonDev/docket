import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * An attempt's scratch copy (docs/agents/model-tests.md "The scratch copy"):
 * its own clone of the task's repo at the commit, with no remote, no branch of
 * his and no hooks, under the app's own folder and outside every repo. A clone
 * and not a worktree: a worktree shares his repo's branches, remotes and
 * config, so a push from it would reach his origin. `node_modules` is never
 * linked from his checkout; the task's setup command installs its own.
 */

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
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
    execFile('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: opts.env ?? GIT_ENV(), maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout), err: String(stderr) })
    )
  })
}

export class ScratchError extends Error {}

/**
 * A clone of `repo` at `commit` in `dir`, standing alone: no remote, no local branch, detached at the commit.
 * `--shared` borrows his object store read-only through git's alternates, so a large repo is a copy of its files
 * alone; git never writes into an alternate.
 */
export async function makeScratch(repo: string, commit: string, dir: string): Promise<string> {
  const known = await git(repo, ['cat-file', '-e', `${commit}^{commit}`])
  if (!known.ok) throw new ScratchError(`${commit} is not a commit of ${repo}`)
  const full = (await git(repo, ['rev-parse', `${commit}^{commit}`])).out.trim()
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, '..'), { recursive: true })
  const cloned = await git(join(dir, '..'), ['clone', '--quiet', '--shared', '--no-checkout', '--no-tags', real(repo), dir])
  if (!cloned.ok) throw new ScratchError(`could not copy ${repo}: ${cloned.err.trim().split('\n').pop()}`)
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
  return full
}

/** The task's setup command in the scratch copy, under the host's own environment, lowered; its exit and last lines. */
export function runSetup(dir: string, command: string, env: NodeJS.ProcessEnv, timeoutMs = 20 * 60_000): Promise<{ exit: number | null; tail: string }> {
  return runCommand(dir, command, env, timeoutMs)
}

/** One shell line in `dir` under nice, cut at `timeoutMs`: its exit (null when cut) and its last 40 lines. */
export function runCommand(dir: string, command: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<{ exit: number | null; tail: string }> {
  return new Promise((resolve) => {
    const child = spawn('nice', ['-n', '10', '/bin/bash', '-c', command], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    let out = ''
    const take = (b: Buffer): void => {
      out = (out + b.toString()).slice(-64_000)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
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

/** Harness files that say which app made the change: never part of a result (the judge is blind). */
export const HARNESS_PATHS: readonly string[] = ['.claude', '.codex', '.agy', '.agents', '.temp-code', '.docket', 'node_modules']
const pathspec = (): string[] => ['--', '.', ...HARNESS_PATHS.map((p) => `:(exclude,glob)**/${p}/**`), ...HARNESS_PATHS.map((p) => `:(exclude)${p}`)]

/**
 * The change against `base`: commits, staged and unstaged work and new files, through a throwaway index so the
 * thread's own is never touched. A folder that holds none takes the largest change of a branch or a worktree the
 * thread made inside the clone, and says which.
 */
export async function diffOf(dir: string, base: string): Promise<ScratchDiff> {
  const scratchIndex = join(mkdtempSync(join(tmpdir(), 'trial-index-')), 'index')
  try {
    const env = { ...GIT_ENV(), GIT_INDEX_FILE: scratchIndex }
    await git(dir, ['read-tree', base], { env })
    await git(dir, ['add', '-A', ...pathspec()], { env })
    const patch = (await git(dir, ['diff', '--cached', '--binary', base, ...pathspec()], { env })).out
    const stat = statOf((await git(dir, ['diff', '--cached', '--numstat', base, ...pathspec()], { env })).out)
    if (stat.files) return { patch, ...stat }
  } finally {
    rmSync(join(scratchIndex, '..'), { recursive: true, force: true })
  }
  let best: ScratchDiff | null = null
  const refs = (await git(dir, ['for-each-ref', '--format=%(refname)', 'refs/heads'])).out.split('\n').filter(Boolean)
  for (const ref of refs) {
    const stat = statOf((await git(dir, ['diff', '--numstat', `${base}..${ref}`, ...pathspec()])).out)
    if (stat.files && (!best || stat.additions + stat.deletions > best.additions + best.deletions)) {
      best = { patch: (await git(dir, ['diff', '--binary', `${base}..${ref}`, ...pathspec()])).out, ...stat, from: ref.replace(/^refs\/heads\//, '') }
    }
  }
  return best ?? { patch: '', files: 0, additions: 0, deletions: 0 }
}

/** The scratch copy goes. Never throws. */
export function dropScratch(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    /* a file still held: the run's remove tries again */
  }
}
