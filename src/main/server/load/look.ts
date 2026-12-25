import { basename, dirname } from 'node:path'
import type { HostLoad } from '@shared/hostLoad'
import type { LoadProc } from './rollup'
import type { Look } from './sampler'

/**
 * One look at this computer (docs/agents/host-load.md "What a look reads"),
 * per platform, behind an io the tests fake:
 *
 * - Linux: /proc/meminfo, /proc/loadavg, the server's own cgroup (its
 *   memory, its CPU clock) and the limit above it (the agents slice on the
 *   box: memory against memory.high, pids against pids.max), and the process
 *   table of that cgroup alone, which is the guard's own read (procScan.ts):
 *   no child process, and no walk of every pid on the machine.
 * - macOS: one `ps` of this user's processes; Docket's are the ones under
 *   the server in the tree. Free memory is the reading admission.ts keeps.
 * - Windows: the CIM process table (procTree.ts), which costs a PowerShell,
 *   so it is kept WIN_TABLE_MS; it has no CPU clock per process.
 */

export interface LookIo {
  platform: NodeJS.Platform
  now(): number
  /** A small file's text, null when it cannot be read. */
  readFile(path: string): Promise<string | null>
  /** Each core's times in ms (os.cpus()). */
  cpus(): { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[]
  loadavg(): number
  totalmem(): number
  /** Memory free for programs, in bytes (admission.ts keeps it). */
  freeBytes(): number
  /** The process table: Docket's own on Linux, this user's elsewhere. Rejects when it could not be read whole. */
  table(): Promise<Omit<LoadProc, 'own'>[]>
  /** A clock that never steps back, in ms: what every interval between two looks is measured on. */
  clock(): number
  serverPid: number
}

/** Every core's busy and whole time, summed. */
export function cpuClock(cpus: ReturnType<LookIo['cpus']>): { busy: number; total: number } {
  let busy = 0
  let total = 0
  for (const { times } of cpus) {
    const all = times.user + times.nice + times.sys + times.idle + times.irq
    total += all
    busy += all - times.idle
  }
  return { busy, total }
}

/** A cgroup file that holds one number; null for `max`, nothing, or no file. */
export const numberOf = (text: string | null): number | null => {
  const raw = text?.trim()
  if (!raw || raw === 'max') return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** The server's unit in the cgroup tree, from /proc/self/cgroup (v2): null in the root group or off cgroup v2. */
export function unitOf(selfCgroup: string | null): string | null {
  const line = selfCgroup?.split('\n').find((l) => l.startsWith('0::'))
  let path = line?.slice(3).trim() ?? ''
  if (!path || path === '/') return null
  if (path.endsWith('/server')) path = dirname(path)
  return path
}

/** The jobs group of a host in its unit's `server` group (childPriority.ts), else null. */
export function jobsOf(selfCgroup: string | null): string | null {
  const path = selfCgroup?.split('\n').find((l) => l.startsWith('0::'))?.slice(3).trim() ?? ''
  return path.endsWith('/server') ? `${dirname(path)}/jobs` : null
}

/** `usage_usec` of a cpu.stat, in ms. */
export const cpuStatMs = (text: string | null): number | null => {
  const m = /^usage_usec\s+(\d+)/m.exec(text ?? '')
  return m ? Number(m[1]) / 1000 : null
}

export interface GroupLook {
  group: Look['group']
  limit: HostLoad['limit']
  beside: number | null
}

/** One field of a memory.stat, in bytes; null when it is not there. */
export function statField(text: string | null, key: string): number | null {
  const m = new RegExp(`^${key}\\s+(\\d+)`, 'm').exec(text ?? '')
  return m ? Number(m[1]) : null
}

/** The groups whose limits hold for Docket's unit: the `jobs` group beside a host in `server`, the unit, and each above it. */
export function limitDirs(selfCgroup: string | null): string[] {
  const jobs = jobsOf(selfCgroup)
  const dirs: string[] = jobs ? [jobs] : []
  for (let path = unitOf(selfCgroup) ?? '/'; path !== '/' && path !== '.'; path = dirname(path)) dirs.push(path)
  return dirs
}

/** Of some groups, the one nearest its own cap on process slots; null where none has a cap. */
export async function slotsLook(io: Pick<LookIo, 'readFile'>, dirs: readonly string[], root = '/sys/fs/cgroup'): Promise<{ dir: string; used: number; max: number } | null> {
  let near: { dir: string; used: number; max: number } | null = null
  for (const dir of dirs) {
    const max = numberOf(await io.readFile(`${root}${dir}/pids.max`))
    const used = max === null ? null : numberOf(await io.readFile(`${root}${dir}/pids.current`))
    if (max === null || used === null || max <= 0) continue
    if (near === null || used / max > near.used / near.max) near = { dir, used, max }
  }
  return near
}

/**
 * Docket's unit and the limits on it. The memory limit is the group, from
 * the unit up, whose ceiling (the lower of memory.high and memory.max, under
 * the machine's memory) is nearest reached; the process slots are those of the
 * group nearest its own cap, which may be another group. With neither there is
 * no limit and the machine is the whole. A host in its unit's `server` group
 * reads the `jobs` group beside it too: that group carries the throttle its
 * threads run under, and no group above it has one (docs/box.md "The host
 * keeps its share"). Nothing is beside Docket in a limit inside its own unit,
 * and under that limit `group`'s memory, files and kernel part are the jobs
 * group's (its CPU time stays the whole unit's).
 */
export async function groupLook(io: Pick<LookIo, 'readFile'>, machineTotal: number, root = '/sys/fs/cgroup'): Promise<GroupLook> {
  const self = await io.readFile('/proc/self/cgroup')
  const unit = unitOf(self)
  if (!unit) return { group: null, limit: null, beside: null }
  const jobs = jobsOf(self)
  const dirs = limitDirs(self)
  const read = (dir: string, file: string): Promise<number | null> => io.readFile(`${root}${dir}/${file}`).then(numberOf)
  const unitStat = await io.readFile(`${root}${unit}/memory.stat`)
  const group = {
    cpuMs: cpuStatMs(await io.readFile(`${root}${unit}/cpu.stat`)),
    memory: await read(unit, 'memory.current'),
    file: statField(unitStat, 'file'),
    kernel: statField(unitStat, 'kernel')
  }
  let memory: { dir: string; used: number; max: number } | null = null
  for (const dir of dirs) {
    const ceilings = [await read(dir, 'memory.high'), await read(dir, 'memory.max')].filter((n): n is number => n !== null && n > 0)
    const max = ceilings.length ? Math.min(...ceilings) : null
    if (max === null || max >= machineTotal) continue
    const used = dir === unit ? group.memory : await read(dir, 'memory.current')
    if (used === null) continue
    if (memory === null || used / max > memory.used / memory.max) memory = { dir, used, max }
  }
  const pids = await slotsLook(io, dirs, root)
  if (!memory && !pids) return { group, limit: null, beside: null }
  const limitStat = memory ? (memory.dir === unit ? unitStat : await io.readFile(`${root}${memory.dir}/memory.stat`)) : null
  const reclaimable = statField(limitStat, 'inactive_file')
  // Docket's memory is said in the terms of the whole it is drawn in. Under the jobs group's limit that is the jobs
  // group's own count, files and kernel part: the unit's would add the host's group, which that limit does not count,
  // and the page would read "Docket 86 GB" under "83 of 84 GB".
  if (memory && memory.dir === jobs) Object.assign(group, { memory: memory.used, file: statField(limitStat, 'file'), kernel: statField(limitStat, 'kernel') })
  return {
    group,
    limit: {
      name: basename((memory ?? pids)!.dir),
      memory: memory ? { used: memory.used, max: memory.max, ...(reclaimable !== null ? { reclaimable } : {}) } : null,
      pids: pids ? { used: pids.used, max: pids.max } : null
    },
    beside: memory && memory.dir !== unit && memory.dir !== jobs && group.memory !== null ? Math.max(0, memory.used - group.memory) : null
  }
}

/** MemTotal and MemAvailable of a /proc/meminfo, in bytes. */
export function meminfo(text: string | null): { total: number; available: number } | null {
  const kb = (key: string): number | null => {
    const m = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, 'm').exec(text ?? '')
    return m ? Number(m[1]) * 1024 : null
  }
  const total = kb('MemTotal')
  const available = kb('MemAvailable')
  return total !== null && available !== null ? { total, available } : null
}

/** `ps`'s cumulative CPU time ("3:02.41", "1:03:02.41", "2-01:03:02") in ms. */
export function psTimeMs(text: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!m) return null
  const [days, hours, minutes, seconds] = [m[1], m[2], m[3], m[4]].map((n) => Number(n ?? 0))
  const fraction = m[5] ? Number(`0.${m[5]}`) : 0
  return Math.round((((days * 24 + hours) * 60 + minutes) * 60 + seconds + fraction) * 1000)
}

/**
 * The Mac's one `ps` format for the load list and the book: its group, its CPU time and when it began. `lstart` is
 * the start to the second, the same at every look, so with the pid it tells a process from a later one given the same
 * pid (`procKey`). Run with LC_ALL=C, so its words are English (`MAC_PS_ENV`).
 */
export const MAC_PS_FORMAT = 'pid=,ppid=,pgid=,rss=,time=,lstart=,args='
export const MAC_PS_ENV = { LC_ALL: 'C' }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `ps`'s `lstart` ("Fri Dec 19 17:30:01 2026", local time) in epoch ms; null for one it cannot read. */
export function psStartMs(text: string): number | null {
  const m = /^\w{3} (\w{3}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/.exec(text.trim())
  const month = m ? MONTHS.indexOf(m[1]) : -1
  if (!m || month < 0) return null
  return new Date(Number(m[6]), month, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])).getTime()
}

/** `ps -o pid=,ppid=,pgid=,rss=,time=,lstart=,args=` → rows. */
export function parseLoadPs(text: string): Omit<LoadProc, 'own'>[] {
  const out: Omit<LoadProc, 'own'>[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\w{3} \w{3} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4})\s+(.*)$/.exec(line)
    if (!m) continue
    const since = psStartMs(m[6])
    // The start in whole seconds is the identity; a reused pid begins at another second.
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), rssKb: Number(m[4]), cpuMs: psTimeMs(m[5]), start: since === null ? null : since / 1000, ...(since === null ? {} : { since }), args: m[7].trim() })
  }
  return out
}

/** The pids under `root` in a table's tree, `root` included. */
export function treeOf(procs: readonly { pid: number; ppid: number }[], root: number): Set<number> {
  const kids = new Map<number, number[]>()
  for (const p of procs) {
    const list = kids.get(p.ppid)
    if (list) list.push(p.pid)
    else kids.set(p.ppid, [p.pid])
  }
  const out = new Set<number>([root])
  const queue = [root]
  for (let pid = queue.pop(); pid !== undefined; pid = queue.pop()) {
    for (const kid of kids.get(pid) ?? []) {
      if (out.has(kid)) continue
      out.add(kid)
      queue.push(kid)
    }
  }
  return out
}

/** One look, by this computer's platform. The two clocks and the unit's are read together, before the table. */
export async function lookAt(io: LookIo): Promise<Look> {
  const at = io.now()
  const clock = io.clock()
  const cpu = cpuClock(io.cpus())
  const linux = io.platform === 'linux'
  const mem = linux ? meminfo(await io.readFile('/proc/meminfo')) : null
  const total = mem?.total ?? io.totalmem()
  const grouped = linux ? await groupLook(io, total) : { group: null, limit: null, beside: null }
  let table: Omit<LoadProc, 'own'>[] = []
  let procsOk = true
  try {
    table = await io.table()
  } catch {
    procsOk = false
  }
  const procsClock = io.clock()
  // On Linux in a unit the table is the unit's own; elsewhere it is this user's, and Docket's are those under the server.
  const own = linux && grouped.group ? null : treeOf(table, io.serverPid)
  const procs = table
    .map((p) => ({ ...p, own: own ? own.has(p.pid) : true }))
    // Windows lists every user's processes, another's with no command line: those are no program of this user's.
    .filter((p) => p.own || p.args !== '')
  return {
    at,
    clock,
    procsClock,
    procsOk,
    cpu,
    procs,
    ...grouped,
    memory: { total, used: mem ? mem.total - mem.available : Math.max(0, total - io.freeBytes()) },
    load: io.platform === 'win32' ? null : io.loadavg()
  }
}
