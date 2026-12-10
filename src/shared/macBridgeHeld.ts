import { ordinal } from './statusWords'

/**
 * Why an allowed command or job waits on the Mac before it starts (the load
 * guard, remote/macLoadGuard.ts): the host is at its cap of concurrent
 * commands and jobs, or the Mac's one-minute load is over the limit. The
 * renderer draws it as "Waiting for the Mac, load 12.3 of 8, 3rd in line".
 */
export interface MacBridgeHeld {
  /** cap: the host's commands and jobs; load: the Mac's load; computer: the host's computer sessions. */
  reason: 'cap' | 'load' | 'computer'
  /** 1-based place in the host's queue; held calls start in order. */
  position: number
  /** The Mac's one-minute load average at the last sample, its limit (0 when none is set) and its cores. */
  load: number
  limit: number
  cores: number
  /** The host's cap on concurrent commands and jobs, and how many run now. */
  maxRunning: number
  running: number
  /** computer: the host's live computer sessions and its cap on them. */
  computer?: number
  maxComputer?: number
}

export { ordinal }

/** What a held row says, on the Mac and in the log: "Waiting for the Mac to
 *  be free, 3rd in line", "Waiting for the Mac, 4 of 4 running, 1st in line"
 *  (statusWords.ts: a comma before each fact; `heldParts` has them apart). */
export function heldLine(held: MacBridgeHeld): string {
  return heldParts(held).join(', ')
}

/** The held row's lead. */
export const HELD_LEAD = 'Waiting for the Mac'
/** A load hold's lead: a busy Mac, worded as a step held behind another (statusWords `toolHoldWords`); the load's
 *  figure is its computer's Load section's, never a bare "12.3 of 8" here. */
export const HELD_FREE = 'Waiting for the Mac to be free'

/** The held row as facts for a line that sets them apart by margin: the lead, why, the place in line. */
export function heldParts(held: MacBridgeHeld): string[] {
  return [held.reason === 'load' ? HELD_FREE : HELD_LEAD, ...heldFacts(held)]
}

/** The held row's facts after its lead: why where it is a count ("4 of 4 running") and the place in line. */
export function heldFacts(held: MacBridgeHeld): string[] {
  const why =
    held.reason === 'load'
      ? null
      : held.reason === 'computer'
        ? `${held.computer ?? 0} of ${held.maxComputer ?? 0} computer sessions`
        : `${held.running} of ${held.maxRunning} running`
  return [...(why ? [why] : []), `${ordinal(held.position)} in line`]
}
