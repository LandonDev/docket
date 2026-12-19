import { modelInfo } from './catalog'
import { FABLE_FALLBACK_MODEL, isFableModel, RESUME_NIGHT_MS } from './limitResume'

/**
 * Back to Fable (docs/agents/provider-traffic.md "Back on Fable"): a thread the fallback moved to Opus 5.5 when Fable
 * ran out goes back to the Fable it had at its next turn start, once Fable has room on an account it may use. Only a
 * thread the fallback moved: one started on Opus, or one he moved by hand, never. The host's side is sessions.ts
 * (`fableReturnOf`, `recordFall`); the record is the `fable_falls` table.
 */

/** One thread's fall, as the host keeps it until the thread is back or he picks a model himself. */
export interface FableFall {
  /** The Fable model the thread had: the one it goes back to. */
  model: string
  /** When the fallback's nudge went in. */
  fellAt: number
  /** When Fable was due back by the stop that caused the fall; null when no host could say. */
  resetsAt: number | null
  /** This fall came after a return: Fable refused again, so the thread waits out the reset before it tries again. */
  again: boolean
  /** When it went back; null while it is still on Opus 5.5. */
  returnedAt: number | null
}

/** The earliest a fall may go back. A first fall goes as soon as Fable has room; a fall after a return waits for the
 *  reset of the stop that caused it (a night when none is known), so a thread goes back at most once per reset. */
export function returnDueAt(fall: Pick<FableFall, 'fellAt' | 'resetsAt' | 'again'>): number {
  return fall.again ? (fall.resetsAt ?? fall.fellAt + RESUME_NIGHT_MS) : fall.fellAt
}

/** Whether a thread goes back to Fable at this turn start. `room` is Fable's room on an account the thread may use
 *  (its pin respected), as the host can vouch for it now; unknown is no. */
export function decideReturn(
  v: { fall: FableFall | null; on: boolean; provider: string; model: string | null | undefined; room: boolean | null },
  now: number
): boolean {
  const { fall } = v
  if (!fall || !v.on || fall.returnedAt !== null) return false
  // Still where the fallback put it: a model of his own since then is his.
  if (v.provider !== 'claude' || v.model !== FABLE_FALLBACK_MODEL || !isFableModel(v.provider, fall.model)) return false
  return v.room === true && now >= returnDueAt(fall)
}

/** The record of a new fall. A fall soon after a return (inside a night) is a second fall in the same window. */
export function nextFall(prior: FableFall | null, model: string, fellAt: number, resetsAt: number | null): FableFall {
  const again = prior?.returnedAt != null && fellAt - prior.returnedAt < RESUME_NIGHT_MS
  return { model, fellAt, resetsAt, again, returnedAt: null }
}

/** The row when a thread goes back: "Back on Fable 5.2". */
export const backOnWords = (model: string): string => `Back on ${modelInfo('claude', model)?.label ?? 'Fable'}`

/** What a fall's row adds when it came after a return: the thread stays on Opus until Fable resets. */
export const STAYS_ON_OPUS_WORDS = '; it stays on Opus until Fable resets'

/** The fall's row, said once more for a second fall in a window. */
export const fallWords = (words: string, fall: Pick<FableFall, 'again'>): string => (fall.again ? `${words}${STAYS_ON_OPUS_WORDS}` : words)
