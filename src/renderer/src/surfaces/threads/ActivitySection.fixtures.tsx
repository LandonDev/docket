// Fixtures for `bun run ui:preview src/renderer/src/surfaces/threads/ActivitySection.tsx#ActivityRows`.
// The real waits of lane W1 (.temp-code/plans/docket-philosophy/w1-looks/real-states.md), on a fixed clock. The console
// is drawn by a still stand-in (xterm paints on a canvas a static page has none of): the same row above it, the lines as text.
import type { ReactNode } from "react";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import type { BackgroundWork, Busy } from "@server/shared/events";
import { notStartedLine } from "@server/shared/watch";
import { Button } from "../../components/ui/button";
import { Copy, Search } from "../../chrome/icons";
import { activityRows } from "../../lib/activity";
import type { ComputerEntry } from "../../lib/computerSessions";
import type { LiveServer } from "../../lib/devServers";

const now = 1_800_000_000_000;
const MIN = 60_000;

const OUTPUT: Record<string, string> = {
  suite: [
    " ✓ src/main/server/work/mail/faces.test.ts (14 tests) 212ms",
    " ✓ src/renderer/src/lib/threadStripModel.test.ts (61 tests) 48ms",
    " ✓ src/shared/watch.test.ts (22 tests) 9ms",
    " ❯ src/main/server/gateway.test.ts (9 tests | 2 failed) 1204ms",
    "   × routes a scoped profile to its own account 311ms",
    "     → expected 'acct_b' to be 'acct_a'",
    " ✓ src/main/server/work/outbox/earned.test.ts (38 tests) 97ms",
    " ✓ src/renderer/src/surfaces/threads/ActivitySection.dom.test.tsx (17 tests) 1422ms",
    " ✓ src/main/server/batch.test.ts (212 tests) 3310ms",
    " ✓ src/renderer/src/work/sheets/grid/select.test.ts (44 tests) 61ms",
    " ✓ src/main/server/mergeReview.test.ts (96 tests) 2204ms",
  ].join("\n"),
  hung: ["[76 / 94] Compiling TempCodeClient ThreadSheets.swift", "[77 / 94] Compiling TempCodeClient LinePhase.swift", "[78 / 94] Compiling TempCodeClientTests LinePhaseTests.swift", "[79 / 94] TempCodeClientTests-product"].join("\n"),
  gate: ["[gate] commit tier, 9 rows", "ok   typecheck 3m 52s", "ok   guards 41s", "ok   unit: shared 1m 08s", "ok   unit: main 6m 31s", "run  unit: renderer 9m 12s so far", " ✓ src/renderer/src/lib/activity.test.ts (31 tests) 22ms", " ✓ src/renderer/src/surfaces/transcript/TurnEnd.dom.test.tsx (48 tests) 2110ms"].join("\n"),
  unstarted: "$ tail -45 /tmp/hamlet/run.log",
  package: ["$ bun run package:linux", "packaging platform=linux arch=x64", "error: ENOSPC: no space left on device, write", "[exited with code 1]"].join("\n"),
};

/** The console's still stand-in: the row RunConsole draws above the output, and the lines as text. */
function StillConsole({ source, lead, trailing }: { source: { taskId: string }; lead?: ReactNode; trailing?: ReactNode; active: boolean }) {
  const text = OUTPUT[source.taskId.replace(/^call:/, "")];
  return (
    <div data-slot="run-console" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 ps-3 pe-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">{lead}</div>
        <Button variant="ghost" size="icon-xs" aria-label="Find in the output" className="text-muted-foreground">
          <Search />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Copy the output" className="text-muted-foreground">
          <Copy />
        </Button>
        {trailing}
      </div>
      <pre className="min-h-0 flex-1 overflow-hidden px-3 py-2 font-mono text-xs leading-[1.3] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
        {text ?? <span className="font-sans text-muted-foreground">No output yet</span>}
      </pre>
    </div>
  );
}

const bg = (over: Partial<BackgroundWork>): BackgroundWork => ({ tasks: [], agents: [], batch: null, watchingSince: null, ...over });
const scene = (status: "watching" | "running" | "idle", background: BackgroundWork, busyWith?: Busy) => {
  const meta = { id: "s1", status, background, ...(busyWith ? { busyWith } : {}) };
  return { threadId: "s1", rows: activityRows({ meta, devServers: [], macCalls: [] }), meta, at: now, Console: StillConsole };
};
const suite = scene(
  "watching",
  bg({
    watchingSince: now - 42 * MIN,
    tasks: [
      {
        id: "suite",
        label: "Whole suite then bundle check",
        kind: "shell",
        startedAt: now - 42 * MIN,
        command: "heavy bunx vitest run > /tmp/psugg/suite10.log 2>&1; heavy bun run check:bundle > /tmp/psugg/bundle10.log 2>&1",
        sources: ["suite10.log", "bundle10.log", "Output"],
        life: { lastOutputAt: now - 2_000, count: { done: 412, total: 1471 } },
      },
    ],
  }),
  { line: "Running whole suite then bundle check", since: now - 42 * MIN, item: "suite", lastOutputAt: now - 2_000, count: { done: 412, total: 1471 } },
);

const hung = scene(
  "watching",
  bg({
    watchingSince: now - 16 * MIN,
    tasks: [
      {
        id: "hung",
        label: "Waiting for test.log",
        kind: "shell",
        startedAt: now - 16 * MIN,
        command: "until grep -q '^exit' /tmp/s7r4/test.log; do sleep 5; done",
        sources: ["test.log", "Output"],
        life: { lastOutputAt: now - 11 * MIN, quietSince: now - 11 * MIN, count: { done: 79, total: 94 }, watches: "test.log" },
      },
    ],
  }),
  { line: "Waiting for test.log", since: now - 16 * MIN, item: "hung", quietSince: now - 11 * MIN, lastOutputAt: now - 11 * MIN, watches: "test.log" },
);

const three = scene(
  "watching",
  bg({
    watchingSince: now - 22 * MIN,
    tasks: [
      { id: "gate", label: "Run the commit-tier gate", kind: "shell", startedAt: now - 22 * MIN, command: "bun run gate --tier commit > /tmp/p11-8/gate.log 2>&1; echo EXIT $?", sources: ["gate.log", "Output"], life: { lastOutputAt: now - 8_000 } },
      { id: "follow", label: "package-local run milestones and failures", kind: "shell", startedAt: now - 22 * MIN, command: "tail -n0 -f /tmp/p11-8/local.log | grep -E --line-buffered 'milestone|FAIL'", sources: ["local.log", "Output"], life: { lastOutputAt: now - 4 * MIN, watches: "local.log" } },
      { id: "wait", label: "Wait for the gate to finish", kind: "shell", startedAt: now - 21 * MIN, command: 'until grep -q "^EXIT" /tmp/p11-8/gate.log; do sleep 20; done', sources: ["gate.log", "Output"], life: { watches: "gate.log" } },
    ],
    ended: [{ id: "package", label: "Build the Linux package", kind: "shell", startedAt: now - 30 * MIN, command: "bun run package:linux", endedAt: now - 3 * MIN, outcome: "failed" }],
  }),
  { line: "Running the commit-tier gate and 2 more", since: now - 22 * MIN, item: "gate", lastOutputAt: now - 8_000 },
);

const unstarted = scene(
  "running",
  bg({
    tasks: [{ id: "call:unstarted", label: "Read the run's final reply", kind: "shell", startedAt: now - 23 * MIN, command: "tail -45 /tmp/hamlet/run.log", callId: "unstarted", foreground: true, sources: ["Output"], life: { notStarted: true } }],
  }),
  // The host's own words for it, so the scene says what a thread does.
  { line: notStartedLine("Read the run's final reply"), since: now - 23 * MIN, item: "call:unstarted", notStarted: true },
);

const justEnded = scene("idle", bg({ ended: [{ id: "package", label: "Build the Linux package", kind: "shell", startedAt: now - 30 * MIN, command: "bun run package:linux", endedAt: now - 3 * MIN, outcome: "failed" }] }));

// An older host says nothing of a row's life: a row is its name and its age, and its output still opens.
const older = scene("watching", bg({ watchingSince: now - 12 * MIN, agents: ["a1", "a2"], tasks: [{ id: "t1", label: "Sleep 90 seconds in the background", kind: "shell", startedAt: now - 12 * MIN, command: "sleep 90" }, { id: "m1", label: "Tail the deploy log", kind: "monitor", startedAt: now - 3 * MIN }] }));
const server = {
  key: "env/r1",
  environmentId: "env",
  title: "Vite dev server",
  sessionId: "s1",
  owner: "T",
  port: { number: 5173, environmentId: "env", forwards: undefined },
  runId: null,
  resource: { id: "r1", sessionId: "s1" },
  callId: null,
  command: "bun run dev",
  startedAt: now - MIN,
} satisfies LiveServer;
const olderRows = activityRows({ meta: older.meta, devServers: [server], macCalls: [] });

const working = { id: "s1", status: "running" as const, background: bg({}) };
const session = (threadId: string, over: Partial<ComputerSessionRow>): ComputerEntry => ({
  host: "env_box",
  row: { threadId, since: now - 4 * MIN, lastCallAt: now, apps: [{ name: "TextEdit", bundleId: "com.apple.TextEdit", window: "Untitled" }], running: null, tier: "ax", ...over },
  previewable: false,
});
const tiers = activityRows({
  meta: working,
  devServers: [],
  macCalls: [],
  computer: [
    session("s1", {}),
    session("sub1", { since: now - 2 * MIN, apps: [{ name: "Mail", bundleId: "com.apple.mail", window: "New Message" }], tier: "process" }),
    session("sub2", { since: now - MIN, apps: [{ name: "Finder", bundleId: "com.apple.finder", window: null }], tier: "session" }),
    session("sub4", { since: now - 45_000, apps: [{ name: "TextEdit", bundleId: "com.apple.TextEdit", window: "Total.txt" }], tier: "front" }),
    session("sub3", { since: now - 30_000, apps: [], tier: null }),
  ],
});
const held = session("s1", { running: { tool: "computer_act", words: "Waiting for another thread's turn on the Mac, 2nd in line", startedAt: now, held: true } });
const asking = session("s1", { asking: { line: "Click Save in TextEdit?" }, tier: "process" });
const heldRows = activityRows({ meta: working, devServers: [], macCalls: [], computer: [held] });
const askingRows = activityRows({ meta: working, devServers: [], macCalls: [], computer: [asking] });
const stills = { at: now, Console: StillConsole };

/** The scenes by name, for the page that draws them beside their thread (ActivitySection.preview.tsx). */
export const SCENES = { suite, hung, three, unstarted, justEnded };
export const SCENE_NOW = now;

export default [
  { name: "A 42-minute test run, mid-way: one thing, no list, its fact and its logs on the output's row", props: suite, now },
  { name: "A hung build: quiet 11 minutes, the count its tool printed last", props: hung, now },
  { name: "Three at once and one that just failed: rows, the line's item chosen, its output under them", props: three, now },
  { name: "A command that never started", props: unstarted, now },
  { name: "Nothing runs; what just failed still opens its output", props: justEnded, now },
  { name: "Against an older host: rows by name and age, a dev server, the oldest command's output", props: { threadId: "s1", rows: olderRows, meta: older.meta, ...stills }, now },
  { name: "computer rows, one per tier word", props: { threadId: "s1", rows: tiers, meta: working, ...stills }, now },
  { name: "a computer row open on a card waiting on the Mac", props: { threadId: "s1", rows: askingRows, meta: working, initialOpen: askingRows[0].key, ...stills }, now },
  { name: "a computer row open on a held step", props: { threadId: "s1", rows: heldRows, meta: working, initialOpen: heldRows[0].key, ...stills }, now },
];
