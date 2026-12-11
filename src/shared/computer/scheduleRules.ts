/**
 * The pure half of the tier scheduler (docs/computer-protocol.md "Tier
 * scheduling", src/main/server/computer/schedule.ts). A `session` step
 * activates the app, moves the real pointer and types at the focused field;
 * it runs at once, whether or not the person is at the Mac, but never on a
 * locked screen or a sleeping Mac. A paste waits out a copy the person just
 * made, at any tier.
 */
import type { StepResult } from './protocol'
import { hostWords, localComputerPlatform } from './descriptions'
import { waitedWords } from './waitedWords'
export { waitedWords } from './waitedWords'

/**
 * Whether a call's steps touched the session tier, so the host puts the person's front app and pointer back with
 * `input.restoreSession` (§20.3): an ok step that ran at `session`, or a failed one that carries what it changed.
 * The scheduler's rule and the gate proof's, which plays the host (e2e-tc-computer's active leg: save_as's Go to
 * Folder confirm at `session` left TC Probe in front of the person's app, 2026-11-11).
 */
export const touchedSession = (steps: readonly StepResult[]): boolean =>
  steps.some((s) => (s.status === 'ok' && s.tier === 'session') || (s.status === 'failed' && s.error.session !== undefined))

export const SCHEDULE = {
  /** a paste waits until the person has not copied for this long (the shell proof reads it) */
  recentCopyMs: 5_000,
  /** a paste waits at most this long, then fails */
  pasteWaitMaxMs: 10_000,
  clipboardPollMs: 500
} as const

export const RECENT_COPY_MS = SCHEDULE.recentCopyMs

/** What the scheduler reads of src/main/presence.ts: `unknown` reads as unlocked and awake. */
export interface Presence {
  screen: 'locked' | 'unlocked' | 'unknown'
  power: 'asleep' | 'awake' | 'unknown'
}

export type Freedom = { free: true } | { free: false; why: 'locked' | 'asleep' }

/**
 * Whether a `session` or `front` step may run now: always, but on a locked screen or a sleeping Mac, where keys
 * would reach the password field. 'unknown' reads as unlocked and awake: the service checks again.
 */
export function freedom(presence: Presence): Freedom {
  if (presence.power === 'asleep') return { free: false, why: 'asleep' }
  if (presence.screen === 'locked') return { free: false, why: 'locked' }
  return { free: true }
}

/** What `clipboard.state` answers that the quiet rule reads (protocol.ts ClipboardState). */
export interface ClipboardQuietInput {
  foreignChangeAt: number | null
  watchingSince: number
}

/** `now − max(foreignChangeAt ?? 0, watchingSince) ≥ quietMs`: a copy made before the watch began counts as made at its start. */
export function clipboardQuiet(state: ClipboardQuietInput, now: number, quietMs: number = SCHEDULE.recentCopyMs): boolean {
  return now - Math.max(state.foreignChangeAt ?? 0, state.watchingSince) >= quietMs
}

/** The line before a paste's own line in the tool result when it waited out the person's copy; null under 1 s. */
export function clipboardHeldLine(waitedMs: number): string | null {
  return waitedMs < 1000 ? null : `waited ${waitedWords(waitedMs)} for the clipboard, the person had just copied`
}

/** Why the session tier was refused (tierGate.ts), read by hostErrors.ts's `session_refused` line. */
export const SESSION_REFUSALS = [
  /** the default gate: no scheduler is set (headless, or before the server wires one) */
  'no-scheduler',
  'screen-locked',
  'asleep',
  /** the call's signal aborted while held: run.ts words it from the abort's cause */
  'cancelled'
] as const
export type SessionTierRefusal = (typeof SESSION_REFUSALS)[number]

/** What follows `needs the session tier (…), which is not available now:`. */
export function sessionRefusalWords(reason: SessionTierRefusal): string {
  switch (reason) {
    case 'no-scheduler':
      return 'nothing schedules it yet'
    case 'screen-locked':
      return hostWords("the Mac's screen is locked", localComputerPlatform())
    case 'asleep':
      return hostWords('the Mac is asleep', localComputerPlatform())
    case 'cancelled':
      return 'the call was given up'
  }
}
