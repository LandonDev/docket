/**
 * A thread's own estimate, written at the end of a task's name: "(40m)",
 * "(1h)", "(1h 30m)", "(~20 min)", "(2.5 hr)", and, renamed as the work
 * goes, what is left of it: "(4m left)", "(10 min more)". The one list he sees carries
 * it, so there is no second list and no call of its own. The host reads the
 * minutes (src/main/server/eta/); a window shows the name without them, since
 * the step's clock time says the same and more. Digits are the ASCII ones,
 * here and in the phone's twin (BoardTimes.swift `stripEstimate`).
 */
const ESTIMATE = /\s*\(\s*~?\s*(?:([0-9]+(?:\.[0-9]+)?)\s*h(?:rs?|ours?)?\.?)?\s*(?:([0-9]+(?:\.[0-9]+)?)\s*m(?:ins?|inutes?)?\.?)?\s*(left|more|to go|remaining)?\s*\)\s*\.?\s*$/i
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

/**
 * The estimate a task's name ends with: its minutes, and whether the name says they are what is left ("(4m
 * left)"): a thread that writes "(10m left)" over "(10m)" has said again what is left, though the number is the same.
 */
export function estimateIn(name: unknown): { minutes: number; left: boolean } | null {
  const minutes = minutesIn(name)
  return minutes === null ? null : { minutes, left: !!ESTIMATE.exec(name as string)?.[3] }
}

/** A task's name without the estimate it ends with. */
export function stripEstimate(name: string): string {
  const m = ESTIMATE.exec(name)
  return m && (m[1] !== undefined || m[2] !== undefined) ? name.slice(0, m.index).trimEnd() : name
}
