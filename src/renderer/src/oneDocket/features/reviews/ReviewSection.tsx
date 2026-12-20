/**
 * A thread's Review section in the right panel (look A, "In the thread", with his ask of 2026-12-19: "large status
 * somewhere that shows current/last numbers big"). At its head one block: a big score for each reviewer of the
 * round now (once the review is over, of its last round), with its mark and the score it needs, and under the
 * numbers where the review stands. Under it the earlier rounds alone, newest first, so no score is said twice.
 * Then, from today's record, what it cannot tell (docs/agents/reviews.md).
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ReviewRoundView as ReviewRound, ReviewSeatView as ReviewSeat, ReviewView as Review } from "@shared/contract-reviewView";
import { reviewStands, roundKind, seatNames, seatSpoken, seatsWords, seatUnder, verdictWords } from "@shared/reviewWords";
import { durationOf } from "@shared/work/duration";
import { HarnessIcon, type MarkId } from "../../../chrome/HarnessIcon";
import { Loaded } from "../../../components/bones";
import { TruncateTip } from "../../../components/tip";
import { StatusMark } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { clockTime, dayTime } from "../../../lib/duration";
import { useMinuteClock } from "../../../lib/turnClock";
import { Facts } from "../../../surfaces/settings/hosts/Facts";
import { readThreadReview, type ReviewsStore } from "./store";

/** A reviewer's mark, by the harness its model runs in. */
export function markOf(label: string | null): MarkId | null {
  if (!label) return null;
  if (/^(Opus|Fable|Sonnet|Haiku|Claude)$/.test(label)) return "claude";
  if (/^(Astra|Sol|GPT)$/.test(label)) return "codex";
  if (label === "Muse") return "muse";
  if (label === "Gemini") return "antigravity";
  return null;
}

/**
 * The review figure (docs/DESIGN.md "Type scale"): one reviewer's score, big. 40 on 44 for one or two reviewers, his
 * usual case, so a lone score reads as large status; 28 on 32 for three or four, which still fit the 320px panel.
 */
const FIGURE_LARGE = "text-[40px] leading-11 font-semibold tracking-[-0.02em] tabular-nums";
const FIGURE_SMALL = "text-[28px] leading-8 font-semibold tracking-[-0.02em] tabular-nums";

/**
 * One reviewer in the block: its mark and name, its score as the figure (an em dash at the figure's size where it has
 * none), and on the line under it the score it needs, or why there is no score. One phrase for a screen reader.
 */
function Seat({ seat, name, large }: { seat: ReviewSeat; name: string; large: boolean }) {
  const mark = markOf(seat.label);
  // A reading seat's minutes move on the shared minute clock; a seat at rest subscribes to nothing.
  const now = useMinuteClock(seat.state === "reading");
  const under = seatUnder(seat, (at) => clockTime(at), now);
  return (
    <div role="group" aria-label={seatSpoken(seat, name, (at) => clockTime(at), now)} className="flex min-w-0 flex-col" data-review-seat={seat.state}>
      <span aria-hidden className="flex h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {mark && <HarnessIcon harness={mark} className="size-3.5 shrink-0" />}
        <span className="truncate">{name}</span>
      </span>
      {/* No score: an en dash in the figure's line at regular weight, muted, so the empty seat holds the number's place
          without drawing a heavy bar. */}
      <span aria-hidden className={cn(large ? FIGURE_LARGE : FIGURE_SMALL, seat.state === "scored" ? "text-foreground" : "font-normal text-muted-foreground")} data-review-figure>
        {seat.state === "scored" ? seat.score : "\u2013"}
      </span>
      <span aria-hidden className="flex h-4 min-w-0 items-center gap-1 text-xs leading-4 whitespace-nowrap text-muted-foreground">
        {seat.state === "reading" && <StatusMark state="working" word={false} className="shrink-0" />}
        <TruncateTip text={under}>
          <span className="truncate">{under}</span>
        </TruncateTip>
      </span>
    </div>
  );
}

/**
 * The block's numbers: the round the review is in when it has a record, else the last that has one (a master
 * reading again is written only when it answers).
 */
export function blockRound(review: Review): ReviewRound | null {
  const now = review.rounds.find((round) => round.n === review.round);
  return now ?? review.rounds.at(-1) ?? null;
}

/** The head of the section: the numbers big, and in one line under them the round and where the review stands. */
export function ReviewBlock({ review }: { review: Review }) {
  const round = blockRound(review);
  const seats = round && round.n === review.round ? review.seats : (round?.seats ?? []);
  const names = seatNames(seats);
  const stands = reviewStands(review, (at) => clockTime(at));
  // Where the numbers are from an earlier round than the one it is in, the line says whose they are.
  const line = round && round.n !== review.round ? `${stands}. Scores from round ${round.n}` : stands;
  return (
    <section aria-label="Where the review stands" className="flex flex-col gap-2">
      {seats.length ? (
        // Two columns at most, so a seat's state ("Reading 12 min", "Limited until 6:10 PM") keeps its one line in the
        // 320px panel; three or four reviewers take two rows at the smaller figure.
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          {seats.map((seat, i) => (
            <Seat key={`${seat.label ?? ""}:${i}`} seat={seat} name={names[i]} large={seats.length <= 2} />
          ))}
        </div>
      ) : (
        <p className="text-[13px] leading-5 text-muted-foreground">No reviewer named yet</p>
      )}
      <p className={cn("text-[13px] leading-5 font-medium", review.state === "stopped" ? "text-warning" : "text-foreground")}>{line}</p>
    </section>
  );
}

/** An earlier round on the rail: what it said and its scores, then whose read it was and how long the fixes took. */
function EarlierRound({ round, last }: { round: ReviewRound; last: boolean }) {
  const read = round.readEndedAt !== null;
  return (
    <li className="grid grid-cols-[14px_minmax(0,1fr)] gap-x-2">
      <span className="flex flex-col items-center">
        <span className="flex h-5 items-center">
          <span aria-hidden className={cn("size-1.5 rounded-full", round.verdict === "pass" ? "bg-foreground" : "bg-muted-foreground")} />
        </span>
        {!last && <span aria-hidden className="w-px flex-1 bg-border" />}
      </span>
      <div className={cn("min-w-0", !last && "pb-4")}>
        <div className="flex items-baseline gap-3 text-[13px] leading-5">
          <span className="font-medium text-foreground">Round {round.n}</span>
          <span className="ms-auto text-xs text-muted-foreground tabular-nums">{dayTime(round.beganAt)}</span>
        </div>
        {/* Each its own line: what the round said, then whose read it was and how long its fixes took. */}
        <Facts className="mt-0.5 flex text-xs text-muted-foreground" parts={[verdictWords(round.verdict, read), seatsWords(round.seats)]} />
        <Facts className="mt-0.5 flex text-xs text-muted-foreground" parts={[roundKind(round), round.fixMs ? `then ${durationOf(Math.max(1, Math.round(round.fixMs / 60_000)))} of fixes` : null]} />
      </div>
    </li>
  );
}

/** The section over a review read whole. */
export function ReviewBody({ review }: { review: Review }) {
  const shown = blockRound(review);
  const earlier = review.rounds.filter((round) => round !== shown).reverse();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto p-3" data-review-section>
      <ReviewBlock review={review} />
      {earlier.length > 0 && (
        <section aria-labelledby="review-earlier">
          <h3 id="review-earlier" className="text-xs font-medium text-muted-foreground">
            Earlier rounds
          </h3>
          <ol className="mt-2 flex flex-col">
            {earlier.map((round, i) => (
              <EarlierRound key={round.n} round={round} last={i === earlier.length - 1} />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

/** What a read shows while it is out: a review in the shape the section draws. */
const SAMPLE: Review = {
  id: "sample",
  sessionId: "sample",
  source: "rounds",
  recipe: "council",
  by: "thread",
  state: "reading",
  round: 2,
  seats: [
    { label: "Opus", state: "scored", score: 8, passAt: 9 },
    { label: "Astra", state: "scored", score: 9, passAt: 8 },
  ],
  verdict: null,
  findings: null,
  since: 0,
  rounds: [
    { n: 1, by: "thread", recipe: "council", beganAt: 0, readEndedAt: 1, fixedAt: 2, readMs: 1, fixMs: 600_000, verdict: "not-yet", seats: [{ label: "Opus", state: "scored", score: 6 }], findings: null },
    { n: 2, by: "thread", recipe: "council", beganAt: 3, readEndedAt: null, fixedAt: null, readMs: null, fixMs: null, verdict: null, seats: [], findings: null },
  ],
};

/** The panel's section: the thread's review asked of its host, again whenever the host says a review moved. */
export function ReviewSection({ store, environmentId, sessionId }: { store: ReviewsStore; environmentId: string; sessionId: string }) {
  // Its own thread's summary, kept as one object while it is unchanged (store.ts): only its change asks the host again.
  const summary = useSyncExternalStore(store.subscribe, () => store.summaryOf(environmentId, sessionId));
  const [read, setRead] = useState<{ key: string; review: Review | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const key = `${environmentId}\n${sessionId}`;
  useEffect(() => {
    let live = true;
    readThreadReview(environmentId, sessionId).then(
      (review) => {
        if (!live) return;
        setRead({ key, review });
        setFailed(false);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [environmentId, sessionId, key, summary]);
  const current = read?.key === key ? read : null;
  return (
    <Loaded
      data={current ? current : null}
      sample={{ key, review: SAMPLE }}
      label="Loading the review"
      failed={failed && !current ? <p className="p-3 text-xs text-muted-foreground">Could not read the review</p> : null}
    >
      {({ review }) => (review ? <ReviewBody review={review} /> : <p className="p-3 text-[13px] text-muted-foreground">No review recorded</p>)}
    </Loaded>
  );
}
