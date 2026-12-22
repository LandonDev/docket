import { z } from 'zod'
import type { HostPresence } from './contract-relay'
import type { HostMark } from './hostOrder'
import { CheckoutsFactSchema } from './checkouts'
import { sameBesidesStamp } from './hostFactsMerge'
import { PRESSURE } from './hostPressure'

// What each computer says about itself beside its presence (docs/agents/host-load.md "Host facts"): an open record of
// named parts, each stamped by the host's clock when it was read. A host sends a part only when it moved
// (`factsMoved`), so an idle computer sends nothing new; the box keeps the newest of each part per computer and
// answers them with `hosts.facts`. Later lanes add parts (kind, sync, setup): a reader keeps a part it
// does not know and ignores it.

const Stamp = z.number()

/** CPU and memory, read every 15 s and sent when they moved past `loadMoved`'s steps. */
export const LoadFactSchema = z.object({
  at: Stamp,
  cores: z.number().int(),
  /** Cores busy over the last read; null on the first read. */
  cpu: z.number().nullable(),
  /** Bytes in use and the whole, against the host's limit where it has one. */
  memUsed: z.number(),
  memTotal: z.number(),
  /** What is short now, in the two words every Docket reads: memory (and swap), or the CPU (cores busy, the load a
   *  core, the loop behind). The table is shared/hostPressure.ts `PRESSURE`. */
  tight: z.array(z.enum(['cpu', 'memory'])),
  /** The same in the table's own words (`Pressure`), an open list. Absent from an older Docket: `tight` stands. */
  pressure: z.array(z.string()).optional(),
  /** The one-minute load average; null on Windows, absent from an older Docket. */
  load1: z.number().nullable().optional(),
  /** Docket's own loop: the middle of its last 15 one-second worst delays, in ms (stalls.ts `sustainedLagMs`). */
  lagMs: z.number().optional(),
  /** Swap in use and the whole, in bytes, where the machine says them (Linux). */
  swapUsed: z.number().optional(),
  swapTotal: z.number().optional()
})
export type LoadFact = z.infer<typeof LoadFactSchema>

/** Docket's threads here: running, waiting for a slot, the cap, and the slots free to the computer it is said to. */
export const ThreadsFactSchema = z.object({
  at: Stamp,
  running: z.number().int(),
  waiting: z.number().int(),
  cap: z.number().int(),
  /** Slots a thread from the computer it was told to may still take here: the lower of that computer's cross-host
   *  room and the cap's. A computer's own row says the cap's alone. */
  free: z.number().int()
})
export type ThreadsFact = z.infer<typeof ThreadsFactSchema>

/** Whether he is at this computer: awake, unlocked, and touched in the last `HERE_IDLE_MS`. Absent where there is no
 *  one to be at (the box). */
export const HereFactSchema = z.object({ at: Stamp, here: z.boolean() })
export type HereFact = z.infer<typeof HereFactSchema>

/** What the computer has, read at boot, on focus and every 10 minutes. */
export const HasFactSchema = z.object({
  at: Stamp,
  /** A screen to work on (not a headless host). */
  display: z.boolean(),
  /** The computer-use service with both grants (Accessibility and Screen Recording), where the platform has one. */
  computer: z.boolean(),
  /** Work is on and LifeOS is connected. Older hosts say nothing about Work. */
  work: z.boolean().optional()
})
export type HasFact = z.infer<typeof HasFactSchema>

/** Its updater (plan one's D2): a release or quick update on its way, waiting for a restart, installing, or failed and
 *  why. Absent: nothing newer is known. */
export const DocketUpdateSchema = z.object({
  phase: z.enum(['downloading', 'waiting', 'installing', 'failed']),
  /** The release (1.0.N) or the quick update's release number, said as "release N". */
  version: z.string().optional(),
  /** Quick: a code-only update, not a release. */
  quick: z.boolean().optional(),
  /** Why the last install or download failed, in the updater's words. */
  why: z.string().optional()
})
export type DocketUpdate = z.infer<typeof DocketUpdateSchema>

/** The Docket this computer runs, and its updater's state. `whenIdle`: it installs a waiting update by itself once
 *  idle (absent where it cannot update: a dev build, the box). */
export const DocketFactSchema = z.object({
  at: Stamp,
  version: z.string(),
  sha: z.string(),
  update: DocketUpdateSchema.optional(),
  whenIdle: z.boolean().optional()
})
export type DocketFact = z.infer<typeof DocketFactSchema>

/** Each agent app's version on this computer as its Doctor last read them (claude, codex, muse, antigravity, cursor),
 *  only apps found: what a row like GPT-6.3 Astra needs (Codex 0.177.0) is judged per computer from it. A slow part. */
export const AppsFactSchema = z.object({ at: Stamp, versions: z.record(z.string(), z.string()) })
export type AppsFact = z.infer<typeof AppsFactSchema>

/** A part a later lane adds: stamped, otherwise kept as it came. */
const AnyPartSchema = z.looseObject({ at: Stamp })

/** A part that does not read (a later lane's change of shape) is dropped alone: it never refuses the presence or the
 *  register it rides on. */
const part = <S extends z.ZodType>(schema: S) => schema.optional().catch(undefined)

export const HostFactsSchema = z
  .object({
    load: part(LoadFactSchema),
    threads: part(ThreadsFactSchema),
    here: part(HereFactSchema),
    has: part(HasFactSchema),
    docket: part(DocketFactSchema),
    /** Linked checkouts (L4, shared/checkouts.ts), a slow part. */
    checkouts: part(CheckoutsFactSchema),
    /** Agent apps' versions, a slow part. */
    apps: part(AppsFactSchema)
  })
  .catchall(part(AnyPartSchema))
export type HostFacts = z.infer<typeof HostFactsSchema>

/** How often the quick parts (load, threads, here) are read; a read that moved nothing sends nothing. */
export const QUICK_FACTS_MS = 15_000
/** How often the slow parts (has, docket, checkouts, apps) are read besides boot and focus. */
export const SLOW_FACTS_MS = 10 * 60_000
/** He is at a computer touched within this long (the 120 s idle rule). */
export const HERE_IDLE_MS = 120_000
/** CPU is tight past this share of the cores (the table's line). */
export const TIGHT_CPU = PRESSURE.cpu.tight

/** A load moves when what is tight or the cores change, CPU by a tenth of the cores (at least one core), or memory by
 *  a twentieth of the whole. Smaller drift is noise nobody acts on. */
function loadMoved(a: LoadFact, b: LoadFact): boolean {
  if (a.cores !== b.cores || a.tight.join() !== b.tight.join()) return true
  if ((a.cpu === null) !== (b.cpu === null)) return true
  if (a.cpu !== null && b.cpu !== null && Math.abs(a.cpu - b.cpu) >= Math.max(1, b.cores / 10)) return true
  if (a.memTotal !== b.memTotal || Math.abs(a.memUsed - b.memUsed) >= b.memTotal / 20) return true
  if ((a.pressure ?? []).join() !== (b.pressure ?? []).join()) return true
  // The numbers behind the words: the load by a quarter of the cores, the loop when it crosses a line of the table
  // or by a quarter second, the swap by a tenth of it.
  if (Math.abs((a.load1 ?? 0) - (b.load1 ?? 0)) >= Math.max(1, b.cores / 4)) return true
  const band = (ms: number): number => (ms >= PRESSURE.lagMs.tight ? 2 : ms > PRESSURE.lagMs.room ? 1 : 0)
  if (band(a.lagMs ?? 0) !== band(b.lagMs ?? 0) || Math.abs((a.lagMs ?? 0) - (b.lagMs ?? 0)) >= 250) return true
  return a.swapTotal !== b.swapTotal || Math.abs((a.swapUsed ?? 0) - (b.swapUsed ?? 0)) >= (b.swapTotal ?? 0) / 10 + 1
}

// The pure helpers a window's first paint reads live in a leaf with no zod (hostFactsMerge.ts).
export { inHisOrder, mergeFacts } from './hostFactsMerge'

/** The stamps inside a part's list that move at every round, the list's field first: a sync record's last round and
 *  try, a checkout's last fetch. */
const INNER_STAMPS: Record<string, [list: string, stamps: string[]]> = { sync: ['records', ['at', 'tried']], checkouts: ['rows', ['fetchedAt']] }

/** A part with its inner stamps taken out, and the newest of them. */
function innerOf(part: { at: number }, [list, stamps]: [string, string[]]): { body: string; newest: number } {
  let newest = 0
  const items = ((part as Record<string, unknown>)[list] as Record<string, unknown>[] | undefined) ?? []
  const bare = items.map((item) => {
    const out = { ...item }
    for (const k of stamps) {
      if (typeof out[k] === 'number') newest = Math.max(newest, out[k] as number)
      delete out[k]
    }
    return out
  })
  return { body: JSON.stringify({ ...part, at: 0, [list]: bare }), newest }
}

/** Whether a part read now differs from the one last sent: what is worth sending. A round that only moved the inner
 *  stamps (synced again, nothing else changed) is said once they are `SLOW_FACTS_MS` past the ones sent, so "last
 *  synced" is never more than ten minutes behind and an idle computer says nothing between. */
export function partMoved(name: string, sent: { at: number } | undefined, now: { at: number }): boolean {
  if (!sent) return true
  if (name === 'load') return loadMoved(sent as LoadFact, now as LoadFact)
  const inner = INNER_STAMPS[name]
  if (!inner) return !sameBesidesStamp(sent, now)
  const a = innerOf(sent, inner)
  const b = innerOf(now, inner)
  return a.body !== b.body || b.newest - a.newest >= SLOW_FACTS_MS
}

/** The parts of `now` that moved since `sent`, or null when none did. */
export function factsMoved(sent: HostFacts, now: HostFacts): HostFacts | null {
  const moved: HostFacts = {}
  let any = false
  for (const [name, part] of Object.entries(now)) {
    if (part && partMoved(name, sent[name], part)) {
      moved[name] = part
      any = true
    }
  }
  return any ? moved : null
}

/** A computer as `hosts.facts` answers it: its presence as the box sees it, and its newest facts. `own` marks the
 *  answering host's own row, whose link is always up. */
export type HostEntry = HostPresence & { facts: HostFacts; own?: true }
/** `hosts.facts`: every computer this host knows, and his order of them (environment ids, first is first). */
/** `marks`: his mark for each computer (hostOrder.ts `HostMark`); absent from an older host. */
export type HostsAnswer = { hosts: HostEntry[]; order: string[]; marks?: Record<string, HostMark> }

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const HostFactsRequestSchemas = [
  /** → HostsAnswer. The asking socket hears the `hosts` and `hosts-order` pushes from then on. */
  request('hosts.facts', z.object({}).optional()),
  /** → { ok: true }. The socket stops hearing them (the phone's Computers, closed); its closing does the same. */
  request('hosts.unwatch', z.object({}).optional())
] as const

/** What a computer runs, a fact of its sentence on Overview: "3 of 8 threads running, 2 waiting". */
export function threadsWords(t: Pick<ThreadsFact, 'running' | 'waiting' | 'cap'>): string {
  const head = t.running === 0 && t.waiting === 0 ? 'No threads running' : `${t.running} of ${t.cap} threads running`
  return t.waiting > 0 ? `${head}, ${t.waiting} waiting` : head
}
