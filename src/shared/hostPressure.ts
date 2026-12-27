// No zod here: the window's start of a thread reads it in the first paint (shared/hostRoom.ts).
export const MEMORY_TIGHT = 0.9
/** A load average this many times the cores is a queue, whatever the busy figure says. */
export const LOAD_TIGHT = 1.5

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
  lagMs: { tight: 250, room: 100 },
  /** The disk Docket's data and the checkouts are on: free bytes under a quarter of it, 200 GB at most, count as used
   *  (`diskShare`). Tight is 10 GB of those 200: a build or a checkout may not end there. */
  disk: { tight: 0.95, room: 0.85, spare: 200 * 10 ** 9 }
} as const

/** What is short. An open list on the wire: a newer Docket's word is kept and read as tight. */
export type Pressure = 'memory' | 'swap' | 'load' | 'cpu' | 'lag' | 'disk'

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
  diskFree?: number
  diskTotal?: number
}

/**
 * The part of a computer's facts that says what is short in the table's words and the numbers `load` does not hold
 * (docs/agents/host-load.md "Host facts"). A part of its own, kept by a Docket that does not know it, so the load
 * part and the phone's contract stand as they were. Read every 15 s with the load, said when it moved (`pressureMoved`).
 */
export interface PressureFact {
  at: number
  /** What is short (`Pressure`), an open list: a newer Docket's word is kept and read as tight. */
  what: string[]
  /** The one-minute load average; null on Windows. */
  load1?: number | null
  /** Docket's own loop: the middle of its last 15 one-second worst delays, in ms (stalls.ts `sustainedLagMs`). */
  lagMs?: number
  /** Swap in use and the whole, in bytes, where the machine says them (Linux). */
  swapUsed?: number
  swapTotal?: number
  /** The disk of Docket's data, in bytes: free and whole. */
  diskFree?: number
  diskTotal?: number
}

/** A pressure part off the wire, each number that is one; null where it is no such part. */
function readPressure(raw: unknown): Omit<PressureFact, 'at'> | null {
  const r = raw as Partial<Record<keyof PressureFact, unknown>> | null | undefined
  if (!r || typeof r !== 'object' || !Array.isArray(r.what) || !r.what.every((w) => typeof w === 'string')) return null
  const out: Omit<PressureFact, 'at'> = { what: r.what }
  for (const key of ['lagMs', 'swapUsed', 'swapTotal', 'diskFree', 'diskTotal'] as const) if (typeof r[key] === 'number') out[key] = r[key]
  if (typeof r.load1 === 'number' || r.load1 === null) out.load1 = r.load1
  return out
}

const lagBand = (ms: number): number => (ms >= PRESSURE.lagMs.tight ? 2 : ms > PRESSURE.lagMs.room ? 1 : 0)

/** The part moves when what is short changes, the load by a quarter of itself (at least 1), the loop when it crosses
 *  a line of the table or by a quarter second, the swap by a tenth of it, the disk's free part by 5 GB or a twentieth of itself. Smaller drift is not said. */
export function pressureMoved(a: PressureFact, b: PressureFact): boolean {
  if ((a.what ?? []).join() !== (b.what ?? []).join()) return true
  if ((a.load1 == null) !== (b.load1 == null) || Math.abs((a.load1 ?? 0) - (b.load1 ?? 0)) >= Math.max(1, (a.load1 ?? 0) / 4)) return true
  if (lagBand(a.lagMs ?? 0) !== lagBand(b.lagMs ?? 0) || Math.abs((a.lagMs ?? 0) - (b.lagMs ?? 0)) >= 250) return true
  if (a.diskTotal !== b.diskTotal || Math.abs((a.diskFree ?? 0) - (b.diskFree ?? 0)) >= Math.max(5e9, (a.diskFree ?? 0) / 20)) return true
  return a.swapTotal !== b.swapTotal || Math.abs((a.swapUsed ?? 0) - (b.swapUsed ?? 0)) > (b.swapTotal ?? 0) / 10
}

/** A computer's numbers for the table and its words, out of its facts: the load part and the pressure part. Null with no load said. */
export function numbersOf(facts: { load?: (PressureFacts & { tight: readonly string[] }) | undefined; pressure?: unknown }): (PressureFacts & { tight: readonly string[]; pressure?: readonly string[] }) | null {
  if (!facts.load) return null
  const read = readPressure(facts.pressure)
  if (!read) return facts.load
  const { what, ...numbers } = read
  return { ...facts.load, ...numbers, pressure: what }
}

const share = (used: number, total: number): number => (total > 0 ? used / total : 0)

/** How much of the disk's spare room is gone, 0 to 1; null where a computer does not say its disk. A disk three quarters
 *  full, or with 200 GB free, is as good as an empty one. */
export function diskShare(f: Pick<PressureFacts, 'diskFree' | 'diskTotal'>): number | null {
  if (f.diskFree === undefined || !f.diskTotal) return null
  return Math.min(1, Math.max(0, 1 - f.diskFree / Math.min(PRESSURE.disk.spare, f.diskTotal / 4)))
}

/**
 * How full a computer is against its own size: the measure nearest its end, of memory, the CPU (cores busy or the queue
 * for them), threads for its cores, and the disk. 0 is empty; past 1 work queues.
 * Placement and the mover read this one number, so both send work to the same computer (hostRoom.ts `roomiest`).
 */
export function fullness(f: PressureFacts, running?: number): { share: number; words: string } {
  const cpu = f.cores > 0 ? Math.max((f.cpu ?? 0) / f.cores, (f.load1 ?? 0) / f.cores) : 0
  const disk = diskShare(f)
  const parts: { share: number; words: string }[] = [
    { share: share(f.memUsed, f.memTotal), words: `memory ${percent(share(f.memUsed, f.memTotal))}` },
    { share: cpu, words: `CPU ${percent(cpu)}` },
    ...(running !== undefined && f.cores > 0 ? [{ share: running / f.cores, words: `${running} thread${running === 1 ? '' : 's'} on ${f.cores} cores` }] : []),
    ...(disk === null ? [] : [{ share: disk, words: `${gb(f.diskFree!)} of disk left` }])
  ]
  return parts.reduce((a, b) => (b.share > a.share ? b : a))
}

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
  if ((diskShare(f) ?? 0) >= PRESSURE.disk.tight) out.push('disk')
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
  if ((diskShare(f) ?? 0) > PRESSURE.disk.room) return false
  return true
}

/** The two words every Docket reads (`load.tight`): swap is memory's, the load and the loop are the CPU's. A full disk has
 *  neither: it is said in `pressure` alone, which placement reads (`isTight`). */
export function wireTight(pressure: readonly Pressure[]): ('cpu' | 'memory')[] {
  const out: ('cpu' | 'memory')[] = []
  if (pressure.some((p) => p === 'cpu' || p === 'load' || p === 'lag')) out.push('cpu')
  if (pressure.some((p) => p === 'memory' || p === 'swap')) out.push('memory')
  return out
}

/** Tight by its own word: `load.tight` as every Docket says it, or a word of `pressure` those two do not carry. */
export const isTight = (facts: Parameters<typeof numbersOf>[0]): boolean => {
  const f = numbersOf(facts)
  return !!f && (f.tight.length > 0 || !!f.pressure?.length)
}

const percent = (n: number): string => `${Math.round(n * 100)}%`
const gb = (bytes: number): string => `${Math.round(bytes / 10 ** 9)} GB`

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
    case 'disk':
      return f.diskFree === undefined ? 'out of disk' : `down to ${gb(f.diskFree)} of disk`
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
