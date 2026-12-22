import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { NICE_LEVEL } from '@shared/bashMarks'

/**
 * The server outranks what it starts (docs/box.md "Child priority"). Every
 * long-lived or heavy child of these kinds starts under `nice -n 10` and,
 * on Linux, `ionice`; both exec their target, so the pid and /proc cmdline
 * are the child's own, and its children inherit the lower priority. On the
 * Mac only `nice`; on Windows nothing (no `nice` there).
 *
 * What stays at the server's priority (the exec broker, the gateway, the
 * Work service, the sheet worker, the add-on host) says why where it starts.
 * Priority and group are two things: a language server keeps the server's
 * priority and still runs in the jobs group (`spawnClean`).
 */
export const LOWERED = ['harness', 'mcp', 'job', 'devServer', 'vm', 'tool', 'browser', 'terminal'] as const
export type LoweredKind = (typeof LOWERED)[number]

/**
 * Jobs (gates, builds, releases, batch steps) take the idle I/O class: disk
 * only when nothing else wants it. Every other kind has a person waiting on
 * it as it runs (a turn, a terminal, a VM, a page, a slide's picture), so it
 * takes best-effort level 7, the lowest that still gets a turn: a busy disk
 * slows it but never stalls it outright.
 */
const IDLE_IO: readonly LoweredKind[] = ['job']

const IONICE = '/usr/bin/ionice'
let ioniceHere: boolean | undefined
const hasIonice = (): boolean => (ioniceHere ??= existsSync(IONICE))

const TASKSET = '/usr/bin/taskset'

const BASH = '/bin/bash'
let bashHere: boolean | undefined
const hasBash = (): boolean => (bashHere ??= existsSync(BASH))

/**
 * Closes every descriptor from `$1` up, then execs the rest. On Linux libuv forks and execs keeping every descriptor
 * not marked close-on-exec, and Electron's main holds ~45 of them that are not (Chromium's .pak and ICU maps, the Local
 * Storage leveldb LOCK, /dev/shm buffers, Mojo socket pairs); its own launcher closes them, node's does not. Without
 * this every harness held all of them for its life. bash's `{f}>&-` closes by number (dash stops at 9); the glob's
 * own descriptor is gone by the time the loop runs, and closing it again is silent. About 0.6 ms a start.
 */
export const CLOSE_FDS = 'k=$1; shift; for f in /proc/self/fd/*; do f=${f##*/}; [ "$f" -ge "$k" ] && exec {f}>&-; done; exec "$@"'

/** The closer's argv, keeping descriptors below `keep` (stdio, and any extra a caller hands on, as display.ts's fd 3). */
export const closeFdsPrefix = (keep = 3): string[] => [BASH, '-c', CLOSE_FDS, 'tc-close', String(keep)]

/**
 * The child joins the jobs group by itself, before its command runs: `$1` is the group's cgroup.procs, and `0`
 * written there means the writer. So whatever the command forks is born in the group, and the host's main thread
 * does nothing for the move. A write that fails is silent and the child runs where it started.
 */
export const JOIN_JOBS = 'echo 0 2>/dev/null >"$1"; shift; '

/** The child takes the default OOM score (0) back when the unit gave the host a lower one: the kernel ends a job before the host. */
export const DEFAULT_OOM = 'echo 0 2>/dev/null >/proc/self/oom_score_adj; '

/**
 * What a lowered child may take beyond its kind's priority: `cpus`, a CPU list for `taskset -c` ("26-31"), keeps it
 * and what it forks on those CPUs alone (the Windows VM's engines, plan stage 8). Linux only; elsewhere it is ignored.
 * `keepFds`: on Linux every inherited descriptor from this number up is closed before the child runs (default 3,
 * stdio alone; `false` keeps them all). The Mac's libuv spawns with POSIX_SPAWN_CLOEXEC_DEFAULT and leaks none.
 * `script: false`: no bash script before the command (a `shell: true` spawn joins its argv into one line, which a
 * script would not survive); the host places such a child once it has the pid.
 */
export interface LowerOptions {
  cpus?: string
  keepFds?: number | false
  script?: false
}

/** A prefix, and whether the child joins the jobs group under it. */
interface Lowered {
  argv: string[]
  placed: boolean
}

/** The bash script a Linux child starts under: it joins the jobs group, takes the default OOM score, closes descriptors, then execs the rest. */
function scriptPrefix(o: LowerOptions): Lowered {
  const keep = o.keepFds !== false
  const { jobsProcs: join, hostOom } = look()
  const oom = hostOom < 0
  if (o.script === false || !hasBash() || !(keep || join || oom)) return { argv: [], placed: false }
  const script = (join ? JOIN_JOBS : '') + (oom ? DEFAULT_OOM : '') + (keep ? CLOSE_FDS : 'exec "$@"')
  return { argv: [BASH, '-c', script, 'tc-close', ...(join ? [join] : []), ...(keep ? [String(o.keepFds ?? 3)] : [])], placed: Boolean(join) }
}

function lowered(kind: LoweredKind, platform: NodeJS.Platform, ionice: boolean, o: LowerOptions): Lowered {
  if (platform === 'win32') return { argv: [], placed: false }
  const first = platform === 'linux' ? scriptPrefix(o) : { argv: [], placed: false }
  const pin = o.cpus && platform === 'linux' ? [TASKSET, '-c', o.cpus] : []
  const io = ionice ? [IONICE, '-c', ...(IDLE_IO.includes(kind) ? ['3'] : ['2', '-n', '7'])] : []
  return { argv: [...first.argv, ...pin, ...io, 'nice', '-n', String(NICE_LEVEL)], placed: first.placed }
}

/** The argv a kind's child starts under, before its own command. */
export function lowerPrefix(kind: LoweredKind, platform: NodeJS.Platform = process.platform, ionice: boolean = platform === 'linux' && hasIonice(), o: LowerOptions = {}): string[] {
  return lowered(kind, platform, ionice, o).argv
}

/** How many descriptors a spawn's stdio hands the child: those below it are the child's own and stay open. */
export function stdioCount(stdio: SpawnOptions['stdio']): number {
  return Array.isArray(stdio) ? Math.max(3, stdio.length) : 3
}

/**
 * A command as it starts lowered: the prefix's first word becomes the file. `placed`: the child joins the jobs group
 * by itself; where it is false, a caller that has the pid hands it to `placeLowered`.
 */
export function lowerCommand(kind: LoweredKind, file: string, args: readonly string[], platform: NodeJS.Platform = process.platform, o: LowerOptions = {}): { file: string; args: string[]; placed: boolean } {
  const { argv, placed } = lowered(kind, platform, platform === 'linux' && hasIonice(), o)
  const [first, ...rest] = argv
  return first ? { file: first, args: [...rest, file, ...args], placed } : { file, args: [...args], placed }
}

/** A spawn's argv and options, as node takes them (the args array is optional). */
function spawnParts(args: unknown, options: unknown): { argv: string[]; opts: SpawnOptions } {
  const plain = Array.isArray(args)
  return { argv: plain ? (args as string[]) : [], opts: ((plain ? options : args) ?? {}) as SpawnOptions }
}

/** A path that is not there starts plain, so its ENOENT reaches the caller as before (under a prefix it would be an exit 127). */
const missingPath = (file: string, opts: SpawnOptions): boolean => file.includes('/') && !existsSync(resolve(String(opts.cwd ?? ''), file))

/** What to keep open: `shell: true` joins the argv into one line, which the closer's script would not survive. */
const keepFor = (opts: SpawnOptions, given?: number | false): number | false => (opts.shell ? false : (given ?? stdioCount(opts.stdio)))

/** A `shell: true` spawn takes no script at all. */
const scriptFor = (opts: SpawnOptions): { script?: false } => (opts.shell ? { script: false } : {})

/**
 * node's `spawn`, lowered: the kind's prefix, under which the child joins the
 * jobs cgroup by itself when the split is on (the host moves it only when it
 * could not start under the script). Every lowered site starts its child
 * through this (a site that takes a spawn function uses it as the default,
 * so a test that hands its own sees the plain argv).
 */
export function spawnLowered(kind: LoweredKind, lower: LowerOptions = {}): typeof nodeSpawn {
  return ((file: string, args?: unknown, options?: unknown) => {
    const { argv, opts } = spawnParts(args, options)
    const c = missingPath(file, opts) ? { file, args: argv, placed: true } : lowerCommand(kind, file, argv, undefined, { ...lower, ...scriptFor(opts), keepFds: keepFor(opts, lower.keepFds) })
    const child = nodeSpawn(c.file, c.args, opts)
    if (!c.placed) placeLowered(child.pid)
    return child
  }) as typeof nodeSpawn
}

/**
 * A command under the script alone, at the caller's own priority: none of Electron's descriptors and, under the
 * split, in the jobs group at the default OOM score. For a child that must answer as fast as the host (a language
 * server, a sign-in, a title, a Formats tool) yet is no part of the host: a JVM of several GB in the host's group
 * would share its floor, escape the jobs' throttle and cap, and be shielded from the OOM killer at the host's score.
 * Elsewhere than Linux, and for a path that is not there, the command is returned as it came.
 */
export function cleanCommand(file: string, args: readonly string[], opts: SpawnOptions = {}): { file: string; args: string[]; placed: boolean } {
  const script = process.platform === 'linux' && !missingPath(file, opts) ? scriptPrefix({ ...scriptFor(opts), keepFds: keepFor(opts) }) : { argv: [], placed: false }
  const [first, ...rest] = script.argv
  return first ? { file: first, args: [...rest, file, ...args], placed: script.placed } : { file, args: [...args], placed: false }
}

/** Whether this host places its children at all: a delegated unit's jobs group, or a host score to hand back. Linux alone. */
export const placing = (): boolean => look().jobsProcs !== null || look().hostOom < 0

/**
 * A command under the joining script alone: it joins the jobs group and takes the default OOM score, and no descriptor
 * is closed (the exec broker's children: the broker holds none of Electron main's). Where nothing is placed the command
 * is returned as it came.
 */
export function jobsCommand(file: string, args: readonly string[]): { file: string; args: string[]; placed: boolean } {
  const script = placing() ? scriptPrefix({ keepFds: false }) : { argv: [], placed: false }
  const [first, ...rest] = script.argv
  return first ? { file: first, args: [...rest, file, ...args], placed: script.placed } : { file, args: [...args], placed: false }
}

/** node's `spawn` under `cleanCommand`; the host places the child by pid where no script could run first. */
export const spawnClean = ((file: string, args?: unknown, options?: unknown) => {
  const { argv, opts } = spawnParts(args, options)
  const c = cleanCommand(file, argv, opts)
  const child = nodeSpawn(c.file, c.args, opts)
  if (!c.placed) placeLowered(child.pid)
  return child
}) as typeof nodeSpawn

// ── the cgroup split: inert until root delegates ───────────────────────

const GiB = 1024 ** 3

/**
 * With the unit delegated (scripts/box/85-temp-code.sh: `Delegate=cpu memory pids io`,
 * `DelegateSubgroup=server`; docs/box.md "The host keeps its share") the host's tree
 * sits in `<service>/server` and the agents user owns `<service>`. Then the host makes
 * `<service>/jobs` beside it and every lowered child joins that group. The numbers:
 *
 * - `server`: CPU and I/O weight 1000 against the jobs' 100, so under contention the
 *   host's group gets ten parts in eleven however many jobs run; `memory.min` 2 GiB
 *   (never reclaimed: the main process's working set, 1.1 GB on 2026-12-21) and
 *   `memory.low` 4 GiB (reclaimed last: its helpers and the database's cache). No
 *   `memory.high` and no `memory.max`: nothing throttles a group that holds the host.
 * - `jobs`: `memory.max` is the tightest cap above the service less `reserve`, and
 *   `memory.high` a further `reserve` lower. Over `memory.high` the kernel makes the
 *   jobs reclaim and sleep, and the jobs alone; at `memory.max` it ends a job, never
 *   the host, which is not in the group. Under the slice's 100 GiB: 84 and 92 GiB.
 * - `reserve`, 8 GiB: what stays for the host's group and the slice's other units
 *   (about 3.4 GB and 2.4 GB at their most), and the room reclaim has between the
 *   throttle and the cap (the slice ran with 8 to 10 GiB there). A cap under 64 GiB
 *   takes an eighth of itself instead.
 *
 * Without the delegation (the box until root's next update, a Mac, Windows, a dev
 * run) nothing is read past /proc/self and nothing is written.
 */
export const SPLIT = {
  server: { 'cpu.weight': '1000', 'io.weight': '1000', 'memory.min': String(2 * GiB), 'memory.low': String(4 * GiB) },
  jobs: { 'cpu.weight': '100', 'io.weight': '100' },
  controllers: ['cpu', 'memory', 'io'],
  reserve: 8 * GiB
} as const

/** The jobs group's throttle and cap under the tightest cap above it. */
export function jobsMemory(cap: number): { high: number; max: number } {
  const reserve = Math.min(SPLIT.reserve, Math.floor(cap / 8))
  return { high: cap - 2 * reserve, max: cap - reserve }
}

/** What a spawn reads: the jobs group's cgroup.procs (null: no split), the host's OOM score, and /proc. */
const split = { jobsProcs: null as string | null, hostOom: 0, proc: '/proc' }
/** Where a process that never ran the setup looks: the real mount and /proc; a test hands its own. */
let lazyAt: { root: string; self?: string } = { root: '/sys/fs/cgroup' }
/** The setup ran here, or a look found its answer: nothing more to find out. */
let settled = false

/**
 * The split's state for a spawn. A process that never ran `setupCgroupSplit` (a utility process of the host: the Work
 * service, the gateway, the sheet worker; or main before its boot reaches the setup) finds out by itself at its first
 * start of a child: its own OOM score, and the jobs group main made beside its `server` group. It writes nothing but
 * its children's own joins. Until main has made the group the look is made again at the next start.
 */
function look(): typeof split {
  if (settled || process.platform !== 'linux') return split
  split.hostOom = Number(attemptRead(join(split.proc, 'self', 'oom_score_adj')).trim()) || 0
  const path = /^0::(\/.*)$/m.exec(attemptRead(lazyAt.self ?? join(split.proc, 'self', 'cgroup')))?.[1]?.trim()
  if (!path?.endsWith('/server')) {
    settled = true
    return split
  }
  const procs = join(dirname(join(lazyAt.root, path)), 'jobs', 'cgroup.procs')
  try {
    accessSync(procs, constants.W_OK)
  } catch {
    return split
  }
  split.jobsProcs = procs
  settled = true
  return split
}

/** A test's reset: this process has run no setup, and looks under these roots at its next start of a child. */
export function forgetCgroupSplit(at: { root: string; self: string; proc: string }): void {
  settled = false
  split.jobsProcs = null
  split.hostOom = 0
  split.proc = at.proc
  lazyAt = { root: at.root, self: at.self }
}
let warned = false
let warn: (line: string) => void = (line) => console.warn(line)

/** Best effort: the first failure is logged, later ones are not; the host carries on with nice and ionice alone. */
function attempt(what: string, fn: () => void): boolean {
  try {
    fn()
    return true
  } catch (err) {
    if (!warned) warn(`[childPriority] ${what}: ${(err as Error).message}; children keep nice and ionice alone`)
    warned = true
    return false
  }
}

export interface SplitOptions {
  /** The cgroup v2 mount; a test hands a temp dir shaped like it. */
  root?: string
  /** /proc/self/cgroup, or a test's copy. */
  self?: string
  /** /proc, for the OOM scores; a test hands a temp dir. */
  proc?: string
  /** The machine's memory, the cap where no group above sets one. */
  totalmem?: number
  platform?: NodeJS.Platform
  log?: (line: string) => void
  /** A helper process (the add-on host): find the jobs cgroup main made, and write nothing but its children's pids. */
  joinOnly?: boolean
}

/** The tightest memory.max from the service up to the mount's root, else the machine's memory. */
function capBytes(service: string, root: string, total: number): number {
  let cap = total
  for (let dir = service; dir.length >= root.length; dir = dirname(dir)) {
    const n = Number(attemptRead(join(dir, 'memory.max')).trim())
    if (Number.isFinite(n) && n > 0) cap = Math.min(cap, n)
    if (dir === root || dir === dirname(dir)) break
  }
  return cap
}

/** At boot: sets up the jobs cgroup when the service is delegated; its cgroup.procs, else null (and nothing written). */
export function setupCgroupSplit(o: SplitOptions = {}): string | null {
  split.jobsProcs = null
  split.hostOom = 0
  split.proc = o.proc ?? '/proc'
  settled = true
  warned = false
  if (o.log) warn = o.log
  if ((o.platform ?? process.platform) !== 'linux') return null
  // The unit's OOMScoreAdjust, when it gave one: a child then takes the default back, with or without the split.
  split.hostOom = Number(attemptRead(join(split.proc, 'self', 'oom_score_adj')).trim()) || 0
  const path = /^0::(\/.*)$/m.exec(attemptRead(o.self ?? join(split.proc, 'self', 'cgroup')))?.[1]?.trim()
  if (!path?.endsWith('/server')) return null
  const root = o.root ?? '/sys/fs/cgroup'
  const server = join(root, path)
  const parent = dirname(server)
  try {
    accessSync(join(parent, 'cgroup.subtree_control'), constants.W_OK)
  } catch {
    return null
  }
  const jobs = join(parent, 'jobs')
  if (o.joinOnly) return (split.jobsProcs = existsSync(join(jobs, 'cgroup.procs')) ? join(jobs, 'cgroup.procs') : null)
  const have = attemptRead(join(parent, 'cgroup.controllers')).split(/\s+/)
  const enable: string[] = SPLIT.controllers.filter((c) => have.includes(c))
  if (enable.length) attempt('enabling controllers', () => writeFileSync(join(parent, 'cgroup.subtree_control'), enable.map((c) => `+${c}`).join(' ')))
  if (!attempt('making the jobs cgroup', () => mkdirSync(jobs, { recursive: true }))) return null
  // A knob exists only under its controller: one the parent lacks (io, where the slice has none) is not written.
  const on = (file: string): boolean => enable.includes(file.slice(0, file.indexOf('.')))
  const mem = jobsMemory(capBytes(parent, root, o.totalmem ?? totalmem()))
  const knobs = { ...SPLIT.jobs, 'memory.high': String(mem.high), 'memory.max': String(mem.max) }
  for (const [file, value] of Object.entries(SPLIT.server)) if (on(file)) attempt(`server/${file}`, () => writeFileSync(join(server, file), value))
  for (const [file, value] of Object.entries(knobs)) if (on(file)) attempt(`jobs/${file}`, () => writeFileSync(join(jobs, file), value))
  if (!o.log) console.log(`[childPriority] the host's children run in ${jobs}: memory.high ${mem.high}, memory.max ${mem.max}`)
  split.jobsProcs = join(jobs, 'cgroup.procs')
  return split.jobsProcs
}

function attemptRead(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/**
 * The host places a child it could not start under the script (an SDK's own spawn, a `shell: true` line): into the
 * jobs cgroup, and back to the default OOM score when the host's is lower. What the child forked before this stays
 * where it was born, so a site that can start under `lowerCommand` or `spawnLowered` does. Nothing while both are off.
 */
export function placeLowered(pid: number | null | undefined): void {
  if (!pid) return
  const { jobsProcs, hostOom, proc } = look()
  if (jobsProcs) attempt(`moving pid ${pid} into jobs`, () => writeFileSync(jobsProcs, String(pid)))
  if (hostOom >= 0) return
  try {
    writeFileSync(join(proc, String(pid), 'oom_score_adj'), '0')
  } catch {
    // The child is gone already, or the kernel refused: it keeps the host's score.
  }
}
