/**
 * The playbook's learned facts (src/main/server/playbook/facts.ts makes them from the host's batch ledger): plain
 * counted sentences about past batches in one workspace on one computer. Types and ids only, so a window can read
 * them without main code. A fact never advises: it says what happened and how many times.
 */

/** In the order a master reads them: what is true now first, then the plan's table (r7-playbook.md, Part three). */
export const FACT_IDS = ['now', 'first-landing', 'models', 'reviews', 'ends', 'changes', 'limits', 'time', 'size'] as const
export type FactId = (typeof FACT_IDS)[number]

export interface Fact {
  id: FactId
  /** One sentence, counts in it. */
  text: string
  /** How many cases the sentence counts: threads, batches or stops, as the sentence says. 0 for a Now line. */
  cases: number
  /** The window it counts, in days. 0 for a Now line. */
  days: number
}

/** Fewer cases than this and a fact is not made. */
export const FACT_MIN_CASES = 8
/** The most bytes the `<before-here>` block may take in a master's first message. */
export const BEFORE_HERE_CAP = 1_280
/** The most sentences it carries. */
export const BEFORE_HERE_MAX = 8
/** The window a fact counts unless asked for another. */
export const FACT_DAYS = 60
