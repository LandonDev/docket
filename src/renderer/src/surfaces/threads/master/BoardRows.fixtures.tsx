// Fixtures for `bun run ui:preview src/renderer/src/surfaces/threads/master/BoardRows.tsx#StepRow` (also #NeedRow and #LimitRowView).
// A running step's console stays open and its elapsed time is fixed; a failed step's log is folded until its row is pressed.
import type { LiveStep } from "./steps";

const clock = Date.UTC(2026, 9, 21, 15, 20);
const t = clock - 5 * 60_000;
const noop = async () => {};
const missing = 'error: Module not found "scripts/gate.ts"';
const RULES = { land: "as-they-finish" } as const;

const gate = (over: Partial<LiveStep>): LiveStep => ({ id: "gate", name: "Gate", kind: "gate", status: "running", detail: "", startedAt: t, log: [], ...over });
const props = (step: LiveStep) => ({ step, rules: RULES, clock, onStop: noop, onRerun: noop });

export const StepRow = [
  {
    // A running step's count and its label are one detail with a comma; its console is open under it.
    name: "gate running",
    props: props(gate({ progress: { done: 3, total: 7, label: "vitest" }, log: ["✓ typecheck 12s", "vitest: 3 of 7 files"] })),
  },
  {
    name: "starting",
    props: props(gate({ startedAt: clock - 400 })),
  },
  {
    // The gate's failing part in words; the path and the test's name are the log's, behind a press on the row.
    name: "vitest failed",
    props: props(
      gate({
        status: "failed",
        detail: "vitest: src/total.test.ts > rounds the total",
        endedAt: t + 69_000,
        log: ["  ✓ typecheck  21.0s  passed", "  ✗ vitest       48s  failed  exit 1", "--- vitest (last lines) ---", " FAIL  src/total.test.ts > rounds the total", "AssertionError: expected 3 to be 4", "--- end vitest ---", "gate failed: vitest in 1m 9s"],
      }),
    ),
  },
  {
    name: "vitest failed, its log open",
    props: {
      ...props(gate({ status: "failed", detail: "vitest: src/total.test.ts > rounds the total", endedAt: t + 69_000, log: ["  ✗ vitest       48s  failed  exit 1", " FAIL  src/total.test.ts > rounds the total", "AssertionError: expected 3 to be 4", "gate failed: vitest in 1m 9s"] })),
      defaultOpen: true,
    },
  },
  {
    // A script that never ran: its one line is the row's, with no log to open.
    name: "gate script missing",
    props: props(gate({ status: "failed", detail: missing, endedAt: t, log: [missing] })),
  },
  {
    // With no log the row's words are the only explanation: they wrap, and the row grows.
    name: "a long failure with no log",
    props: props(gate({ status: "failed", detail: "The release script stopped: the signing identity was not found in the keychain, and the notary step never ran", endedAt: t, log: [] })),
  },
  {
    // A key that may only read: no Stop.
    name: "running, read only",
    props: { step: gate({ progress: { done: 3, total: 7, label: "vitest" }, log: ["✓ typecheck 12s"] }), rules: RULES, clock },
  },
  {
    // The master's host away: Run again is held in place.
    name: "failed, the host away",
    props: { ...props(gate({ status: "failed", detail: "exit 1", endedAt: t + 3_000, log: ["$ bun run smoke", "exit 1"] })), held: "The box is not connected" },
  },
];

export const NeedRow = [
  { name: "with a detail", props: { need: { id: "n1", title: "Enter the code Apple sent to your phone", detail: "Push notifications, on the Mac" }, clock: "3m", onReply: noop, onDismiss: noop } },
  { name: "the title alone", props: { need: { id: "n2", title: "Press Publish in Settings" }, clock: "12m", onReply: noop, onDismiss: noop } },
];

export const LimitRowView = [
  { name: "one thread", props: { limit: { key: "limit:Fable 5.2", title: "Fable 5.2 limit", detail: "Inbox swipe waits until 10:00 PM" }, clock: "18m", fix: { label: "Resume", run: noop } } },
  { name: "several", props: { limit: { key: "limit:Fable 5.2", title: "Fable 5.2 limit", detail: "3 threads wait until 10:00 PM" }, clock: "18m", fix: { label: "Resume all", run: noop } } },
  { name: "a key that may only read", props: { limit: { key: "limit:Fable 5.2", title: "Fable 5.2 limit", detail: "3 threads wait" }, clock: "4m" } },
];

export default StepRow;
