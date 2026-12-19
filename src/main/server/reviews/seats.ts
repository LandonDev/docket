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
