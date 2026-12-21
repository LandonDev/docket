/**
 * One Docket's part in the shared screens' reviews (lib/threads/reviewPort.ts): the store of where each thread's
 * review stands, and the panel's Review section. The root binds it at load, so the old app never asks a host.
 */
import { reviewPort } from "../../../lib/threads/reviewPort";
import { defineChunk, preloadWhenIdle } from "../../../lib/lazyChunk";
import { SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";
import { createReviewsStore, type ReviewsStore } from "./store";

const reviewSectionChunk = defineChunk("reviewSection", () => import("./ReviewSection"));
const ReviewSection = reviewSectionChunk.surface("ReviewSection", <SurfaceSkeleton kind="rows" count={3} label="Loading review" />);

export const warmReviewSectionChunk = (): void => preloadWhenIdle(reviewSectionChunk);

let store: ReviewsStore | null = null;

/** The store the root bound; null before it does (a test that mounts a part alone). */
export const reviewsStore = (): ReviewsStore | null => store;

export function bindReviews(): () => void {
  const bound = createReviewsStore();
  store = bound;
  reviewPort.adds = {
    subscribe: bound.subscribe,
    live: bound.live,
    any: bound.any,
    Section: ({ environmentId, sessionId }) => <ReviewSection store={bound} environmentId={environmentId} sessionId={sessionId} />,
  };
  return () => {
    reviewPort.adds = null;
    store = null;
    bound.dispose();
  };
}
