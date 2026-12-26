import { mkdirSync, readdirSync, rmSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * One temp folder per test run (vitest.config.ts `globalSetup`): `<temp>/vt/<pid>`, in memory on Linux (`runBase`),
 * removed with everything the tests left in it. The name is short because the host moves a socket whose path passes 100 bytes (work/service/config.ts), and
 * a Mac's temp path takes 48 of them. On Linux every user shares /tmp, so the user's id is in the name.
 */
const RUNS = process.platform === 'linux' ? `vt-${process.getuid!()}` : 'vt'
const VARS = process.platform === 'win32' ? ['TEMP', 'TMP'] : ['TMPDIR']

/** The room a run must find before it goes in memory: a container's 64 MB is no place for one. */
const ROOM = 4 * 1024 ** 3

/**
 * Where a run's folder goes: memory on Linux (`/dev/shm`) where there is room, unless the caller names a TMPDIR. A
 * database made on a disk others are writing waited 100 to 200 ms for it, in memory 12, and thousands of tests make one.
 */
export function runBase(shm = '/dev/shm', env = process.env): string {
  if (process.platform !== 'linux' || env.TMPDIR) return tmpdir()
  try {
    const { bavail, bsize } = statfsSync(shm)
    return bavail * bsize >= ROOM ? shm : tmpdir()
  } catch {
    return tmpdir()
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// A child of a test may still write there: what is left goes with the next run's sweep.
const drop = (dir: string): void => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  } catch {}
}

/** Makes this run's folder under `base`, after removing those of runs whose process is gone. */
export function openRunFolder(base: string, pid = process.pid): string {
  const runs = join(base, RUNS)
  mkdirSync(runs, { recursive: true, mode: 0o700 })
  for (const name of readdirSync(runs)) if (/^\d+$/.test(name) && !alive(Number(name))) drop(join(runs, name))
  const dir = join(runs, String(pid))
  mkdirSync(dir, { recursive: true })
  return dir
}

let own: string | undefined
/**
 * A run folder for a script or a test's helper that no vitest run holds: removed when this process ends, and a killed
 * one's by the next run's sweep. That sweep also takes what a killed browser wrote after its folder was removed. In a
 * vitest run it is that run's folder.
 */
export function ownRunFolder(base = tmpdir()): string {
  if (process.env.VITEST_RUN_FOLDER) return tmpdir()
  if (own) return own
  const dir = (own = openRunFolder(base))
  process.on('exit', () => drop(dir))
  return dir
}

/** `ownRunFolder` as the temp folder of this whole process and its children. */
export function moveIntoRunFolder(base = runBase()): void {
  const dir = ownRunFolder(base)
  for (const name of VARS) process.env[name] = dir
}

/**
 * A run that git started (a hook, `git bisect run`, `git rebase --exec`) is told which repo git is in (`GIT_DIR` and its
 * like), and every git command of every test would act there, wherever it stands: a fixture's `git init` made the shared
 * repo bare and its commits went on the branch under test (2026-12-25). The gate drops them too (`plainEnv`).
 */
export function dropGitEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name]
}

/** Vitest calls this once per project, all in one process: the first call makes the folder and removes it at the end. */
export default function setup(): (() => void) | undefined {
  if (process.env.VITEST_RUN_FOLDER === String(process.pid)) return
  dropGitEnv()
  const dir = openRunFolder(runBase())
  process.env.VITEST_RUN_FOLDER = String(process.pid)
  for (const name of VARS) process.env[name] = dir
  return () => drop(dir)
}
