/*
 * Whether a session is a reviewer seat of the reviews engine (engine.ts): a
 * module of its own, with no imports, so the drivers and the app tools can
 * ask it without loading the engine. A seat is fenced read-only by its
 * harness and is offered `report_review` and no other app tool (fence.ts).
 */

let check: ((sessionId: string) => boolean) | null = null

export function setSeatCheck(next: ((sessionId: string) => boolean) | null): void {
  check = next
}

export const isReviewSeat = (sessionId: string): boolean => check?.(sessionId) ?? false

let open: ((sessionId: string) => boolean) | null = null

/** Set by the host to the engine's store: whether it has an open review of a thread (`openFor`). */
export function setOpenReviewCheck(next: ((sessionId: string) => boolean) | null): void {
  open = next
}

/**
 * Whether the engine is reviewing a thread now. While it is, the forecast's guesser (eta/rounds.ts) writes no round
 * of its own for that thread: the engine records the round exactly (reviews/toRounds.ts).
 */
export const engineReviewing = (sessionId: string): boolean => open?.(sessionId) ?? false

/** Why a seat on Codex or Muse does not start: its report would need a bridge child that holds its token in its environment. */
export const REVIEW_SEAT_NO_DOOR = "a reviewer reports through the app's own HTTP door, which is not open here (TEMP_CODE_APP_TOOLS_STDIO is set, or the endpoint did not start)"
