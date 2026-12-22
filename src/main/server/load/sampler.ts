import { LOAD_ROWS, costWeight, type HostLoad, type LoadCost, type LoadPart } from '@shared/hostLoad'
import { procKey, rollUp, type LoadProc, type RollFacts } from './rollup'

/**
 * The host's load, read when someone asks (docs/agents/host-load.md "The
 * sampler"). Nothing runs while no one is looking: there is no timer here.
 * A read takes one look at the machine (a handful of small files on Linux,
 * the process table the guard already knows how to read; one `ps` on a Mac),
 * and CPU is the difference between two looks: the look before, when it is
 * young enough, else a second look a moment later. A read asked while one is
 * out shares it, and an answer younger than SHARE_MS is given again, so three
 * windows on one host cost one look.
 */

/** An answer this young is given again. */
export const SHARE_MS = 2_000
/** A look older than this is no base for CPU: the read takes two. */
export const BASE_MAX_MS = 30_000
/** The wait between the two looks of a first read. */
export const FIRST_GAP_MS = 700
/** Windows reads its process table through PowerShell, a second of work: no more often than this. */
export const WIN_TABLE_MS = 15_000

/** One look at the machine. */
export interface Look {
  /** When it was taken, on the wall clock: what the answer says. */
  at: number
  /** The never-stepping clock at the start of the look, when the machine's and the unit's CPU clocks were read. */
  clock: number
  /** The same clock once the process table was read: what a process's CPU is divided by. */
  procsClock: number
  /** The process table was read whole. When it was not, `procs` is empty and says nothing. */
  procsOk: boolean
  /** Every core's busy and whole time since boot, summed, in ms. */
  cpu: { busy: number; total: number }
  procs: LoadProc[]
  /**
   * Docket's cgroup: its CPU time in ms, its memory, and of it the files kept for it and the kernel's part; null off
   * Linux or outside a unit. The memory figures are the unit's, or the jobs group's when that group is the limit
   * (look.ts `groupLook`): always what the limit counts.
   */
  group: { cpuMs: number | null; memory: number | null; file: number | null; kernel: number | null } | null
  /** The limits above it, as HostLoad says them. */
  limit: HostLoad['limit']
  /** What is under the memory limit and not Docket's, by the limit's own count; null where there is none. */
  beside: number | null
  memory: { total: number; used: number }
  load: number | null
}

export interface SamplerDeps {
  platform: NodeJS.Platform
  cores: number
  /** The server's own pid. */
  server: number
  look(): Promise<Look>
  /** Harness pid → thread, now. */
  harness(): Map<number, string>
  /** The thread a process's environment names; null for none or where it cannot be read. Asked once per process. */
  markOf(pid: number): Promise<string | null>
  thread: RollFacts['thread']
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

/** One read whole: the look, the look its CPU is measured against, whose each process is, and the load it adds up to. */
export interface LoadSnapshot {
  look: Look
  base: Look
  harness: Map<number, string>
  marked: Map<number, string>
  answer: HostLoad
}

export class HostLoadSampler {
  private last: LoadSnapshot | null = null
  private out: Promise<LoadSnapshot> | null = null
  /** Each unowned process's mark, by `procKey`, kept while the process lives: an environment is read once. */
  private readonly marks = new Map<string, string | null>()

  constructor(private readonly deps: SamplerDeps) {}

  private clock(): number {
    return (this.deps.now ?? (() => performance.now()))()
  }

  read(): Promise<HostLoad> {
    return this.snapshot().then((s) => s.answer)
  }

  /** The read whole, for the book (running/book.ts): the same look `read` answers from, shared the same way. */
  snapshot(): Promise<LoadSnapshot> {
    if (this.last && this.clock() - this.last.look.clock < SHARE_MS) return Promise.resolve(this.last)
    this.out ??= this.sample().finally(() => {
      this.out = null
    })
    return this.out
  }

  private async sample(): Promise<LoadSnapshot> {
    let base = this.last && this.clock() - this.last.look.clock <= BASE_MAX_MS ? this.last.look : null
    if (!base) {
      base = await this.deps.look()
      await (this.deps.wait ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms))))(FIRST_GAP_MS)
    }
    const look = await this.deps.look()
    // One snapshot of the harnesses for both what is under them and whose they are.
    const harness = this.deps.harness()
    const marked = look.procsOk ? await this.marked(look.procs, harness) : new Map<number, string>()
    const answer = loadOf(look, base, { platform: this.deps.platform, cores: this.deps.cores, server: this.deps.server, harness, marked, thread: this.deps.thread })
    // A look whose table failed is kept as the base for the machine's clocks; the next table is compared with none.
    this.last = { look, base, harness, marked, answer }
    return this.last
  }

  /** The marks of Docket's processes that have no harness above them: read once each, forgotten when the process is gone. */
  private async marked(procs: readonly LoadProc[], harness: ReadonlyMap<number, string>): Promise<Map<number, string>> {
    const byPid = new Map(procs.map((p) => [p.pid, p]))
    const under = (p: LoadProc): boolean => {
      for (let at: LoadProc | undefined = p, hops = 0; at && hops < 64; at = byPid.get(at.ppid), hops++) if (harness.has(at.pid)) return true
      return false
    }
    const live = new Set<string>()
    const out = new Map<number, string>()
    for (const p of procs) {
      if (!p.own || p.pid === this.deps.server || under(p)) continue
      const key = procKey(p)
      live.add(key)
      if (!this.marks.has(key)) {
        // A read that fails is asked again at the next look; only an answer is kept.
        const thread = await this.deps.markOf(p.pid).catch(() => undefined)
        if (thread === undefined) continue
        this.marks.set(key, thread)
      }
      const thread = this.marks.get(key)
      if (thread) out.set(p.pid, thread)
    }
    for (const key of [...this.marks.keys()]) if (!live.has(key)) this.marks.delete(key)
    return out
  }
}

/** One answer from a look and the look before it. */
export function loadOf(
  look: Look,
  base: Look,
  facts: { platform: string; cores: number; server: number; harness: ReadonlyMap<number, string>; marked: ReadonlyMap<number, string>; thread: RollFacts['thread'] }
): HostLoad {
  const elapsedMs = look.clock - base.clock
  const whole = look.cpu.total - base.cpu.total
  const machineCpu = whole > 0 ? Math.max(0, ((look.cpu.busy - base.cpu.busy) / whole) * facts.cores) : null
  const memoryTotal = look.limit?.memory?.max ?? look.memory.total
  // A thread's row is asked for many times in a roll-up: once each.
  const known = new Map<string, ReturnType<RollFacts['thread']>>()
  const thread: RollFacts['thread'] = (id) => {
    if (!known.has(id)) known.set(id, facts.thread(id))
    return known.get(id)!
  }
  const tableMs = look.procsClock - base.procsClock
  const rolled = rollUp(look.procs, {
    server: facts.server,
    harness: facts.harness,
    marked: facts.marked,
    // Two tables both read whole are a base; anything less would make every process look new.
    prev: look.procsOk && base.procsOk && tableMs > 0 ? { cpuMs: new Map(base.procs.flatMap((p) => (p.cpuMs === null ? [] : [[procKey(p), p.cpuMs] as const]))), elapsedMs: tableMs } : null,
    thread,
    wholes: { cores: facts.cores, memory: memoryTotal }
  })
  const breakdown = look.procsOk
  const parts: LoadPart[] = breakdown ? [...rolled.parts] : []
  const costs: LoadCost[] = breakdown ? [...rolled.costs] : []
  // Under a memory limit Docket's memory is what the limit counts for its unit; the unit says how much of that is files
  // the system keeps for it and what the kernel holds for it, which no process's resident memory shows.
  const underLimit = !!look.limit?.memory && look.group?.memory != null
  if (underLimit && breakdown) {
    const add = (kind: 'cache' | 'kernel' | 'other', name: string, memory: number | null | undefined): void => {
      if (!memory || memory <= 0) return
      parts.push({ kind, cpu: null, memory, processes: 0 })
      costs.push({ name, kind, cpu: null, memory })
    }
    add('cache', 'File cache', look.group?.file)
    add('kernel', 'Kernel memory', look.group?.kernel)
    add('other', 'Other programs', look.beside)
  }
  // The unit's own CPU clock is exact where there is one: it counts a process that came and went between two looks.
  const groupCpu = look.group?.cpuMs != null && base.group?.cpuMs != null && elapsedMs > 0 ? Math.max(0, (look.group.cpuMs - base.group.cpuMs) / elapsedMs) : null
  const round = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100)
  const wholes = { cores: facts.cores, memory: memoryTotal }
  return {
    at: look.at,
    platform: facts.platform,
    machine: { cores: facts.cores, load: look.load === null ? null : Math.round(look.load * 100) / 100, cpu: round(machineCpu), memory: look.memory },
    limit: look.limit,
    docket: { cpu: round(groupCpu ?? (breakdown ? rolled.docket.cpu : null)), memory: underLimit ? look.group!.memory! : breakdown ? rolled.docket.memory : null },
    breakdown,
    parts: parts.sort((a, b) => b.memory - a.memory),
    costs: costs.sort((a, b) => costWeight(b, wholes) - costWeight(a, wholes)).slice(0, LOAD_ROWS),
    threads: breakdown ? rolled.threads : [],
    batches: breakdown ? rolled.batches : []
  }
}
