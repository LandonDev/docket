import { readFileSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import os from 'node:os'
import { linuxMarks } from '../running/marks'
import { TICK_MS, bootTimeMs, cgroupTreePids, readProcTable } from '../procScan'
import { scanWinProcesses } from '../procTree'
import { execFileOffBudget } from '../spawnBudget'
import { MAC_PS_ENV, MAC_PS_FORMAT, lookAt, parseLoadPs, unitOf, type LookIo } from './look'
import type { LoadProc } from './rollup'
import { HostLoadSampler, WIN_TABLE_MS } from './sampler'
import { slotWatch, type SlotsIo } from './slots'

/**
 * This computer's load sampler over the real machine (docs/agents/host-load.md):
 * the process table as the guard reads it (procScan.ts on Linux, with no
 * child process; one `ps` through the exec broker on a Mac; the CIM table on
 * Windows, kept WIN_TABLE_MS), a thread's mark out of /proc/<pid>/environ on
 * Linux, and the free memory admission.ts already keeps.
 */

export interface HostLoadDeps {
  /** Harness pid → thread, now (the registry's). */
  harness(): Map<number, string>
  /** A live thread's title and master; null for an id that is no thread of this host. */
  thread(id: string): { title: string; masterId: string | null } | null
  /** Memory free for programs, in bytes (admission.ts `memory().freeMB`). */
  freeBytes(): number
}

type Row = Omit<LoadProc, 'own'>

function tableOf(platform: NodeJS.Platform): () => Promise<Row[]> {
  const uid = process.getuid?.()
  if (platform === 'linux') {
    // In a unit the table is the unit's: a walk of it that fails is a failed table, never a scan of every pid instead.
    const inUnit = unitOf(readSelfCgroup()) !== null
    return async () => {
      const pids = await cgroupTreePids()
      if (pids === null && inUnit) throw new Error('the unit\'s process list could not be read')
      const boot = await bootTimeMs()
      return (await readProcTable({ uid, pids: async () => pids })).map((p) => ({
        pid: p.pid,
        ppid: p.ppid,
        pgid: p.pgid,
        rssKb: p.rssKb,
        cpuMs: p.cpuMs ?? null,
        start: p.start ?? null,
        // Its start in ticks after boot, on the wall clock.
        ...(boot !== null && p.start !== undefined ? { since: boot + p.start * TICK_MS } : {}),
        args: p.args
      }))
    }
  }
  if (platform === 'win32') {
    let kept: { at: number; rows: Row[] } | null = null
    return async () => {
      if (kept && performance.now() - kept.at < WIN_TABLE_MS) return kept.rows
      const rows = (await scanWinProcesses()).map((p) => ({ pid: p.pid, ppid: p.ppid, rssKb: p.rssKb, cpuMs: null, start: p.startedAt, ...(p.startedAt === null ? {} : { since: p.startedAt }), args: p.args }))
      // A computer always runs something: an empty table is one PowerShell could not read.
      if (rows.length === 0) throw new Error('the process table could not be read')
      kept = { at: performance.now(), rows }
      return rows
    }
  }
  const who = uid === undefined ? ['-A'] : ['-u', String(uid)]
  return async () => {
    const rows = await execFileOffBudget('ps', ['-ww', ...who, '-o', MAC_PS_FORMAT], { timeout: 5_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, ...MAC_PS_ENV } }).then(
      ({ stdout }) => parseLoadPs(stdout),
      // `ps` exits 1 when a pid went mid-listing: what it printed is still good.
      (err: { stdout?: string }) => parseLoadPs(err.stdout ?? '')
    )
    if (rows.length === 0) throw new Error('ps printed no process')
    return rows
  }
}

const readSelfCgroup = (): string | null => {
  try {
    return readFileSync('/proc/self/cgroup', 'utf8')
  } catch {
    return null
  }
}

/** This computer's small files and its folders' folders, null for what cannot be read. */
export const smallFiles: SlotsIo = {
  readFile: (path) => readFile(path, 'utf8').catch(() => null),
  dirs: (path) => readdir(path, { withFileTypes: true }).then((all) => all.filter((e) => e.isDirectory()).map((e) => e.name), () => null)
}

/** The log line on who holds the process slots (slots.ts), to be asked on a tick; nothing off Linux. */
export const hostSlotWatch = (platform: NodeJS.Platform = process.platform): (() => Promise<void>) | null => (platform === 'linux' ? slotWatch(smallFiles, (line) => console.warn(line)) : null)

export function hostLoadSampler(deps: HostLoadDeps, platform: NodeJS.Platform = process.platform): HostLoadSampler {
  const io: LookIo = {
    platform,
    now: () => Date.now(),
    readFile: smallFiles.readFile,
    cpus: () => os.cpus(),
    loadavg: () => os.loadavg()[0],
    totalmem: () => os.totalmem(),
    freeBytes: deps.freeBytes,
    table: tableOf(platform),
    clock: () => performance.now(),
    serverPid: process.pid
  }
  return new HostLoadSampler({
    platform,
    cores: os.cpus().length,
    server: process.pid,
    look: () => lookAt(io),
    harness: deps.harness,
    // A mark names a thread only while the registry knows it: a warm app's `warm:<id>` is the thread that adopted it,
    // an add-on's is no thread.
    markOf: async (pid) => {
      if (platform !== 'linux') return null
      const thread = (await linuxMarks(pid)).threadId
      return thread && deps.thread(thread) ? thread : null
    },
    thread: deps.thread
  })
}
