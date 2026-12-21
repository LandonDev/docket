/**
 * Where each thread's review stands, on every host this window reaches (docs/agents/reviews.md): one
 * `reviews.list {scope: 'all', watch}` a host, read again on its `reviews-changed` push and on `resync`. The
 * rows, the board's strip and the panel's section read it through the port (lib/threads/reviewPort.ts). A host
 * without the `reviews` feature is asked nothing and its threads say what they said before.
 */
import type { ReviewSummary, ReviewsListParams } from "@shared/contract-reviews";
import type { ReviewView } from "@shared/contract-reviewView";
import { defineChunk } from "../../../lib/lazyChunk";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import type { ServerPush } from "../../../lib/tcserver/types";

// Start each schema with its first request. Concurrent reads share the import and a failed load can retry.
const listContract = defineChunk("reviewsList", () => import("@shared/contract-reviews"));
const viewContract = defineChunk("reviewView", () => import("@shared/contract-reviewView"));

/** The boot store needs only this part of reviewWords. The test compares every review state. */
export const reviewLive = ({ state }: Pick<ReviewSummary, "state">): boolean =>
  state === "reading" || state === "fixing" || state === "waiting";

type Host = { link: EnvLink; host: string; reviews: readonly ReviewSummary[]; revision: number; dispose: () => void };

const key = (environmentId: string, sessionId: string) => `${environmentId}\n${sessionId}`;

/**
 * A host's new answer laid over the last: a review that did not move keeps its object, so only the rows whose
 * review changed draw again (docs/agents/renderer-over-time.md), and `moved` is false when nothing did.
 */
export function keptReviews(before: readonly ReviewSummary[], after: readonly ReviewSummary[]): { reviews: readonly ReviewSummary[]; moved: boolean } {
  const was = new Map(before.map((review) => [review.id, review]));
  let moved = after.length !== before.length;
  const reviews = after.map((review, i) => {
    const old = was.get(review.id);
    const kept = old && JSON.stringify(old) === JSON.stringify(review) ? old : review;
    if (kept !== before[i]) moved = true;
    return kept;
  });
  return { reviews: moved ? reviews : before, moved };
}

function connectHost(link: EnvLink, publish: () => void): Host {
  let generation = 0;
  let reading = false;
  let again = false;
  let watching = false;
  const state: Host = { link, host: "", reviews: [], revision: 0, dispose };

  async function read() {
    const hello = link.transport?.hello;
    if (!link.connected || !hello?.features?.includes("reviews")) return;
    if (reading) {
      again = true;
      return;
    }
    const current = generation;
    reading = true;
    watching = true;
    try {
      const params: ReviewsListParams = { scope: "all", watch: true };
      const [reply, { ReviewsListSchema }] = await Promise.all([
        link.request("reviews.list", params, { retry: false }),
        listContract.load(),
      ]);
      if (current !== generation) return;
      const answer = ReviewsListSchema.parse(reply);
      state.host = hello.environmentId;
      const { reviews, moved } = keptReviews(state.reviews, answer.reviews);
      if (!moved) return;
      state.reviews = reviews;
      state.revision++;
      publish();
    } catch {
      // Kept as last read: a row says what it said until the host answers again.
    } finally {
      if (current === generation) {
        reading = false;
        if (again) {
          again = false;
          void read();
        }
      }
    }
  }

  function close() {
    generation++;
    reading = again = watching = false;
    if (!state.reviews.length) return;
    state.reviews = [];
    state.revision++;
    publish();
  }

  const off = [
    link.onOpen(() => void read()),
    link.onClose(close),
    link.onPush((push: ServerPush) => {
      if (push.push === "reviews-changed" || push.push === "resync") void read();
    }),
  ];
  void read();

  function dispose() {
    generation++;
    for (const stop of off) stop();
    const stop: ReviewsListParams = { scope: "all", watch: false };
    if (watching && link.connected) void link.request("reviews.list", stop, { retry: false }).catch(() => {});
  }
  return state;
}

/** A thread's whole review, its rounds with it, asked of the host that runs it (`reviews.view`); null with none. */
export async function readThreadReview(environmentId: string, sessionId: string): Promise<ReviewView | null> {
  const link = registry.link(environmentId);
  if (!link?.connected || !link.transport?.hello?.features?.includes("reviews.view")) return null;
  const [reply, { ReviewViewSchema }] = await Promise.all([
    link.request("reviews.view", { sessionId }, { retry: false }),
    viewContract.load(),
  ]);
  return ReviewViewSchema.nullable().parse(reply);
}

export function createReviewsStore() {
  const hosts = new Map<string, Host>();
  const listeners = new Set<() => void>();
  let byThread = new Map<string, ReviewSummary>();
  let revision = 0;

  function publish() {
    const next = new Map<string, ReviewSummary>();
    for (const [environmentId, host] of hosts) {
      for (const review of host.reviews) {
        // A row names its host by either id: the link's, or the one the host gave in its hello.
        next.set(key(environmentId, review.sessionId), review);
        if (host.host) next.set(key(host.host, review.sessionId), review);
      }
    }
    byThread = next;
    revision++;
    for (const listener of listeners) listener();
  }

  const off = registry.onLink((link, event) => {
    hosts.get(link.environmentId)?.dispose();
    hosts.delete(link.environmentId);
    if (event === "added") hosts.set(link.environmentId, connectHost(link, publish));
    publish();
  });

  const find = (environmentId: string | null | undefined, sessionId: string): ReviewSummary | null => {
    if (environmentId) return byThread.get(key(environmentId, sessionId)) ?? null;
    for (const host of hosts.values()) {
      const found = host.reviews.find((review) => review.sessionId === sessionId);
      if (found) return found;
    }
    return null;
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    revision: () => revision,
    /** The review a row speaks of now. */
    live(environmentId: string | null | undefined, sessionId: string): ReviewSummary | null {
      const review = find(environmentId, sessionId);
      return review && reviewLive(review) ? review : null;
    },
    /** Its newest review of the last week, whatever its state. */
    any: (environmentId: string | null | undefined, sessionId: string) => !!find(environmentId, sessionId),
    /** That review's summary: one object while it is unchanged, so a panel asks its host again only when it moves. */
    summaryOf: (environmentId: string | null | undefined, sessionId: string): ReviewSummary | null => find(environmentId, sessionId),
    dispose() {
      off();
      for (const host of hosts.values()) host.dispose();
      hosts.clear();
      listeners.clear();
    },
  };
}

export type ReviewsStore = ReturnType<typeof createReviewsStore>;
