import { z } from 'zod'
import { LOAD_TIGHT, MEMORY_TIGHT } from './hostLoad'

/**
 * When a computer is tight, and when it has room to take another's work (docs/agents/host-load.md "Tight, measured").
 * One table, read by the computer itself when it says its load fact (server/hostFacts.ts) and by placement for the
 * words. The numbers come from the night of 2026-12-21 on the box: its slice at 93 of 96 GiB (97%), 12 GB of swap
 * full, a load of 60 to 266 on 32 cores (1.9 to 8.3 a core), and a loop that stalled 500 to 1,000 ms in every second,
 * for an hour, until the kernel ran out of memory. Each `tight` line sits well under that night and well over a
 * healthy day (a loop under 15 ms with 75 threads at work, admission.ts).
 *
 * `room` is lower than `tight` on purpose: a computer takes work moved off another only with room to spare, so two
 * computers near the line never pass a thread back and forth.
 */
export const PRESSURE = {
  /** Memory in use, as a share of the limit (the slice's `memory.high`/`max` on the box, else the machine). */
  memory: { tight: MEMORY_TIGHT, room: 0.75 },
  /** Swap in use as a share of the swap there is, counted only with memory past `withMemory`: a full swap beside
   *  free memory is old pages, not pressure. */
  swap: { tight: 0.9, withMemory: 0.8 },
  /** The one-minute load average for each core: past 1.5 work queues for a core. */
  load: { tight: LOAD_TIGHT, room: 1 },
  /** Cores busy, as a share of the cores. */
  cpu: { tight: 0.9, room: 0.7 },
  /** Docket's own event loop, in ms: the middle of the last 15 one-second worst delays (stalls.ts `sustainedLagMs`),
   *  so one long pause is not a tight computer and a loop behind in most seconds is. */
  lagMs: { tight: 250, room: 100 }
} as const

/** What is short. An open list on the wire: a newer Docket's word is kept and read as tight. */
export type Pressure = 'memory' | 'swap' | 'load' | 'cpu' | 'lag'

/** The numbers the table reads: a load fact, of which an older Docket sends only the first four. */
export interface PressureFacts {
  cores: number
  cpu: number | null
  memUsed: number
  memTotal: number
  load1?: number | null
  lagMs?: number
  swapUsed?: number
  swapTotal?: number
}

/**
 * The part of a computer's facts that says what is short in the table's words and the numbers `load` does not hold
 * (docs/agents/host-load.md "Host facts"). A part of its own, kept by a Docket that does not know it, so the load
 * part and the phone's contract stand as they were. Read every 15 s with the load, said when it moved (`pressureMoved`).
 */
export const PressureFactSchema = z.object({
  at: z.number(),
  /** What is short (`Pressure`), an open list: a newer Docket's word is kept and read as tight. */
  what: z.array(z.string()),
  /** The one-minute load average; null on Windows. */
  load1: z.number().nullable().optional(),
  /** Docket's own loop: the middle of its last 15 one-second worst delays, in ms (stalls.ts `sustainedLagMs`). */
  lagMs: z.number().optional(),
  /** Swap in use and the whole, in bytes, where the machine says them (Linux). */
  swapUsed: z.number().optional(),
  swapTotal: z.number().optional()
})
export type PressureFact = z.infer<typeof PressureFactSchema>

const lagBand = (ms: number): number => (ms >= PRESSURE.lagMs.tight ? 2 : ms > PRESSURE.lagMs.room ? 1 : 0)

/** The part moves when what is short changes, the load by a quarter of itself (at least 1), the loop when it crosses
 *  a line of the table or by a quarter second, the swap by a tenth of it. Smaller drift is not said. */
export function pressureMoved(a: PressureFact, b: PressureFact): boolean {
  if ((a.what ?? []).join() !== (b.what ?? []).join()) return true
  if ((a.load1 == null) !== (b.load1 == null) || Math.abs((a.load1 ?? 0) - (b.load1 ?? 0)) >= Math.max(1, (a.load1 ?? 0) / 4)) return true
  if (lagBand(a.lagMs ?? 0) !== lagBand(b.lagMs ?? 0) || Math.abs((a.lagMs ?? 0) - (b.lagMs ?? 0)) >= 250) return true
  return a.swapTotal !== b.swapTotal || Math.abs((a.swapUsed ?? 0) - (b.swapUsed ?? 0)) > (b.swapTotal ?? 0) / 10
}

/** A computer's numbers for the table and its words, out of its facts: the load part and the pressure part. Null with no load said. */
export function numbersOf(facts: { load?: (PressureFacts & { tight: readonly string[] }) | undefined; pressure?: unknown }): (PressureFacts & { tight: readonly string[]; pressure?: readonly string[] }) | null {
  if (!facts.load) return null
  const read = PressureFactSchema.safeParse(facts.pressure)
  if (!read.success) return facts.load
  const { what, load1, lagMs, swapUsed, swapTotal } = read.data
  return { ...facts.load, pressure: what, ...(load1 === undefined ? {} : { load1 }), ...(lagMs === undefined ? {} : { lagMs }), ...(swapUsed === undefined ? {} : { swapUsed }), ...(swapTotal === undefined ? {} : { swapTotal }) }
}

const share = (used: number, total: number): number => (total > 0 ? used / total : 0)

/**
 * Every measure past its line, each judged alone, in the table's order. The computer holds each over two reads
 * (hostFacts.ts) before `said` drops the ones another already says, so a queue that gives way to a full CPU and back
 * never leaves a tight computer unsaid.
 */
export function measuresOf(f: PressureFacts): Pressure[] {
  const out: Pressure[] = []
  const memory = share(f.memUsed, f.memTotal)
  if (memory >= PRESSURE.memory.tight) out.push('memory')
  if (memory >= PRESSURE.swap.withMemory && share(f.swapUsed ?? 0, f.swapTotal ?? 0) >= PRESSURE.swap.tight) out.push('swap')
  if ((f.lagMs ?? 0) >= PRESSURE.lagMs.tight) out.push('lag')
  if (f.cores > 0 && f.load1 != null && f.load1 / f.cores >= PRESSURE.load.tight) out.push('load')
  if (f.cores > 0 && f.cpu !== null && f.cpu / f.cores > PRESSURE.cpu.tight) out.push('cpu')
  return out
}

/** The measures as they are said: swap is not said beside memory, nor a full CPU beside a queue for it. */
export const said = (measures: readonly Pressure[]): Pressure[] =>
  measures.filter((m) => !(m === 'swap' && measures.includes('memory')) && !(m === 'cpu' && measures.includes('load')))

/** What is tight on a computer by its numbers, worst news first; empty when nothing is. */
export const pressureOf = (f: PressureFacts): Pressure[] => said(measuresOf(f))

/** Room to take work moved off another computer: every measure under its `room` line. A number not said is no bar. */
export function hasRoom(f: PressureFacts): boolean {
  if (share(f.memUsed, f.memTotal) > PRESSURE.memory.room) return false
  if ((f.lagMs ?? 0) > PRESSURE.lagMs.room) return false
  if (f.cores > 0 && f.load1 != null && f.load1 / f.cores > PRESSURE.load.room) return false
  if (f.cores > 0 && f.cpu !== null && f.cpu / f.cores > PRESSURE.cpu.room) return false
  return true
}

/** The two words every Docket reads (`load.tight`): swap is memory's, the load and the loop are the CPU's. */
export function wireTight(pressure: readonly Pressure[]): ('cpu' | 'memory')[] {
  const out: ('cpu' | 'memory')[] = []
  if (pressure.some((p) => p === 'cpu' || p === 'load' || p === 'lag')) out.push('cpu')
  if (pressure.some((p) => p === 'memory' || p === 'swap')) out.push('memory')
  return out
}

const percent = (n: number): string => `${Math.round(n * 100)}%`

/** One thing that is short, as the end of a sentence about the computer: "at 96% memory", "700 ms behind". */
function wordsOf(what: string, f: PressureFacts): string {
  switch (what) {
    case 'memory':
      return `at ${percent(share(f.memUsed, f.memTotal))} memory`
    case 'swap':
      return `at ${percent(share(f.memUsed, f.memTotal))} memory with its swap full`
    case 'lag':
      return `${Math.round(f.lagMs ?? 0)} ms behind`
    case 'load':
      return `at load ${Math.round(f.load1 ?? 0)} on ${f.cores} cores`
    case 'cpu':
      return f.cpu === null ? 'out of CPU' : `at ${percent(share(f.cpu, f.cores))} CPU`
    default:
      return 'busy'
  }
}

/**
 * Why a computer is tight, for a sentence that names it: "at 96% memory and 700 ms behind". `said` is what the
 * computer itself said (its `pressure` part's words, else `load.tight`); empty answers null. Take the numbers from
 * `numbersOf`.
 */
export function pressureWords(f: PressureFacts & { tight?: readonly string[]; pressure?: readonly string[] }): string | null {
  const said = f.pressure?.length ? f.pressure : (f.tight ?? [])
  if (!said.length) return null
  // An older Docket says only `cpu` or `memory`: both have words of their own.
  const parts = [...new Set(said.map((what) => wordsOf(what, f)))]
  return parts.length <= 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}
