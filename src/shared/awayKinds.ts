// Away's two switches: plain values with no zod, so the window's first paint reads them without the wire shapes
// (away.ts re-exports them).
import type { AwayState } from './away'

/** The kinds of thread Away is switched for, each by itself. */
export const AWAY_KINDS = ['code', 'work'] as const
export type AwayKind = (typeof AWAY_KINDS)[number]

/** Each kind's switch. A state from an older host has `enabled` alone: it was away for both or for neither. */
export type AwayKinds = Record<AwayKind, boolean>

export const awayKindsOf = (state: AwayState): AwayKinds => ({
  code: state.code ?? state.enabled,
  work: state.work ?? state.enabled
})

/** When each kind last flipped. A state from an older host has `at` alone: both flipped then. */
export const awayStampsOf = (state: AwayState): Record<AwayKind, number> => ({
  code: state.codeAt ?? state.at,
  work: state.workAt ?? state.at
})

/**
 * Where each kind last flipped. A state from an older host has `by` alone: it stands for both. Each kind keeps
 * its own, since he turns Code on at one computer and Work off at another: one writer for both let a host take
 * the other's Code for its own once it had changed Work (R4-S2).
 */
export const awayWritersOf = (state: AwayState): Record<AwayKind, string> => ({
  code: state.codeBy ?? state.by,
  work: state.workBy ?? state.by
})

/** A state with both switches, their stamps and their writers written out, and `enabled` the old readers' "both". */
export const awayStateOf = (
  kinds: AwayKinds,
  at: number,
  by: string,
  stamps: Record<AwayKind, number> = { code: at, work: at },
  writers: Record<AwayKind, string> = { code: by, work: by }
): AwayState => ({
  enabled: kinds.code && kinds.work,
  code: kinds.code,
  work: kinds.work,
  codeAt: stamps.code,
  workAt: stamps.work,
  at,
  by,
  codeBy: writers.code,
  workBy: writers.work
})

export const AWAY_OFF_STATE: AwayState = { enabled: false, code: false, work: false, at: 0, by: '' }

/**
 * What a host answers a press on one workspace while a computer it sends its state to runs the older build: that
 * computer keeps no workspace's switch and passes on only "all of a kind", so his other computers would not hear
 * the press as he made it. All workspaces at once still works.
 */
export const AWAY_SPACE_HELD = 'A linked computer runs an older Docket. Until it is updated, Away is set for all workspaces at once.'
