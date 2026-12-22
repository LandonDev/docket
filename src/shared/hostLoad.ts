import { z } from 'zod'

// What a computer's CPU and memory are doing, and Docket's part of it
// (docs/agents/host-load.md): one read a client asks of any host it is
// linked to, `load.get`, sampled only when asked (src/main/server/load/).
// The Load page reads it every few seconds while it is on screen.

/**
 * What Docket's share is made of:
 * - `docket`: the server itself and its own helpers (the gateway, the add-on host, a window, language servers)
 * - `harness`: the agent apps, one process per thread (Claude Code, Codex, Muse)
 * - `helper`: MCP servers, a thread's own and the add-ons'
 * - `job`: what a thread runs (a typecheck, tests, a build, a shell)
 * - `instance`: dev instances and browsers a thread started
 * - `vm`: virtual machines (the Windows VMs)
 * - `cache`: files the system keeps in memory for Docket's processes, counted against its limit (Linux)
 * - `kernel`: what the kernel holds for Docket's processes, counted against its limit (Linux)
 * - `other`: other programs of this user that are not Docket's
 */
export const LOAD_KINDS = ['docket', 'harness', 'helper', 'job', 'instance', 'vm', 'cache', 'kernel', 'other'] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

/** Cores busy (1.8 is one core and four fifths of another); null where the computer cannot say (a first look, Windows per process). */
const Cpu = z.number().nullable()
/** Bytes resident. */
const Memory = z.number()

export const LoadPartSchema = z.object({ kind: z.enum(LOAD_KINDS), cpu: Cpu, memory: Memory, processes: z.number() })
export type LoadPart = z.infer<typeof LoadPartSchema>

export const LoadCostSchema = z.object({
  /** What it is, in words: "Typecheck", "Windows VM", "MCP servers", "java". */
  name: z.string(),
  kind: z.enum(LOAD_KINDS),
  cpu: Cpu,
  memory: Memory,
  /** The thread whose it is, when it is one thread's. */
  threadId: z.string().optional(),
  threadTitle: z.string().optional(),
  /** Its master's title, when the thread is one of a batch. */
  batch: z.string().optional(),
  /** How many threads share it, when it is many threads' (every agent app, every MCP server). */
  threads: z.number().optional()
})
export type LoadCost = z.infer<typeof LoadCostSchema>

export const LoadThreadSchema = z.object({
  threadId: z.string(),
  title: z.string(),
  masterId: z.string().optional(),
  batch: z.string().optional(),
  cpu: Cpu,
  memory: Memory
})
export type LoadThread = z.infer<typeof LoadThreadSchema>

export const LoadBatchSchema = z.object({ masterId: z.string(), title: z.string(), threads: z.number(), cpu: Cpu, memory: Memory })
export type LoadBatch = z.infer<typeof LoadBatchSchema>

const Of = z.object({ used: z.number(), max: z.number() })
/** A memory limit: its count, its ceiling, and of the count what the system can take back at need (inactive files). */
const MemoryOf = Of.extend({ reclaimable: z.number().optional() })

export const HostLoadSchema = z.object({
  /** When it was read, epoch ms on the host's clock. */
  at: z.number(),
  platform: z.string(),
  machine: z.object({
    cores: z.number(),
    /** The one-minute load average; null on Windows. */
    load: z.number().nullable(),
    /** Cores busy across the machine. */
    cpu: Cpu,
    memory: z.object({ total: z.number(), used: z.number() })
  }),
  /**
   * The ceiling this user's programs run under, where there is one tighter than the machine (the box's agents
   * slice): its memory against its limit, its process slots against the cap. Null on a Mac or a PC.
   */
  limit: z.object({ name: z.string(), memory: MemoryOf.nullable(), pids: Of.nullable() }).nullable(),
  /**
   * Docket's own share. Its memory is in the terms of the whole it is drawn in: under a limit, what the limit counts
   * (Docket's unit, or its jobs group alone where that group is the limit: the host's own group is outside it).
   * Null where it could not be read (no process table and no limit).
   */
  docket: z.object({ cpu: Cpu, memory: Memory.nullable() }),
  /** Whether the process table was read: when false, parts, costs, threads and batches are empty and say nothing. */
  breakdown: z.boolean(),
  parts: z.array(LoadPartSchema),
  /** The biggest costs by name, worst first. */
  costs: z.array(LoadCostSchema),
  /** Each thread's whole cost (its agent app, MCP servers, jobs, instances), biggest first. */
  threads: z.array(LoadThreadSchema),
  batches: z.array(LoadBatchSchema)
})
export type HostLoad = z.infer<typeof HostLoadSchema>

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const HostLoadRequestSchemas = [
  /** → HostLoad. */
  request('load.get', z.object({}).optional())
] as const

/** How many costs, threads and batches an answer carries at most. */
export const LOAD_ROWS = 24

/** The memory whole a host's meter is drawn against: its limit where it has one, else the machine. */
export const memoryWhole = (load: Pick<HostLoad, 'machine' | 'limit'>): { used: number; total: number } =>
  load.limit?.memory ? { used: load.limit.memory.used, total: load.limit.memory.max } : { used: load.machine.memory.used, total: load.machine.memory.total }

const GB = 1024 ** 3
const MB = 1024 ** 2

/** A size in the figure's own words: "84 GB", "2.1 GB", "412 MB". */
export function sizeWords(bytes: number): string {
  if (bytes >= 10 * GB) return `${Math.round(bytes / GB)} GB`
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`
  return `${Math.round(bytes / MB)} MB`
}

/** "84 of 90 GB": one unit, said once. Both in GB once the whole is a gigabyte or more. */
export function ofWords(used: number, total: number): string {
  if (total < GB) return `${Math.round(used / MB)} of ${Math.round(total / MB)} MB`
  const figure = (bytes: number): string => (total >= 10 * GB ? String(Math.round(bytes / GB)) : (bytes / GB).toFixed(1))
  return `${figure(used)} of ${figure(total)} GB`
}

/** Cores busy as a figure: "19.8", "0.4", "0". */
export const coresFigure = (cores: number): string => (cores >= 100 ? String(Math.round(cores)) : cores < 0.05 ? '0' : cores.toFixed(1))

/** Cores in a right-aligned column of tenths: "0.0", never a bare "0" whose digit stands under the others' tenths. */
export const coresColumn = (cores: number): string => (cores < 0.05 ? '0.0' : coresFigure(cores))

/** "1 core", "1.8 cores", "0 cores". */
export const coresWords = (cores: number): string => (coresFigure(cores) === '1.0' ? '1 core' : `${coresFigure(cores)} cores`)

export const MEMORY_TIGHT = 0.9
export const PIDS_TIGHT = 0.8
export const CPU_TIGHT = 0.95
/** A load average this many times the cores is a queue, whatever the busy figure says. */
export const LOAD_TIGHT = 1.5

/** One thing that is tight on a host: the whole sentence, and the words alone for where its figures already stand beside it. */
export interface TightFact {
  what: 'memory' | 'pids' | 'load' | 'cpu'
  words: string
  short: string
}

/** What is tight on a host, worst news first; empty when nothing is. */
export function tightFacts(load: Pick<HostLoad, 'machine' | 'limit'>): TightFact[] {
  const out: TightFact[] = []
  const memory = memoryWhole(load)
  // Inactive files under a limit are taken back before anything is throttled: they are no pressure.
  const pressing = memory.used - (load.limit?.memory?.reclaimable ?? 0)
  if (memory.total > 0 && pressing / memory.total >= MEMORY_TIGHT) {
    const short = load.limit?.memory ? 'Memory limit nearly reached' : 'Memory nearly full'
    out.push({ what: 'memory', short, words: `${short}: ${ofWords(memory.used, memory.total)}` })
  }
  const pids = load.limit?.pids
  if (pids && pids.max > 0 && pids.used / pids.max >= PIDS_TIGHT) {
    const words = `Process slots nearly full: ${pids.used.toLocaleString('en-US')} of ${pids.max.toLocaleString('en-US')}`
    out.push({ what: 'pids', short: words, words })
  }
  const { cores, cpu, load: average } = load.machine
  if (average !== null && cores > 0 && average >= cores * LOAD_TIGHT) out.push({ what: 'load', short: 'CPU overloaded', words: `CPU overloaded: load ${Math.round(average)} on ${cores} cores` })
  else if (cpu !== null && cores > 0 && cpu / cores >= CPU_TIGHT) out.push({ what: 'cpu', short: 'CPU full', words: `CPU full: ${coresFigure(cpu)} of ${cores} cores busy` })
  return out
}

/** What is tight on a host, in plain words ("Memory nearly full: 84 of 90 GB"). */
export const tightWords = (load: Pick<HostLoad, 'machine' | 'limit'>): string[] => tightFacts(load).map((fact) => fact.words)

/** A kind in the list's words. */
export const LOAD_KIND_WORDS: Record<LoadKind, string> = {
  docket: 'Docket itself',
  harness: 'Agent apps',
  helper: 'MCP servers',
  job: 'Jobs',
  instance: 'Dev instances and browsers',
  vm: 'Virtual machines',
  cache: 'File cache',
  kernel: 'Kernel memory',
  other: 'Other programs'
}

/** How bad a cost is: its larger share of the two wholes, so the list reads worst first whichever is short. */
export const costWeight = (cost: { cpu: number | null; memory: number }, wholes: { cores: number; memory: number }): number =>
  Math.max(wholes.memory > 0 ? cost.memory / wholes.memory : 0, wholes.cores > 0 && cost.cpu !== null ? cost.cpu / wholes.cores : 0)
