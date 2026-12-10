import { readFileSync, promises as fsp } from 'node:fs'
import os from 'node:os'
import type { AdmissionMemory, AdmissionState } from '@shared/contract-admission'
import { execFileOffBudget } from './spawnBudget'
import { scanWinProcesses } from './procTree'

/**
 * Admission control: how many harness processes may run on this host at
 * once. Hundreds of threads may exist; a bounded number run, the rest wait
 * `queued` in the scheduler (scheduler.ts) and start oldest first as slots
 * free.
 *
 * The cap is the `admission.maxRunning` setting when pinned, else sized
 * from memory: floor((budget − reserve) / perProcess).
 *   budget     the smaller of the process's cgroup memory.high / memory.max
 *              (any level up the cgroup v2 tree; `max` and absent ignored)
 *              and the machine's total memory;
 *   reserve    the larger of 15% of the budget and 8 GiB on Linux (the box
 *              runs nothing but the fleet), of 50% and 16 GiB on macOS (the
 *              desktop, the browser, the IDE);
 *   perProcess what the live harnesses weigh, read every 60 s and kept per
 *              provider: the median of each provider's readings, weighted by
 *              how many of its harnesses run now. On Linux a reading is the
 *              harness's whole process tree (its MCP servers, its shells, what
 *              the agent runs) by proportional share (Pss in
 *              /proc/<pid>/smaps_rollup, else VmRSS in /proc/<pid>/status),
 *              because every `claude` maps the same ~115 MB binary and RSS
 *              counts it once per process; the harness's own `ps -o rss=`
 *              elsewhere. A provider with under five readings counts at its
 *              guess: 240 MB on Linux (PSS; agy and muse 320), 450 MB
 *              elsewhere (RSS).
 * Admission also pauses while available memory is under 10% of the
 * budget: on Linux the smaller of MemAvailable and the cgroup's room under
 * its limit (memory.high, else memory.max, less the working set: memory.current
 * without inactive_file), because a slice the kernel throttles at memory.high
 * still shows the machine's memory free; on macOS the kernel's free percentage
 * (`kern.memorystatus_level`, what `memory_pressure` prints), because
 * os.freemem() there counts only never-used pages and reads a few GiB on
 * a machine with half its memory to spare; os.freemem() elsewhere.
 *
 * Every OS read goes through `AdmissionIo`, so the sizing is tested on a
 * fake cgroup and fake samples.
 */

export const ADMISSION_SETTING = 'admission.maxRunning'
export const DEFAULT_PER_PROCESS_MB = 450
/** Linux reads PSS: the box measured `claude` at 126–206 MB PSS (233–319 MB RSS) on 2026-12-10. */
export const DEFAULT_PER_PROCESS_MB_LINUX = 240
/** The heavier harnesses' Linux guess: agy 217–311 MB PSS, muse 279–318 MB, measured on the box 2026-12-10. */
const LINUX_PROVIDER_MB: Readonly<Record<string, number>> = { antigravity: 320, muse: 320 }

export function defaultPerProcessMB(platform: NodeJS.Platform, provider?: string): number {
  if (platform !== 'linux') return DEFAULT_PER_PROCESS_MB
  return (provider && LINUX_PROVIDER_MB[provider]) || DEFAULT_PER_PROCESS_MB_LINUX
}
export const MIN_SAMPLES = 5
/** Readings kept for the median: enough for a full box, small enough to follow a change. */
const MAX_SAMPLES = 512
export const SAMPLE_EVERY_MS = 60_000
export const FREE_EVERY_MS = 15_000
export const LOW_MEMORY_FRACTION = 0.1
export const TIGHT_MEMORY_FRACTION = 0.25
export const MAX_CAP = 10_000

const MB = 1024 * 1024
const GIB_MB = 1024

export interface AdmissionIo {
  platform: NodeJS.Platform
  /** A file's text, null when it cannot be read. */
  readFile(path: string): string | null
  totalmem(): number
  freemem(): number
  /** Memory in KB per harness pid (on Linux its whole tree's PSS, else its resident size), in the order given;
   *  null for a pid that is gone. */
  rssKb(pids: number[]): Promise<(number | null)[]>
  /** macOS: the kernel's free-memory percentage (kern.memorystatus_level); null when unknown. */
  freePercent?(): Promise<number | null>
}

export interface AdmissionDeps {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  /** The live harness children's pids. */
  pids(): number[]
  /** The live harnesses with their provider, for the per-provider size; without it every one is pooled. */
  harnesses?(): Array<{ pid: number; provider: string }>
  /** Running slots taken and threads queued, as the scheduler counts them. */
  counts(): { running: number; queued: number }
  /** The cap or the memory floor moved: the scheduler looks again. */
  onChange?(): void
  /** After each 15 s memory read: the host's quick facts read along with it (hostFacts.ts), on no timer of their own. */
  onRead?(): void
  io?: AdmissionIo
  log?(line: string): void
}

/** Each cgroup v2 level from the process's own up to the root, with its tightest numeric memory.high / memory.max. */
function cgroupLimits(io: Pick<AdmissionIo, 'readFile'>): Array<{ dir: string; limit: number }> {
  const self = io.readFile('/proc/self/cgroup')
  if (!self) return []
  // v2: the one line `0::/agents.slice/temp-code.service`.
  const line = self.split('\n').find((l) => l.startsWith('0::'))
  if (!line) return []
  const parts = line.slice(3).trim().split('/').filter(Boolean)
  const levels: Array<{ dir: string; limit: number }> = []
  for (let depth = parts.length; depth >= 0; depth--) {
    const dir = ['/sys/fs/cgroup', ...parts.slice(0, depth)].join('/')
    let limit: number | null = null
    for (const file of ['memory.high', 'memory.max']) {
      const raw = io.readFile(`${dir}/${file}`)?.trim()
      if (!raw || raw === 'max') continue
      const n = Number(raw)
      if (Number.isFinite(n) && n > 0) limit = limit === null ? n : Math.min(limit, n)
    }
    if (limit !== null) levels.push({ dir, limit })
  }
  return levels
}

/** The tightest numeric memory.high / memory.max from the process's cgroup up to the root (cgroup v2). */
export function cgroupLimitBytes(io: Pick<AdmissionIo, 'readFile'>): number | null {
  const levels = cgroupLimits(io)
  return levels.length ? Math.min(...levels.map((l) => l.limit)) : null
}

/**
 * The room left under the tightest cgroup limit up the tree: the limit less the working set (memory.current
 * without inactive_file, the page cache the kernel drops first). Null with no limit or no reading. The box's
 * agents.slice on 2026-12-10: 91.3 GB working set under a 96.6 GB memory.high, 5.3 GB of room, while
 * MemAvailable read 29 GB and the kernel was throttling the slice (memory.events high 1.36 billion, 7 OOM kills).
 */
export function cgroupRoomBytes(io: Pick<AdmissionIo, 'readFile'>): number | null {
  let room: number | null = null
  for (const { dir, limit } of cgroupLimits(io)) {
    const current = Number(io.readFile(`${dir}/memory.current`)?.trim())
    if (!Number.isFinite(current) || current <= 0) continue
    const inactive = Number(/^inactive_file (\d+)/m.exec(io.readFile(`${dir}/memory.stat`) ?? '')?.[1] ?? 0)
    const left = Math.max(0, limit - (current - inactive))
    room = room === null ? left : Math.min(room, left)
  }
  return room
}

/** The budget in bytes: the cgroup's limit when tighter than the machine. */
export function budgetBytes(io: Pick<AdmissionIo, 'readFile' | 'totalmem' | 'platform'>): number {
  const total = io.totalmem()
  const cgroup = io.platform === 'linux' ? cgroupLimitBytes(io) : null
  return cgroup !== null ? Math.min(cgroup, total) : total
}

export function reserveMB(budgetMB: number, platform: NodeJS.Platform): number {
  return platform === 'darwin'
    ? Math.max(budgetMB * 0.5, 16 * GIB_MB)
    : Math.max(budgetMB * 0.15, 8 * GIB_MB)
}

/** floor((budget − reserve) / perProcess), never under one. */
export function defaultCap(budgetMB: number, reserve: number, perProcessMB: number): number {
  return Math.max(1, Math.floor((budgetMB - reserve) / Math.max(1, perProcessMB)))
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** Linux MemAvailable in bytes, null when /proc/meminfo has none. */
export function memAvailableBytes(io: Pick<AdmissionIo, 'readFile'>): number | null {
  const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(io.readFile('/proc/meminfo') ?? '')
  return m ? Number(m[1]) * 1024 : null
}

/** Reads for the Linux tree walk: async, so a hundred harness trees never hold the loop (one smaps_rollup read
 *  took about 17 ms on the loaded box). */
export type TreeRead = (path: string) => Promise<string | null> | string | null
export type TreeList = (path: string) => Promise<string[]> | string[]

/** A Linux process's memory in KB: its Pss from smaps_rollup, else VmRSS; null when gone. */
export async function linuxProcessKb(readFile: TreeRead, pid: number): Promise<number | null> {
  const pss = /^Pss:\s+(\d+)\s*kB/m.exec((await readFile(`/proc/${pid}/smaps_rollup`)) ?? '')
  if (pss) return Number(pss[1])
  const rss = /^VmRSS:\s+(\d+)\s*kB/m.exec((await readFile(`/proc/${pid}/status`)) ?? '')
  return rss ? Number(rss[1]) : null
}

/** Processes read per harness tree at most: a runaway fork is a reading, not a walk without end. */
const TREE_MAX = 256

/**
 * A Linux process and everything below it, in KB (linuxProcessKb each); null when the root is gone. Children
 * come from every thread's `children` file: Go and Bun start a child from whichever thread runs the call.
 */
export async function linuxTreeKb(readFile: TreeRead, listDir: TreeList, pid: number): Promise<number | null> {
  const own = await linuxProcessKb(readFile, pid)
  if (own === null) return null
  let kb = own
  const seen = new Set([pid])
  const queue = [pid]
  while (queue.length && seen.size < TREE_MAX) {
    const p = queue.shift()!
    for (const task of await listDir(`/proc/${p}/task`)) {
      for (const raw of ((await readFile(`/proc/${p}/task/${task}/children`)) ?? '').split(/\s+/)) {
        const child = Number(raw)
        if (!child || seen.has(child) || seen.size >= TREE_MAX) continue
        seen.add(child)
        queue.push(child)
        kb += (await linuxProcessKb(readFile, child)) ?? 0
      }
    }
  }
  return kb
}

export function parsePinned(raw: string | null): number | null {
  if (raw === null) return null
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_CAP) : null
}

export class Admission {
  private readonly io: AdmissionIo
  /** Readings in MB by provider ('' when the deps name none), newest last. */
  private readonly samples = new Map<string, number[]>()
  private budget: number
  /** Available memory; null on a Mac before the kernel's first answer (unknown is not low). */
  private freeBytes: number | null
  private timers: ReturnType<typeof setInterval>[] = []
  private lastCap: number | null = null
  private lastLow: boolean | null = null

  constructor(private readonly deps: AdmissionDeps) {
    this.io = deps.io ?? nodeIo()
    this.budget = budgetBytes(this.io)
    this.freeBytes = this.kernelFree() ? null : this.syncFree()
  }

  /** macOS: free memory is the kernel's percentage, read off the main path. */
  private kernelFree(): boolean {
    return this.io.platform === 'darwin' && !!this.io.freePercent
  }

  /** Read each harness's memory every minute and free memory every 15 s; both timers unref'd. */
  start(): void {
    if (this.timers.length) return
    const rss = setInterval(() => void this.sample(), SAMPLE_EVERY_MS)
    const free = setInterval(() => void this.refreshFree(), FREE_EVERY_MS)
    rss.unref?.()
    free.unref?.()
    this.timers = [rss, free]
    void this.refreshFree()
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t)
    this.timers = []
  }

  /** The live harnesses, each with its provider ('' when the deps name none). */
  private live(): Array<{ pid: number; provider: string }> {
    return this.deps.harnesses?.() ?? this.deps.pids().map((pid) => ({ pid, provider: '' }))
  }

  /** One memory reading of every live harness child. */
  async sample(): Promise<void> {
    this.budget = budgetBytes(this.io)
    const live = this.live()
    if (live.length > 0) {
      try {
        const kb = await this.io.rssKb(live.map((h) => h.pid))
        kb.forEach((v, i) => {
          if (v === null || v <= 0) return
          const key = live[i]!.provider
          const list = this.samples.get(key) ?? []
          list.push(v / 1024)
          if (list.length > MAX_SAMPLES) list.splice(0, list.length - MAX_SAMPLES)
          this.samples.set(key, list)
        })
      } catch (error) {
        this.deps.log?.(`[admission] rss read failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    this.changed()
  }

  async refreshFree(): Promise<void> {
    if (this.kernelFree()) {
      // A failed read keeps the last answer: os.freemem() there would read low.
      const pct = await this.io.freePercent!().catch(() => null)
      if (pct !== null) this.freeBytes = (pct / 100) * this.io.totalmem()
    } else {
      this.freeBytes = this.syncFree()
    }
    this.changed()
    this.deps.onRead?.()
  }

  private syncFree(): number {
    if (this.io.platform !== 'linux') return this.io.freemem()
    const available = memAvailableBytes(this.io) ?? this.io.freemem()
    const room = cgroupRoomBytes(this.io)
    return room === null ? available : Math.min(available, room)
  }

  /** One provider's size in MB: the median of its readings once there are five, else its guess. */
  private sizeOf(provider: string): number {
    const list = this.samples.get(provider) ?? []
    return list.length >= MIN_SAMPLES ? median(list) : defaultPerProcessMB(this.io.platform, provider || undefined)
  }

  /** What one more harness weighs: each live provider's size, weighted by how many of it run now; with none
   *  running, the median of every reading (or the guess). */
  private perProcessMB(): number {
    const live = this.live()
    if (live.length) {
      const count = new Map<string, number>()
      for (const h of live) count.set(h.provider, (count.get(h.provider) ?? 0) + 1)
      let sum = 0
      for (const [provider, n] of count) sum += this.sizeOf(provider) * n
      return sum / live.length
    }
    const all = [...this.samples.values()].flat()
    return all.length >= MIN_SAMPLES ? median(all) : defaultPerProcessMB(this.io.platform)
  }

  pinned(): number | null {
    return parsePinned(this.deps.getSetting(ADMISSION_SETTING))
  }

  memory(): AdmissionMemory {
    const budgetMB = Math.round(this.budget / MB)
    return {
      budgetMB,
      reserveMB: Math.round(reserveMB(budgetMB, this.io.platform)),
      perProcessMB: Math.round(this.perProcessMB()),
      freeMB: Math.round((this.freeBytes ?? this.io.freemem()) / MB),
      floorMB: Math.round(budgetMB * LOW_MEMORY_FRACTION)
    }
  }

  defaultCap(): number {
    const m = this.memory()
    return defaultCap(m.budgetMB, m.reserveMB, m.perProcessMB)
  }

  cap(): number {
    return this.pinned() ?? this.defaultCap()
  }

  /** Available memory is under the floor: admit nothing new until it recovers. */
  memoryLow(): boolean {
    if (this.freeBytes === null) return false
    const m = this.memory()
    return m.freeMB < m.floorMB
  }

  /** Available memory is under a quarter of the budget: warm processes shrink to one shape (warm.ts). */
  memoryTight(): boolean {
    if (this.freeBytes === null) return false
    const m = this.memory()
    return m.freeMB < m.budgetMB * TIGHT_MEMORY_FRACTION
  }

  state(): AdmissionState {
    const { running, queued } = this.deps.counts()
    return { cap: this.cap(), pinned: this.pinned(), default: this.defaultCap(), running, queued, memory: this.memory() }
  }

  /** Pin the cap (a number) or go back to the default (null). */
  set(cap: number | null): AdmissionState {
    if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > MAX_CAP)) {
      throw new Error(`admission cap must be a whole number from 1 to ${MAX_CAP}`)
    }
    this.deps.setSetting(ADMISSION_SETTING, cap === null ? null : String(cap))
    this.changed()
    return this.state()
  }

  private changed(): void {
    const cap = this.cap()
    const low = this.memoryLow()
    if (cap === this.lastCap && low === this.lastLow) return
    this.lastCap = cap
    this.lastLow = low
    this.deps.onChange?.()
  }
}

function nodeIo(): AdmissionIo {
  const run = (cmd: string, args: string[]): Promise<string> =>
    // `ps` exits 1 when any pid is gone; what it printed is still good. Through the broker: never a fork of this process.
    execFileOffBudget(cmd, args, { timeout: 10_000 }).then(
      ({ stdout }) => stdout,
      (err: Error & { stdout?: string }) => {
        if (err.stdout) return err.stdout
        throw err
      }
    )
  const readFile = (path: string): string | null => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  }
  return {
    platform: process.platform,
    readFile,
    totalmem: () => os.totalmem(),
    freemem: () => os.freemem(),
    rssKb: async (pids) => {
      if (process.platform === 'win32') {
        // The working set out of CIM's table: one PowerShell per sample (every 60 s).
        const byPid = new Map((await scanWinProcesses()).map((p) => [p.pid, p.rssKb]))
        return pids.map((pid) => byPid.get(pid) ?? null)
      }
      if (process.platform === 'linux') {
        const read = (path: string): Promise<string | null> => fsp.readFile(path, 'utf8').catch(() => null)
        const listDir = (path: string): Promise<string[]> => fsp.readdir(path).catch(() => [])
        const out: (number | null)[] = []
        for (const pid of pids) out.push(await linuxTreeKb(read, listDir, pid))
        return out
      }
      const out = await run('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')]).catch(() => '')
      const byPid = new Map<number, number>()
      for (const line of out.split('\n')) {
        const [pid, rss] = line.trim().split(/\s+/).map(Number)
        if (pid && Number.isFinite(rss)) byPid.set(pid, rss!)
      }
      return pids.map((pid) => byPid.get(pid) ?? null)
    },
    freePercent: async () => {
      const n = Number((await run('sysctl', ['-n', 'kern.memorystatus_level'])).trim())
      return Number.isFinite(n) && n > 0 && n <= 100 ? n : null
    }
  }
}
