/**
 * Measure what running threads really cost on macOS (and Linux, for direct comparison):
 *   1) Per running thread in four states: at rest but alive, waiting on a model,
 *      streaming text, and running a tool.
 *   2) Scaling curve at 1, 10, 20, 40, 60 and 80 threads, with main-process event-loop
 *      lag and a window's frame times beside each point.
 *
 * Uses an isolated Docket instance and a local loopback fake Anthropic provider (zero
 * real model calls, zero cost, repeatable). Uses OS-native tools on macOS (`ps`, `top -l`,
 * `lsof`, `vm_stat`, `sysctl`, `sample`, plus `proc_pid_rusage` via libSystem when available)
 * and `/proc` on Linux. Nothing requires sudo or a password.
 *
 * Usage:
 *   env -u ELECTRON_RUN_AS_NODE bun scripts/bench-mac-running-load.ts \
 *     [--mode states|curve|all] [--state-threads 10] [--curve 1,10,20,40,60,80] \
 *     [--window-sec 12] [--warm 1|0] [--headless] [--profile-at 20] [--out report.json]
 */
import './lib/asOwner'
import { ownerEnv } from './lib/ownerKey'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { cpus, homedir, loadavg, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromiumEncrypt, deriveChromiumKey } from 'aliax-core/vault'
import { openDb, Store } from '../src/main/server/db'
import type { AdmissionState } from '../src/shared/contract-admission'
import type { DoctorProfileResult } from '../src/shared/contract'
import type { SessionMeta } from '../src/shared/events'
import { attach, freePort, proofRpc, type Cdp } from './e2e-work-lib'
import { openClient } from './lib/connectProbe'
import { profileSummary, type CpuProfile } from './profile-summary'

const execFileP = promisify(execFile)
const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
const OFFLINE = 'http://127.0.0.1:9'
const STREAM_DELTAS_PER_SEC = 5
const ACCOUNTS = [
  'macload-0@example.test',
  'macload-1@example.test',
  'macload-2@example.test',
  'macload-3@example.test'
] as const

export type BenchMode = 'states' | 'curve' | 'all'
export type ThreadState = 'rest' | 'waiting' | 'streaming' | 'tool'

export interface BenchOptions {
  mode: BenchMode
  stateThreads: number
  curve: number[]
  windowSec: number
  warm: boolean
  headless: boolean
  profileAt: number | null
  outPath: string | null
  maxSwapDeltaMb: number
  minFreePct: number
}

export function parseBenchFlags(argv: readonly string[]): BenchOptions {
  let mode: BenchMode = 'all'
  let stateThreads = 10
  let curve = [1, 10, 20, 40, 60, 80]
  let windowSec = 12
  let warm = true
  let headless = false
  let profileAt: number | null = 20
  let outPath: string | null = null
  let maxSwapDeltaMb = 4096
  let minFreePct = 15

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    const next = (): string => {
      const v = argv[++i]
      if (!v) throw new Error(`Missing value for ${flag}`)
      return v
    }
    switch (flag) {
      case '--mode': {
        const v = next()
        if (v !== 'states' && v !== 'curve' && v !== 'all') throw new Error(`Invalid --mode ${v}`)
        mode = v
        break
      }
      case '--state-threads': {
        stateThreads = Number(next())
        if (!Number.isInteger(stateThreads) || stateThreads < 1 || stateThreads > 80) throw new Error('Invalid --state-threads')
        break
      }
      case '--curve': {
        curve = next()
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 200)
        if (!curve.length) throw new Error('Invalid --curve')
        break
      }
      case '--window-sec': {
        windowSec = Number(next())
        if (!Number.isFinite(windowSec) || windowSec < 4 || windowSec > 60) throw new Error('Invalid --window-sec')
        break
      }
      case '--warm': {
        const v = next()
        if (v !== '0' && v !== '1') throw new Error('Invalid --warm (use 0 or 1)')
        warm = v === '1'
        break
      }
      case '--headless':
        headless = true
        break
      case '--profile-at': {
        const v = next()
        profileAt = v === 'none' || v === '0' ? null : Number(v)
        if (profileAt !== null && (!Number.isInteger(profileAt) || profileAt < 1)) throw new Error('Invalid --profile-at')
        break
      }
      case '--out':
        outPath = resolve(next())
        break
      case '--max-swap-delta-mb': {
        maxSwapDeltaMb = Number(next())
        if (!Number.isFinite(maxSwapDeltaMb) || maxSwapDeltaMb < 0) throw new Error('Invalid --max-swap-delta-mb')
        break
      }
      case '--min-free-pct': {
        minFreePct = Number(next())
        if (!Number.isFinite(minFreePct) || minFreePct < 0 || minFreePct > 100) throw new Error('Invalid --min-free-pct')
        break
      }
      default:
        throw new Error(`Unknown flag ${flag}`)
    }
  }
  return { mode, stateThreads, curve, windowSec, warm, headless, profileAt, outPath, maxSwapDeltaMb, minFreePct }
}

// ── pure parsers (unit-tested in bench-mac-running-load.test.ts) ────────

export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]!
}

/** Parse macOS / POSIX `ps` TIME (`MM:SS.cc`, `HH:MM:SS`, `D-HH:MM:SS.cc`) to seconds. */
export function parsePsTimeSeconds(raw: string): number {
  const s = raw.trim()
  if (!s) return 0
  let days = 0
  let rest = s
  const dash = s.indexOf('-')
  if (dash > 0) {
    days = Number(s.slice(0, dash)) || 0
    rest = s.slice(dash + 1)
  }
  const parts = rest.split(':')
  if (parts.length === 2) {
    return days * 86400 + (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0)
  }
  if (parts.length === 3) {
    return days * 86400 + (Number(parts[0]) || 0) * 3600 + (Number(parts[1]) || 0) * 60 + (Number(parts[2]) || 0)
  }
  return Number(rest) || 0
}

export interface PsRow {
  pid: number
  ppid: number
  pgid: number
  rssKb: number
  vszKb: number
  cpuSec: number
  command: string
}

/** Parse `ps -axo pid=,ppid=,pgid=,rss=,vsz=,time=,command=` output. */
export function parseMacPs(text: string): PsRow[] {
  const out: PsRow[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!m) continue
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      rssKb: Number(m[4]),
      vszKb: Number(m[5]),
      cpuSec: parsePsTimeSeconds(m[6]!),
      command: m[7]!.trim()
    })
  }
  return out
}

/** Parse a macOS `top` byte token (`123M`, `4567K+`, `1.2G-`, `0B`, `N/A`) into bytes. */
export function parseTopBytes(raw: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([BKMGT])[+-]?$/i.exec(raw.trim())
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n)) return null
  switch (m[2]!.toUpperCase()) {
    case 'B': return n
    case 'K': return n * 1024
    case 'M': return n * 1024 * 1024
    case 'G': return n * 1024 * 1024 * 1024
    case 'T': return n * 1024 * 1024 * 1024 * 1024
    default: return null
  }
}

/** Parse a macOS `top` integer token (`12/1`, `456+`, `789-`, `N/A`) into a number. */
export function parseTopInt(raw: string): number | null {
  const m = /^(\d+)(?:\/\d+)?[+-]?$/.exec(raw.trim())
  if (!m) return null
  return Number(m[1])
}

export interface TopProcRow {
  pid: number
  cpuPct: number
  memBytes: number | null
  rprvtBytes: number | null
  idlew: number | null
  threads: number | null
  ports: number | null
  csw: number | null
  command: string
}

export interface TopSample {
  procs: Map<number, TopProcRow>
  cpuUserPct: number | null
  cpuSysPct: number | null
  cpuIdlePct: number | null
}

/**
 * Parse `top -l 2 -s <sec> -stats pid,cpu,mem,rprvt,idlew,th,ports,csw,command`
 * into its two samples so deltas (idlew, csw) are unambiguous (`s2 - s1`).
 */
export function parseMacTopSamples(text: string): TopSample[] {
  const samples: TopSample[] = []
  let current: TopSample | null = null
  let inTable = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line.startsWith('Processes:')) {
      current = { procs: new Map(), cpuUserPct: null, cpuSysPct: null, cpuIdlePct: null }
      samples.push(current)
      inTable = false
      continue
    }
    if (!current) continue
    if (line.startsWith('CPU usage:')) {
      const m = /([\d.]+)%\s+user,\s+([\d.]+)%\s+sys,\s+([\d.]+)%\s+idle/.exec(line)
      if (m) {
        current.cpuUserPct = Number(m[1])
        current.cpuSysPct = Number(m[2])
        current.cpuIdlePct = Number(m[3])
      }
      continue
    }
    if (line.startsWith('PID ') && line.includes('IDLEW')) {
      inTable = true
      continue
    }
    if (!inTable || !line) continue
    const m = /^(\d+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!m) continue
    const pid = Number(m[1])
    current.procs.set(pid, {
      pid,
      cpuPct: Number(m[2]) || 0,
      memBytes: parseTopBytes(m[3]!),
      rprvtBytes: parseTopBytes(m[4]!),
      idlew: parseTopInt(m[5]!),
      threads: parseTopInt(m[6]!),
      ports: parseTopInt(m[7]!),
      csw: parseTopInt(m[8]!),
      command: m[9]!.trim()
    })
  }
  return samples
}

/** Parse `lsof -nP -Fd -p ...` output into open numeric FD counts per PID. */
export function parseLsofFdCounts(text: string): Map<number, number> {
  const counts = new Map<number, number>()
  let pid: number | null = null
  for (const line of text.split('\n')) {
    if (!line) continue
    if (line[0] === 'p') {
      const n = Number(line.slice(1))
      pid = Number.isInteger(n) && n > 0 ? n : null
      if (pid !== null && !counts.has(pid)) counts.set(pid, 0)
    } else if (line[0] === 'f' && pid !== null) {
      // Only numeric descriptors (0, 1, 2, 3, ...), matching Linux /proc/<pid>/fd.
      if (/^\d+$/.test(line.slice(1))) counts.set(pid, (counts.get(pid) ?? 0) + 1)
    }
  }
  return counts
}

export interface VmStatSnapshot {
  pageSize: number
  freeMB: number
  activeMB: number
  inactiveMB: number
  speculativeMB: number
  wiredMB: number
  compressedMB: number
  pageins: number
  pageouts: number
  swapins: number
  swapouts: number
}

export function parseVmStat(text: string): VmStatSnapshot {
  const pageSize = Number(/page size of (\d+) bytes/i.exec(text)?.[1] ?? 4096)
  const val = (label: string): number => {
    const m = new RegExp(`^${label}:\\s+(\\d+)\\.?`, 'mi').exec(text)
    return m ? Number(m[1]) : 0
  }
  const toMB = (pages: number): number => Math.round((pages * pageSize) / (1024 * 1024))
  return {
    pageSize,
    freeMB: toMB(val('Pages free')),
    activeMB: toMB(val('Pages active')),
    inactiveMB: toMB(val('Pages inactive')),
    speculativeMB: toMB(val('Pages speculative')),
    wiredMB: toMB(val('Pages wired down')),
    compressedMB: toMB(val('Pages occupied by compressor')),
    pageins: val('Pageins'),
    pageouts: val('Pageouts'),
    swapins: val('Swapins'),
    swapouts: val('Swapouts')
  }
}

export function parseSwapUsage(text: string): { totalMB: number; usedMB: number; freeMB: number } {
  const read = (key: string): number => {
    const m = new RegExp(`${key}\\s*=\\s*([\\d.]+)([KMG])`, 'i').exec(text)
    if (!m) return 0
    const n = Number(m[1])
    const u = m[2]!.toUpperCase()
    return u === 'G' ? n * 1024 : u === 'K' ? n / 1024 : n
  }
  return { totalMB: Math.round(read('total')), usedMB: Math.round(read('used')), freeMB: Math.round(read('free')) }
}

/** Parse Linux `/proc/<pid>/smaps_rollup` for PSS & RSS in KiB. */
export function parseSmapsRollup(text: string): { pssKb: number | null; rssKb: number | null } {
  const pss = /^Pss:\s+(\d+)\s*kB/m.exec(text)
  const rss = /^Rss:\s+(\d+)\s*kB/m.exec(text)
  return { pssKb: pss ? Number(pss[1]) : null, rssKb: rss ? Number(rss[1]) : null }
}

/** Parse Linux `/proc/<pid>/stat` for ppid, pgid, utime+stime (ticks), threads. */
export function parseLinuxStat(text: string): { pid: number; comm: string; ppid: number; pgid: number; cpuTicks: number; threads: number } | null {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open < 0 || close < 0) return null
  const pid = Number(text.slice(0, open).trim())
  const comm = text.slice(open + 1, close)
  const fields = text.slice(close + 2).trim().split(/\s+/)
  // fields[0]=state, [1]=ppid, [2]=pgrp, [11]=utime, [12]=stime, [17]=num_threads
  if (fields.length < 18) return null
  return {
    pid,
    comm,
    ppid: Number(fields[1]),
    pgid: Number(fields[2]),
    cpuTicks: (Number(fields[11]) || 0) + (Number(fields[12]) || 0),
    threads: Number(fields[17]) || 1
  }
}

/** Extract top lines from macOS `sample` output's "Sort by top of stack" section. */
export function parseSampleTopOfStack(text: string, limit = 12): string[] {
  const idx = text.indexOf('Sort by top of stack')
  if (idx < 0) return []
  const out: string[] = []
  for (const raw of text.slice(idx).split('\n').slice(1)) {
    const line = raw.trim()
    if (line.startsWith('Binary Images:')) break
    if (!line) continue
    out.push(line)
    if (out.length >= limit) break
  }
  return out
}

export function checkSafetyGuard(
  state: { freePct: number | null; swapUsedMB: number; baselineSwapMB: number },
  limits: { minFreePct: number; maxSwapDeltaMb: number }
): string | null {
  if (state.freePct !== null && state.freePct < limits.minFreePct) {
    return `memory free ${state.freePct}% fell under safety floor ${limits.minFreePct}%`
  }
  const swapDelta = state.swapUsedMB - state.baselineSwapMB
  if (swapDelta > limits.maxSwapDeltaMb) {
    return `swap grew by ${swapDelta} MB (limit ${limits.maxSwapDeltaMb} MB)`
  }
  return null
}

// ── macOS proc_pid_rusage via bun:ffi (optional, best-effort, zero sudo) ─

interface DarwinRusage {
  physFootprintBytes: number
  residentBytes: number
  idleWakeups: number
  interruptWakeups: number
  diskReadBytes: number
  diskWriteBytes: number
}

let darwinRusageFn: ((pid: number) => DarwinRusage | null) | undefined

async function getDarwinRusage(pid: number): Promise<DarwinRusage | null> {
  if (process.platform !== 'darwin') return null
  if (darwinRusageFn === undefined) {
    try {
      const { dlopen, FFIType, ptr } = await import('bun:ffi')
      const lib = dlopen('/usr/lib/libSystem.B.dylib', {
        proc_pid_rusage: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 }
      })
      const buf = new Uint8Array(512)
      const view = new DataView(buf.buffer)
      const p = ptr(buf)
      darwinRusageFn = (targetPid: number): DarwinRusage | null => {
        buf.fill(0)
        // RUSAGE_INFO_V4 = 4 (macOS <sys/resource.h> stable ABI)
        const rc = lib.symbols.proc_pid_rusage(targetPid, 4, p)
        if (rc !== 0) return null
        return {
          idleWakeups: Number(view.getBigUint64(32, true)),
          interruptWakeups: Number(view.getBigUint64(40, true)),
          residentBytes: Number(view.getBigUint64(64, true)),
          physFootprintBytes: Number(view.getBigUint64(72, true)),
          diskReadBytes: Number(view.getBigUint64(144, true)),
          diskWriteBytes: Number(view.getBigUint64(152, true))
        }
      }
    } catch {
      darwinRusageFn = () => null
    }
  }
  return darwinRusageFn(pid)
}

// ── process-tree metrics collector ──────────────────────────────────────

type ProcRole = 'app' | 'harness' | 'tool'

export interface ProcSnapshot {
  pid: number
  ppid: number
  role: ProcRole
  command: string
  cpuSec: number
  rssMB: number
  footprintMB: number // macOS physical footprint (top MEM / rusage) or Linux PSS
  threads: number
  fds: number
  wakeupsCum: number // macOS idlew (or rusage idle+intr) / Linux ctxt switches
  diskWriteBytes: number
}

export interface GroupTotals {
  procs: number
  threads: number
  cpuSecPerMin: number
  rssMB: number
  footprintMB: number
  fds: number
  wakeupsPerSec: number
  diskWriteKBPerMin: number
}

export interface WindowMetrics {
  label: string
  threads: number
  state: ThreadState | 'baseline'
  elapsedSec: number
  app: GroupTotals
  harness: GroupTotals
  tool: GroupTotals
  total: GroupTotals
  perThread: {
    cpuSecPerMin: number
    appCpuSecPerMin: number
    harnessCpuSecPerMin: number
    harnessFootprintMB: number
    harnessRssMB: number
    appFootprintShareMB: number
    appRssShareMB: number
    wakeupsPerSec: number
    fds: number
    diskWriteKBPerMin: number
    childProcs: number
    osThreads: number
  }
  loopLag: {
    p50Ms: number | null
    p95Ms: number | null
    maxMs: number | null
    meanMs: number | null
    stallsOver50Ms: number
    stallsOver100Ms: number
  }
  windowFrames: {
    samples: number
    fps: number | null
    p50Ms: number | null
    p95Ms: number | null
    maxMs: number | null
    over20Ms: number
    over50Ms: number
    longTasks: number
    longTaskMaxMs: number | null
  } | null
  system: {
    load1: number
    freePct: number | null
    swapUsedMB: number
    userDataWriteKBPerMin: number
    topCpuUserPct: number | null
    topCpuSysPct: number | null
    vmStat?: VmStatSnapshot
  }
  stallsLogLines: number
  profileTop?: string[]
  sampleMainTop?: string[]
  sampleHarnessTop?: string[]
}

function isHarnessCommand(cmd: string): boolean {
  // Match claude / codex / agy / muse CLI harness processes spawned by Docket
  return /(?:^|\/|\s)(?:claude|codex|agy|muse)(?:\s|$)/.test(cmd) && !cmd.includes('mac-running-load') && !cmd.includes('Electron')
}

function classifyTree(
  rows: readonly { pid: number; ppid: number; command: string }[],
  appPid: number,
  knownHarnessPids: ReadonlySet<number>
): Map<number, ProcRole> {
  const byPid = new Map(rows.map((r) => [r.pid, r]))
  const harnessRoots = new Set<number>(knownHarnessPids)
  for (const r of rows) {
    if (r.pid !== appPid && isHarnessCommand(r.command)) harnessRoots.add(r.pid)
  }
  const roles = new Map<number, ProcRole>()
  for (const r of rows) {
    if (harnessRoots.has(r.pid)) {
      roles.set(r.pid, 'harness')
      continue
    }
    let cur = byPid.get(r.ppid)
    let seen = 0
    let underHarness = false
    while (cur && seen++ < 32) {
      if (harnessRoots.has(cur.pid)) {
        underHarness = true
        break
      }
      if (cur.pid === appPid) break
      cur = byPid.get(cur.ppid)
    }
    roles.set(r.pid, underHarness ? 'tool' : 'app')
  }
  return roles
}

function descendantsOf(rows: readonly { pid: number; ppid: number }[], rootPid: number): Set<number> {
  const children = new Map<number, number[]>()
  for (const r of rows) {
    const list = children.get(r.ppid) ?? []
    list.push(r.pid)
    children.set(r.ppid, list)
  }
  const seen = new Set<number>([rootPid])
  const queue = [rootPid]
  while (queue.length) {
    const p = queue.shift()!
    for (const c of children.get(p) ?? []) {
      if (!seen.has(c)) {
        seen.add(c)
        queue.push(c)
      }
    }
  }
  return seen
}

async function markedPidsFor(marker: string): Promise<number[]> {
  if (process.platform === 'linux') {
    const out: number[] = []
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue
      const pid = Number(entry)
      if (pid === process.pid) continue
      try {
        if (readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').includes(marker)) out.push(pid)
      } catch {
        // gone or unreadable
      }
    }
    return out
  }
  try {
    const { stdout } = await execFileP('ps', ['-axEww', '-o', 'pid=,command='], { maxBuffer: 64 * 1024 * 1024, timeout: 10_000 })
    const out: number[] = []
    for (const line of stdout.split('\n')) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line)
      const pid = m ? Number(m[1]) : 0
      if (pid > 1 && pid !== process.pid && ` ${m![2]!} `.includes(` ${marker} `)) out.push(pid)
    }
    return out
  } catch {
    return []
  }
}

function dirTotalBytes(dir: string): number {
  let total = 0
  const walk = (p: string): void => {
    let entries
    try {
      entries = readdirSync(p, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = join(p, e.name)
      try {
        if (e.isDirectory()) walk(full)
        else if (e.isFile()) total += statSync(full).size
      } catch {
        // vanished mid-walk
      }
    }
  }
  walk(dir)
  return total
}

async function readLinuxSnapshot(appPid: number, marker: string, knownHarnessPids: ReadonlySet<number>): Promise<Map<number, ProcSnapshot>> {
  const clkTck = 100 // Linux standard USER_HZ
  const allStats: { pid: number; ppid: number; command: string; cpuTicks: number; threads: number }[] = []
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    const pid = Number(entry)
    try {
      const st = parseLinuxStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))
      if (!st) continue
      const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0+/g, ' ').trim() || st.comm
      allStats.push({ pid, ppid: st.ppid, command: cmd, cpuTicks: st.cpuTicks, threads: st.threads })
    } catch {
      // gone
    }
  }
  const tree = descendantsOf(allStats, appPid)
  for (const p of await markedPidsFor(marker)) {
    const row = allStats.find((r) => r.pid === p)
    // Skip xvfb/dbus wrappers outside Electron main
    if (row && /\b(?:xvfb-run|Xvfb|dbus-run-session|dbus-daemon)\b/.test(row.command)) continue
    tree.add(p)
  }
  const ours = allStats.filter((r) => tree.has(r.pid))
  const roles = classifyTree(ours, appPid, knownHarnessPids)
  const out = new Map<number, ProcSnapshot>()
  for (const r of ours) {
    let pssKb = 0
    let rssKb = 0
    try {
      const smaps = parseSmapsRollup(readFileSync(`/proc/${r.pid}/smaps_rollup`, 'utf8'))
      pssKb = smaps.pssKb ?? 0
      rssKb = smaps.rssKb ?? 0
    } catch {
      // fallback to status
    }
    let wakeups = 0
    try {
      const status = readFileSync(`/proc/${r.pid}/status`, 'utf8')
      if (!rssKb) rssKb = Number(/^VmRSS:\s+(\d+)\s*kB/m.exec(status)?.[1] ?? 0)
      const vol = Number(/^voluntary_ctxt_switches:\s+(\d+)/m.exec(status)?.[1] ?? 0)
      const nonvol = Number(/^nonvoluntary_ctxt_switches:\s+(\d+)/m.exec(status)?.[1] ?? 0)
      wakeups = vol + nonvol
    } catch {
      // gone
    }
    if (!pssKb) pssKb = rssKb
    let fds = 0
    try {
      fds = readdirSync(`/proc/${r.pid}/fd`).length
    } catch {
      // gone
    }
    let diskWriteBytes = 0
    try {
      const io = readFileSync(`/proc/${r.pid}/io`, 'utf8')
      // Use real storage write_bytes only (matching procScan.ts); wchar includes pipe/socket writes.
      diskWriteBytes = Number(/^write_bytes:\s+(\d+)/m.exec(io)?.[1] ?? 0)
    } catch {
      // unreadable
    }
    out.set(r.pid, {
      pid: r.pid,
      ppid: r.ppid,
      role: roles.get(r.pid) ?? 'app',
      command: r.command,
      cpuSec: r.cpuTicks / clkTck,
      rssMB: rssKb / 1024,
      footprintMB: pssKb / 1024,
      threads: r.threads,
      fds,
      wakeupsCum: wakeups,
      diskWriteBytes
    })
  }
  return out
}

async function readDarwinPsSnapshot(
  appPid: number,
  marker: string,
  knownHarnessPids: ReadonlySet<number>,
  includeFds: boolean
): Promise<Map<number, ProcSnapshot>> {
  const { stdout } = await execFileP('ps', ['-axo', 'pid=,ppid=,pgid=,rss=,vsz=,time=,command='], {
    maxBuffer: 32 * 1024 * 1024,
    timeout: 10_000
  })
  const all = parseMacPs(stdout)
  const tree = descendantsOf(all, appPid)
  for (const p of await markedPidsFor(marker)) tree.add(p)
  const ours = all.filter((r) => tree.has(r.pid))
  const roles = classifyTree(ours, appPid, knownHarnessPids)

  const fdCounts = new Map<number, number>()
  if (includeFds && ours.length > 0) {
    const pids = ours.map((r) => r.pid)
    for (let i = 0; i < pids.length; i += 40) {
      const chunk = pids.slice(i, i + 40)
      try {
        const res = await execFileP('lsof', ['-nP', '-Fd', '-p', chunk.join(',')], {
          maxBuffer: 16 * 1024 * 1024,
          timeout: 10_000
        }).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? '' }))
        for (const [pid, count] of parseLsofFdCounts(res.stdout)) fdCounts.set(pid, count)
      } catch {
        // ignore transient lsof exit
      }
    }
  }

  const out = new Map<number, ProcSnapshot>()
  for (const r of ours) {
    const ru = await getDarwinRusage(r.pid)
    const rssMB = r.rssKb / 1024
    out.set(r.pid, {
      pid: r.pid,
      ppid: r.ppid,
      role: roles.get(r.pid) ?? 'app',
      command: r.command,
      cpuSec: r.cpuSec,
      rssMB,
      footprintMB: ru ? ru.physFootprintBytes / (1024 * 1024) : rssMB,
      threads: 1,
      fds: fdCounts.get(r.pid) ?? 0,
      wakeupsCum: ru ? ru.idleWakeups + ru.interruptWakeups : 0,
      diskWriteBytes: ru ? ru.diskWriteBytes : 0
    })
  }
  return out
}

async function attachDarwinFdCounts(snap: Map<number, ProcSnapshot>): Promise<void> {
  const pids = [...snap.keys()]
  for (let i = 0; i < pids.length; i += 40) {
    const chunk = pids.slice(i, i + 40)
    try {
      const res = await execFileP('lsof', ['-nP', '-Fd', '-p', chunk.join(',')], {
        maxBuffer: 16 * 1024 * 1024,
        timeout: 10_000
      }).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? '' }))
      for (const [pid, count] of parseLsofFdCounts(res.stdout)) {
        const entry = snap.get(pid)
        if (entry) entry.fds = count
      }
    } catch {
      // ignore transient lsof exit
    }
  }
}

async function readSystemHealth(): Promise<{ freePct: number | null; swapUsedMB: number; vmStat?: VmStatSnapshot }> {
  if (process.platform === 'darwin') {
    const [pctRaw, swapRaw, vmRaw] = await Promise.all([
      execFileP('sysctl', ['-n', 'kern.memorystatus_level'], { timeout: 5000 }).then((r) => r.stdout.trim(), () => ''),
      execFileP('sysctl', ['-n', 'vm.swapusage'], { timeout: 5000 }).then((r) => r.stdout.trim(), () => ''),
      execFileP('vm_stat', [], { timeout: 5000 }).then((r) => r.stdout, () => '')
    ])
    const pct = Number(pctRaw)
    return {
      freePct: Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : null,
      swapUsedMB: parseSwapUsage(swapRaw).usedMB,
      vmStat: vmRaw ? parseVmStat(vmRaw) : undefined
    }
  }
  // Linux
  try {
    const mem = readFileSync('/proc/meminfo', 'utf8')
    const totalKb = Number(/^MemTotal:\s+(\d+)/m.exec(mem)?.[1] ?? 0)
    const availKb = Number(/^MemAvailable:\s+(\d+)/m.exec(mem)?.[1] ?? 0)
    const swapTotalKb = Number(/^SwapTotal:\s+(\d+)/m.exec(mem)?.[1] ?? 0)
    const swapFreeKb = Number(/^SwapFree:\s+(\d+)/m.exec(mem)?.[1] ?? 0)
    return {
      freePct: totalKb > 0 ? Math.round((availKb / totalKb) * 100) : null,
      swapUsedMB: Math.round((swapTotalKb - swapFreeKb) / 1024)
    }
  } catch {
    return { freePct: null, swapUsedMB: 0 }
  }
}

export function aggregateGroup(
  start: Map<number, ProcSnapshot>,
  end: Map<number, ProcSnapshot>,
  elapsedSec: number,
  filter: (role: ProcRole) => boolean,
  darwinTop?: { s1: TopSample; s2: TopSample; intervalSec: number }
): GroupTotals {
  let procs = 0
  let threads = 0
  let cpuDelta = 0
  let rssMB = 0
  let footprintMB = 0
  let fds = 0
  let wakeupsPerSec = 0
  let diskWriteBytes = 0

  for (const [pid, e] of end) {
    if (!filter(e.role)) continue
    procs++
    const s = start.get(pid)
    const t1 = darwinTop?.s1.procs.get(pid)
    const t2 = darwinTop?.s2.procs.get(pid)
    threads += t2?.threads ?? e.threads
    rssMB += e.rssMB
    const topFootprintMB = t2?.memBytes != null ? t2.memBytes / (1024 * 1024) : null
    footprintMB += topFootprintMB ?? e.footprintMB
    fds += e.fds
    if (s) {
      cpuDelta += Math.max(0, e.cpuSec - s.cpuSec)
      diskWriteBytes += Math.max(0, e.diskWriteBytes - s.diskWriteBytes)
    } else {
      cpuDelta += e.cpuSec
      diskWriteBytes += e.diskWriteBytes
    }
    if (s && elapsedSec > 0 && (e.wakeupsCum > 0 || s.wakeupsCum > 0)) {
      wakeupsPerSec += Math.max(0, e.wakeupsCum - s.wakeupsCum) / elapsedSec
    } else if (t1?.idlew != null && t2?.idlew != null && darwinTop && darwinTop.intervalSec > 0) {
      wakeupsPerSec += Math.max(0, t2.idlew - t1.idlew) / darwinTop.intervalSec
    }
  }

  return {
    procs,
    threads,
    cpuSecPerMin: elapsedSec > 0 ? (cpuDelta / elapsedSec) * 60 : 0,
    rssMB,
    footprintMB,
    fds,
    wakeupsPerSec,
    diskWriteKBPerMin: elapsedSec > 0 ? (diskWriteBytes / 1024 / elapsedSec) * 60 : 0
  }
}

export function computePerThread(
  n: number,
  measured: { app: GroupTotals; harness: GroupTotals; tool: GroupTotals; total: GroupTotals },
  baselineApp: GroupTotals | null
): WindowMetrics['perThread'] {
  const denom = Math.max(1, n)
  const appCpuDelta = baselineApp ? Math.max(0, measured.app.cpuSecPerMin - baselineApp.cpuSecPerMin) : measured.app.cpuSecPerMin
  const appFootDelta = baselineApp ? Math.max(0, measured.app.footprintMB - baselineApp.footprintMB) : measured.app.footprintMB
  const appRssDelta = baselineApp ? Math.max(0, measured.app.rssMB - baselineApp.rssMB) : measured.app.rssMB
  const appWakeDelta = baselineApp ? Math.max(0, measured.app.wakeupsPerSec - baselineApp.wakeupsPerSec) : measured.app.wakeupsPerSec
  const appFdsDelta = baselineApp ? Math.max(0, measured.app.fds - baselineApp.fds) : measured.app.fds
  const appDiskDelta = baselineApp ? Math.max(0, measured.app.diskWriteKBPerMin - baselineApp.diskWriteKBPerMin) : measured.app.diskWriteKBPerMin

  const harnessAndToolCpu = measured.harness.cpuSecPerMin + measured.tool.cpuSecPerMin
  const harnessAndToolWake = measured.harness.wakeupsPerSec + measured.tool.wakeupsPerSec
  const harnessAndToolFds = measured.harness.fds + measured.tool.fds
  const harnessAndToolDisk = measured.harness.diskWriteKBPerMin + measured.tool.diskWriteKBPerMin

  return {
    cpuSecPerMin: (appCpuDelta + harnessAndToolCpu) / denom,
    appCpuSecPerMin: appCpuDelta / denom,
    harnessCpuSecPerMin: harnessAndToolCpu / denom,
    harnessFootprintMB: (measured.harness.footprintMB + measured.tool.footprintMB) / denom,
    harnessRssMB: (measured.harness.rssMB + measured.tool.rssMB) / denom,
    appFootprintShareMB: appFootDelta / denom,
    appRssShareMB: appRssDelta / denom,
    wakeupsPerSec: (appWakeDelta + harnessAndToolWake) / denom,
    fds: (appFdsDelta + harnessAndToolFds) / denom,
    diskWriteKBPerMin: (appDiskDelta + harnessAndToolDisk) / denom,
    childProcs: (measured.harness.procs + measured.tool.procs) / denom,
    osThreads: (measured.harness.threads + measured.tool.threads) / denom
  }
}

// ── fake multi-state Anthropic loopback provider ────────────────────────

const sse = (event: object): string => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`

function shortAnswerSse(model: string, text: string, id: string): string {
  return [
    { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } },
    { type: 'message_stop' }
  ]
    .map(sse)
    .join('')
}

function toolUseSse(model: string, callId: string, command: string, id: string): string {
  return [
    { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: callId, name: 'Bash', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command }) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 8 } },
    { type: 'message_stop' }
  ]
    .map(sse)
    .join('')
}

function streamingSse(model: string, id: string, stopSignal: AbortSignal): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  let timer: ReturnType<typeof setInterval> | undefined
  let done = false
  return new ReadableStream({
    start(controller) {
      const push = (ev: object): void => {
        if (!done) controller.enqueue(enc.encode(sse(ev)))
      }
      const finish = (): void => {
        if (done) return
        done = true
        if (timer) clearInterval(timer)
        stopSignal.removeEventListener('abort', finish)
        try {
          controller.enqueue(
            enc.encode(
              sse({ type: 'content_block_stop', index: 0 }) +
                sse({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }) +
                sse({ type: 'message_stop' })
            )
          )
          controller.close()
        } catch {
          // stream already cancelled
        }
      }
      push({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
      push({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
      if (stopSignal.aborted) return finish()
      stopSignal.addEventListener('abort', finish, { once: true })
      let seq = 0
      timer = setInterval(() => {
        push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `tok${++seq} ` } })
      }, 1000 / STREAM_DELTAS_PER_SEC)
    },
    cancel() {
      done = true
      if (timer) clearInterval(timer)
    }
  })
}

interface ProviderController {
  origin: string
  activeWaiting: number
  activeStreaming: number
  activeToolSent: number
  resetRound(toolHoldSec?: number): void
  releaseRound(): void
  stop(): void
}

/** Extract the newest MACLOAD-* state marker from a request's message history. */
export function latestStateMarker(messages: unknown): 'REST' | 'WAIT' | 'STREAM' | 'TOOL' | null {
  const raw = JSON.stringify(messages ?? [])
  let last: 'REST' | 'WAIT' | 'STREAM' | 'TOOL' | null = null
  for (const m of raw.matchAll(/MACLOAD-(REST|WAIT|STREAM|TOOL)/g)) {
    last = m[1] as 'REST' | 'WAIT' | 'STREAM' | 'TOOL'
  }
  return last
}

function startMacLoadProvider(): ProviderController {
  let msgSeq = 0
  let roundAbort = new AbortController()
  let waitGate = Promise.withResolvers<void>()
  let toolHoldSec = 20

  const ctrl: ProviderController = {
    origin: '',
    activeWaiting: 0,
    activeStreaming: 0,
    activeToolSent: 0,
    resetRound(nextToolHoldSec = 20) {
      roundAbort.abort()
      waitGate.resolve()
      roundAbort = new AbortController()
      waitGate = Promise.withResolvers<void>()
      toolHoldSec = nextToolHoldSec
      ctrl.activeWaiting = 0
      ctrl.activeStreaming = 0
      ctrl.activeToolSent = 0
    },
    releaseRound() {
      roundAbort.abort()
      waitGate.resolve()
    },
    stop() {
      roundAbort.abort()
      waitGate.resolve()
      server.stop(true)
    }
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/api/oauth/profile') {
        return Response.json({
          account: { uuid: 'macload-practice', email: ACCOUNTS[0] },
          organization: { uuid: 'macload', name: 'MacLoad' }
        })
      }
      if (pathname === '/api/oauth/usage') return Response.json({ limits: [] })
      if (pathname === '/v1/messages/count_tokens') return Response.json({ input_tokens: 10 })
      if (pathname !== '/v1/messages' || request.method !== 'POST') {
        return Response.json({ error: 'No such dummy endpoint' }, { status: 404 })
      }
      const body = (await request.json()) as {
        model?: string
        messages?: Array<{ role?: string; content?: unknown }>
        tools?: Array<{ name?: string }>
      }
      const model = body.model ?? 'claude-sonnet-5-5'
      const id = `msg_ml_${++msgSeq}`
      const headers = { 'content-type': 'text/event-stream' }
      const marker = latestStateMarker(body.messages)
      const hasTools = (body.tools?.length ?? 0) > 0

      // Non-turn side requests (titles, classifiers, etc.): finish immediately.
      if (!hasTools) {
        return new Response(shortAnswerSse(model, 'ok', id), { headers })
      }

      if (marker === 'WAIT') {
        const myGate = waitGate.promise
        ctrl.activeWaiting++
        await Promise.race([
          myGate,
          new Promise<void>((r) => {
            if (request.signal.aborted) r()
            else request.signal.addEventListener('abort', () => r(), { once: true })
          })
        ])
        ctrl.activeWaiting = Math.max(0, ctrl.activeWaiting - 1)
        return new Response(shortAnswerSse(model, 'waited', id), { headers })
      }

      if (marker === 'STREAM') {
        const mySignal = roundAbort.signal
        ctrl.activeStreaming++
        let ended = false
        const finishStream = (): void => {
          if (ended) return
          ended = true
          ctrl.activeStreaming = Math.max(0, ctrl.activeStreaming - 1)
        }
        const stream = streamingSse(model, id, mySignal)
        let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
        const tracked = new ReadableStream<Uint8Array>({
          async start(c) {
            reader = stream.getReader()
            try {
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                c.enqueue(value)
              }
              c.close()
            } catch {
              try { c.close() } catch {}
            } finally {
              finishStream()
            }
          },
          async cancel() {
            finishStream()
            await reader?.cancel().catch(() => {})
          }
        })
        return new Response(tracked, { headers })
      }

      if (marker === 'TOOL') {
        // Check if the latest user message already carries a tool_result.
        const lastMsg = body.messages?.at(-1)
        const hasToolResult = Array.isArray(lastMsg?.content) && lastMsg.content.some((b: { type?: string }) => b?.type === 'tool_result')
        if (!hasToolResult) {
          ctrl.activeToolSent++
          const callId = `toolu_ml_${msgSeq}`
          // Touch one tiny probe file (exercises livediff + checkpoints) then sleep calmly (zero fake CPU burn).
          const cmd = `printf 'start\\n'; printf 'ok\\n' > .macload-probe-$$; sleep ${toolHoldSec}; rm -f .macload-probe-$$; printf 'done\\n'`
          return new Response(toolUseSse(model, callId, cmd, id), { headers })
        }
        return new Response(shortAnswerSse(model, 'tool finished', id), { headers })
      }

      // MACLOAD-REST or anything else: finish immediately so the harness rests alive.
      return new Response(shortAnswerSse(model, 'ready', id), { headers })
    }
  })

  ctrl.origin = server.url.origin
  return ctrl
}

function seedFourAccounts(aliaxDir: string): void {
  const secrets = join(aliaxDir, 'secrets')
  mkdirSync(secrets, { recursive: true, mode: 0o700 })
  const password = randomBytes(32).toString('hex')
  const profiles = ACCOUNTS.map((name, i) => ({
    name,
    email: name,
    accountId: `macload-acct-${i}`,
    createdAt: Date.now()
  }))
  writeFileSync(join(aliaxDir, 'vault.key'), password + '\n', { mode: 0o600 })
  writeFileSync(join(aliaxDir, 'profiles.json'), JSON.stringify({ 'claude-code': profiles }))
  const key = deriveChromiumKey(password)
  for (const [i, { name, accountId }] of profiles.entries()) {
    const keychain = JSON.stringify({
      claudeAiOauth: { accessToken: `MACLOAD-LOOPBACK-${i}`, expiresAt: Date.now() + 86_400_000, scopes: ['user:inference', 'user:profile'] }
    })
    const blob = JSON.stringify({ keychain, oauthAccount: { accountUuid: accountId, emailAddress: name } })
    writeFileSync(join(secrets, 'claude-code__' + encodeURIComponent(name) + '.bin'), chromiumEncrypt(key, blob), { mode: 0o600 })
  }
}

function electronBinary(): string {
  const pathFile = join(REPO, 'node_modules', 'electron', 'path.txt')
  if (!existsSync(pathFile)) throw new Error('node_modules/electron/path.txt missing — run bun install')
  const rel = readFileSync(pathFile, 'utf8').trim()
  const bin = join(REPO, 'node_modules', 'electron', 'dist', rel)
  if (!existsSync(bin)) throw new Error(`Electron binary not found at ${bin}`)
  return bin
}

// ── isolated bench rig ──────────────────────────────────────────────────

class MacLoadRig {
  readonly root = mkdtempSync('/tmp/docket-macload-')
  readonly data = join(this.root, 'userData')
  readonly aliaxDir = join(this.root, 'aliax')
  readonly home = join(this.root, 'home')
  readonly tmp = join(this.root, 'tmp')
  readonly repo = join(this.root, 'repo')
  readonly logPath = join(this.root, 'app.log')
  readonly marker = `TEMP_CODE_USER_DATA=${this.data}`
  readonly workspaces = ACCOUNTS.map((_, i) => ({ id: `ml-ws-${i}`, path: join(this.root, `ws-${i}`), account: ACCOUNTS[i]! }))
  readonly projectId = 'ml-proj-0'
  readonly provider = startMacLoadProvider()

  inspectPort = 0
  debugPort = 0
  remotePort = 0
  workPort = 0
  serverPort = 0
  appPid = 0
  child: ChildProcess | null = null
  inspectCdp: Cdp | null = null
  pageCdp: Cdp | null = null
  baselineSwapMB = 0
  readonly abort = new AbortController()

  constructor(readonly opts: BenchOptions) {
    for (const d of [this.data, this.aliaxDir, this.home, this.tmp, this.repo, join(this.home, '.claude'), join(this.home, '.codex')]) {
      mkdirSync(d, { recursive: true })
    }
    for (const ws of this.workspaces) mkdirSync(ws.path, { recursive: true })
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const realHome = homedir()
    const pathParts = [
      join(realHome, '.local', 'bin'),
      join(realHome, '.bun', 'bin'),
      join(realHome, '.claude', 'local'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      process.env.PATH ?? '/usr/bin:/bin'
    ].filter(Boolean)

    const base: NodeJS.ProcessEnv = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue
      if (k.startsWith('TEMP_CODE_') || k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_ENV') continue
      base[k] = v
    }

    return {
      ...base,
      ...ownerEnv(),
      PATH: [...new Set(pathParts.join(':').split(':').filter(Boolean))].join(':'),
      HOME: this.home,
      TMPDIR: this.tmp,
      WINVM_DIR: join(this.root, 'no-vm'),
      CLAUDE_CONFIG_DIR: join(this.home, '.claude'),
      CODEX_HOME: join(this.home, '.codex'),
      TEMP_CODE_USER_DATA: this.data,
      TEMP_CODE_ALIAX_DATA_DIR: this.aliaxDir,
      TEMP_CODE_HEADLESS: this.opts.headless ? '1' : '0',
      TEMP_CODE_SOAK_WINDOW: this.opts.headless ? '0' : '1',
      TEMP_CODE_DEBUG_PORT: String(this.debugPort),
      TEMP_CODE_REMOTE_PORT: String(this.remotePort),
      TEMP_CODE_WORK_PORT: String(this.workPort),
      TEMP_CODE_CLAIM_SHIM: '0',
      TEMP_CODE_WARM_HARNESS: this.opts.warm ? '1' : '0',
      TEMP_CODE_FAKE_PROVIDERS: this.provider.origin,
      TEMP_CODE_LIFEOS_URL: OFFLINE,
      TEMP_CODE_LIFEOS_MCP_URL: OFFLINE + '/mcp',
      TEMP_CODE_WORK_ROOT: join(this.home, 'work'),
      ALIAX_CREDENTIAL_BACKEND: 'file',
      AGENT_CLI_CREDENTIAL_STORE: 'file',
      NODE_ENV: 'production',
      DISABLE_AUTOUPDATER: '1',
      DISABLE_TELEMETRY: '1',
      DISABLE_NONESSENTIAL_MODEL_CALLS: '1'
    }
  }

  async boot(): Promise<AdmissionState> {
    if (!existsSync(join(REPO, 'out/main/index.js'))) {
      throw new Error('Build Electron first (bun run ready or bun x electron-vite build)')
    }
    this.inspectPort = await freePort()
    this.debugPort = await freePort()
    this.remotePort = await freePort()
    this.workPort = await freePort()

    const health = await readSystemHealth()
    this.baselineSwapMB = health.swapUsedMB

    // Initialize git repos for the workspaces so checkpoints / livediff behave realistically.
    for (const ws of this.workspaces) {
      execFileSync('git', ['-C', ws.path, 'init', '-q'], { stdio: 'ignore' })
      writeFileSync(join(ws.path, 'README.md'), `Bench workspace ${ws.id}\n`)
      execFileSync('git', ['-C', ws.path, '-c', 'user.name=Bench', '-c', 'user.email=bench@example.test', 'add', 'README.md'], { stdio: 'ignore' })
      execFileSync('git', ['-C', ws.path, '-c', 'user.name=Bench', '-c', 'user.email=bench@example.test', 'commit', '-qm', 'init'], { stdio: 'ignore' })
    }

    seedFourAccounts(this.aliaxDir)
    writeFileSync(join(this.data, 'localstorage-migrated'), '')
    writeFileSync(
      join(this.data, 'window-state.json'),
      JSON.stringify({ windows: { main: { width: 1200, height: 800, maximized: false, x: 40, y: 40 } } })
    )

    // Pre-seed the 4 workspaces and project in docket.db so boot opens directly onto them.
    const db = openDb(join(this.data, 'docket.db'))
    try {
      const store = new Store(db)
      const now = Date.now()
      for (const [i, ws] of this.workspaces.entries()) {
        store.insertWorkspace({ id: ws.id, name: `Bench ${i}`, path: ws.path, git: true, createdAt: now })
        store.setWorkspaceAccounts(ws.id, { claude: ws.account })
      }
      store.insertProject({
        id: this.projectId,
        name: 'MacLoad Bench',
        workspaceId: this.workspaces[0]!.id,
        mode: 'local',
        branch: null,
        cwd: this.workspaces[0]!.path,
        createdAt: now,
        archived: false
      })
    } finally {
      db.close()
    }

    const electron = electronBinary()
    const electronArgs = [`--inspect=127.0.0.1:${this.inspectPort}`, '.']
    const env = this.buildEnv()
    const cmd =
      process.platform === 'linux'
        ? ['xvfb-run', '-a', '-s', '-screen 0 1440x900x24 -nolisten tcp', 'dbus-run-session', '--', electron, ...electronArgs]
        : [electron, ...electronArgs]

    this.child = spawn(cmd[0]!, cmd.slice(1), {
      cwd: REPO,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const onData = (chunk: Buffer): void => appendFileSync(this.logPath, chunk)
    this.child.stdout?.on('data', onData)
    this.child.stderr?.on('data', onData)
    this.child.once('exit', (code, sig) => {
      if (!this.abort.signal.aborted) this.abort.abort(new Error(`Isolated Docket exited early (${sig ?? code})\n${this.logTail()}`))
    })

    // Wait for main-process Node inspector and verify synchronous eval works (avoid awaitPromise on Node inspector).
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline) {
      this.abort.signal.throwIfAborted()
      try {
        const cdp = await attach(this.inspectPort, 1500, this.abort.signal, () => true, 'node')
        this.inspectCdp = cdp
        const pid = await this.evalNode<number>('process.pid', 5000)
        if (typeof pid === 'number' && pid > 0) {
          this.appPid = pid
          break
        }
        cdp.close()
        this.inspectCdp = null
      } catch {
        try { this.inspectCdp?.close() } catch {}
        this.inspectCdp = null
        await sleep(250)
      }
    }
    if (!this.inspectCdp || !this.appPid) throw new Error(`No Node inspector on ${this.inspectPort}\n${this.logTail()}`)

    if (this.opts.headless) {
      while (Date.now() < deadline) {
        this.abort.signal.throwIfAborted()
        try {
          const raw = JSON.parse(readFileSync(join(this.data, 'server.json'), 'utf8')) as { port: number; pid: number }
          if (raw.port > 0) {
            this.serverPort = raw.port
            break
          }
        } catch {
          // waiting for boot
        }
        await sleep(200)
      }
    } else {
      // Wait for renderer window target over CDP and learn serverPort via window.api.getServerPort()
      while (Date.now() < deadline) {
        this.abort.signal.throwIfAborted()
        try {
          this.pageCdp = await attach(
            this.debugPort,
            2000,
            this.abort.signal,
            (url) => /\/index\.html(\?|#|$)/.test(url) || url.startsWith('tempcode-app://') || url.startsWith('http://localhost'),
            'page'
          )
          break
        } catch {
          await sleep(300)
        }
      }
      if (!this.pageCdp) throw new Error(`No renderer page on debug port ${this.debugPort}\n${this.logTail()}`)
      while (Date.now() < deadline) {
        this.abort.signal.throwIfAborted()
        const port = await this.pageCdp.eval<number>('window.api && window.api.getServerPort ? window.api.getServerPort() : 0', 3000).catch(() => 0)
        if (port > 0) {
          this.serverPort = port
          break
        }
        await sleep(250)
      }
    }
    if (!this.serverPort) throw new Error(`Server did not publish a local port\n${this.logTail()}`)

    // Confirm WS hello
    const hello = await openClient(`ws://127.0.0.1:${this.serverPort}/`, 5000, { signal: this.abort.signal, hello: true })
    hello.close()
    // Let boot tasks settle before measuring baseline
    await sleep(3000)
    return await this.rpc<AdmissionState>('admission.get', {})
  }

  logTail(): string {
    try {
      return readFileSync(this.logPath, 'utf8').slice(-3000)
    } catch {
      return ''
    }
  }

  rpc<T>(method: string, params: unknown = {}, ms = 30_000): Promise<T> {
    return proofRpc<T>(this.serverPort, method, params, ms, this.abort.signal)
  }

  async openInWindow(sessionId: string): Promise<void> {
    if (!this.pageCdp) return
    await this.pageCdp.eval(`window.__docket?.open?.(${JSON.stringify(sessionId)})`, 5000).catch(() => {})
    await sleep(300)
  }

  stallsLineCount(): number {
    try {
      return readFileSync(join(this.data, 'logs', 'stalls.log'), 'utf8').split('\n').filter(Boolean).length
    } catch {
      return 0
    }
  }

  /** Synchronous Node inspector evaluation (awaitPromise: false avoids V8 "Promise was collected" during Electron boot). */
  private async evalNode<T>(expression: string, timeoutMs = 5000): Promise<T> {
    const r = (await this.inspectCdp!.send(
      'Runtime.evaluate',
      { expression, awaitPromise: false, returnByValue: true },
      timeoutMs,
      this.abort.signal
    )) as { result?: { value?: T }; exceptionDetails?: { text: string; exception?: { description: string } } }
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result?.value as T
  }

  async startLoopSampler(): Promise<void> {
    if (!this.inspectCdp) return
    await this.evalNode(
      `(() => {
        if (globalThis.__mlLoop?.timer) clearInterval(globalThis.__mlLoop.timer);
        const lags = [];
        let expected = performance.now() + 10;
        const timer = setInterval(() => {
          const now = performance.now();
          lags.push(Math.max(0, now - expected));
          expected = now + 10;
        }, 10);
        timer.unref?.();
        globalThis.__mlLoop = { lags, timer };
      })()`,
      5000
    )
  }

  async stopLoopSampler(): Promise<WindowMetrics['loopLag']> {
    if (!this.inspectCdp) {
      return { p50Ms: null, p95Ms: null, maxMs: null, meanMs: null, stallsOver50Ms: 0, stallsOver100Ms: 0 }
    }
    const lags = await this.evalNode<number[]>(
      `(() => {
        const s = globalThis.__mlLoop;
        if (s?.timer) clearInterval(s.timer);
        return s?.lags ?? [];
      })()`,
      5000
    )
    const mean = lags.length ? lags.reduce((a, b) => a + b, 0) / lags.length : null
    return {
      p50Ms: percentile(lags, 50),
      p95Ms: percentile(lags, 95),
      maxMs: percentile(lags, 100),
      meanMs: mean,
      stallsOver50Ms: lags.filter((x) => x > 50).length,
      stallsOver100Ms: lags.filter((x) => x > 100).length
    }
  }

  async startFrameSampler(): Promise<void> {
    if (!this.pageCdp) return
    await this.pageCdp.eval(
      `(() => {
        if (window.__mlFrames?.stop) window.__mlFrames.stop();
        const frames = [];
        const longTasks = [];
        let last = performance.now();
        let active = true;
        let rafId = 0;
        const po = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) longTasks.push(e.duration);
        });
        try { po.observe({ type: 'longtask' }); } catch {}
        const step = (now) => {
          if (!active) return;
          frames.push(now - last);
          last = now;
          rafId = requestAnimationFrame(step);
        };
        rafId = requestAnimationFrame(step);
        window.__mlFrames = {
          stop: () => {
            active = false;
            cancelAnimationFrame(rafId);
            try { po.disconnect(); } catch {}
            return { frames: frames.slice(1), longTasks };
          }
        };
      })()`,
      5000
    )
  }

  async stopFrameSampler(elapsedSec: number): Promise<WindowMetrics['windowFrames']> {
    if (!this.pageCdp) return null
    const raw = await this.pageCdp
      .eval<{ frames: number[]; longTasks: number[] }>('window.__mlFrames ? window.__mlFrames.stop() : { frames: [], longTasks: [] }', 5000)
      .catch(() => ({ frames: [], longTasks: [] }))
    const { frames, longTasks } = raw
    return {
      samples: frames.length,
      fps: elapsedSec > 0 ? frames.length / elapsedSec : null,
      p50Ms: percentile(frames, 50),
      p95Ms: percentile(frames, 95),
      maxMs: percentile(frames, 100),
      over20Ms: frames.filter((f) => f > 20).length,
      over50Ms: frames.filter((f) => f > 50).length,
      longTasks: longTasks.length,
      longTaskMaxMs: percentile(longTasks, 100)
    }
  }

  async measureWindow(
    label: string,
    n: number,
    state: ThreadState | 'baseline',
    durationSec: number,
    baselineApp: GroupTotals | null,
    captureProfile: boolean
  ): Promise<WindowMetrics> {
    const knownHarness = new Set<number>()
    const stallsBefore = this.stallsLineCount()
    const bytesBefore = dirTotalBytes(this.data)
    const startSnap =
      process.platform === 'darwin'
        ? await readDarwinPsSnapshot(this.appPid, this.marker, knownHarness, false)
        : await readLinuxSnapshot(this.appPid, this.marker, knownHarness)
    const tSnap0 = performance.now()

    await this.startLoopSampler()
    await this.startFrameSampler()
    const t0 = performance.now()

    const remainingMs = Math.max(0, durationSec * 1000 - (performance.now() - t0))
    if (remainingMs > 0) await sleep(remainingMs)

    const frameElapsedSec = (performance.now() - t0) / 1000
    const loopLag = await this.stopLoopSampler()
    const windowFrames = await this.stopFrameSampler(frameElapsedSec)
    // Read endSnap immediately after stopping samplers (before lsof / top) so CPU, wakeup, and disk
    // deltas divide by the exact interval between startSnap and endSnap without post-window skew.
    const endSnap =
      process.platform === 'darwin'
        ? await readDarwinPsSnapshot(this.appPid, this.marker, knownHarness, false)
        : await readLinuxSnapshot(this.appPid, this.marker, knownHarness)
    const elapsedSec = Math.max(0.001, (performance.now() - tSnap0) / 1000)
    const bytesAfter = dirTotalBytes(this.data)
    const stallsAfter = this.stallsLineCount()
    if (process.platform === 'darwin') await attachDarwinFdCounts(endSnap)
    // Run macOS `top -l 2 -s 1` AFTER endSnap and loop/frame samplers so `top` never perturbs
    // event-loop lag, frame times, or elapsedSec, while still capturing footprint, CPU%, and idlew fallback.
    const topSamples =
      process.platform === 'darwin'
        ? await execFileP(
            'top',
            ['-l', '2', '-s', '1', '-stats', 'pid,cpu,mem,rprvt,idlew,th,ports,csw,command'],
            { maxBuffer: 32 * 1024 * 1024, timeout: 15_000 }
          ).then(
            ({ stdout }) => parseMacTopSamples(stdout),
            () => [] as TopSample[]
          )
        : ([] as TopSample[])
    const sysHealth = await readSystemHealth()

    // Capture CPU profiles AFTER stopping loop/frame/CPU samplers so profiler serialization
    // (V8 Profiler.stop / macOS sample) never distorts the measured loop lag or CPU numbers.
    let profileTop: string[] | undefined
    let sampleMainTop: string[] | undefined
    let sampleHarnessTop: string[] | undefined
    if (captureProfile) {
      const profileP = this.rpc<DoctorProfileResult>('doctor.profile', { seconds: 5 }, 25_000)
        .then((res) => {
          const parsed = JSON.parse(readFileSync(res.path, 'utf8')) as CpuProfile
          return profileSummary(parsed).split('\n').slice(0, 22)
        })
        .catch(() => undefined)
      let sampleMainP: Promise<string[] | undefined> = Promise.resolve(undefined)
      let sampleHarnessP: Promise<string[] | undefined> = Promise.resolve(undefined)
      if (process.platform === 'darwin') {
        const mainSamplePath = join(this.root, `sample-main-${label}.txt`)
        sampleMainP = execFileP('sample', [String(this.appPid), '4', '-file', mainSamplePath], { timeout: 15_000 })
          .then(() => parseSampleTopOfStack(readFileSync(mainSamplePath, 'utf8'), 15))
          .catch(() => undefined)
        const firstHarness = [...endSnap.values()].find((p) => p.role === 'harness')
        if (firstHarness) {
          const hSamplePath = join(this.root, `sample-harness-${label}.txt`)
          sampleHarnessP = execFileP('sample', [String(firstHarness.pid), '4', '-file', hSamplePath], { timeout: 15_000 })
            .then(() => parseSampleTopOfStack(readFileSync(hSamplePath, 'utf8'), 15))
            .catch(() => undefined)
        }
      }
      ;[profileTop, sampleMainTop, sampleHarnessTop] = await Promise.all([profileP, sampleMainP, sampleHarnessP])
    }

    const darwinTop =
      topSamples.length >= 2
        ? { s1: topSamples[0]!, s2: topSamples[1]!, intervalSec: 1 }
        : topSamples.length === 1
          ? { s1: topSamples[0]!, s2: topSamples[0]!, intervalSec: 0 }
          : undefined
    const app = aggregateGroup(startSnap, endSnap, elapsedSec, (r) => r === 'app', darwinTop)
    const harness = aggregateGroup(startSnap, endSnap, elapsedSec, (r) => r === 'harness', darwinTop)
    const tool = aggregateGroup(startSnap, endSnap, elapsedSec, (r) => r === 'tool', darwinTop)
    const total = aggregateGroup(startSnap, endSnap, elapsedSec, () => true, darwinTop)
    const perThread = computePerThread(n, { app, harness, tool, total }, baselineApp)

    return {
      label,
      threads: n,
      state,
      elapsedSec,
      app,
      harness,
      tool,
      total,
      perThread,
      loopLag,
      windowFrames,
      system: {
        load1: loadavg()[0] ?? 0,
        freePct: sysHealth.freePct,
        swapUsedMB: sysHealth.swapUsedMB,
        userDataWriteKBPerMin: elapsedSec > 0 ? (Math.max(0, bytesAfter - bytesBefore) / 1024 / elapsedSec) * 60 : 0,
        topCpuUserPct: darwinTop?.s2.cpuUserPct ?? null,
        topCpuSysPct: darwinTop?.s2.cpuSysPct ?? null,
        ...(sysHealth.vmStat ? { vmStat: sysHealth.vmStat } : {})
      },
      stallsLogLines: Math.max(0, stallsAfter - stallsBefore),
      ...(profileTop ? { profileTop } : {}),
      ...(sampleMainTop ? { sampleMainTop } : {}),
      ...(sampleHarnessTop ? { sampleHarnessTop } : {})
    }
  }

  async createThreads(count: number, prefix: string): Promise<string[]> {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const ws = this.workspaces[i % this.workspaces.length]!
      const { id } = await this.rpc<{ id: string }>('session.create', {
        workspaceId: ws.id,
        ...(i === 0 ? { projectId: this.projectId } : {}),
        title: `${prefix} ${i + 1}`,
        provider: 'claude',
        permission: 'auto',
        threadType: 'chat'
      })
      ids.push(id)
    }
    return ids
  }

  private stopPromise: Promise<void> | null = null

  async sendAll(ids: readonly string[], prompt: string, checkSafe?: () => Promise<string | null>): Promise<string | null> {
    // Ramp in batches of 4 so start spikes stay smooth and realistic, checking memory safety between batches.
    const batch = 4
    for (let i = 0; i < ids.length; i += batch) {
      if (checkSafe) {
        const stopReason = await checkSafe()
        if (stopReason) return stopReason
      }
      const slice = ids.slice(i, i + batch)
      await Promise.all(slice.map((sessionId) => this.rpc('session.send', { sessionId, text: prompt }, 60_000)))
      if (i + batch < ids.length) await sleep(ids.length >= 40 ? 400 : 250)
    }
    return null
  }

  async stopAll(ids: readonly string[]): Promise<void> {
    this.provider.releaseRound()
    await Promise.all(ids.map((sessionId) => this.rpc('session.stop', { sessionId }).catch(() => {})))
    await sleep(600)
  }

  async waitUntil(label: string, check: () => Promise<boolean> | boolean, timeoutMs = 45_000): Promise<void> {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      if (await check()) return
      await sleep(250)
    }
    throw new Error(`Timed out waiting for ${label}`)
  }

  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise
    this.stopPromise = (async () => {
      this.abort.abort()
      this.provider.stop()
      try { this.pageCdp?.close() } catch {}
      try { this.inspectCdp?.close() } catch {}
      if (this.child?.pid) {
        try { process.kill(-this.child.pid, 'SIGTERM') } catch {}
        try { process.kill(this.child.pid, 'SIGTERM') } catch {}
      }
      if (this.appPid > 0) {
        try { process.kill(this.appPid, 'SIGTERM') } catch {}
      }
      await sleep(1000)
      // Clean up any detached children carrying our unique TEMP_CODE_USER_DATA marker — strictly by pid.
      for (const pid of await markedPidsFor(this.marker)) {
        try { process.kill(pid, 'SIGKILL') } catch {}
      }
      if (this.child?.pid) {
        try { process.kill(-this.child.pid, 'SIGKILL') } catch {}
      }
      await sleep(250)
      rmSync(this.root, { recursive: true, force: true })
    })()
    return this.stopPromise
  }
}

// ── formatting ──────────────────────────────────────────────────────────

const fmt = (n: number | null | undefined, digits = 1): string => (n == null || !Number.isFinite(n) ? '—' : n.toFixed(digits))

export function formatStatesTable(rows: readonly WindowMetrics[]): string {
  const header =
    '| State | N | CPU s/min /th (app / harness) | Mem MB /th (harness / app) | RSS MB /th | Wakeups/s /th | FDs /th | Disk KB/min /th | Child procs /th | Loop p95/max ms | Frame p95/max ms |'
  const sep = '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
  const lines = rows.map((r) => {
    const p = r.perThread
    const lag = `${fmt(r.loopLag.p95Ms)} / ${fmt(r.loopLag.maxMs)}`
    const fr = r.windowFrames ? `${fmt(r.windowFrames.p95Ms)} / ${fmt(r.windowFrames.maxMs)}` : 'headless'
    return `| ${r.state} | ${r.threads} | ${fmt(p.cpuSecPerMin, 2)} (${fmt(p.appCpuSecPerMin, 2)} / ${fmt(p.harnessCpuSecPerMin, 2)}) | ${fmt(p.harnessFootprintMB + p.appFootprintShareMB)} (${fmt(p.harnessFootprintMB)} / ${fmt(p.appFootprintShareMB)}) | ${fmt(p.harnessRssMB)} | ${fmt(p.wakeupsPerSec)} | ${fmt(p.fds)} | ${fmt(p.diskWriteKBPerMin)} | ${fmt(p.childProcs, 2)} | ${lag} | ${fr} |`
  })
  return [header, sep, ...lines].join('\n')
}

export function formatCurveTable(rows: readonly WindowMetrics[]): string {
  const header =
    '| Threads | Harness MB (RSS MB) | App MB | Total CPU s/min | Wakeups/s | FDs | Procs | Loop p50/p95/max ms | Stalls >50ms | Frame p50/p95/max ms | Free% / Swap MB |'
  const sep = '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
  const lines = rows.map((r) => {
    const lag = `${fmt(r.loopLag.p50Ms)} / ${fmt(r.loopLag.p95Ms)} / ${fmt(r.loopLag.maxMs)}`
    const fr = r.windowFrames ? `${fmt(r.windowFrames.p50Ms)} / ${fmt(r.windowFrames.p95Ms)} / ${fmt(r.windowFrames.maxMs)}` : 'headless'
    return `| ${r.threads} | ${fmt(r.harness.footprintMB + r.tool.footprintMB, 0)} (${fmt(r.harness.rssMB + r.tool.rssMB, 0)}) | ${fmt(r.app.footprintMB, 0)} | ${fmt(r.total.cpuSecPerMin, 1)} | ${fmt(r.total.wakeupsPerSec, 0)} | ${r.total.fds} | ${r.total.procs} | ${lag} | ${r.loopLag.stallsOver50Ms} | ${fr} | ${fmt(r.system.freePct, 0)}% / ${r.system.swapUsedMB} |`
  })
  return [header, sep, ...lines].join('\n')
}

// ── main runner ─────────────────────────────────────────────────────────

async function run(): Promise<void> {
  const opts = parseBenchFlags(process.argv.slice(2))
  const rig = new MacLoadRig(opts)
  const report: {
    at: string
    platform: NodeJS.Platform
    arch: string
    cores: number
    totalMemGB: number
    options: BenchOptions
    naturalAdmission: AdmissionState | null
    sampledAdmission: AdmissionState | null
    baseline: WindowMetrics | null
    states: WindowMetrics[]
    curve: WindowMetrics[]
    abortedReason: string | null
  } = {
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    cores: cpus().length,
    totalMemGB: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
    options: opts,
    naturalAdmission: null,
    sampledAdmission: null,
    baseline: null,
    states: [],
    curve: [],
    abortedReason: null
  }

  const onSig = (): void => {
    void rig.stop().finally(() => process.exit(130))
  }
  process.once('SIGINT', onSig)
  process.once('SIGTERM', onSig)

  try {
    console.log(`[macload] Booting isolated instance (${process.platform}/${process.arch}, ${report.cores} cores, ${report.totalMemGB} GB RAM, window=${!opts.headless}, warm=${opts.warm})`)
    report.naturalAdmission = await rig.boot()
    console.log(`[macload] Natural admission cap=${report.naturalAdmission.cap} default=${report.naturalAdmission.default} mem=${JSON.stringify(report.naturalAdmission.memory)}`)

    // Raise isolated instance's cap above the largest curve point so we measure true host scaling.
    const maxN = Math.max(opts.stateThreads, ...opts.curve)
    await rig.rpc('admission.set', { cap: maxN + 16 })

    // Baseline with 0 running threads
    console.log(`[macload] Measuring baseline (0 threads, ${opts.windowSec}s)...`)
    report.baseline = await rig.measureWindow('baseline-0', 0, 'baseline', Math.min(opts.windowSec, 10), null, false)
    const baseApp = report.baseline.app

    const checkSafeNow = async (): Promise<string | null> => {
      const h = await readSystemHealth()
      return checkSafetyGuard(
        { freePct: h.freePct, swapUsedMB: h.swapUsedMB, baselineSwapMB: rig.baselineSwapMB },
        { minFreePct: opts.minFreePct, maxSwapDeltaMb: opts.maxSwapDeltaMb }
      )
    }

    if (opts.mode === 'states' || opts.mode === 'all') {
      const n = opts.stateThreads
      console.log(`[macload] Creating ${n} threads for 4-state measurement...`)
      const stateIds = await rig.createThreads(n, 'State')
      await rig.openInWindow(stateIds[0]!)

      const runState = async (label: string, fn: () => Promise<void>): Promise<boolean> => {
        const stopReason = await checkSafeNow()
        if (stopReason) {
          report.abortedReason = `Stopped before ${label}: ${stopReason}`
          console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
          return false
        }
        await fn()
        return !report.abortedReason
      }

      // 1) At rest but alive: complete one short turn so all N harnesses stay alive, then measure immediately.
      await runState('state rest', async () => {
        console.log(`[macload] State 1/4: rest (${n} live idle harnesses)...`)
        rig.provider.resetRound()
        const rampStop = await rig.sendAll(stateIds, 'MACLOAD-REST', checkSafeNow)
        if (rampStop) {
          report.abortedReason = `Stopped during state rest ramp: ${rampStop}`
          console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
          await rig.stopAll(stateIds)
          return
        }
        await rig.waitUntil('all rest threads settled', async () => {
          const list = await rig.rpc<SessionMeta[]>('session.list', {})
          const byId = new Map(list.map((s) => [s.id, s]))
          return stateIds.every((id) => {
            const st = byId.get(id)?.status
            return st === 'idle' || st === 'done'
          })
        }, 60_000)
        await sleep(1500)
        report.states.push(await rig.measureWindow(`state-rest-${n}`, n, 'rest', opts.windowSec, baseApp, false))
      })

      // 2) Waiting on a model
      if (!report.abortedReason) {
        await runState('state waiting', async () => {
          console.log(`[macload] State 2/4: waiting on model (${n} threads)...`)
          rig.provider.resetRound()
          const rampStop = await rig.sendAll(stateIds, 'MACLOAD-WAIT', checkSafeNow)
          if (rampStop) {
            report.abortedReason = `Stopped during state waiting ramp: ${rampStop}`
            console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
            await rig.stopAll(stateIds)
            return
          }
          await rig.waitUntil(`all ${n} threads waiting on model`, () => rig.provider.activeWaiting >= n, 60_000)
          await sleep(1000)
          report.states.push(await rig.measureWindow(`state-waiting-${n}`, n, 'waiting', opts.windowSec, baseApp, false))
          rig.provider.releaseRound()
          await rig.waitUntil('waiting threads settled', async () => {
            const list = await rig.rpc<SessionMeta[]>('session.list', {})
            const byId = new Map(list.map((s) => [s.id, s]))
            return stateIds.every((id) => {
              const st = byId.get(id)?.status
              return st === 'idle' || st === 'done'
            })
          }, 30_000)
        })
      }

      // 3) Streaming text
      if (!report.abortedReason) {
        await runState('state streaming', async () => {
          console.log(`[macload] State 3/4: streaming text (${n} threads)...`)
          rig.provider.resetRound()
          const rampStop = await rig.sendAll(stateIds, 'MACLOAD-STREAM', checkSafeNow)
          if (rampStop) {
            report.abortedReason = `Stopped during state streaming ramp: ${rampStop}`
            console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
            await rig.stopAll(stateIds)
            return
          }
          await rig.waitUntil(`all ${n} threads streaming`, () => rig.provider.activeStreaming >= n, 60_000)
          await sleep(1000)
          report.states.push(await rig.measureWindow(`state-streaming-${n}`, n, 'streaming', opts.windowSec, baseApp, false))
          await rig.stopAll(stateIds)
        })
      }

      // 4) Running a tool
      if (!report.abortedReason) {
        await runState('state tool', async () => {
          console.log(`[macload] State 4/4: running a tool (${n} threads)...`)
          const toolHoldSec = opts.windowSec + 10
          rig.provider.resetRound(toolHoldSec)
          const rampStop = await rig.sendAll(stateIds, 'MACLOAD-TOOL', checkSafeNow)
          if (rampStop) {
            report.abortedReason = `Stopped during state tool ramp: ${rampStop}`
            console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
            await rig.stopAll(stateIds)
            return
          }
          await rig.waitUntil(`all ${n} threads running tool`, () => rig.provider.activeToolSent >= n, 60_000)
          await sleep(2000) // allow Bash shells to spawn & run
          report.states.push(await rig.measureWindow(`state-tool-${n}`, n, 'tool', opts.windowSec, baseApp, false))
          await rig.stopAll(stateIds)
        })
      }

      // Clean up state threads before curve so curve starts fresh
      await Promise.all(stateIds.map((sessionId) => rig.rpc('session.delete', { sessionId }).catch(() => {})))
      await sleep(1500)
    }

    if (!report.abortedReason && (opts.mode === 'curve' || opts.mode === 'all')) {
      const curveIds: string[] = []
      for (const target of opts.curve) {
        const stopReason = await checkSafeNow()
        if (stopReason) {
          report.abortedReason = `Stopped curve before ${target} threads: ${stopReason}`
          console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
          break
        }

        const need = target - curveIds.length
        if (need > 0) {
          const added = await rig.createThreads(need, 'Curve')
          curveIds.push(...added)
          if (curveIds.length === added.length) await rig.openInWindow(curveIds[0]!)
        }

        const winSec = target >= 60 ? Math.min(opts.windowSec, 8) : opts.windowSec
        console.log(`[macload] Curve point: ${target} streaming threads (${winSec}s)...`)
        rig.provider.resetRound()
        const rampStop = await rig.sendAll(curveIds, 'MACLOAD-STREAM', checkSafeNow)
        if (rampStop) {
          report.abortedReason = `Stopped curve while starting ${target} threads: ${rampStop}`
          console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
          await rig.stopAll(curveIds)
          break
        }

        // Wait for streams to be active while continuously watching memory pressure
        const waitStart = Date.now()
        while (rig.provider.activeStreaming < target && Date.now() - waitStart < 90_000) {
          const h = await readSystemHealth()
          const r = checkSafetyGuard(
            { freePct: h.freePct, swapUsedMB: h.swapUsedMB, baselineSwapMB: rig.baselineSwapMB },
            { minFreePct: opts.minFreePct, maxSwapDeltaMb: opts.maxSwapDeltaMb }
          )
          if (r) {
            report.abortedReason = `Stopped curve while ramping to ${target} threads (${rig.provider.activeStreaming} active): ${r}`
            console.warn(`[macload] SAFETY GUARD: ${report.abortedReason}`)
            break
          }
          await sleep(400)
        }
        if (report.abortedReason) {
          await rig.stopAll(curveIds)
          break
        }

        await sleep(1000)
        const shouldProfile = opts.profileAt === target
        const row = await rig.measureWindow(`curve-${target}`, target, 'streaming', winSec, baseApp, shouldProfile)
        report.curve.push(row)
        console.log(
          `[macload]   ${target}th: harness=${fmt(row.harness.footprintMB, 0)}MB (rss=${fmt(row.harness.rssMB, 0)}MB) app=${fmt(row.app.footprintMB, 0)}MB cpu=${fmt(row.total.cpuSecPerMin, 1)}s/m lag p95=${fmt(row.loopLag.p95Ms)}ms max=${fmt(row.loopLag.maxMs)}ms frames p95=${fmt(row.windowFrames?.p95Ms)}ms free=${fmt(row.system.freePct, 0)}% swap=${row.system.swapUsedMB}MB`
        )
        if (target >= 10) {
          report.sampledAdmission = await rig.rpc<AdmissionState>('admission.get', {}).catch(() => report.sampledAdmission)
        }
        await rig.stopAll(curveIds)
      }
    }

    if (report.sampledAdmission) {
      console.log(`\n=== ADMISSION AFTER LOAD ===`)
      console.log(`cap=${report.sampledAdmission.cap} default=${report.sampledAdmission.default} mem=${JSON.stringify(report.sampledAdmission.memory)}`)
    }

    console.log('\n=== BASELINE (0 running threads) ===')
    if (report.baseline) {
      console.log(
        `App: footprint=${fmt(report.baseline.app.footprintMB)} MB, rss=${fmt(report.baseline.app.rssMB)} MB, cpu=${fmt(report.baseline.app.cpuSecPerMin, 2)} s/min, wakeups=${fmt(report.baseline.app.wakeupsPerSec)}/s, fds=${report.baseline.app.fds}, procs=${report.baseline.app.procs}, loop p95=${fmt(report.baseline.loopLag.p95Ms)} ms, frame p95=${fmt(report.baseline.windowFrames?.p95Ms)} ms`
      )
    }
    if (report.states.length) {
      console.log('\n=== PER-THREAD COST BY STATE ===')
      console.log(formatStatesTable(report.states))
    }
    if (report.curve.length) {
      console.log('\n=== SCALING CURVE (STREAMING) ===')
      console.log(formatCurveTable(report.curve))
    }
    const profiled = report.curve.find((c) => c.profileTop || c.sampleMainTop || c.sampleHarnessTop)
    if (profiled?.profileTop) {
      console.log(`\n=== MAIN V8 CPU PROFILE (at ${profiled.threads} threads) ===`)
      console.log(profiled.profileTop.join('\n'))
    }
    if (profiled?.sampleMainTop) {
      console.log(`\n=== MACOS SAMPLE: MAIN (at ${profiled.threads} threads) ===`)
      console.log(profiled.sampleMainTop.join('\n'))
    }
    if (profiled?.sampleHarnessTop) {
      console.log(`\n=== MACOS SAMPLE: HARNESS (at ${profiled.threads} threads) ===`)
      console.log(profiled.sampleHarnessTop.join('\n'))
    }
    if (report.abortedReason) console.log(`\nSAFETY STOP: ${report.abortedReason}`)

    if (opts.outPath) {
      mkdirSync(dirname(opts.outPath), { recursive: true })
      writeFileSync(opts.outPath, JSON.stringify(report, null, 2))
      console.log(`\nWrote full JSON report to ${opts.outPath}`)
    }
  } finally {
    await rig.stop()
  }
}

if (import.meta.main) {
  run().catch((err) => {
    console.error('[macload] FAILED:', err)
    process.exit(1)
  })
}
