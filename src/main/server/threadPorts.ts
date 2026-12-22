import { readFile, readlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { execFileBudgeted } from './spawnBudget'
import { scanWinProcesses, winListeners } from './procTree'
import type { ThreadResource } from '@shared/contract-resources'
import { notDevServer, underRunner } from '@shared/devServerRules'
import { listenerWords } from '@shared/devServerWords'
import type { EventRow } from '@shared/events'
import type { ThreadResources } from './threadResources'
import { shellOf } from './threadResourcesParse'
import { announcedPorts, byPort, descendants, parseArgs, parseLsof, parsePs, parseSs, parseStarts, portLabel, validPort, type Listener } from './threadPortsParse'

/**
 * Dev servers a thread starts, filed in the ledger as `port` rows (docs/box.md
 * "Dev servers on the box"). Two per-call detectors, both conservative (a
 * background shell's server, reparented to init, is portSweep.ts's):
 *
 *  - the server's own announcement in a shell call's output ("Local:
 *    http://localhost:5173"), recorded only when something listens on that
 *    port at the call's end that the call could have started: under the
 *    thread's harness, or started at or after the call did. A call that only
 *    read (ss, ps, a query whose rows hold a URL) is never credited with a
 *    server already running; one reparented to init is the sweep's to credit;
 *  - a listener that appears under the thread's harness process while a
 *    shell call runs (and for GRACE_MS after the last one ends), polled every
 *    POLL_MS. Listeners already under the harness when the thread's first
 *    call starts (an MCP server) are the baseline and never recorded.
 *
 * While the host has live port rows (from boot: index.ts arms the poll) a
 * slower sweep (LIVE_MS) ends a row once nothing has listened on its port
 * ("stopped listening") or its process has been gone ("its process is gone")
 * for END_GRACE_MS, so a restart's gap does not tear the Mac's listener down.
 * A row whose process is gone follows the port's new listener when it is
 * plainly the same server: under the thread's own harness, or the same
 * command line, working directory or systemd unit as the old process (a
 * watcher, systemd or pm2 restarted it). A different server on the port is
 * not followed. One live row per port on a host: the ledger's unique index
 * (db.ts thread_resources_live) collapses a second detection, and a cluster
 * listening on one port is one row.
 */

export interface Scan {
  listeners: Listener[]
  /** pid → parent pid. */
  parents: Map<number, number>
  /** pid → when it started (epoch ms); absent from a scan that did not read it. */
  started?: Map<number, number>
  /** pid → its command line; absent from a scan that did not read it. The
   *  ancestry rule reads it: a listener under the gate, a typecheck or a
   *  test run, however deep, is never a dev server. */
  args?: Map<number, string>
}

const run = async (cmd: string, args: string[]): Promise<string> => {
  try {
    return (await execFileBudgeted(cmd, args, { timeout: 5_000, maxBuffer: 4 * 1024 * 1024 })).stdout
  } catch (error) {
    return String((error as { stdout?: string }).stdout ?? '')
  }
}

/** The host's TCP listeners and process tree: ss on Linux, lsof on macOS, ps on both; netstat and CIM's process table on Windows. */
export async function scanHost(platform: NodeJS.Platform = process.platform): Promise<Scan> {
  if (platform === 'win32') {
    const [listen, procs] = await Promise.all([winListeners(), scanWinProcesses()])
    return {
      listeners: listen.map((l) => ({ ...l, command: null })),
      parents: new Map(procs.map((p) => [p.pid, p.ppid])),
      started: new Map(procs.flatMap((p) => (p.startedAt === null ? [] : [[p.pid, p.startedAt] as const]))),
      args: new Map(procs.map((p) => [p.pid, p.args]))
    }
  }
  const [listen, ps] = await Promise.all([
    platform === 'linux' ? run('ss', ['-ltnpH']).then(parseSs) : run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN']).then(parseLsof),
    run('ps', ['-A', '-o', 'pid=,ppid=,etime=,args='])
  ])
  return { listeners: listen, parents: parsePs(ps), started: parseStarts(ps, Date.now()), args: parseArgs(ps) }
}

/** Whether a process below `root` (never `root` itself: the harness's own ports) listens on a port that may be
 *  a dev server, by the ledger's rules: the idle sweep keeps such a harness up (sessions.ts `sweepIdle`). */
export function listensUnder(scan: Scan, root: number): boolean {
  const tree = descendants(scan.parents, [root])
  return scan.listeners.some((l) => {
    if (l.pid === root || !tree.has(l.pid) || !validPort(l.port)) return false
    if (notDevServer(l.port, l.command, scan.args?.get(l.pid) ?? null)) return false
    const chain: (string | undefined)[] = []
    for (let pid = l.pid, i = 0; pid !== root && i < 64; pid = scan.parents.get(pid) ?? root, i++) chain.push(scan.args?.get(pid))
    return !underRunner(chain)
  })
}

/** How long after a harness's own start the processes it starts are its own (MCP servers), not the agent's work. */
export const HARNESS_BOOT_MS = 30_000

/** Whether a process below `root` started once the harness had booted: work of the agent's (a command left
 *  running), never the MCP servers the harness starts with itself. The park check keeps such a harness up
 *  (sessions.ts `sweepIdle`). A scan with no start times counts every process below `root`. */
export function workUnder(scan: Scan, root: number, bootMs = HARNESS_BOOT_MS): boolean {
  const born = scan.started?.get(root)
  for (const pid of descendants(scan.parents, [root])) {
    if (pid === root) continue
    const at = scan.started?.get(pid)
    if (born === undefined || at === undefined || at - born >= bootMs) return true
  }
  return false
}

/** One scan shared by everyone who asks within `maxAgeMs` (the watcher and the dev runs). */
export class SharedScanner {
  private last: { at: number; scan: Promise<Scan> } | null = null
  private pending: Promise<Scan> | null = null
  constructor(
    private readonly scan: () => Promise<Scan> = () => scanHost(),
    private readonly now: () => number = Date.now
  ) {}
  get(maxAgeMs = 500): Promise<Scan> {
    if (this.pending) return this.pending
    if (this.last && this.now() - this.last.at < maxAgeMs) return this.last.scan
    const scan = this.scan().catch(() => ({ listeners: [], parents: new Map() }))
    this.pending = scan
    void scan.then(() => { if (this.pending === scan) this.pending = null })
    this.last = { at: this.now(), scan }
    return scan
  }
}

export const POLL_MS = 2_000
export const GRACE_MS = 10_000
export const LIVE_MS = 10_000
export const STALE_CALL_MS = 30 * 60_000
/** How long a row may have nothing (or nothing of its own) listening before it ends: a supervisor's restart gap. */
export const END_GRACE_MS = 20_000
/** A slack for ps's start times, which are to the second. */
const START_SLACK_MS = 2_000

/**
 * This app's own groups: the one the host is in and, when that is the unit's `server` group (childPriority.ts), the
 * `jobs` group beside it, which every thread's processes share. Neither marks two processes as one server.
 */
export function ownGroup(cgroup: string | null, own: string | null): boolean {
  if (!cgroup || !own) return false
  return cgroup === own || (own.endsWith('/server') && cgroup === `${own.slice(0, -'/server'.length)}/jobs`)
}

/** What marks a process as one server across restarts: its working directory and its cgroup (a systemd unit). */
export interface ProcFacts {
  cwd: string | null
  cgroup: string | null
}

async function linuxFacts(pid: number): Promise<ProcFacts> {
  const [cwd, cgroup] = await Promise.all([readlink(`/proc/${pid}/cwd`).catch(() => null), readFile(`/proc/${pid}/cgroup`, 'utf8').catch(() => '')])
  return { cwd, cgroup: cgroup.trim() || null }
}

/** A command line with its program named by its base name (`/usr/bin/node x.mjs` and `node x.mjs` are one). */
const sameArgs = (a: string | undefined | null, b: string | undefined | null): boolean => {
  if (!a || !b) return false
  const norm = (s: string) => s.trim().replace(/^\S*\//, '')
  return norm(a) === norm(b)
}

interface Known extends ProcFacts {
  pid: number
  args: string | null
}

interface Active {
  /** Shell calls running now, oldest first: callId → command text. */
  calls: Map<string, string>
  /** When each call started: one whose result never came (an interrupted turn) stops counting after STALE_CALL_MS. */
  startedAt: Map<string, number>
  last: { callId: string; command: string } | null
  until: number
  /** Ports under the harness when the thread was first seen; null until the first scan lands. */
  baseline: Set<number> | null
}

export interface ThreadPortsDeps {
  resources: Pick<ThreadResources, 'record' | 'listAll' | 'live' | 'ended' | 'setPid'>
  environmentId: string
  harnessPid: (sessionId: string) => number | null
  scanner: SharedScanner
  /** Rows this filed (their ids): the tail tells the thread (portTail.ts `recorded`). */
  recorded?: (ids: readonly string[]) => void
  /** A process's cwd and cgroup (Linux /proc by default; elsewhere none, and only the command line is compared). */
  procFacts?: (pid: number) => Promise<ProcFacts>
  /** This app's own cgroup and the home folder: never a sign of one server. */
  ownCgroup?: string | null
  home?: string
  now?: () => number
  log?: (line: string) => void
}

export class ThreadPorts {
  private readonly active = new Map<string, Active>()
  private readonly now: () => number
  private readonly log: (line: string) => void
  private timer: NodeJS.Timeout | null = null
  private lastLive = 0
  private ticking: Promise<void> | null = null
  private readonly endListeners = new Set<(sessionId: string, callId: string) => void>()
  /** Row id → what its live process looked like, kept while it lives: what a restart is matched against. */
  private readonly known = new Map<string, Known>()
  /** Row id → when it was first seen with nothing of its own listening. */
  private readonly missing = new Map<string, number>()
  private readonly procFacts: (pid: number) => Promise<ProcFacts>
  private ownCgroup: Promise<string | null>

  constructor(private readonly deps: ThreadPortsDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.log(`[ports] ${line}`))
    const linux = process.platform === 'linux'
    this.procFacts = deps.procFacts ?? (linux ? linuxFacts : async () => ({ cwd: null, cgroup: null }))
    this.ownCgroup = deps.ownCgroup !== undefined ? Promise.resolve(deps.ownCgroup) : linux ? linuxFacts(process.pid).then((f) => f.cgroup) : Promise.resolve(null)
  }

  /** A shell call ended (after its ports were settled). */
  onCallEnd(listener: (sessionId: string, callId: string) => void): () => void {
    this.endListeners.add(listener)
    return () => this.endListeners.delete(listener)
  }

  /** The session a shell call ran in (a subagent's call files its port under the root, but the subagent is the one to tell). */
  private readonly callOwners = new Map<string, string>()

  sessionOfCall(callId: string): string | null {
    return this.callOwners.get(callId) ?? null
  }

  /** Whether a shell call is still running. */
  running(callId: string): boolean {
    const owner = this.callOwners.get(callId)
    return owner ? (this.active.get(owner)?.calls.has(callId) ?? false) : false
  }

  observeEvent(row: EventRow): void {
    const ev = row.event
    if (ev.type === 'tool-call') {
      if (ev.partial) return
      const shell = shellOf(ev.input)
      if (!shell) return
      this.callStarted(row.sessionId, ev.callId, shell.command ?? shell.argv?.join(' ') ?? '')
      return
    }
    if (ev.type === 'tool-result' && this.active.get(row.sessionId)?.calls.has(ev.callId)) void this.settle(row.sessionId, ev.callId, ev.output)
  }

  callStarted(sessionId: string, callId: string, command: string): void {
    let a = this.active.get(sessionId)
    if (!a) {
      a = { calls: new Map(), startedAt: new Map(), last: null, until: 0, baseline: null }
      this.active.set(sessionId, a)
      void this.takeBaseline(sessionId, a)
    }
    a.calls.set(callId, command)
    a.startedAt.set(callId, this.now())
    this.callOwners.set(callId, sessionId)
    if (this.callOwners.size > 512) this.callOwners.delete(this.callOwners.keys().next().value as string)
    this.arm()
  }

  private async takeBaseline(sessionId: string, a: Active): Promise<void> {
    const pid = this.deps.harnessPid(sessionId)
    const scan = await this.deps.scanner.get()
    if (a.baseline) return
    a.baseline = new Set(pid ? this.under(scan, pid).map((l) => l.port) : [])
  }

  /**
   * A shell call ended: its announced ports with a listener are recorded, the
   * tree is scanned once more, and the call's port rows come back (the tool
   * result's tail names their forwards). Idempotent per call.
   */
  async settle(sessionId: string, callId: string, output: string): Promise<ThreadResource[]> {
    const a = this.active.get(sessionId)
    const command = a?.calls.get(callId) ?? (a?.last?.callId === callId ? a.last.command : '')
    const callStart = a?.startedAt.get(callId) ?? null
    if (a?.calls.has(callId)) {
      a.calls.delete(callId)
      a.startedAt.delete(callId)
      a.last = { callId, command }
      a.until = this.now() + GRACE_MS
    }
    const announced = announcedPorts(output)
    // Most calls announce nothing: the poll (every POLL_MS, through the grace) finds what they left listening.
    if (!announced.length) {
      for (const l of this.endListeners) l(sessionId, callId)
      this.arm()
      return this.callPorts(callId)
    }
    const scan = await this.deps.scanner.get(0)
    const ports = byPort(scan.listeners)
    const harness = this.deps.harnessPid(sessionId) ?? -1
    const tree = descendants(scan.parents, [harness])
    for (const ann of announced) {
      const l = ports.get(ann.port)
      if (!l) continue
      // Only a listener the call could have started: under the harness, or begun at or after the call.
      const began = scan.started?.get(l.pid)
      if (!tree.has(l.pid) && (callStart === null || began === undefined || began < callStart - START_SLACK_MS)) continue
      // An announcement from a test run, a typecheck or the gate (a preview
      // server a script started) is the runner's, whatever it printed.
      if (underRunner(this.ancestry(scan, l.pid, harness))) continue
      // The call's own output named the port: its listener is this call's, as sure as the host can be.
      this.record(sessionId, ann.port, l.pid, callId, portLabel(ann.port, { url: ann.url }), null, listenerWords(l.command, command), true)
    }
    if (a) this.fromTree(sessionId, a, scan, callId, command)
    for (const l of this.endListeners) l(sessionId, callId)
    this.arm()
    return this.callPorts(callId)
  }

  private callPorts(callId: string): ThreadResource[] {
    return this.deps.resources.listAll({ kind: 'port', environmentId: this.deps.environmentId }).filter((r) => r.callId === callId)
  }

  /** The live port rows filed under a call so far (the hook polls it for a backgrounded call, portTail.ts). */
  portsOf(callId: string): ThreadResource[] {
    return this.callPorts(callId).filter((r) => r.removedAt === null)
  }

  private under(scan: Scan, root: number): Listener[] {
    const tree = descendants(scan.parents, [root])
    return scan.listeners.filter((l) => tree.has(l.pid))
  }

  /** New listeners under the harness, outside the baseline: the running call's (else the last one's). */
  private fromTree(sessionId: string, a: Active, scan: Scan, callId?: string, command?: string): void {
    if (!a.baseline) return
    const pid = this.deps.harnessPid(sessionId)
    if (!pid) return
    for (const l of byPort(this.under(scan, pid)).values()) {
      if (a.baseline.has(l.port) || !validPort(l.port)) continue
      if (this.deps.resources.live(this.deps.environmentId, 'port', String(l.port))) continue
      // The listener's own command line and every process between it and
      // the harness: a worker of the gate, a typecheck or a test run the
      // call ran (by a script, say) is the runner's, whatever the call said.
      if (underRunner(this.ancestry(scan, l.pid, pid))) continue
      const running = [...a.calls.entries()].at(-1)
      const by = callId ? { callId, command: command ?? '' } : running ? { callId: running[0], command: running[1] } : a.last
      if (!by) continue
      const label = portLabel(l.port, { command: by.command, process: l.command })
      this.record(sessionId, l.port, l.pid, by.callId, label, l.command, listenerWords(l.command, label))
    }
  }

  /** The command lines from `pid` up to (not including) `root`, nearest first. */
  private ancestry(scan: Scan, pid: number, root: number): (string | undefined)[] {
    const out: (string | undefined)[] = []
    for (let p: number | undefined = pid, hops = 0; p !== undefined && p !== root && hops < 32; p = scan.parents.get(p), hops++) {
      out.push(scan.args?.get(p))
    }
    return out
  }

  /** A database, an MCP server or a test run's worker is never filed (src/shared/devServerRules.ts). */
  private record(sessionId: string, port: number, pid: number, callId: string, label: string, name: string | null, what: string, callSure = false): void {
    if (notDevServer(port, name, label)) return
    const made = this.deps.resources.record(sessionId, this.deps.environmentId, {
      created: [{ kind: 'port', identifier: String(port), label, branch: null, pid, callId, what, ...(callSure ? { callSure } : {}) }],
      removed: []
    })
    if (made.length) {
      this.log(`thread=${sessionId} port ${port} pid ${pid}`)
      this.deps.recorded?.(made.map((r) => r.id))
    }
  }

  /** Follow the live rows (a row the host-wide sweep recorded, portSweep.ts). */
  arm(): void {
    if (this.timer) return
    if (!this.active.size && !this.deps.resources.listAll({ kind: 'port', environmentId: this.deps.environmentId }).length) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.ticking ??= this.tick().finally(() => (this.ticking = null))
      void this.ticking.then(() => this.arm())
    }, this.active.size ? POLL_MS : LIVE_MS)
    this.timer.unref?.()
  }

  /** One poll: the active threads' trees, then (every LIVE_MS) the live rows. Exposed for tests. */
  async tick(): Promise<void> {
    const now = this.now()
    for (const [id, a] of this.active) {
      for (const [callId, at] of a.startedAt)
        if (now - at > STALE_CALL_MS) {
          a.calls.delete(callId)
          a.startedAt.delete(callId)
        }
      if (!a.calls.size && a.until <= now) this.active.delete(id)
    }
    const rows = this.deps.resources.listAll({ kind: 'port', environmentId: this.deps.environmentId })
    const live = rows.length > 0 && now - this.lastLive >= LIVE_MS
    if (!this.active.size && !live) return
    const scan = await this.deps.scanner.get()
    for (const [id, a] of this.active) this.fromTree(id, a, scan)
    // A failed scan reads as no listeners at all; never stamp a row from that.
    if (!live || !scan.listeners.length) return
    this.lastLive = now
    const ports = new Map<number, Listener[]>()
    for (const l of scan.listeners) ports.set(l.port, [...(ports.get(l.port) ?? []), l])
    const ids = new Set(rows.map((r) => r.id))
    for (const map of [this.known, this.missing]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id)
    for (const r of rows) {
      const port = Number(r.identifier)
      const on = ports.get(port) ?? []
      if (on.length && (!r.pid || on.some((l) => l.pid === r.pid) || scan.parents.has(r.pid))) {
        this.missing.delete(r.id)
        if (r.pid) await this.remember(r.id, r.pid, scan)
        continue
      }
      // The row's process is gone (or nothing listens): the same server back on the port is followed.
      const next = on.length ? await this.sameServer(r, on, scan) : undefined
      if (next) {
        this.deps.resources.setPid(r.id, next.pid)
        this.missing.delete(r.id)
        await this.remember(r.id, next.pid, scan)
        this.log(`port ${r.identifier}: pid ${r.pid} is gone, following ${next.pid}`)
        continue
      }
      const since = this.missing.get(r.id) ?? now
      this.missing.set(r.id, since)
      if (now - since < END_GRACE_MS) continue
      const note = on.length ? 'its process is gone' : 'stopped listening'
      this.deps.resources.ended(this.deps.environmentId, 'port', r.identifier, note)
      this.missing.delete(r.id)
      this.known.delete(r.id)
      this.log(`port ${r.identifier}: ${note}`)
    }
  }

  /** Note what a row's live process looks like, once per pid. */
  private async remember(id: string, pid: number, scan: Scan): Promise<void> {
    if (this.known.get(id)?.pid === pid) return
    this.known.set(id, { pid, args: scan.args?.get(pid) ?? null, ...(await this.procFacts(pid)) })
  }

  /**
   * The listener on a row's port that is plainly the row's server back
   * after a restart: under the thread's own harness, or the same command
   * line, working directory (not / or home) or cgroup (not this app's own)
   * as the row's old process. Anyone else's is not this server.
   */
  private async sameServer(r: ThreadResource, on: Listener[], scan: Scan): Promise<Listener | undefined> {
    const harness = this.deps.harnessPid(r.sessionId)
    const tree = harness ? descendants(scan.parents, [harness]) : null
    const own = on.find((l) => tree?.has(l.pid))
    if (own) return own
    const old = this.known.get(r.id)
    if (!old) return undefined
    const home = this.deps.home ?? homedir()
    const ownCgroup = await this.ownCgroup
    for (const l of on) {
      if (sameArgs(old.args, scan.args?.get(l.pid))) return l
      const facts = await this.procFacts(l.pid)
      if (old.cwd && facts.cwd === old.cwd && old.cwd !== '/' && old.cwd !== home) return l
      if (old.cgroup && facts.cgroup === old.cgroup && !ownGroup(old.cgroup, ownCgroup)) return l
    }
    return undefined
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.active.clear()
  }
}
