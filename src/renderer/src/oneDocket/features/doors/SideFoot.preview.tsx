import { AwayRowView } from "../../../chrome/AwayRow";
import { Button } from "../../../components/ui/button";
import { RunningUsage } from "./RunningUsage";
import { FootShell } from "./SideFoot";
import type { RunningLine } from "./usageLines";

/** A held clock, so the reset words read the same in every capture. */
export const previewClock = Date.UTC(2026, 11, 19, 19, 10);
const HOUR = 60 * 60_000;

// Real-shaped, never his: account names as Aliax profiles are named, shares as `accountMeter` gives them.
const LINES: RunningLine[] = [
  { provider: "claude", account: "studio", share: 0, resetsAt: previewClock + 2 * HOUR, limited: { until: previewClock + 2 * HOUR } },
  { provider: "codex", account: "team-two", share: 0.06, resetsAt: previewClock + 40 * 60_000, limited: null },
  { provider: "claude", account: "personal", share: 0.34, resetsAt: previewClock + 3 * HOUR, limited: null },
  { provider: "codex", account: "team-one", share: 0.62, resetsAt: previewClock + 90 * HOUR, limited: null },
  { provider: "antigravity", account: "a-long-account-name-that-cuts", share: 0.88, resetsAt: previewClock + 4 * HOUR, limited: null },
];
const PICKS: Record<string, RunningLine[]> = {
  none: [],
  one: [LINES[3]!],
  three: [LINES[2]!, LINES[3]!, LINES[4]!],
  low: [LINES[1]!, LINES[2]!],
  five: LINES,
};

/** The side column's foot at its own width. Presentation only: no thread runs and no account is read. */
export function Foot({ running = "three", away = false, width = 288 }: { running?: keyof typeof PICKS; away?: boolean; width?: number }) {
  const lines = PICKS[running]!;
  return (
    <div className="one-window text-[13px]" style={{ width }}>
      <FootShell
        running={lines.length > 0 && <RunningUsage lines={lines} now={previewClock} />}
        away={<AwayRowView view={{ all: away, any: away, at: away ? previewClock : 0, away: [] }} onToggle={() => {}} />}
        trailing={lines.length === 0 && <Button variant="ghost" size="sm">Usage</Button>}
      />
    </div>
  );
}
