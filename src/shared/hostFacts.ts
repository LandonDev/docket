import { z } from 'zod'
import type { HostPresence } from './contract-relay'

// What each computer says about itself beside its presence (docs/agents/host-load.md "Host facts"): an open record of
// named parts, each stamped by the host's clock when it was read. A host sends a part only when it moved
// (`factsMoved`), so an idle computer sends nothing new; the box keeps the newest of each part per computer and
// answers them with `hosts.facts`. Later lanes add parts (kind, apps, sync, setup, checkouts): a reader keeps a part it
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
  /** What is short now: CPU (busy past `TIGHT_CPU` of its cores) or memory (free below the admission floor). */
  tight: z.array(z.enum(['cpu', 'memory']))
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
  computer: z.boolean()
})
export type HasFact = z.infer<typeof HasFactSchema>

/** The Docket this computer runs. */
export const DocketFactSchema = z.object({ at: Stamp, version: z.string(), sha: z.string() })
export type DocketFact = z.infer<typeof DocketFactSchema>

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
    docket: part(DocketFactSchema)
  })
  .catchall(part(AnyPartSchema))
export type HostFacts = z.infer<typeof HostFactsSchema>

/** How often the quick parts (load, threads, here) are read; a read that moved nothing sends nothing. */
export const QUICK_FACTS_MS = 15_000
/** How often the slow parts (has, docket) are read besides boot and focus. */
export const SLOW_FACTS_MS = 10 * 60_000
/** He is at a computer touched within this long (the 120 s idle rule). */
export const HERE_IDLE_MS = 120_000
/** CPU is tight past this share of the cores. */
export const TIGHT_CPU = 0.9

/** A load moves when what is tight or the cores change, CPU by a tenth of the cores (at least one core), or memory by
 *  a twentieth of the whole. Smaller drift is noise nobody acts on. */
function loadMoved(a: LoadFact, b: LoadFact): boolean {
  if (a.cores !== b.cores || a.tight.join() !== b.tight.join()) return true
  if ((a.cpu === null) !== (b.cpu === null)) return true
  if (a.cpu !== null && b.cpu !== null && Math.abs(a.cpu - b.cpu) >= Math.max(1, b.cores / 10)) return true
  return a.memTotal !== b.memTotal || Math.abs(a.memUsed - b.memUsed) >= b.memTotal / 20
}

const { stringify } = JSON
const sameBesidesStamp = (a: { at: number }, b: { at: number }): boolean =>
  stringify({ ...a, at: 0 }) === stringify({ ...b, at: 0 })

/** Whether a part read now differs from the one last sent: what is worth sending. */
export function partMoved(name: string, sent: { at: number } | undefined, now: { at: number }): boolean {
  if (!sent) return true
  if (name === 'load') return loadMoved(sent as LoadFact, now as LoadFact)
  return !sameBesidesStamp(sent, now)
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

/** Part by part, the newer stamp wins; a part only one side has is kept, and one no newer keeps the old object. A
 *  part's stamp is when it last moved (hostFacts.ts keeps a part that did not), so a reader re-renders on a change.
 *  The same stamp with another body is taken too: `threads.free` is worked out per link at send time, so it moves
 *  under the stamp of the read it rides on. */
export function mergeFacts(old: HostFacts, next: HostFacts): HostFacts {
  const out: HostFacts = { ...old }
  for (const [name, part] of Object.entries(next)) {
    const had = out[name]
    if (part && (!had || part.at > had.at || (part.at === had.at && !sameBesidesStamp(had, part)))) out[name] = part
  }
  return out
}

/** A computer as `hosts.facts` answers it: its presence as the box sees it, and its newest facts. `own` marks the
 *  answering host's own row, whose link is always up. */
export type HostEntry = HostPresence & { facts: HostFacts; own?: true }
/** `hosts.facts`: every computer this host knows, and his order of them (environment ids, first is first). */
export type HostsAnswer = { hosts: HostEntry[]; order: string[] }

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const HostFactsRequestSchemas = [
  /** → HostsAnswer. */
  request('hosts.facts', z.object({}).optional())
] as const

/** The quiet line under a computer's name on the Load page: "3 of 8 threads running, 2 waiting". */
export function threadsWords(t: Pick<ThreadsFact, 'running' | 'waiting' | 'cap'>): string {
  const head = t.running === 0 && t.waiting === 0 ? 'No threads running' : `${t.running} of ${t.cap} threads running`
  return t.waiting > 0 ? `${head}, ${t.waiting} waiting` : head
}

/** Hosts in his order: those he placed first, in his order; the rest after, as they came. */
export function inHisOrder<T>(hosts: readonly T[], idOf: (h: T) => string, order: readonly string[]): T[] {
  const place = new Map(order.map((id, i) => [id, i]))
  return hosts
    .map((h, i) => ({ h, i, p: place.get(idOf(h)) ?? order.length + i }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.h)
}
