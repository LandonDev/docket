import type { SectorKey } from '@shared/work'
import type { WorkCtx } from '../modules'

/**
 * Purdue's withhold (docs/agents/work-meet.md "Purdue"), the msforms rule: a thread a routine started, or one it
 * delegated to, reads no answer of a poll or a booking page in a sector of `MEET_UNATTENDED_WITHHELD`: not who
 * answered, not when they are free, not what they typed. Every road to answers asks this first: `meet_report`,
 * `meet_bookings`, `person_page`'s section, search and the facts Prep hands a brief's thread. His own ask in a
 * thread is not withheld, and states, counts and open times are no answers. Empty the list to lift it.
 */
export const MEET_UNATTENDED_WITHHELD: readonly SectorKey[] = ['purdue']

/** The withhold's sentence, said to the thread. */
export const MEET_WITHHELD_WORDS = "refused: a routine's thread does not read Purdue answers: they go to no AI tool without the owner's press. Nothing was read."

export function answersWithheld(ctx: Pick<WorkCtx, 'scopeOf'>, sessionId: string | null | undefined, sector: string | null): boolean {
  if (!sector || !MEET_UNATTENDED_WITHHELD.includes(sector)) return false
  // A thread whose provenance cannot be established is withheld: no session named, no scope, or a line not followed.
  const scope = sessionId ? ctx.scopeOf(sessionId) : null
  if (!scope) return true
  // the run it acts for up its line (a routine's delegated child), else its own row's
  return Boolean(scope.routineRun ?? scope.routineRunId)
}
