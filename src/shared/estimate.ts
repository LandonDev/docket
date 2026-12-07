/**
 * A thread's own estimate, written at the end of a task's name: "(40m)",
 * "(1h)", "(1h 30m)", "(~20 min)", "(2.5 hr)". The one list he sees carries
 * it, so there is no second list and no call of its own. The host reads the
 * minutes (src/main/server/eta/); a window shows the name without them, since
 * the step's clock time says the same and more.
 */
const ESTIMATE = /\s*\(\s*~?\s*(?:(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?\.?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?\.?)?\s*\)\s*\.?\s*$/i
/** The most minutes one step may be given (a week): more is a slip of the hand. */
export const ESTIMATE_MAX_MINUTES = 7 * 24 * 60

/** The minutes a task's name ends with; null when it names none (or none above 0 and within a week). */
export function minutesIn(name: unknown): number | null {
  if (typeof name !== 'string') return null
  const m = ESTIMATE.exec(name)
  if (!m || (m[1] === undefined && m[2] === undefined)) return null
  const minutes = Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)
  return minutes > 0 && minutes <= ESTIMATE_MAX_MINUTES ? minutes : null
}

/** A task's name without the estimate it ends with. */
export function stripEstimate(name: string): string {
  const m = ESTIMATE.exec(name)
  return m && (m[1] !== undefined || m[2] !== undefined) ? name.slice(0, m.index).trimEnd() : name
}
