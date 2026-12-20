/**
 * The Reviews page over made-up reviews, for `ui:preview` pictures (docs/agents/reviews.md "The Reviews page"):
 * many, none, one in flight, a failed one, a reviewer skipped as limited, long names, and the sums behind "By model
 * and kind". Proof on his real data is the master's, on the box.
 */
import type { ReviewRoundView as SummaryRound, ReviewSeatView as SummarySeat } from "@shared/contract-reviewView";
import { ReviewsView } from "./ReviewsView";
import { OverTimeTables } from "./OverTime";
import type { HostReview, WorkspaceReviews } from "./workspaceReviews";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const previewClock = Date.UTC(2026, 11, 19, 21, 0);
const NOW = previewClock;
const noop = () => {};

const opus = (score?: number, state: SummarySeat["state"] = score === undefined ? "unheard" : "scored"): SummarySeat => ({ label: "Opus", model: "claude-opus-5-5", state, passAt: 9, ...(score !== undefined ? { score } : {}) });
const astra = (score?: number, state: SummarySeat["state"] = score === undefined ? "unheard" : "scored"): SummarySeat => ({ label: "Astra", model: "gpt-6.3-astra", state, passAt: 8, ...(score !== undefined ? { score } : {}) });
const muse = (score?: number): SummarySeat => ({ label: "Muse", model: "muse-wonder-full-1.0", state: score === undefined ? "unheard" : "scored", passAt: 8, ...(score !== undefined ? { score } : {}) });
const limited: SummarySeat = { label: "Gemini", model: "gemini-4-neon", state: "skipped", why: "limited", until: NOW + 2 * HOUR, passAt: 8 };

const round = (n: number, beganAt: number, seats: SummarySeat[], over: Partial<SummaryRound> = {}): SummaryRound => ({
  n, by: "thread", recipe: "Council", beganAt, readEndedAt: beganAt + 12 * MIN, fixedAt: beganAt + 40 * MIN, readMs: 12 * MIN, fixMs: 28 * MIN, verdict: "not-yet", seats, findings: 2, ...over,
});

let ids = 0;
function review(title: string, rounds: SummaryRound[], over: Partial<HostReview> = {}): HostReview {
  const last = rounds[rounds.length - 1];
  return {
    id: `r${++ids}`, sessionId: `s${ids}`, environmentId: "box", source: "review", recipe: "Council", by: "thread", state: "passed",
    round: rounds.length, seats: last?.seats ?? [], verdict: last?.verdict ?? null, since: (last?.beganAt ?? NOW) + 20 * MIN, rounds, title,
    builder: { provider: "claude", model: ids % 3 ? "claude-fable-5-2" : "claude-opus-5-5" }, ...over,
  };
}

const passedTwo = (title: string, at: number) => review(title, [round(1, at, [opus(6), astra(7)]), round(2, at + 50 * MIN, [opus(9), astra(9)], { verdict: "pass" })]);
const passedOne = (title: string, at: number) => review(title, [round(1, at, [opus(9), astra(8), limited], { verdict: "pass" })]);

const reading = review("Redraw the ridge trail map", [round(1, NOW - 69 * MIN, [opus(7), astra(8)]), round(2, NOW - 8 * MIN, [opus(8), astra(undefined, "reading"), limited], { readEndedAt: null, fixedAt: null, verdict: null })], { state: "reading", since: NOW - 8 * MIN });
const fixing = review("Check the map links", [round(1, NOW - 36 * MIN, [opus(6), astra(7)])], { state: "fixing", since: NOW - 24 * MIN });
const capped = review("Proof the index", Array.from({ length: 10 }, (_, i) => round(i + 1, NOW - (10 - i) * 21 * MIN, [opus(8)])), { state: "ended", verdict: "not-yet", cap: 10, since: NOW - 3 * MIN });
const halted = review("Merge the two legends", [round(1, NOW - 30 * HOUR, [opus(7), astra(undefined, "unheard")], { verdict: null })], { state: "stopped", since: NOW - 29 * HOUR });
const failed = review("Shorten the packing list", [round(1, NOW - 2 * DAY, [{ ...limited }, { label: "Muse", model: "muse-wonder-full-1.0", state: "skipped", why: "not-signed-in" }], { verdict: "none-ran", fixedAt: null, fixMs: null })], { state: "ended", verdict: "none-ran", since: NOW - 2 * DAY + 2 * MIN });
const unheard = review("Sort the photo credits", [round(1, NOW - 3 * DAY, [opus(), astra(8)], { verdict: null })], { state: "ended", source: "rounds", recipe: "reviewer", by: "master", since: NOW - 3 * DAY + 30 * MIN });
const long = review(
  "Rewrite every caption on the long-distance trail guide's printed map so each one names its viewpoint, its height and the walking time from the nearest car park",
  [round(1, NOW - 5 * HOUR, [opus(7), astra(8), muse(9)]), round(2, NOW - 4 * HOUR, [opus(9), astra(9), muse(9)], { verdict: "pass" })],
);

const earlier: HostReview[] = [
  passedTwo("Review the captions", NOW - 6 * HOUR),
  passedOne("Set the page order", NOW - 9 * HOUR),
  failed,
  unheard,
  passedTwo("Correct the trail names", NOW - 4 * DAY),
  passedOne("Fix the contour colours", NOW - 8 * DAY),
  passedTwo("Add the ferry timetable", NOW - 12 * DAY),
  passedOne("Tidy the legend", NOW - 19 * DAY),
  passedTwo("Mark the closed paths", NOW - 26 * DAY),
  passedOne("Draft the safety page", NOW - 40 * DAY),
];

const online = (reviews: HostReview[]): WorkspaceReviews => ({ reviews, hosts: [{ environmentId: "box", state: "online" }] });

function Page({ data }: { data: WorkspaceReviews }) {
  return (
    <div className="grid min-h-[640px] grid-rows-[0_auto_1fr] bg-background">
      <ReviewsView data={data} label="Trail guide" now={NOW} close={noop} open={noop} retry={noop} />
    </div>
  );
}

/** Many reviews: three open (reading with a reviewer limited, fixing, ended at its cap), then earlier ones with a Stop press among them. */
export function Many() {
  return <Page data={online([reading, fixing, capped, halted, ...earlier])} />;
}

/** A workspace with no review yet. */
export function None() {
  return <Page data={online([])} />;
}

/** One review in flight and nothing before it. */
export function InFlight() {
  return <Page data={online([reading])} />;
}

/** A review no reviewer could run, and one whose score was never heard, beside a computer that did not answer. */
export function Failed() {
  return <Page data={{ reviews: [failed, unheard, passedOne("Set the page order", NOW - 9 * HOUR)], hosts: [{ environmentId: "box", state: "online" }, { environmentId: "mac", state: "failed" }] }} />;
}

/** A long title cut at the row's edge, and three reviewers' scores across two rounds. */
export function LongNames() {
  return <Page data={online([long, ...earlier.slice(0, 3)])} />;
}

/** The first read still out: the rows drawn as bones. */
export function Loading() {
  return <Page data={{ reviews: [], hosts: [{ environmentId: "box", state: "loading" }] }} />;
}

/** The sums behind "By model and kind": the dialog's tables at its 768px width (the dialog's frame is the kit's). */
export function ByModelAndKind() {
  const reviews = [reading, fixing, capped, halted, long, ...earlier.filter((r) => r.since >= NOW - 30 * DAY)];
  return (
    <div className="flex max-w-3xl flex-col gap-6 bg-popover p-5">
      <OverTimeTables reviews={reviews} from={NOW - 30 * DAY} now={NOW} />
    </div>
  );
}
