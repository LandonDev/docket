import type { HostEntry, HostFacts } from './hostFacts'
import { fullness, isTight, numbersOf, pressureOf } from './hostPressure'

/**
 * Which computer has room for one more thread, by its own facts (docs/agents/several-computers.md "Placement by load").
 * One rule for the app's placement (server/placement.ts), its mover (server/loadMover.ts) and the window's own start
 * (renderer lib/startBalance.ts). No zod: the window's first paint reads it.
 */

/** Open: a free slot for the asker and neither CPU nor memory tight. A computer that says nothing of either is open. */
export function isOpen(facts: HostFacts): boolean {
  return (facts.threads?.free ?? 1) > 0 && !isTight(facts)
}

/** Two computers this near in fullness are as good as each other: his order says which. */
export const NEAR = 0.1
/** What the computer he sits at is worth to him, as a share of it, while he set no order: work goes there when the others
 *  are fuller by this. In an order of his own he has said where it stands. */
export const HIS_SHARE = 0.25
/** A computer that says nothing of its load (an older Docket) is taken as half full. */
const SILENT = 0.5

export const fullOf = (h: HostEntry): { share: number; words: string } => {
  const numbers = numbersOf(h.facts)
  return numbers ? fullness(numbers, h.facts.threads?.running) : { share: SILENT, words: 'its load not said' }
}
/** How full a computer counts as when a start is placed or a thread is moved: its own fullness, and his share where he sits. */
export const weightOf = (h: HostEntry, ordered: boolean): number => fullOf(h).share + (!ordered && h.facts.here?.here === true ? HIS_SHARE : 0)

/** The computer with the most free room, of a list in his order: the first within `NEAR` of the roomiest. */
export function roomiest(inOrder: readonly HostEntry[], ordered: boolean): HostEntry | undefined {
  const best = Math.min(...inOrder.map((h) => weightOf(h, ordered)))
  return inOrder.find((h) => weightOf(h, ordered) <= best + NEAR)
}

/** A thread runs here for each core: load and memory are read after a burst has landed, this count before it. A computer
 *  that does not say its threads or its cores is never past the line. */
export function coresTaken({ threads, load }: HostFacts): boolean {
  return !!threads && !!load && load.cores > 0 && threads.running >= load.cores
}

/** Open for a start placed by load: also nothing past its line in the numbers of this one report. A computer calls itself
 *  tight only once two reads agree, and a burst does not wait for the second. */
export function openNow(facts: HostFacts): boolean {
  const numbers = numbersOf(facts)
  return isOpen(facts) && !(numbers && pressureOf(numbers).length)
}
