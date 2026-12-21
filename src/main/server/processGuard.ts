import { shownCommand } from '@shared/commandScrub'
import { createHash, randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { CALL_MARK, INSTANCE_MARK, NICE_PRELUDE, THREAD_MARK } from '@shared/bashMarks'
import type { EventRow } from '@shared/events'
import { parseEnviron } from './portSweep'
import { cgroupTreePids, readProcTable } from './procScan'
import { execFileOffBudget } from './spawnBudget'
import { ADDON_MARK } from './addons/addonWire'

/**
 * The process guard: an agent's tool processes never outlive their call,
 * never run on with no parent, and never take the host's memory.
 *
 * On 2026-10-27 a test run left 22 vitest workers behind (tinypool children
 * of a `bunx vitest` whose shell had been killed), parent gone, 62 GB
 * between them; the box swapped and answered nothing for ten hours. Three
 * rules, all on the host:
 *
 *  1. A call's processes. The claude harness runs every Bash call in a
 *     shell of its own session (the shell is its own process group and
 *     session leader), so what the host needs is the identity: the driver's
 *     PreToolUse hook prefixes the command with `wrapBashCommand`, which
 *     exports `TEMP_CODE_THREAD` and `TEMP_CODE_CALL` into the call's shell,
 *     and every descendant inherits them. No `setsid` (the shell already is
 *     one) and no `exec` (the harness appends its own cwd tracking after the
 *     command). When the call ends (its result came back, it timed out, the
 *     turn stopped or the harness went) the host SIGTERMs what still
 *     carries the call's mark, whole groups where the group is the call's
 *     own, then SIGKILLs what is left at the next sweep after KILL_GRACE_MS;
 *     never a harness, never a pid the ledger knows (a `port` row's dev
 *     server), and never a call the thread backgrounded on purpose
 *     (`run_in_background`, or a live background task the harness lists)
 *     or one the host moved to the background for a steer (`spare`).
 *     Only a thread in full access carries the call mark: a prompting
 *     thread's permission rules match the command as written, so its calls
 *     carry the thread's marks alone.
 *  2. The orphan sweep. Every tick, any process of this user whose parent
 *     is gone (ppid 1) that carries a thread's mark in its environment
 *     (`TEMP_CODE_THREAD`, the gateway's `~t=` scope in ANTHROPIC_BASE_URL,
 *     or CLAUDE_PID), or an add-on's (`TEMP_CODE_ADDON`, on every stdio
 *     server the add-on host starts: swept as thread `addon:<id>` once that
 *     host is gone), and is not a ledger-known server or a backgrounded
 *     call's is killed once it has been orphaned for ORPHAN_GRACE_MS, with
 *     one log line naming the thread, the command and its RSS. Only this
 *     instance's, though: every harness and every wrapped call also
 *     carries `TEMP_CODE_INSTANCE` (`guardInstanceOf`: a hash of the
 *     userData dir and a nonce the settings keep, so a restart still owns
 *     its earlier boot's orphans and a copied database does not), and a
 *     process marked by another instance is left alone. One with no
 *     instance mark (started by a build before the mark, or marked by the
 *     gateway scope alone) is swept only by the instance on the prod data
 *     dir (`isProdData`): on 2026-11-04 a dev instance on a copy of the
 *     prod database swept the installed app's emulator.
 *  3. The memory cap. A call's processes whose RSS together passes the cap
 *     (the `tools.memoryCapMb` setting, 8 GiB by default) are killed and
 *     the call's tool result says so (`tail`). RSS is the per-process
 *     reading admission.ts samples the harnesses with, the same `ps` column.
 *
 * Everything here reads one process table per tick (shared for
 * SCAN_SHARE_MS, so a call ending right after a sweep reads its rows):
 * `/proc` directly on Linux (procScan.ts; no child process at all), one
 * `ps` through the exec broker elsewhere; and a process's environment once
 * (`/proc/<pid>/environ` on Linux, `ps -E` on macOS, which has no /proc).
 * The deps are injectable so the rules run over fake trees in
 * processGuard.test.ts.
 */

export interface GuardProc {
  pid: number
  ppid: number
  pgid: number
  rssKb: number
  /** CPU time used since it began, in ms, where the scan reads it (Linux's /proc); the load sampler's (load/look.ts). */
  cpuMs?: number
  /** When it began, in clock ticks after boot (Linux's /proc): with the pid, a process's identity. */
  start?: number
  args: string
}

export interface GuardMarkers {
  threadId: string | null
  callId: string | null
  /** The app instance that started it, when its environment says. */
  instanceId: string | null
}

/** This app instance, as the sweep tells its own processes from another's. */
export interface GuardInstance {
  id: string
  /** The instance on the prod data dir: the one that sweeps a marked process with no instance mark. */
  sweepsUnmarked: boolean
}

export interface ProcessGuardDeps {
  /** This user's processes, one row each. */
  scan(): Promise<GuardProc[]>
  /** A process's NUL-separated environment, null when it cannot be read; `args` is its command line as the scan saw it (macOS strips it off `ps -E`'s line). */
  environ(pid: number, args?: string): Promise<string | null>
  /** Optional batched environment read for multiple uncached pids (macOS: one `ps -E` per chunk instead of one per pid). */
  environBatch?(procs: readonly GuardProc[]): Promise<Map<number, string | null>>
  /** Send a signal; a negative pid is a process group. False when nothing was there. */
  kill(pid: number, signal: 'SIGTERM' | 'SIGKILL'): boolean
  /** Pids the ledger knows as deliberately backgrounded (the `port` rows). */
  ledgerPids(): Set<number>
  /** The calls of a thread the harness lists as live background tasks (never killed at call end). */
  backgroundCalls(threadId: string): Set<string>
  /** The harness processes themselves: never a target, never a group to kill. */
  harnessPids(): Set<number>
  /** The thread a harness pid belongs to, for a process marked by CLAUDE_PID alone. */
  threadOfHarness?(pid: number): string | null
  /** The per-call RSS cap in bytes (the setting, else DEFAULT_CALL_CAP_BYTES). */
  capBytes(): number
  /** A process the guard ended, for the book (running/book.ts): an ended thing says why. */
  ended?(end: { pid: number; threadId: string; why: 'orphan' | 'cap'; args: string; at: number }): void
  /** This instance; absent, the sweep owns every marked orphan (the in-process proofs). */
  instance?: GuardInstance
  now?: () => number
  log?: (line: string) => void
  ownPid?: number
}

export { CALL_MARK, INSTANCE_MARK, THREAD_MARK, unwrapBashCommand } from '@shared/bashMarks'
export const GUARD_TICK_MS = 10_000
/** Slower sweep interval when no harnesses, open calls, pending kills, or tracked orphans exist. */
export const GUARD_IDLE_TICK_MS = 30_000
export const ORPHAN_GRACE_MS = 60_000
export const KILL_GRACE_MS = 5_000
export const DEFAULT_CALL_CAP_BYTES = 8 * 1024 * 1024 * 1024
export const MEMORY_CAP_SETTING = 'tools.memoryCapMb'
/** The setting holding this data dir's half of the instance id, made on its first boot and kept. */
export const INSTANCE_NONCE_SETTING = 'guard.instanceNonce'
/** The box's prod data dir (docs/box.md, /etc/temp-code.env). */
export const BOX_PROD_DATA_DIR = '/srv/agents/temp-code-data'
/** The tool-result line when the cap killed the call's processes. */
export const CAP_LINE_PREFIX = "The host killed this command's processes"
/** One scan serves every reader inside this window: a call ending right after the sweep reads the sweep's rows. */
export const SCAN_SHARE_MS = 2_000

const SETTLE_STATUSES = new Set(['idle', 'error', 'stopped', 'done'])

/** `'…'` for bash: single-quoted, with embedded single quotes closed, escaped and reopened. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, "'\\''")}'`
}

/**
 * The command a Bash call runs, marked and lowered: the thread and the call
 * exported into the call's shell, so every process of the call carries them
 * and the host can end them, sweep them and weigh them; then the shell's
 * own priority dropped (`NICE_PRELUDE`: nice 10, idle I/O where ionice
 * exists), which every process of the call inherits, so a build never
 * starves the host's server. The command itself runs as written after.
 */
export function wrapBashCommand(command: string, callId: string, threadId: string, instanceId: string | null = instance?.id ?? null): string {
  const mark = instanceId ? ` ${INSTANCE_MARK}=${shellQuote(instanceId)}` : ''
  return `export ${THREAD_MARK}=${shellQuote(threadId)} ${CALL_MARK}=${shellQuote(callId)}${mark}; ${NICE_PRELUDE}${command}`
}

let instance: GuardInstance | null = null

/** This process's instance, read by every wrapBashCommand and harness env after it (startServer sets it once). */
export function setGuardInstance(next: GuardInstance | null): void {
  instance = next
}

/** The instance mark for a harness's environment, so its every descendant carries it. */
export function guardInstanceEnv(): Record<string, string> {
  return instance ? { [INSTANCE_MARK]: instance.id } : {}
}

/** The data dir is the prod one: Electron's default userData (no TEMP_CODE_USER_DATA override), or the box's service dir,
 *  by name or by real path, since the move to Docket's names leaves a link at each old name (dataMove.ts). */
export function isProdData(dataDir: string, defaultUserData: string | null): boolean {
  const real = realOr(dataDir)
  return [defaultUserData, BOX_PROD_DATA_DIR].some((dir) => dir !== null && (dataDir === dir || real === realOr(dir)))
}

const realOr = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * This instance's id: a hash of its data dir and a nonce the settings
 * keep from the dir's first boot. The dir keeps a restart on the same
 * data owning its earlier boot's orphans; the nonce keeps a database
 * copied elsewhere (a dev instance on a copy of prod's) from owning the
 * original's, since the dir differs even where the nonce was copied.
 */
export function guardInstanceOf(
  dataDir: string,
  settings: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void },
  prodData: boolean
): GuardInstance {
  let nonce = settings.getSetting(INSTANCE_NONCE_SETTING)
  if (!nonce) {
    nonce = randomBytes(8).toString('hex')
    settings.setSetting(INSTANCE_NONCE_SETTING, nonce)
  }
  // The move to Docket's names (dataMove.ts) keeps the id: the last boot on the old name still owns its orphans.
  const dir = dataDir.replace(/([\\/])Docket$/, '$1temp-code')
  return { id: createHash('sha256').update(`${dir}\0${nonce}`).digest('hex').slice(0, 12), sweepsUnmarked: prodData }
}

/** The thread, the call and the instance a process belongs to, read off its environment. */
export function markersOf(environ: string | null): GuardMarkers & { claudePid: number | null; addonId?: string } {
  if (!environ) return { threadId: null, callId: null, instanceId: null, claudePid: null }
  const base = parseEnviron(environ)
  let threadId = base.threadId
  let callId: string | null = null
  let instanceId: string | null = null
  let addonId: string | null = null
  for (const entry of environ.split('\0')) {
    if (entry.startsWith(`${THREAD_MARK}=`)) threadId = entry.slice(THREAD_MARK.length + 1) || threadId
    else if (entry.startsWith(`${CALL_MARK}=`)) callId = entry.slice(CALL_MARK.length + 1) || null
    else if (entry.startsWith(`${INSTANCE_MARK}=`)) instanceId = entry.slice(INSTANCE_MARK.length + 1) || null
    else if (entry.startsWith(`${ADDON_MARK}=`)) addonId = entry.slice(ADDON_MARK.length + 1) || null
  }
  return { threadId, callId, instanceId, claudePid: base.claudePid, ...(addonId ? { addonId } : {}) }
}

/** The environment keys the guard reads; on macOS `ps -E` prints them after the command line. */
const MARK_KEYS = [THREAD_MARK, CALL_MARK, INSTANCE_MARK, ADDON_MARK, 'CLAUDE_PID', 'ANTHROPIC_BASE_URL'] as const

/**
 * `ps -ww -E -o command= -p <pid>` (macOS: the command line, then the
 * `KEY=value` pairs of the environment the process started with) → a
 * NUL-separated environ of the keys the guard reads. The command line is
 * what the scan saw for the pid (`args`): it comes off the front, so a mark
 * written in a command's text (wrapBashCommand's export) is never taken
 * for the process's own; without it, the last pair wins, since the
 * environment follows the command.
 */
export function environFromPsE(text: string, args?: string): string | null {
  const line = text.trimEnd()
  if (!line.trim()) return null
  const prefix = args?.trim()
  const env = prefix && line.startsWith(prefix) ? line.slice(prefix.length) : null
  const out: string[] = []
  for (const key of MARK_KEYS) {
    const matches = [...(env ?? line).matchAll(new RegExp(`(?:^|\\s)${key}=(\\S+)`, 'g'))]
    const m = env ? matches[0] : matches.at(-1)
    if (m) out.push(`${key}=${m[1]}`)
  }
  return out.length ? `${out.join('\0')}\0` : ''
}

/** Matches any guard marker key anywhere in batched `ps -E` stdout. */
const ANY_MARK_KEY = new RegExp(`(?:${MARK_KEYS.join('|')})=`)

const matchesPsEHeader = (line: string, byPid: ReadonlyMap<number, GuardProc>): { pid: number; rest: string } | null => {
  const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
  if (!m) return null
  const pid = Number(m[1])
  const proc = byPid.get(pid)
  if (!proc) return null
  if (Number(m[2]) !== proc.ppid || Number(m[3]) !== proc.pgid) return null
  const rest = m[4]!
  if (proc.args && rest !== proc.args && !rest.startsWith(`${proc.args} `) && !rest.startsWith(`${proc.args}\t`)) return null
  return { pid, rest }
}

/**
 * Sort a batched macOS `ps -E` outcome into usable stdout vs failure.
 * Only exit 0 with non-empty output or exit 1 (a listed pid vanished before `ps` read it)
 * with no kill/signal and non-empty stdout is usable; timeouts, signals (`brokerGone`),
 * `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`, `EBROKER`, other exit codes, or empty output fail
 * so callers leave those pids uncached.
 */
export function classifyPsEBatchResult(
  stdout: string | undefined,
  err?: { stdout?: string; killed?: boolean; signal?: string | null; code?: string | number | null } | null
): { stdout: string; failed: boolean } {
  if (!err) {
    const text = stdout ?? ''
    return { stdout: text, failed: !text.trim() }
  }
  const text = err.stdout ?? ''
  const partialExit = err.code === 1 && !err.killed && !err.signal && text.trim().length > 0
  return { stdout: partialExit ? text : '', failed: !partialExit }
}

/**
 * Parse `ps -ww -E -o pid=,ppid=,pgid=,command= -p <csv>` output as a fast unmarked-process filter.
 * Every non-empty line must uniquely match a requested row's `(pid, ppid, pgid, args)`, and the
 * chunk must contain no guard marker key anywhere in its output. Any multiline continuation line,
 * drifted process metadata, duplicate header, or guard marker aborts the entire chunk (returning
 * an empty map) so callers fall back to isolated single-pid `ps -E` reads where cross-process
 * line grafting, spoofing, false kills, and containment escape are impossible.
 */
export function parsePsEBatch(text: string, byPid: ReadonlyMap<number, GuardProc>): Map<number, string | null> {
  if (!text.trim() || ANY_MARK_KEY.test(text)) return new Map()
  const out = new Map<number, string | null>()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const hdr = matchesPsEHeader(line, byPid)
    if (!hdr || out.has(hdr.pid)) return new Map()
    const env = environFromPsE(hdr.rest, byPid.get(hdr.pid)?.args)
    if (env !== '') return new Map()
    out.set(hdr.pid, '')
  }
  return out
}

/** Collect every row in `rows` that is `roots` or a descendant of `roots` via `ppid`. */
function descendantsOfRoots(rows: readonly GuardProc[], roots: ReadonlySet<number>): Set<number> {
  const children = new Map<number, number[]>()
  for (const r of rows) {
    let list = children.get(r.ppid)
    if (!list) children.set(r.ppid, (list = []))
    list.push(r.pid)
  }
  const seen = new Set<number>(roots)
  const queue = [...roots]
  while (queue.length) {
    const p = queue.shift()!
    for (const c of children.get(p) ?? []) {
      if (seen.has(c)) continue
      seen.add(c)
      queue.push(c)
    }
  }
  return seen
}

/** `ps -u <uid> -o pid=,ppid=,pgid=,rss=,args=` → rows. */
export function parseGuardPs(text: string): GuardProc[] {
  const out: GuardProc[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), rssKb: Number(m[4]), args: m[5].trim() })
  }
  return out
}

const fmtGiB = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GiB`
const fmtMB = (bytes: number): string => `${Math.round(bytes / 1048576)}MB`
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

interface OpenCall {
  threadId: string
  startedAt: number
  /** The thread asked for it in the background: its processes are its own until the task ends. */
  background: boolean
}

export class ProcessGuard {
  /** Open calls by id. */
  private readonly calls = new Map<string, OpenCall>()
  /** When a pid was first seen orphaned. */
  private readonly orphanSeen = new Map<number, number>()
  /** Pids and groups (negative) that got SIGTERM, and when: SIGKILL follows after KILL_GRACE_MS when they are still there. */
  private readonly terminated = new Map<number, number>()
  /** Calls the host is moving to the background (spare), until the harness's answer (spareSettled). */
  private readonly spared = new Set<string>()
  /** Calls the memory cap killed: the tool result's line (tail) comes from here, once. */
  private readonly capped = new Map<string, { rssBytes: number; capBytes: number }>()
  /** Markers by pid and command (a pid is recycled; its command tells). */
  private readonly markers = new Map<string, GuardMarkers>()
  private scanned: { at: number; rows: Promise<GuardProc[]> } | null = null
  private timer: NodeJS.Timeout | null = null
  private timerKind: 'timeout' | 'interval' | null = null
  private armedIdle = false
  private nextTickAt: number | null = null
  private started = false
  private fixedEveryMs: number | null = null
  private ticking: Promise<void> | null = null
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(private readonly deps: ProcessGuardDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.log(line))
  }

  start(everyMs?: number): void {
    if (this.started) return
    this.started = true
    this.fixedEveryMs = everyMs ?? null
    if (everyMs !== undefined) {
      this.timer = setInterval(() => void this.tick(), everyMs)
      this.timerKind = 'interval'
      this.armedIdle = false
      this.timer.unref?.()
      return
    }
    this.scheduleNext()
  }

  private nextDelayMs(): number {
    if (this.fixedEveryMs !== null) return this.fixedEveryMs
    const active =
      this.calls.size > 0 ||
      this.terminated.size > 0 ||
      this.orphanSeen.size > 0 ||
      this.deps.harnessPids().size > 0
    return active ? GUARD_TICK_MS : GUARD_IDLE_TICK_MS
  }

  private scheduleNext(overrideDelayMs?: number): void {
    if (!this.started || this.fixedEveryMs !== null) return
    if (this.timer) {
      if (this.timerKind === 'interval') clearInterval(this.timer)
      else clearTimeout(this.timer)
    }
    const delay = overrideDelayMs ?? this.nextDelayMs()
    this.armedIdle = delay > GUARD_TICK_MS
    this.nextTickAt = this.now() + delay
    this.timerKind = 'timeout'
    this.timer = setTimeout(() => {
      this.timer = null
      this.timerKind = null
      this.armedIdle = false
      this.nextTickAt = null
      void this.tick().finally(() => this.scheduleNext())
    }, delay)
    this.timer.unref?.()
  }

  /** Shorten an armed idle delay to GUARD_TICK_MS when active work or a SIGTERM follow-up appears, unless already due soon. */
  private wakeToActive(): void {
    if (!this.started || this.fixedEveryMs !== null || !this.armedIdle) return
    if (this.nextTickAt !== null && this.nextTickAt - this.now() <= GUARD_TICK_MS) return
    this.scheduleNext(GUARD_TICK_MS)
  }

  stop(): void {
    this.started = false
    this.armedIdle = false
    this.nextTickAt = null
    if (this.timer) {
      if (this.timerKind === 'interval') clearInterval(this.timer)
      else clearTimeout(this.timer)
    }
    this.timer = null
    this.timerKind = null
  }

  /** The calls open right now, for a test. */
  openCalls(): string[] {
    return [...this.calls.keys()]
  }

  /** A shell call started (its tool-call row), or a turn ended (every call of the thread is over). */
  observeEvent(row: EventRow): void {
    const ev = row.event
    if (ev.type === 'tool-call') {
      this.wakeToActive()
      if (ev.partial || ev.parentCallId) return
      if (!/^(?:Bash|bash|shell|Shell|exec_command|run_terminal_cmd)$/.test(ev.name)) return
      const input = ev.input && typeof ev.input === 'object' ? (ev.input as Record<string, unknown>) : {}
      // A call's row comes more than once (ahead of its input, then whole; on Muse at every update): a call spared or moved stays so.
      this.calls.set(ev.callId, { threadId: row.sessionId, startedAt: this.now(), background: input.run_in_background === true || this.calls.get(ev.callId)?.background === true })
      return
    }
    if (ev.type === 'status') {
      if (ev.status === 'running' || ev.status === 'starting') this.wakeToActive()
      else if (SETTLE_STATUSES.has(ev.status)) void this.turnEnded(row.sessionId)
    }
  }

  /** The call ended, however: its processes go, unless the thread backgrounded it on purpose. */
  async callEnded(threadId: string, callId: string): Promise<void> {
    const call = this.calls.get(callId)
    this.calls.delete(callId)
    if (call?.background || this.deps.backgroundCalls(threadId).has(callId)) return
    await this.killCall(callId, 'call ended')
  }

  /**
   * The host is about to move an open call to the background (a steer:
   * sessions.ts backgroundRunning). Said before the harness is asked: the
   * moved call's result ("backgrounded") ends the call here, and its
   * processes must outlive that whichever the harness reports first, the
   * result or its list of background tasks.
   */
  spare(callId: string): void {
    const call = this.calls.get(callId)
    if (!call || call.background) return
    call.background = true
    this.spared.add(callId)
  }

  /**
   * The harness answered. Moved: the call is the thread's background work
   * from here, on the harness's list. Not moved: a call still open ends as
   * any other does, and one that ended by itself in the meantime, spared,
   * loses what it left behind now (the turn may have settled since).
   */
  async spareSettled(threadId: string, callId: string, moved: boolean): Promise<void> {
    if (!this.spared.delete(callId) || moved) return
    const call = this.calls.get(callId)
    if (call) call.background = false
    else if (!this.deps.backgroundCalls(threadId).has(callId)) await this.killCall(callId, 'call ended')
  }

  /** Stop, an error, the harness gone: every open call of the thread is over. */
  async turnEnded(threadId: string): Promise<void> {
    const open = [...this.calls].filter(([, c]) => c.threadId === threadId).map(([id]) => id)
    for (const callId of open) await this.callEnded(threadId, callId)
  }

  /** The line a killed call's tool result carries, once. */
  tail(callId: string): string | null {
    const hit = this.capped.get(callId)
    if (!hit) return null
    this.capped.delete(callId)
    return `${CAP_LINE_PREFIX}: ${fmtGiB(hit.rssBytes)} in use, over the ${fmtGiB(hit.capBytes)} cap per call (setting ${MEMORY_CAP_SETTING}).`
  }

  /** One sweep: the SIGKILLs due, the orphans past their grace, the calls past the cap. */
  tick(): Promise<void> {
    if (this.ticking) return this.ticking
    this.ticking = this.sweep()
      .catch((err) => this.log(`[guard] sweep failed: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => (this.ticking = null))
    return this.ticking
  }

  private scan(): Promise<GuardProc[]> {
    const now = this.now()
    if (!this.scanned || now - this.scanned.at >= SCAN_SHARE_MS) this.scanned = { at: now, rows: this.deps.scan() }
    return this.scanned.rows
  }

  private async sweep(): Promise<void> {
    const rows = await this.scan()
    const now = this.now()
    const present = new Set(rows.map((r) => r.pid))
    const ledger = this.deps.ledgerPids()
    const harness = this.deps.harnessPids()
    const own = this.deps.ownPid ?? process.pid
    // SIGKILL what SIGTERM did not end.
    for (const [pid, at] of [...this.terminated]) {
      const alive = pid < 0 ? rows.some((r) => r.pgid === -pid) : present.has(pid)
      if (!alive) this.terminated.delete(pid)
      else if (now - at >= KILL_GRACE_MS) {
        this.deps.kill(pid, 'SIGKILL')
        this.terminated.delete(pid)
        // An orphan that survives even SIGKILL (uninterruptible) is tried again after another grace, not every sweep.
        if (this.orphanSeen.has(pid)) this.orphanSeen.set(pid, now)
      }
    }
    // Orphans: a thread's process with no parent left, past the grace.
    const orphans = rows.filter((r) => r.ppid === 1 && r.pid !== own && !harness.has(r.pid) && !ledger.has(r.pid))
    await this.warmMarkers(orphans)
    for (const r of orphans) {
      const m = await this.markersFor(r)
      if (!m.threadId || !this.owns(m)) continue
      if (m.callId && (this.calls.get(m.callId)?.background || this.spared.has(m.callId) || this.deps.backgroundCalls(m.threadId).has(m.callId))) continue
      const since = this.orphanSeen.get(r.pid)
      if (since === undefined) {
        this.orphanSeen.set(r.pid, now)
        continue
      }
      if (now - since < ORPHAN_GRACE_MS || this.terminated.has(r.pid)) continue
      this.log(`[guard] orphan thread=${m.threadId} pid=${r.pid} rss=${fmtMB(r.rssKb * 1024)} ${shownCommand(r.args)}`)
      if (this.deps.kill(r.pid, 'SIGTERM')) {
        this.terminated.set(r.pid, now)
        this.deps.ended?.({ pid: r.pid, threadId: m.threadId, why: 'orphan', args: r.args, at: now })
      }
    }
    for (const pid of [...this.orphanSeen.keys()]) if (!present.has(pid)) this.orphanSeen.delete(pid)
    // The cap: a call's processes over it are killed, and its result will say so.
    if (this.calls.size === 0) return
    const cap = this.deps.capBytes()
    const byCall = new Map<string, { tree: GuardProc[]; bytes: number }>()
    const candidates = await this.candidateRowsForCalls(rows, present, harness, own)
    await this.warmMarkers(candidates)
    for (const r of candidates) {
      if (r.pid === own || harness.has(r.pid)) continue
      const m = await this.markersFor(r)
      if (!m.callId || !this.calls.has(m.callId)) continue
      const entry = byCall.get(m.callId) ?? { tree: [], bytes: 0 }
      entry.tree.push(r)
      entry.bytes += r.rssKb * 1024
      byCall.set(m.callId, entry)
    }
    for (const [callId, { tree, bytes }] of byCall) {
      if (bytes <= cap) continue
      const call = this.calls.get(callId)!
      this.capped.set(callId, { rssBytes: bytes, capBytes: cap })
      this.log(`[guard] cap thread=${call.threadId} call=${callId} rss=${fmtMB(bytes)} over ${fmtMB(cap)}: ${plural(tree.length, 'process', 'processes')} killed`)
      this.killRows(tree, rows, ledger, harness, now)
      // Said only of a process a signal reached: a kill that found nothing there ended nothing.
      for (const r of tree) if (this.terminated.has(r.pid) || this.terminated.has(-r.pgid)) this.deps.ended?.({ pid: r.pid, threadId: call.threadId, why: 'cap', args: r.args, at: now })
      this.calls.delete(callId)
    }
  }

  /** The orphan is this instance's to sweep: its mark names this instance, or names none and this is the prod instance. */
  private owns(m: GuardMarkers): boolean {
    const own = this.deps.instance
    if (!own) return true
    return m.instanceId ? m.instanceId === own.id : own.sweepsUnmarked
  }

  /** Every process carrying the call's mark. */
  private async killCall(callId: string, why: string): Promise<void> {
    const rows = await this.scan()
    const harness = this.deps.harnessPids()
    const own = this.deps.ownPid ?? process.pid
    const present = new Set(rows.map((r) => r.pid))
    const candidates = await this.candidateRowsForCalls(rows, present, harness, own)
    await this.warmMarkers(candidates)
    const tree: GuardProc[] = []
    for (const r of candidates) {
      const m = await this.markersFor(r)
      if (m.callId === callId) tree.push(r)
    }
    if (tree.length === 0) return
    this.log(`[guard] ${why}: call=${callId} ${plural(tree.length, 'process', 'processes')} killed`)
    this.killRows(tree, rows, this.deps.ledgerPids(), harness, this.now())
  }

  /**
   * Rows that could carry an agent call's mark.
   * On Linux (where `/proc/<pid>/environ` is cheap and a desktop subreaper like `systemd --user`
   * can adopt detached processes inside the user's process table), every row is scanned.
   * On macOS (`environBatch` present, where orphans always reparent to pid 1 `launchd` and `ps -E`
   * is expensive), restrict to descendants of live harnesses, this server, or any marked tree root
   * (`ppid === 1` or parent absent from the scan — including warm-harness `TEMP_CODE_INSTANCE` roots,
   * ledger roots, and `wrapBashCommand` shells whose args carry `TEMP_CODE_*=` before exec'ing children).
   */
  private async candidateRowsForCalls(
    rows: readonly GuardProc[],
    present: ReadonlySet<number>,
    harness: ReadonlySet<number>,
    own: number
  ): Promise<GuardProc[]> {
    if (!this.deps.environBatch) return [...rows]
    const treeRoots = rows.filter((r) => (r.ppid === 1 || !present.has(r.ppid)) && r.pid !== own && !harness.has(r.pid))
    await this.warmMarkers(treeRoots)
    const roots = new Set<number>()
    for (const h of harness) roots.add(h)
    roots.add(own)
    for (const r of treeRoots) {
      if (/\bTEMP_CODE_(?:THREAD|CALL|INSTANCE)=/.test(r.args)) {
        roots.add(r.pid)
        continue
      }
      const m = await this.markersFor(r)
      if (m.threadId || m.callId || m.instanceId) roots.add(r.pid)
    }
    const sub = descendantsOfRoots(rows, roots)
    // Skip `own` and live `harness` pids themselves: neither sweep nor killCall kills them,
    // and live harnesses carry gateway marks (`ANTHROPIC_BASE_URL=`) that would abort unmarked batch chunks.
    return rows.filter((r) => sub.has(r.pid) && r.pid !== own && !harness.has(r.pid))
  }

  private decodeMarkers(environ: string | null): GuardMarkers {
    const read = markersOf(environ)
    // An add-on's stdio server (addons/downstream.ts) is swept like a thread's process once the add-on host that ran it is gone.
    const threadId =
      read.threadId ?? (read.claudePid ? (this.deps.threadOfHarness?.(read.claudePid) ?? `claude:${read.claudePid}`) : read.addonId ? `addon:${read.addonId}` : null)
    return { threadId, callId: read.callId, instanceId: read.instanceId }
  }

  private rememberMarker(key: string, m: GuardMarkers): void {
    this.markers.set(key, m)
    if (this.markers.size > 5_000) this.markers.delete(this.markers.keys().next().value as string)
  }

  /** Pre-warm the marker cache for uncached candidates in one batched read (macOS: 1 ps -E instead of N). */
  private async warmMarkers(candidates: readonly GuardProc[]): Promise<void> {
    if (!this.deps.environBatch || candidates.length === 0) return
    const missing = candidates.filter((r) => !this.markers.has(`${r.pid}:${r.args}`))
    if (missing.length === 0) return
    const batch = await this.deps.environBatch(missing)
    for (const r of missing) {
      const env = batch.get(r.pid)
      if (env == null) continue
      this.rememberMarker(`${r.pid}:${r.args}`, this.decodeMarkers(env))
    }
  }

  /**
   * SIGTERM a tree: a whole process group when it is the call's own (its
   * leader is in the tree, or every member is) and holds no harness, ledger
   * pid or this process; single pids otherwise. SIGKILL follows on the sweep
   * after KILL_GRACE_MS.
   */
  private killRows(tree: GuardProc[], all: GuardProc[], ledger: Set<number>, harness: Set<number>, now: number): void {
    const own = this.deps.ownPid ?? process.pid
    const inTree = new Set(tree.map((r) => r.pid))
    const guarded = (pid: number): boolean => pid === own || ledger.has(pid) || harness.has(pid)
    const left = new Set(inTree)
    const beforeTerminated = this.terminated.size
    for (const pgid of new Set(tree.map((r) => r.pgid))) {
      const members = all.filter((r) => r.pgid === pgid)
      const ours = inTree.has(pgid) || members.every((r) => inTree.has(r.pid))
      if (!ours || members.some((r) => guarded(r.pid))) continue
      if (this.deps.kill(-pgid, 'SIGTERM')) this.terminated.set(-pgid, now)
      for (const r of members) left.delete(r.pid)
    }
    for (const pid of left) {
      if (guarded(pid)) continue
      if (this.deps.kill(pid, 'SIGTERM')) this.terminated.set(pid, now)
    }
    if (this.terminated.size > beforeTerminated) this.wakeToActive()
  }

  private async markersFor(r: GuardProc): Promise<GuardMarkers> {
    const key = `${r.pid}:${r.args}`
    const cached = this.markers.get(key)
    if (cached) return cached
    const raw = await this.deps.environ(r.pid, r.args)
    const m = this.decodeMarkers(raw)
    // Only cache a real read (non-null): a failed/timed-out ps -E or unreadable environ must not poison the cache.
    if (raw !== null) this.rememberMarker(key, m)
    return m
  }
}

// ── the host's deps ──────────────────────────────────────────────────

/** `ps` through the exec broker, off the budget: what it printed, whatever its exit (it exits 1 when a pid is gone). */
const psRows = (): Promise<string> => {
  const uid = process.getuid?.()
  const args = uid === undefined ? ['-ww', '-A', '-o', 'pid=,ppid=,pgid=,rss=,args='] : ['-ww', '-u', String(uid), '-o', 'pid=,ppid=,pgid=,rss=,args=']
  return execFileOffBudget('ps', args, { timeout: 5_000, maxBuffer: 8 * 1024 * 1024 }).then(
    ({ stdout }) => stdout,
    (err: { stdout?: string }) => err.stdout ?? ''
  )
}

/** macOS has no /proc: `ps -E` shows a process's environment after its command line (one child per process fallback). */
const darwinEnviron = (pid: number, args?: string): Promise<string | null> =>
  execFileOffBudget('ps', ['-ww', '-E', '-o', 'command=', '-p', String(pid)], { timeout: 5_000, maxBuffer: 4 * 1024 * 1024 }).then(
    ({ stdout }) => environFromPsE(stdout, args),
    () => null
  )

const DARWIN_PS_BATCH = 25

/** macOS batched environment read: one `ps -E` per chunk of 25 pids instead of one child per pid.
 *  A chunk whose `ps` timed out, hit maxBuffer, or produced no stdout leaves its pids omitted so
 *  `warmMarkers` never permanently caches failed/truncated reads as unmarked. */
const darwinEnvironBatch = async (procs: readonly GuardProc[]): Promise<Map<number, string | null>> => {
  const out = new Map<number, string | null>()
  for (let i = 0; i < procs.length; i += DARWIN_PS_BATCH) {
    const chunk = procs.slice(i, i + DARWIN_PS_BATCH)
    const chunkByPid = new Map(chunk.map((p) => [p.pid, p]))
    const res = await execFileOffBudget('ps', ['-ww', '-E', '-o', 'pid=,ppid=,pgid=,command=', '-p', chunk.map((p) => p.pid).join(',')], {
      timeout: 5_000,
      maxBuffer: 16 * 1024 * 1024
    }).then(
      ({ stdout }) => classifyPsEBatchResult(stdout),
      (err: { stdout?: string; killed?: boolean; signal?: string | null; code?: string | number | null }) =>
        classifyPsEBatchResult(undefined, err)
    )
    if (res.failed) continue
    for (const [pid, env] of parsePsEBatch(res.stdout, chunkByPid)) out.set(pid, env)
  }
  return out
}

/**
 * Windows has no cheap read of another process's environment, so no marks to
 * judge by: there the guard scans nothing, and a harness's Job Object
 * (procTree.ts) ends what its calls left when the harness goes.
 */
export function hostGuardDeps(): Pick<ProcessGuardDeps, 'scan' | 'environ' | 'environBatch' | 'kill'> {
  const uid = process.getuid?.()
  return {
    scan: process.platform === 'win32' ? async () => [] : process.platform === 'linux' ? () => readProcTable({ uid, pids: () => cgroupTreePids() }) : async () => parseGuardPs(await psRows()),
    environ: (pid, args) =>
      process.platform === 'linux'
        ? readFile(`/proc/${pid}/environ`, 'utf8').catch(() => null)
        : process.platform === 'darwin'
          ? darwinEnviron(pid, args)
          : Promise.resolve(null),
    ...(process.platform === 'darwin' ? { environBatch: darwinEnvironBatch } : {}),
    kill: (pid, signal) => {
      try {
        process.kill(pid, signal)
        return true
      } catch {
        return false
      }
    }
  }
}
