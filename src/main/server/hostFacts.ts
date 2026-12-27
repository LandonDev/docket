import { statfsSync } from 'node:fs'
import os from 'node:os'
import type { AdmissionState } from '@shared/contract-admission'
import type { CheckoutsFact } from '@shared/checkouts'
import type { SyncStatus } from '@shared/syncStatus'
import { factsMoved, HERE_IDLE_MS, partMoved, QUICK_FACTS_MS, SLOW_FACTS_MS, type HasFact, type HostFacts } from '@shared/hostFacts'
import { measuresOf, said, wireTight, type Pressure, type PressureFact } from '@shared/hostPressure'
import { drainPart, type DrainFact } from '@shared/updateDrain'

/**
 * This computer's facts (docs/agents/host-load.md "Host facts"). The quick parts (load, threads, here) are read on
 * the running cap's own 15 s memory read (admission.ts `onRead`) with the sync records (`sync`), the slow parts (has, docket, checkouts, apps) at boot, when a window
 * comes forward and every 40th quick read (10 minutes): no timer of its own. A read that moved nothing past its step
 * says nothing; one that did calls `onChange`, and the relay sends the moved parts with the next presence
 * (relayServe.ts). Every read is in memory or a single cheap system call: no child process. The slow read also starts
 * the work that fills a slow part (`slow`: a checkouts round), which says itself through `checkoutsMoved`.
 */
export interface HostFactsDeps {
  admission: () => AdmissionState
  /** Threads a host may still start here (its cross-host cap less its live threads), before the running cap. */
  roomFor: (envId: string) => number
  /** Seconds since his last input, or null where no one sits at this computer (the box). */
  idleS?: () => number | null
  /** The screen locked or the machine asleep (presence.ts). */
  away?: () => boolean
  has: () => Pick<HasFact, 'display' | 'computer'>
  docket: { version: string; sha: string | null }
  /** Its updater's state and the setting "Update when idle" (update.ts, updateIdle.ts); absent where it cannot update. */
  updater?: () => Pick<NonNullable<HostFacts['docket']>, 'update' | 'whenIdle' | 'deploys'>
  /** Every sync record this computer keeps (shared/syncStatus.ts), read with the quick parts and on `syncMoved`. */
  sync?: () => SyncStatus[]
  /** This computer's linked checkouts as its last round read them (checkouts.ts), a slow part; null before one. */
  checkouts?: () => CheckoutsFact | null
  /** Each agent app's version as the Doctor last read it (binaries.ts `doctorVersions`), a slow part and on `appsMoved`. */
  apps?: () => Record<string, string>
  /** An update draining here before its restart (updateDrain.ts), null with none; read at start and on `drainMoved`. */
  drain?: () => DrainFact | null
  /** Every 40th quick read (ten minutes): the slow parts' own rounds (checkouts.ts), on this pace and no timer of theirs. */
  slow?: () => void
  cpus?: () => Pick<os.CpuInfo, 'times'>[]
  /** The one-minute load average, null where the platform has none (Windows). */
  load1?: () => number | null
  /** Docket's own loop, sustained (stalls.ts `sustainedLagMs`). */
  lagMs?: () => number
  /** Swap in use and the whole, in bytes; null where the machine does not say (admission.ts `swapBytes`). */
  swap?: () => { used: number; total: number } | null
  /** The disk of Docket's data, in bytes; null where it cannot be read. */
  disk?: () => { free: number; total: number } | null
  /** A proof's seam (`TEMP_CODE_TEST_PRESSURE_FILE`, `pressureSeam`): this computer says these numbers in place of its own. */
  override?: () => { cpu?: number; memUsed?: number; memTotal?: number; load1?: number; lagMs?: number; diskFree?: number; diskTotal?: number } | null
  now?: () => number
}

const SLOW_EVERY = SLOW_FACTS_MS / QUICK_FACTS_MS
/** The table's words in the order `pressureOf` says them. */
const PRESSURE_ORDER: Pressure[] = ['memory', 'swap', 'lag', 'load', 'cpu', 'disk']

type CpuTotals = { busy: number; all: number }
function cpuTotals(cpus: Pick<os.CpuInfo, 'times'>[]): CpuTotals {
  let busy = 0
  let all = 0
  for (const { times } of cpus) {
    const sum = times.user + times.nice + times.sys + times.idle + times.irq
    all += sum
    busy += sum - times.idle
  }
  return { busy, all }
}

export class HostFactsCollector {
  private facts: HostFacts = {}
  /** What `onChange` last said: a read moved when it differs from this past its step. */
  private told: HostFacts = {}
  private lastCpu: CpuTotals | null = null
  /** What is tight, as said, and as the last read found it: a measure changes once two reads in a row agree on it,
   *  so a computer that sits at a line does not send it every 15 s. */
  private tight: Pressure[] = []
  /** Every measure held past its line, before the ones another already says are dropped (`said`). */
  private held: Pressure[] | null = null
  private tightRead: Pressure[] | null = null
  private work = false
  private quickReads = 0
  private started = false
  private readonly listeners = new Set<() => void>()
  private readonly now: () => number
  private readonly cpus: () => Pick<os.CpuInfo, 'times'>[]

  constructor(private readonly deps: HostFactsDeps) {
    this.now = deps.now ?? Date.now
    this.cpus = deps.cpus ?? os.cpus
  }

  /** The first read, once the running cap is up; nothing is said of it (peer.register carries it). */
  start(): void {
    this.readSlow()
    this.readQuick()
    // Said from the first read on, as `none`: a reader that kept the last process's "updating" lets it go.
    this.readDrain()
    this.told = { ...this.facts }
    this.started = true
  }

  /** Every part, with `threads.free` as the computer `forEnv` may take; this computer's own without one. */
  snapshot(forEnv?: string): HostFacts {
    const t = this.facts.threads
    if (!t || forEnv === undefined) return { ...this.facts }
    return { ...this.facts, threads: { ...t, free: Math.max(0, Math.min(this.deps.roomFor(forEnv), t.free)) } }
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** The running cap's 15 s read: the quick parts, and every 40th time the slow ones. */
  tick(): void {
    if (!this.started) return
    if (++this.quickReads % SLOW_EVERY === 0) {
      this.readSlow()
      this.deps.slow?.()
    }
    this.readQuick()
    this.tell()
  }

  /** A window came forward, or the computer service's grants changed: the slow parts again. */
  focus(): void {
    if (!this.started) return
    this.readSlow()
    this.tell()
  }

  private tell(): void {
    const moved = factsMoved(this.told, this.facts)
    if (!moved) return
    this.told = { ...this.told, ...moved }
    for (const fn of this.listeners) fn()
  }

  /** An update's drain began, moved or ended: its part again, said at once. */
  drainMoved(): void {
    if (!this.started) return
    this.readDrain()
    this.tell()
  }

  private readDrain(): void {
    if (!this.deps.drain) return
    this.set('drain', { ...drainPart(this.deps.drain(), this.now()) } as NonNullable<HostFacts['drain']>)
  }

  /** The updater moved (a download, a restart begun, a failure) or its setting did: the docket part again. */
  docketMoved(): void {
    if (!this.started) return
    this.readDocket()
    this.tell()
  }

  private readDocket(): void {
    const updater = this.deps.updater?.() ?? {}
    this.set('docket', {
      at: this.now(),
      version: this.deps.docket.version,
      sha: this.deps.docket.sha ?? '',
      ...(updater.update ? { update: updater.update } : {}),
      ...(updater.whenIdle !== undefined ? { whenIdle: updater.whenIdle } : {}),
      ...(updater.deploys ? { deploys: true } : {})
    })
  }

  /** A leg started or ended a round here (`sync.now`): the sync part again, said at once when it moved. */
  syncMoved(): void {
    if (!this.started) return
    this.readSync()
    this.tell()
  }

  /** A checkouts round ended (checkouts.ts): that part and the sync records again, said at once when they moved. */
  checkoutsMoved(): void {
    if (!this.started) return
    this.readCheckouts()
    this.readSync()
    this.tell()
  }

  /** A Doctor read found an agent app's version moved (an install, an update): the apps part again. */
  appsMoved(): void {
    if (!this.started) return
    this.readApps()
    this.tell()
  }

  private readApps(): void {
    const versions = this.deps.apps?.()
    if (versions && Object.keys(versions).length) this.set('apps', { at: this.now(), versions: { ...versions } })
  }

  private readCheckouts(): void {
    const fact = this.deps.checkouts?.()
    if (fact) this.set('checkouts', fact)
  }

  private readSync(): void {
    if (!this.deps.sync) return
    let records: SyncStatus[]
    try {
      records = this.deps.sync()
    } catch {
      return
    }
    this.set('sync', { at: this.now(), records })
  }

  /** A read that did not move its part keeps the old one, stamp and all: a stamp is when the part last moved. */
  private set<K extends 'load' | 'pressure' | 'threads' | 'here' | 'has' | 'docket' | 'sync' | 'checkouts' | 'apps' | 'drain'>(name: K, now: NonNullable<HostFacts[K]>): void {
    const had = this.facts[name]
    if (!had || partMoved(name, had, now)) this.facts[name] = now
  }

  private readQuick(): void {
    const at = this.now()
    const a = this.deps.admission()
    const cpus = this.cpus()
    const totals = cpuTotals(cpus)
    const last = this.lastCpu
    this.lastCpu = totals
    const cores = cpus.length
    const cpu = last && totals.all > last.all ? ((totals.busy - last.busy) / (totals.all - last.all)) * cores : null
    const memTotal = a.memory.budgetMB * 2 ** 20
    const swap = this.deps.swap?.() ?? null
    const disk = this.deps.disk?.() ?? null
    const load1 = this.deps.load1 ? this.deps.load1() : undefined
    const load = { cores, cpu: cpu === null ? null : Math.round(cpu * 10) / 10, memUsed: Math.max(0, memTotal - a.memory.freeMB * 2 ** 20), memTotal }
    const beside = {
      ...(load1 === undefined ? {} : { load1: load1 === null ? null : Math.round(load1 * 10) / 10 }),
      ...(this.deps.lagMs ? { lagMs: Math.round(this.deps.lagMs()) } : {}),
      ...(swap ? { swapUsed: swap.used, swapTotal: swap.total } : {}),
      ...(disk ? { diskFree: disk.free, diskTotal: disk.total } : {})
    }
    const { memUsed, memTotal: total, ...seamed } = this.deps.override?.() ?? {}
    const numbers = { ...load, ...beside, ...seamed, ...(memUsed === undefined ? {} : { memUsed, memTotal: total ?? memTotal }) }
    // The table (shared/hostPressure.ts): what is short by this read's numbers. Each measure is said, or unsaid,
    // once two reads in a row agree on it, so memory steady at 97% is said while the loop's word comes and goes.
    const read = measuresOf(numbers)
    const before = this.tightRead
    const held = this.held
    this.held =
      held === null || before === null
        ? read
        : PRESSURE_ORDER.filter((what) => (read.includes(what) === before.includes(what) ? read.includes(what) : held.includes(what)))
    this.tight = said(this.held)
    this.tightRead = read
    this.set('load', { at, cores, cpu: numbers.cpu, memUsed: numbers.memUsed, memTotal: numbers.memTotal, tight: wireTight(this.tight) })
    const part: PressureFact = { at, what: this.tight, ...beside, ...seamed }
    this.set('pressure', part as NonNullable<HostFacts['pressure']>)
    this.set('threads', { at, running: a.running, waiting: a.queued, cap: a.cap, free: Math.max(0, a.cap - a.running) })
    const idle = this.deps.idleS?.() ?? null
    if (idle !== null) this.set('here', { at, here: !this.deps.away?.() && idle * 1000 < HERE_IDLE_MS })
    this.readSync()
  }

  /** Work mounts after the first read. Either the switch or the LifeOS session can change this fact. */
  workMoved(enabled: boolean, connected: boolean): void {
    this.work = enabled && connected
    if (!this.started) return
    this.readHas()
    this.tell()
  }

  private readHas(): void {
    this.set('has', { at: this.now(), ...this.deps.has(), work: this.work })
  }

  private readSlow(): void {
    this.readHas()
    this.readDocket()
    this.readCheckouts()
    this.readApps()
  }
}

/** The free and whole bytes of the disk a folder is on, for the `disk` read. */
export function diskOf(dir: string): { free: number; total: number } | null {
  try {
    const s = statfsSync(dir)
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }
  } catch {
    return null
  }
}

/**
 * A proof's seam: with `TEMP_CODE_TEST_PRESSURE_FILE` naming a JSON file, this computer says that file's numbers in
 * place of its own at each read (`{"memShare": 0.96, "lagMs": 700, "load1": 60, "cpu": 2}`, `cpu` in cores busy), so
 * two instances on one machine can stand for a tight computer and a free one (docs/agents/host-load.md "Tight,
 * measured"). Unset, as in every installed Docket, it reads nothing. It moves the fact a computer says of itself, never its admission.
 */
export function pressureSeam(file: string | undefined, read: (path: string) => string | null): HostFactsDeps['override'] {
  if (!file) return undefined
  return () => {
    try {
      const raw = JSON.parse(read(file) ?? 'null') as { cpu?: unknown; memShare?: unknown; lagMs?: unknown; load1?: unknown; memTotal?: unknown; diskFree?: unknown; diskTotal?: unknown } | null
      if (!raw || typeof raw !== 'object') return null
      const total = typeof raw.memTotal === 'number' ? raw.memTotal : os.totalmem()
      return {
        ...(typeof raw.cpu === 'number' ? { cpu: raw.cpu } : {}),
        ...(typeof raw.memShare === 'number' ? { memUsed: Math.round(raw.memShare * total), memTotal: total } : {}),
        ...(typeof raw.lagMs === 'number' ? { lagMs: raw.lagMs } : {}),
        ...(typeof raw.load1 === 'number' ? { load1: raw.load1 } : {}),
        ...(typeof raw.diskFree === 'number' ? { diskFree: raw.diskFree } : {}),
        ...(typeof raw.diskTotal === 'number' ? { diskTotal: raw.diskTotal } : {})
      }
    } catch {
      return null
    }
  }
}
