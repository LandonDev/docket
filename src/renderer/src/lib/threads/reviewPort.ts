// What a layout may add about reviews to the shared screens (the master's board, the right panel): where a
// thread's review stands, and the panel's Review section. One Docket binds it at load
// (oneDocket/features/reviews/bind.tsx); empty, every shared screen is as it always was.
import { useSyncExternalStore, type ComponentType } from "react";
import type { ReviewSummary } from "@shared/contract-reviews";

export type ReviewAdds = {
  subscribe: (listener: () => void) => () => void;
  /** A thread's review a row speaks of now; null with none. `environmentId` is the host that runs it. */
  live: (environmentId: string | null | undefined, sessionId: string) => ReviewSummary | null;
  /** Whether the thread has any review to list in its panel. */
  any: (environmentId: string | null | undefined, sessionId: string) => boolean;
  /** The right panel's Review section. */
  Section: ComponentType<{ environmentId: string; sessionId: string }>;
};

export const reviewPort: { adds: ReviewAdds | null } = { adds: null };

const none = () => () => {};

/** A thread's live review, kept current; null in a layout that binds none. */
export function useLiveReview(environmentId: string | null | undefined, sessionId: string): ReviewSummary | null {
  const adds = reviewPort.adds;
  return useSyncExternalStore(adds?.subscribe ?? none, () => adds?.live(environmentId, sessionId) ?? null);
}

/** Whether the thread has a review to list, kept current; false in a layout that binds none. */
export function useHasReview(environmentId: string | null | undefined, sessionId: string): boolean {
  const adds = reviewPort.adds;
  return useSyncExternalStore(adds?.subscribe ?? none, () => adds?.any(environmentId, sessionId) ?? false);
}
