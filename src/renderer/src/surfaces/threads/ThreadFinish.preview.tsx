// bun run ui:preview src/renderer/src/surfaces/threads/ThreadFinish.preview.tsx#StripFinish --shot --fresh
// A thread's expected time in the strip above its composer: after the turn's time, before Stop; with how far through
// its expected work it is; the same late; and what its hover says, the second ending with its review and landing (the tooltip's own words, drawn in the open since a static page has no hover).
import type { ThreadEta } from "@server/shared/contract-eta";
import { Button } from "../../components/ui/button";
import { FinishHover, ThreadFinish } from "./ThreadFinish";
import { NeedLine, type NeedTone } from "./NeedLine";
import { FINISH_YIELDS, ON_PLUS_AXIS, STRIP_TIME } from "./WorkingStrip";

const MIN = 60_000;
const NOW = new Date(2026, 11, 7, 15, 0).getTime();
export const previewClock = NOW;

const STEPS = ["Write the rule", "Tests", "Review", "Merge"];
const eta = (over: Partial<ThreadEta> = {}): ThreadEta => ({
  at: NOW + 68 * MIN,
  low: NOW + 50 * MIN,
  high: NOW + 110 * MIN,
  asOf: NOW,
  basis: { from: "estimates", samples: 31, ratio: 1.3 },
  step: { name: STEPS[0], at: NOW + 23 * MIN },
  steps: STEPS.map((name, i) => ({ name, status: i === 0 ? ("in_progress" as const) : ("pending" as const), at: NOW + [23, 38, 58, 68][i] * MIN })),
  ...over,
});

function Strip({ time, value }: { time: string; value: ThreadEta }) {
  return (
    <div className="flex h-7 w-full max-w-[768px] items-center gap-1 border-x border-transparent px-1.5 text-xs">
      <span role="timer" className={STRIP_TIME}>
        {time}
      </span>
      <ThreadFinish eta={value} now={NOW} />
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="xs">
          Stop
        </Button>
      </span>
    </div>
  );
}

export function StripFinish() {
  return (
    <div className="@container/working flex flex-col gap-4 bg-background p-4">
      <Strip time="4m 12s" value={eta()} />
      <Strip time="38m 40s" value={eta({ progress: { worked: 2_232_000, total: 3_600_000, rate: 1 } })} />
      <Strip time="39m 20s" value={eta({ at: NOW + MIN, finishing: true, step: undefined, steps: [], progress: { worked: 2360000, total: 2420000, rate: 1 } })} />
      <Strip time="1h 12m" value={eta({ slip: 20 * MIN, basis: { from: "history", samples: 240 } })} />
      <div className="max-w-80 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground" data-preview-hover>
        <FinishHover eta={eta()} now={NOW} />
      </div>
      {/* Two tasks left, then its review and its landing: the list's end. */}
      <div className="max-w-80 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground" data-preview-hover>
        <FinishHover
          eta={eta({
            steps: eta().steps!.slice(0, 2),
            after: [
              { kind: "review", status: "pending", at: NOW + 55 * MIN, rounds: 2 },
              { kind: "landing", status: "pending", at: NOW + 68 * MIN },
            ],
          })}
          now={NOW}
        />
      </div>
    </div>
  );
}

// bun run ui:preview src/renderer/src/surfaces/threads/ThreadFinish.preview.tsx#StripStages --shot --fresh
// Where its job stands, before the finish: in review by its own reviewers, fixing, landing, a weak forecast as a
// range; then a thread at rest between turns while its master reviews it (no turn's time, on the word column); and
// what the hover says of each review.
export function StripStages() {
  const review = eta({ step: undefined, steps: [], job: { now: "review", by: "own", round: 2, rounds: 3 } });
  const master = eta({ step: undefined, steps: [], job: { now: "review", by: "master", round: 1, between: true } });
  return (
    <div className="@container/working flex flex-col gap-4 bg-background p-4">
      <Strip time="12m 05s" value={review} />
      <Strip time="3m 40s" value={eta({ job: { now: "fixes", round: 2 }, progress: { worked: 2_232_000, total: 3_600_000, rate: 1 } })} />
      <Strip time="1m 10s" value={eta({ at: NOW + 6 * MIN, low: NOW + 4 * MIN, high: NOW + 9 * MIN, step: undefined, steps: [], job: { now: "landing" } })} />
      <Strip time="4m 12s" value={eta({ job: { now: "build", weak: true } })} />
      <Strip time="8m 30s" value={eta({ step: undefined, steps: [], job: { now: "review", by: "own", round: 1, weak: true } })} />
      <div className="flex h-7 w-full max-w-[768px] items-center border-x border-transparent px-1.5 text-xs" data-strip-past>
        <ThreadFinish eta={master} now={NOW} className="ms-9" />
      </div>
      <div className="max-w-80 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground" data-preview-hover>
        <FinishHover eta={review} now={NOW} />
      </div>
      <div className="max-w-80 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground" data-preview-hover>
        <FinishHover eta={master} now={NOW} />
      </div>
      <div className="max-w-80 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground" data-preview-hover>
        <FinishHover eta={eta({ step: undefined, steps: [], job: { now: "review", by: "own", round: 1, weak: true } })} now={NOW} />
      </div>
    </div>
  );
}

// bun run ui:preview src/renderer/src/surfaces/threads/ThreadFinish.preview.tsx#StripNeed --shot --fresh
// What a thread waits on him for, in the slot: at rest the slot's whole row with Open; while a turn runs one quiet
// button before Stop, the expected finish giving way to it in a narrow column (the last three rows, 20rem wide).
export function StripNeed() {
  const needs: [NeedTone, string][] = [
    ["asks", "An agent has a question"],
    ["failed", "Couldn't send"],
    ["held", "2 mails to send"],
  ];
  const turn = ([tone, words]: [NeedTone, string]) => (
    <div key={tone} className="group/turn flex h-7 w-full max-w-[768px] items-center gap-1 border-x border-transparent px-1.5 text-xs">
      <span role="timer" className={STRIP_TIME}>
        4m 12s
      </span>
      <span className={FINISH_YIELDS}>
        <ThreadFinish eta={eta()} now={NOW} />
      </span>
      <span className="ml-auto flex min-w-0 items-center gap-1">
        <NeedLine tone={tone} words={words} label={`Open ${words}`} onOpen={() => {}} turn />
        <Button variant="ghost" size="xs">
          Stop
        </Button>
      </span>
    </div>
  );
  return (
    <div className="flex flex-col gap-4 bg-background p-4">
      <div className="@container/working flex flex-col gap-4">
        {needs.map(([tone, words]) => (
          <div key={tone} className="flex h-7 w-full max-w-[768px] items-center border-x border-transparent px-1.5 text-xs">
            <NeedLine tone={tone} words={words} label={`Open ${words}`} onOpen={() => {}} axis={ON_PLUS_AXIS} />
          </div>
        ))}
        {needs.map(turn)}
      </div>
      <div className="@container/working flex w-80 flex-col gap-4">{needs.map(turn)}</div>
    </div>
  );
}
