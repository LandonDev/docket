import { accessSync, constants } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { jobsCommand, placing } from './childPriority'
import type { BrokerPlace, BrokerSpawnOptions } from './execBrokerWire'

/**
 * Where a child of the exec broker runs on a host whose unit is delegated (docs/box.md "Who runs where"). The place
 * is a fact of each call, read here from the call itself, so no caller names it and none can get it wrong.
 *
 * The default is `jobs`: the child joins the jobs group by itself before its command runs and takes the default OOM
 * score (childPriority.ts `JOIN_JOBS`), at its own priority. Every git goes there. A commit, a merge, a checkout or a
 * push runs the repo's hooks; a fetch or a clone moves objects for minutes and can leave a `gc` behind; and even a
 * read runs what the checkout's own config names (a clean filter as Git LFS's on `status` and `diff`, an fsmonitor
 * hook, a textconv on `log -p`). So do `gh`, the login shell's reads, `unzip`, `tar` and the Java probes.
 *
 * `server` is for the reads that police the jobs and must never wait behind them: the process table and the sockets,
 * by a fixed list of system tools that run nothing else. A call goes there only when all of these hold: its tool is
 * on `SERVER_READS`, found in a system folder (`SERVER_DIRS`: not a script of that name earlier on a PATH), it is
 * buffered, and it has a deadline of `SERVER_DEADLINE_MS` or less.
 */
export const SERVER_READS: readonly string[] = ['ps', 'ss', 'lsof']
export const SERVER_DIRS: readonly string[] = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
/** The broker's own default deadline for a buffered call (spawnBudget.ts). */
export const SERVER_DEADLINE_MS = 60_000

const found = new Map<string, string>()

/** The file a spawn of `file` would start, looked up as execvp does (the call's PATH, an empty entry the cwd); null when there is none. */
export function onPath(file: string, opts: Pick<BrokerSpawnOptions, 'cwd' | 'env'> = {}): string | null {
  const cwd = opts.cwd ?? process.cwd()
  const path = (opts.env ? opts.env['PATH'] : process.env['PATH']) ?? '/usr/bin:/bin'
  const key = `${cwd}\0${path}\0${file}`
  const known = found.get(key)
  if (known) return known
  const runs = (p: string): boolean => {
    try {
      accessSync(p, constants.X_OK)
      return true
    } catch {
      return false
    }
  }
  const candidates = file.includes('/') ? [isAbsolute(file) ? file : resolve(cwd, file)] : path.split(delimiter).map((dir) => join(dir || cwd, file))
  const hit = candidates.find(runs) ?? null
  // Only a find is kept: a tool installed later is found at its next call.
  if (hit) found.set(key, hit)
  return hit
}

/** The place of one broker call; `at` is the file it would start (`onPath`). */
export function brokerPlace(mode: 'exec' | 'spawn', opts: Pick<BrokerSpawnOptions, 'timeout'>, at: string | null): BrokerPlace {
  const bounded = mode === 'exec' && typeof opts.timeout === 'number' && opts.timeout > 0 && opts.timeout <= SERVER_DEADLINE_MS
  return bounded && at !== null && SERVER_READS.includes(basename(at)) && SERVER_DIRS.includes(dirname(at)) ? 'server' : 'jobs'
}

export interface PlacedCall {
  file: string
  args: string[]
  /** Absent where nothing is placed (no delegated unit, a Mac, Windows): the call goes out as it came. */
  place?: BrokerPlace
  /** The command as its caller wrote it, for the words of a failure. */
  cmd?: string
}

/**
 * A broker call as it goes out. On a host that places its children, a `jobs` call starts under the self-placing
 * script; a `server` call and a call whose file is not there start as they came (so a missing tool is still ENOENT).
 */
export function placedCall(file: string, args: readonly string[], mode: 'exec' | 'spawn', opts: BrokerSpawnOptions): PlacedCall {
  if (!placing()) return { file, args: [...args] }
  const at = onPath(file, opts)
  const place = brokerPlace(mode, opts, at)
  if (place === 'server' || at === null) return { file, args: [...args], place }
  const c = jobsCommand(file, args)
  return { file: c.file, args: c.args, place, cmd: [file, ...args].join(' ') }
}
