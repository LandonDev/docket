/**
 * Every review of one workspace, on every computer that holds a copy of it (docs/agents/reviews.md "The Reviews
 * page"): one `reviews.history` a copy, read again on that host's
 * `reviews-changed` push (at most once a second) and when its link comes back. The page joins them and sums once
 * (shared/reviewHistory.ts), so a workspace is one thing whichever computer runs its threads.
 */
import { REVIEW_HISTORY_DAYS, ReviewHistorySchema, type ReviewHistoryItem as ReviewDetail, type ReviewHistoryParams } from "@shared/contract-reviewHistory";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import type { ServerPush } from "../../../lib/tcserver/types";

/** The host feature word: a computer that says it answers `reviews.history`. */
const FEATURE = "reviews.history";

export type HostState = "loading" | "online" | "offline" | "unsupported" | "failed";
/** A review with the computer that keeps it, so its row opens the thread there. */
export type HostReview = ReviewDetail & { environmentId: string };
export type WorkspaceReviews = { reviews: HostReview[]; hosts: { environmentId: string; state: HostState }[] };
export type Copy = { environmentId: string; workspaceId: string };

type Source = { environmentId: string; state: HostState; reviews: HostReview[]; load: () => void; dispose: () => void };

/**
 * A host's new answer laid over its last: a review that did not move keeps its object, so a push redraws only the
 * rows it changed (docs/agents/renderer-over-time.md).
 */
export function keptRows(before: readonly HostReview[], after: readonly HostReview[]): HostReview[] {
  const was = new Map(before.map((review) => [review.id, review]));
  return after.map((review) => {
    const old = was.get(review.id);
    return old && JSON.stringify(old) === JSON.stringify(review) ? old : review;
  });
}

function follow(link: EnvLink, workspaceIds: readonly string[], publish: () => void): Source {
  const source: Source = { environmentId: link.environmentId, state: "loading", reviews: [], load: () => void load(), dispose };
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function load() {
    const mine = ++generation;
    if (!link.connected) return settle(mine, "offline", []);
    if (!link.transport?.hello?.features?.includes(FEATURE)) return settle(mine, "unsupported", []);
    try {
      const lists = await Promise.all(
        workspaceIds.map(async (id) => {
          const params: ReviewHistoryParams = { workspaceId: id, days: REVIEW_HISTORY_DAYS };
          return ReviewHistorySchema.parse(await link.request("reviews.history", params, { retry: false })).reviews;
        }),
      );
      const next = lists.flat().map((review) => ({ ...review, environmentId: link.environmentId }));
      settle(mine, "online", keptRows(source.reviews, next));
    } catch {
      // A host that answered before keeps its rows: a moment's failure never empties the page.
      settle(mine, "failed", source.reviews);
    }
  }

  function settle(mine: number, state: HostState, reviews: HostReview[]) {
    if (mine !== generation) return;
    source.state = state;
    source.reviews = reviews;
    publish();
  }

  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null;
      void load();
    }, 1_000);
  };
  const off = [
    link.onOpen(() => void load()),
    link.onClose(() => settle(++generation, "offline", source.reviews)),
    link.onPush((push: ServerPush) => {
      if (push.push === "reviews-changed" || push.push === "resync") soon();
    }),
  ];
  void load();

  function dispose() {
    generation++;
    if (timer) clearTimeout(timer);
    for (const stop of off) stop();
  }
  return source;
}

/**
 * Follow a workspace's copies until `stop`. `onChange` gets every new state. `retry` asks the hosts that did not
 * answer again, keeping every row on the page while they read.
 */
export function watchWorkspaceReviews(copies: readonly Copy[], onChange: (state: WorkspaceReviews) => void): { stop: () => void; retry: () => void } {
  const byHost = new Map<string, string[]>();
  for (const copy of copies) byHost.set(copy.environmentId, [...(byHost.get(copy.environmentId) ?? []), copy.workspaceId]);
  const sources: Source[] = [];
  const publish = () =>
    onChange({
      reviews: sources.flatMap((s) => s.reviews),
      hosts: sources.map((s) => ({ environmentId: s.environmentId, state: s.state })),
    });
  for (const [environmentId, ids] of byHost) {
    const link = registry.link(environmentId);
    if (link) sources.push(follow(link, ids, publish));
    else sources.push({ environmentId, state: "offline", reviews: [], load: () => {}, dispose: () => {} });
  }
  publish();
  return {
    stop: () => {
      for (const source of sources) source.dispose();
    },
    retry: () => {
      for (const source of sources) if (source.state === "failed") source.load();
    },
  };
}
