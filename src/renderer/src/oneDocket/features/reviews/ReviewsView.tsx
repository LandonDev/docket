/**
 * A workspace's Reviews, one plain page under Pages (look A, his pick of 2026-12-19; docs/agents/reviews.md "The
 * Reviews page"): what is in review now, the last 30 days in one sentence with the sums behind a press, and every
 * review before, newest first. A row is a build: its title, how its review stands or ended with each reviewer's
 * scores across its rounds, its rounds and how long it took. A press opens the thread on its Review section.
 */
import { memo, useMemo, useState } from "react";
import { atCap, byKind, inPeriod, kindOf, periodSums, periodWords, roundsWords, scoreTrail, splitReviews, tookOf } from "@shared/reviewHistory";
import { durationOf } from "@shared/work/duration";
import { ChevronLeft } from "../../../chrome/icons";
import { Region } from "../../../components/bones";
import { PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { STATUS_COLUMN, StatusMark, type ThreadState } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { dayTime } from "../../../lib/duration";
import { Facts } from "../../../surfaces/settings/hosts/Facts";
import { OverTime } from "./OverTime";
import type { HostReview, WorkspaceReviews } from "./workspaceReviews";

const DAY = 86_400_000;
/** The period the sentence and the sums speak of. */
export const PERIOD_DAYS = 30;
const PAGE = 50;

const minutes = (ms: number): string => durationOf(Math.max(1, Math.round(ms / 60_000)));

/** A review's state as the status vocabulary draws it: its glyph and tone, and the word the review says. */
export function stateMarkOf(review: Pick<HostReview, "state" | "verdict" | "cap" | "round">): { state: ThreadState; word: string } {
  // At its cap the review waits on him (waive it or keep going): the one amber mark.
  if (atCap(review)) return { state: "waiting", word: "At cap" };
  switch (review.state) {
    case "reading":
      return { state: "working", word: "Reading" };
    case "fixing":
      return { state: "working", word: "Fixing" };
    case "waiting":
      return { state: "queued", word: "Waiting" };
    case "passed":
      return { state: "done", word: "Passed" };
    case "stopped":
      return { state: "stopped", word: "Stopped" };
    default:
      return review.verdict === "none-ran" ? { state: "failed", word: "No reviewer ran" } : { state: "stopped", word: "Ended" };
  }
}

/** One build's review. Its own object while it does not move (workspaceReviews.ts `keptRows`), so a push redraws only it. */
const ReviewRow = memo(function ReviewRow({ review, usual, now, open }: { review: HostReview; usual: number | null; now: number; open: (review: HostReview) => void }) {
  const mark = stateMarkOf(review);
  const trail = scoreTrail(review.rounds) || (review.state === "reading" ? "" : "No score");
  const live = review.state === "reading" || review.state === "fixing" || review.state === "waiting";
  const took = minutes(tookOf(review, now));
  const rounds = live ? roundsWords(review, usual) : `${roundsWords(review)} in ${took}`;
  const when = live ? `${took} so far` : dayTime(review.since, now);
  // Narrow, the rounds and the time leave their column and stack under the status as one line, so the trail keeps
  // the row's width (DESIGN "Grounded text").
  const narrow = "@max-[30rem]/reviews:hidden";
  return (
    <Button
      variant="ghost"
      data-review-row={review.id}
      className="-mx-2 grid h-auto w-[calc(100%+1rem)] grid-cols-[minmax(0,1fr)_auto] items-start gap-x-6 gap-y-0.5 rounded-md px-2 py-2 text-left font-normal whitespace-normal @max-[30rem]/reviews:grid-cols-1"
      onClick={() => open(review)}
    >
      <span className="truncate text-[13px] leading-5 text-foreground">{review.title || "Untitled thread"}</span>
      <span className={cn("text-end text-[13px] leading-5 text-foreground tabular-nums whitespace-nowrap", narrow)}>{rounds}</span>
      <StatusMark
        state={mark.state}
        word={mark.word}
        detail={trail || undefined}
        still={review.state !== "reading"}
        className={`min-w-0 text-xs ${STATUS_COLUMN}`}
      />
      <span className={cn("text-end text-xs leading-4 text-muted-foreground tabular-nums whitespace-nowrap", narrow)}>{when}</span>
      <Facts className="hidden text-xs leading-4 text-muted-foreground tabular-nums @max-[30rem]/reviews:flex" parts={[rounds, when]} />
    </Button>
  );
});

/** The page's rows drawn from a sample while the first answers come (docs/agents/loading-bones.md). */
function SampleRows() {
  return [0, 1, 2].map((i) => (
    <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-0.5 py-2">
      <span className="text-[13px] leading-5">Redraw the trail map</span>
      <span className="text-[13px] leading-5">2 rounds</span>
      <span className="text-xs leading-4">Passed Opus 6 → 9</span>
      <span className="text-xs leading-4">2:41 PM</span>
    </div>
  ));
}

const HOST_WORDS = { offline: "is offline", unsupported: "needs an update to show reviews", failed: "did not answer" } as const;

export function ReviewsView({
  data,
  label,
  now,
  hidden = false,
  close,
  open,
  retry,
}: {
  data: WorkspaceReviews;
  label: string;
  now: number;
  hidden?: boolean;
  close: () => void;
  open: (review: HostReview) => void;
  retry: () => void;
}) {
  const [shown, show] = useState(PAGE);
  const [details, setDetails] = useState(false);
  const from = now - PERIOD_DAYS * DAY;
  const { open: inFlight, over } = useMemo(() => splitReviews(data.reviews), [data.reviews]);
  const period = useMemo(() => inPeriod(data.reviews, from), [data.reviews, from]);
  const usual = useMemo(() => new Map(byKind(data.reviews, now).map((row) => [row.kind, row.roundsToPass])), [data.reviews, now]);
  const loading = data.hosts.some((h) => h.state === "loading") && !data.reviews.length;
  const settled = !data.hosts.some((h) => h.state === "loading");
  const troubles = data.hosts.filter((h, i, all) => h.state !== "online" && h.state !== "loading" && all.findIndex((o) => o.state === h.state) === i);
  return (
    <section
      aria-label="Reviews"
      data-reviews-page={hidden ? undefined : ""}
      hidden={hidden}
      className="z-20 col-span-full row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col bg-background text-[13px]"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button size="icon-sm" variant="ghost" aria-label="Back from Reviews" onClick={close}>
          <ChevronLeft />
        </Button>
        <h2 className="font-medium">Reviews</h2>
        <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="@container/reviews mx-auto flex w-full max-w-[672px] flex-col gap-6 px-3 pt-6 pb-6 sm:px-6">
          {troubles.length > 0 && (
            <div role="status" className="flex flex-col">
              {troubles.map((h) => (
                <div key={h.state} className="flex h-8 items-center justify-between gap-2">
                  <span className={h.state === "failed" ? "text-destructive" : "text-muted-foreground"}>
                    A computer {HOST_WORDS[h.state as keyof typeof HOST_WORDS]}
                  </span>
                  {h.state === "failed" && (
                    <Button variant="ghost" size="sm" onClick={retry}>
                      Retry
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          <Region loading={loading} bones={<SampleRows />} label="Loading reviews" snap>
            {settled && !data.reviews.length ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No reviews yet</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="flex flex-col gap-6">
                {inFlight.length > 0 && (
                  <PageSection title="Now">
                    {inFlight.map((review) => (
                      <ReviewRow key={review.environmentId + review.id} review={review} usual={usual.get(kindOf(review)) ?? null} now={now} open={open} />
                    ))}
                  </PageSection>
                )}
                <PageSection
                  title={`Last ${PERIOD_DAYS} days`}
                  action={
                    period.length > 0 ? (
                      <Button variant="ghost" size="sm" onClick={() => setDetails(true)}>
                        By model and kind
                      </Button>
                    ) : undefined
                  }
                >
                  <p className="text-[13px] leading-5 text-foreground">{periodWords(periodSums(period, now), durationOf)}</p>
                </PageSection>
                {over.length > 0 && (
                  <PageSection title="Earlier">
                    {over.slice(0, shown).map((review) => (
                      <ReviewRow key={review.environmentId + review.id} review={review} usual={null} now={now} open={open} />
                    ))}
                    {over.length > shown && (
                      <Button variant="ghost" size="sm" className="mt-2 self-start" onClick={() => show((n) => n + PAGE)}>
                        Show more
                      </Button>
                    )}
                  </PageSection>
                )}
              </div>
            )}
          </Region>
        </div>
      </div>
      <OverTime open={details} onOpenChange={setDetails} reviews={period} from={from} now={now} />
    </section>
  );
}

