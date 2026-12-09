// The limits strip's states for `bun run ui:preview src/renderer/src/chrome/LimitStrip.fixtures.tsx#…`:
// the rail's foot at its default width (200px) and a wide one (260px), the strip under Claude's usage row.
import type { Failure } from "@server/shared/events";
import { limitLinesOf, type LimitLine, type LimitPress } from "@server/shared/limitStrip";
import type { UsageMeter } from "@server/shared/usageMeter";
import { HeldTip } from "../components/heldTip";
import { Button } from "../components/ui/button";
import { resetClock } from "../lib/resetClock";
import { LimitLineView, unbroken, type OfferedPress } from "./LimitStrip";
import { MeterRowView, StripHead } from "./UsageMeter";

// 2:00 PM on a Sunday, in the reader's zone.
const NOW = new Date(2026, 11, 6, 14, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const TODAY = NOW + 70 * MIN;
const THURSDAY = NOW + 4 * 24 * HOUR + 70 * MIN;

type Limit = NonNullable<Failure["limit"]>;
const stop = (id: string, limit: Partial<Limit>, state: "owed" | "spent" = "spent", provider: "claude" | "antigravity" = "claude") => ({
  id,
  provider,
  canContinue: true,
  failure: {
    kind: "rate_limited" as const,
    account: id === "c" ? "work@example.com" : "main@example.com",
    summary: "s",
    cause: "c.",
    limit: { window: { model: "Fable" }, resetsAt: TODAY, asOf: NOW, room: false, ...limit },
    resume: { made: state === "spent" ? 3 : 0, state },
  } satisfies Failure,
});
type Stop = ReturnType<typeof stop>;

const linesOf = (stops: Stop[]): LimitLine[] => limitLinesOf(stops, (at) => unbroken(resetClock(at, NOW)), NOW);
const pressesOf = (line: LimitLine, held: string | null = null): OfferedPress[] =>
  (["resume", "fallback"] as const).flatMap((press) => (line.presses[press].length > 0 ? [{ press, ids: line.presses[press], held }] : []));

const claude: UsageMeter = {
  share: 0.41,
  resetsAt: NOW + 3 * 24 * HOUR,
  limited: null,
  withRoom: 2,
  windows: [
    { label: "Weekly", name: "Week", share: 0.41, resetsAt: NOW + 3 * 24 * HOUR },
    { label: "Fable", name: "Fable", share: 0, resetsAt: TODAY },
  ],
};
const codex: UsageMeter = { share: 0.8, resetsAt: NOW + 2 * HOUR, limited: null, withRoom: 2, windows: [] };
/** Every account's 5-hour window spent: the row's own time is the one the strip names. */
const spent: UsageMeter = { share: 0, resetsAt: TODAY, limited: { until: TODAY }, withRoom: 0, windows: [] };

function Foot({
  stops,
  width = 200,
  meter = claude,
  busy = null,
  held = null,
}: {
  stops: Stop[];
  width?: number;
  /** null: no account of the provider on this host, the stops are another host's. */
  meter?: UsageMeter | null;
  busy?: LimitPress | null;
  held?: string | null;
}) {
  const lines = linesOf(stops);
  return (
    <div className="flex flex-col bg-sidebar px-2 py-2" style={{ width }}>
      {meter ? (
        <MeterRowView provider="claude" meter={meter} now={NOW} said={lines.flatMap((line) => (line.resetsAt === null ? [] : [line.resetsAt]))} />
      ) : (
        <StripHead provider="claude" />
      )}
      <div className="flex flex-col gap-1">
        {lines.map((line) => (
          <LimitLineView key={line.key} line={line} presses={pressesOf(line, held)} busy={busy} onPress={() => {}} />
        ))}
      </div>
      <MeterRowView provider="codex" meter={codex} now={NOW} />
    </div>
  );
}

const three = (limit: Partial<Limit>, state: "owed" | "spent" = "spent") => [stop("a", limit, state), stop("b", limit, state), stop("c", limit, state)];

/** Fable is out and the host resumes no more: Opus is the one press. */
export const OutWithOpus = () => <Foot stops={three({ fallback: true })} />;
export const OutWithOpusWide = () => <Foot stops={three({ fallback: true })} width={260} />;
/** Fable has room again: one press. Opus is not offered for a thread Fable can take. */
export const Back = () => <Foot stops={three({ room: true, fallback: true })} />;
export const BackWide = () => <Foot stops={three({ room: true, fallback: true })} width={260} />;
/** The threads split: one has room, two can only go on as Opus. Each press says how many it moves. */
export const Split = () => <Foot stops={[stop("a", { room: true }), stop("b", { fallback: true }), stop("c", { fallback: true })]} />;
/** The host resumes them by itself at the reset: no amber, no press. */
export const ResumesThen = () => <Foot stops={[stop("a", { resetsAt: THURSDAY }, "owed"), stop("b", { resetsAt: THURSDAY }, "owed")]} />;
/** An old read of the reset says "about"; one thread and no press, so no amber; the row above leaves the time, and its amber, to the strip. */
export const AboutOneThread = () => <Foot stops={[stop("a", { window: "5h", asOf: NOW - 2 * HOUR })]} meter={spent} />;
/** No time on file. */
export const NoTime = () => <Foot stops={three({ resetsAt: null, window: "weekly" })} />;
/** Two limits of one provider: 16px between the blocks. The second is on its way by itself: words alone. */
export const TwoLimits = () => <Foot stops={[...three({ fallback: true }), stop("d", { window: "5h", room: true }, "owed")]} />;
/** The stops are another host's and this one has no account of the provider: a still head names the block. */
export const NoRowOfItsOwn = () => <Foot stops={three({ resetsAt: null, window: "weekly" })} meter={null} />;
export const Pressing = () => <Foot stops={[stop("a", { room: true }), stop("b", { fallback: true }), stop("c", { fallback: true })]} busy="resume" width={260} />;
export const HostAway = () => <Foot stops={[stop("a", { room: true }), stop("b", { fallback: true }), stop("c", { fallback: true })]} held="The box is offline" width={260} />;

/**
 * An Antigravity account out, its threads going on there at the reset by themselves; another Google account on this
 * computer has room, so Switch account is his to press (docs/agents/antigravity.md "Holding and switching").
 */
export const GoogleOut = () => {
  const stops = ["a", "b"].map((id) => stop(id, { window: "5h" }, "owed", "antigravity"));
  return (
    <div className="flex flex-col bg-sidebar px-2 py-2" style={{ width: 200 }}>
      <MeterRowView provider="antigravity" meter={spent} now={NOW} said={[TODAY]} />
      {linesOf(stops).map((line) => (
        <LimitLineView
          key={line.key}
          line={line}
          presses={[]}
          onPress={() => {}}
          pick={
            <Button variant="secondary" size="xs">
              Switch account
            </Button>
          }
        />
      ))}
    </div>
  );
};

/** The same, its computer away: Switch account held in place, the link's words its tooltip. */
export const GoogleHeld = () => {
  const stops = ["a", "b"].map((id) => stop(id, { window: "5h" }, "owed", "antigravity"));
  return (
    <div className="flex flex-col bg-sidebar px-2 py-2" style={{ width: 200 }}>
      <MeterRowView provider="antigravity" meter={spent} now={NOW} said={[TODAY]} />
      {linesOf(stops).map((line) => (
        <LimitLineView
          key={line.key}
          line={line}
          presses={[]}
          onPress={() => {}}
          pick={
            <HeldTip held="The box is offline" className="flex-col">
              <Button variant="secondary" size="xs" disabled>
                Switch account
              </Button>
            </HeldTip>
          }
        />
      ))}
    </div>
  );
};

/** Every state in one look. */
export const All = () => (
  <div className="flex flex-wrap items-start gap-4 p-4">
    {[OutWithOpus, Back, Split, ResumesThen, AboutOneThread, NoTime, TwoLimits, NoRowOfItsOwn, OutWithOpusWide, BackWide, Pressing, HostAway, GoogleOut, GoogleHeld].map((State, i) => (
      <State key={i} />
    ))}
  </div>
);
