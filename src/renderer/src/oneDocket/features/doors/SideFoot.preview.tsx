import { AwayRowView } from "../../../chrome/AwayRow";
import { Button } from "../../../components/ui/button";
import { RunningUsage } from "./RunningUsage";
import { FootShell } from "./SideFoot";
import type { RunningLine } from "./usageLines";

/** A held clock, so the reset words read the same in every capture. */
export const previewClock = Date.UTC(2026, 11, 19, 19, 10);
const HOUR = 60 * 60_000;

// Real-shaped, never his: the catalog's model names, shares as `modelMeter` gives them.
const made = (provider: RunningLine["provider"], model: string, share: number, hours: number, account = "one"): RunningLine => {
  const meter = { share, resetsAt: previewClock + hours * HOUR, limited: share === 0 };
  return { provider, model, ...meter, accounts: [{ account, ...meter }] };
};
const LINES: RunningLine[] = [
  made("claude", "Fable 5.2", 0, 2),
  made("codex", "GPT-6.3 Astra", 0.06, 0.7),
  made("claude", "Opus 5.5", 0.34, 3),
  made("codex", "GPT-6.2 Sol", 0.62, 90),
  made("antigravity", "Gemini 4 Neon", 0.88, 4),
];
const PICKS: Record<string, RunningLine[]> = {
  none: [],
  one: [LINES[3]!],
  three: [LINES[2]!, LINES[3]!, LINES[4]!],
  low: [LINES[0]!, LINES[1]!, LINES[2]!],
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
