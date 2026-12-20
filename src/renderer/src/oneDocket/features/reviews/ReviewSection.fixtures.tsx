/**
 * The Review section over states today's record cannot hold: a reviewer skipped or limited, and a review stopped at
 * its cap come only from the review the host will keep (plan r7-reviews, slice 2). For `ui:preview` pictures; the
 * states the record does hold are pictured on his data (docs/agents/reviews.md).
 */
import type { ReviewRoundView as ReviewRound, ReviewSeatView as ReviewSeat, ReviewView as Review } from "@shared/contract-reviewView";
import { ReviewBody } from "./ReviewSection";

const HOUR = 3_600_000;
const AT = Date.UTC(2026, 11, 19, 21, 0);

const round = (n: number, seats: ReviewSeat[], over: Partial<ReviewRound> = {}): ReviewRound => ({
  n, by: "thread", recipe: "council", beganAt: AT - (5 - n) * HOUR, readEndedAt: AT - (5 - n) * HOUR + 600_000, fixedAt: null, readMs: 600_000, fixMs: 1_200_000, verdict: "not-yet", seats, findings: 3, ...over,
});
const review = (seats: ReviewSeat[], rounds: ReviewRound[], over: Partial<Review> = {}): Review => ({
  id: "r", sessionId: "s", source: "review", recipe: "council", by: "thread", state: "reading", round: rounds.length, seats, verdict: null, findings: null, since: AT, rounds, ...over,
});

const FOUR: ReviewSeat[] = [
  { label: "Opus", state: "scored", score: 8, passAt: 9 },
  { label: "Astra", state: "reading", passAt: 8 },
  { label: "Muse", state: "scored", score: 9, passAt: 8 },
  { label: "Gemini", state: "skipped", why: "limited", until: AT + 2 * HOUR, passAt: 8 },
];
const THREE: ReviewSeat[] = [
  { label: "Opus", state: "scored", score: 9, passAt: 9 },
  { label: "Astra", state: "scored", score: 9, passAt: 8 },
  { label: "Muse", state: "skipped", why: "his-skip" },
];
const EARLIER = round(1, [{ label: "Opus", state: "scored", score: 6 }, { label: "Astra", state: "scored", score: 7 }]);

function Panel({ value }: { value: Review }) {
  return (
    <div className="flex h-[560px] w-[320px] flex-col border-l border-border bg-background">
      <ReviewBody review={value} />
    </div>
  );
}

/** Four reviewers in round 2: one reading, one limited and skipped by itself. */
export function FourReading() {
  return <Panel value={review(FOUR, [EARLIER, round(2, FOUR, { readEndedAt: null, verdict: null })])} />;
}

/** Three reviewers, one he skipped for this review, passed in round 2. */
export function ThreePassed() {
  return <Panel value={review(THREE, [EARLIER, round(2, THREE, { verdict: "pass" })], { state: "passed" })} />;
}

/** Stopped at its cap of ten rounds: the one amber line. */
export function Stopped() {
  const last: ReviewSeat[] = [{ label: "Opus", state: "scored", score: 8, passAt: 9 }];
  const rounds = Array.from({ length: 10 }, (_, i) => round(i + 1, i === 9 ? last : [{ label: "Opus", state: "scored", score: 8 }]));
  return <Panel value={review(last, rounds, { state: "stopped", round: 10, cap: 10 })} />;
}
