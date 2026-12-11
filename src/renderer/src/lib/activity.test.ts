import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MacBridgeRequest } from "@server/shared/contract-macbridge";
import type { BackgroundWork } from "@server/shared/events";
import { STALE_WATCH_MS } from "@server/shared/watch";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import type { ComputerEntry } from "./computerSessions";
import type { LiveServer } from "./devServers";

const { stopTask, killBackground, stopLiveServer, stopMacBridgeAll } = vi.hoisted(() => ({
  stopTask: vi.fn(() => Promise.resolve()),
  killBackground: vi.fn(() => Promise.resolve()),
  stopLiveServer: vi.fn(() => Promise.resolve()),
  stopMacBridgeAll: vi.fn(() => Promise.resolve()),
}));
vi.mock("./tcserver/commands", () => ({ stopTask, killBackground }));
vi.mock("./devServers", () => ({ stopLiveServer, useLiveDevServers: () => [] }));
vi.mock("./macBridge", () => ({ stopMacBridgeAll, useMacBridgeRunning: () => [] }));
vi.mock("./tcserver/store", () => ({ useSessionMeta: () => null, useSessionMetas: () => [] }));
const { stopComputer } = vi.hoisted(() => ({ stopComputer: vi.fn(() => Promise.resolve()) }));
vi.mock("./computerSessions", () => ({ stopComputer, useComputerEntries: () => [] }));

const { activityPick, activityRows, hasActivity, leadRow, lineOpens, pickedRow, rowStale, stopActivity, stopAll, threadServers } = await import("./activity");

const bg = (over: Partial<BackgroundWork>): BackgroundWork => ({ tasks: [], agents: [], batch: null, watchingSince: null, ...over });
const server: LiveServer = {
  key: "env/r1",
  environmentId: "env",
  title: "bun run dev",
  thread: "t",
  port: { number: 5173, environmentId: "env", forwards: undefined },
  runId: null,
  resource: { id: "r1", sessionId: "s1" },
  startedAt: 300,
};
const mac = (status: MacBridgeRequest["status"]): MacBridgeRequest =>
  ({ id: `m-${status}`, environmentId: "box", hostName: "box", sessionId: "s1", threadTitle: "t", kind: "run", method: "mac.run", command: "xcodebuild test", createdAt: 400, expiresAt: 0, status }) as MacBridgeRequest;

beforeEach(() => vi.clearAllMocks());

describe("activityRows", () => {
  it("puts the batch first, then every source oldest first, and never a row for subagents", () => {
    const rows = activityRows({
      meta: {
        id: "s1",
        status: "watching",
        background: bg({
          tasks: [
            { id: "t2", label: "tail the log", kind: "monitor", startedAt: 200 },
            { id: "t1", label: "Serve the app", kind: "shell", startedAt: 100, command: "bun run dev", callId: "c1" },
            { id: "cron:0", label: "scheduled wake-up (*/5 * * * *)", kind: "cron", startedAt: 50 },
          ],
          agents: ["a1", "a2", "a3"],
          batch: { out: 4, total: 7 },
          watchingSince: 10,
        }),
      },
      devServers: [server],
      macCalls: [mac("running"), mac("held")],
    });
    expect(rows.map((r) => [r.kind, r.label, r.since])).toEqual([
      ["batch", "4 of 7 batch threads", 10],
      ["cron", "Scheduled wake-up (*/5 * * * *)", 50],
      ["shell", "Serve the app", 100],
      ["monitor", "tail the log", 200],
      // A dev server by what it is, never its port (rightpanel-13).
      ["dev", "bun run dev", 300],
      ["mac", "xcodebuild test", 400],
    ]);
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, r]));
    expect(byKind.shell).toMatchObject({ detail: "bun run dev", open: "log", taskId: "t1", stop: { type: "task", sessionId: "s1", taskId: "t1" } });
    expect(byKind.cron.stop).toBeUndefined();
    expect(byKind.cron.open).toBeUndefined();
    expect(byKind.subagents).toBeUndefined();
    expect(byKind.batch.stop).toBeUndefined();
    expect(byKind.dev).toMatchObject({ open: "dev", devKey: "env/r1", stop: { type: "dev" } });
    expect(byKind.monitor.detail).toBeUndefined();
    // A monitor's events are written to a file the host can tail, as a command's output is.
    expect(byKind.monitor).toMatchObject({ open: "log", taskId: "t2" });
  });

  it("carries a row's life and where its output is read, and gives a command of the open turn no Stop of its own", () => {
    const rows = activityRows({
      meta: {
        id: "s1",
        status: "running",
        background: bg({
          tasks: [
            { id: "call:c9", label: "Run the whole suite", kind: "shell", startedAt: 100, command: "bunx vitest run > /tmp/suite.log", callId: "c9", foreground: true, sources: ["suite.log", "Output"], life: { lastOutputAt: 150, count: { done: 212, total: 800 } } },
          ],
        }),
      },
      devServers: [],
      macCalls: [],
    });
    expect(rows).toEqual([
      {
        key: "task:call:c9",
        kind: "shell",
        label: "Run the whole suite",
        detail: "bunx vitest run > /tmp/suite.log",
        since: 100,
        open: "log",
        taskId: "call:c9",
        life: { lastOutputAt: 150, count: { done: 212, total: 800 } },
        sources: ["suite.log", "Output"],
        foreground: true,
        callId: "c9",
      },
    ]);
  });

  it("lists what just ended last, saying how, still opening its output", () => {
    const rows = activityRows({
      meta: {
        id: "s1",
        status: "watching",
        background: bg({
          tasks: [{ id: "t1", label: "Run the gate", kind: "shell", startedAt: 100 }],
          ended: [{ id: "t0", label: "Build the Linux package", kind: "shell", startedAt: 50, command: "bun run package", endedAt: 900, outcome: "failed" }],
        }),
      },
      devServers: [],
      macCalls: [],
    });
    expect(rows.map((r) => r.key)).toEqual(["task:t1", "ended:t0"]);
    expect(rows[1]).toMatchObject({ label: "Build the Linux package", open: "log", taskId: "t0", ended: { at: 900, outcome: "failed" } });
    expect(rows[1].stop).toBeUndefined();
  });

  it("leads with the row the thread's line names, else the oldest live row with output", () => {
    const rows = activityRows({
      meta: {
        id: "s1",
        status: "watching",
        background: bg({
          tasks: [
            { id: "cron:0", label: "wake", kind: "cron", startedAt: 1 },
            { id: "t1", label: "Wait for the gate", kind: "shell", startedAt: 100 },
            { id: "t2", label: "Run the gate", kind: "shell", startedAt: 200 },
          ],
          ended: [{ id: "t0", label: "old", kind: "shell", startedAt: 5, endedAt: 9, outcome: "finished" }],
        }),
      },
      devServers: [],
      macCalls: [],
    });
    expect(leadRow(rows, "t2")?.taskId).toBe("t2");
    expect(leadRow(rows, undefined)?.taskId).toBe("t1");
    expect(leadRow(rows, "gone")?.taskId).toBe("t1");
    expect(leadRow([], "t2")).toBeNull();
    // Nothing runs: what ended last.
    expect(leadRow(rows.filter((r) => r.ended), undefined)?.taskId).toBe("t0");
  });

  it("shows a guarded shell's command as written: the host's marks never reach the row", () => {
    const wrapped = (command: string) => `export TEMP_CODE_THREAD='s1' TEMP_CODE_CALL='toolu_1'; ${command}`;
    const rows = activityRows({
      meta: {
        id: "s1",
        status: "running",
        background: bg({
          tasks: [
            { id: "t1", label: "Serve the app", kind: "shell", startedAt: 100, command: wrapped("bun run dev"), callId: "c1" },
            { id: "t2", label: "sleep 45", kind: "shell", startedAt: 200, command: wrapped("sleep 45"), callId: "c2" },
          ],
        }),
      },
      devServers: [],
      macCalls: [],
    });
    expect(rows.find((r) => r.label === "Serve the app")?.detail).toBe("bun run dev");
    // Equal to its label once unwrapped: no second line.
    expect(rows.find((r) => r.label === "sleep 45")?.detail).toBeUndefined();
  });

  it("keeps a batch-steps row while a master watches with every batch thread done", () => {
    const master = (status: "watching" | "idle") =>
      activityRows({ meta: { id: "m", status, background: bg({ batch: { out: 0, total: 3 }, watchingSince: 5 }) }, devServers: [], macCalls: [] });
    expect(master("watching").map((r) => [r.kind, r.label])).toEqual([["batch", "Batch steps"]]);
    expect(master("idle")).toEqual([]);
    // A finished batch keeps its tally: a master watching only its own monitor shows the monitor alone.
    const monitorOnly = activityRows({
      meta: { id: "m", status: "watching", background: bg({ batch: { out: 0, total: 3 }, tasks: [{ id: "t", label: "tail", kind: "monitor", startedAt: 1 }] }) },
      devServers: [],
      macCalls: [],
    });
    expect(monitorOnly.map((r) => r.kind)).toEqual(["monitor"]);
  });

  it("is empty with nothing live, and hasActivity says so", () => {
    const rows = activityRows({ meta: { id: "s1", status: "idle", background: null }, devServers: [], macCalls: [] });
    expect(rows).toEqual([]);
    expect(hasActivity(rows)).toBe(false);
    expect(hasActivity(activityRows({ meta: { id: "s1", status: "idle", background: null }, devServers: [server], macCalls: [] }))).toBe(true);
  });
});

describe("a background shell that opened a dev server", () => {
  const shell = (callId?: string) => ({ id: "t1", label: "Start the dev server", kind: "shell" as const, startedAt: 100, command: "bun run dev", ...(callId ? { callId } : {}) });
  const rowsFor = (tasks: BackgroundWork["tasks"], devServers: LiveServer[]) =>
    activityRows({ meta: { id: "s1", status: "running", background: bg({ tasks }) }, devServers, macCalls: [] });

  it("is that server's row when they share a call", () => {
    const rows = rowsFor([shell("c1")], [{ ...server, callId: "c1", command: "bun run dev --port 5173" }]);
    expect(rows.map((r) => r.kind)).toEqual(["dev"]);
  });

  it("is that server's row by its command when an id is missing", () => {
    expect(rowsFor([shell()], [{ ...server, callId: "c1", command: "bun run dev" }]).map((r) => r.kind)).toEqual(["dev"]);
    expect(rowsFor([shell("c1")], [{ ...server, callId: null, command: "bun run dev" }]).map((r) => r.kind)).toEqual(["dev"]);
  });

  it("keeps an unrelated shell task", () => {
    const rows = rowsFor([shell("c2")], [{ ...server, callId: "c1", command: "bun run dev" }]);
    expect(rows.map((r) => r.kind)).toEqual(["shell", "dev"]);
    const sleep = { id: "t2", label: "sleep 90", kind: "shell" as const, startedAt: 50, command: "sleep 90" };
    expect(rowsFor([sleep], [{ ...server, callId: null, command: "bun run dev" }]).map((r) => r.kind)).toEqual(["shell", "dev"]);
  });
});

describe("threadServers", () => {
  it("keeps a pane-started run by its thread and a subagent's ledger row, and drops another thread's run", () => {
    const run = { ...server, key: "env/run1", sessionId: "s1", runId: "run1", resource: null };
    const subagentRow = { ...server, key: "env/r2", sessionId: "a1", resource: { id: "r2", sessionId: "a1" } };
    const otherRun = { ...server, key: "env/run2", sessionId: "s9", runId: "run2", resource: null };
    const noThread = { ...server, key: "env/run3", sessionId: null, runId: "run3", resource: null };
    const kept = threadServers([run, subagentRow, otherRun, noThread], new Set(["s1", "a1"]));
    expect(kept.map((s) => s.key)).toEqual(["env/run1", "env/r2"]);
  });
});

describe("rowStale", () => {
  const now = 10 * STALE_WATCH_MS;
  const stale = { status: "watching" as const, background: bg({ watchingSince: now - STALE_WATCH_MS - 1 }) };
  const old = now - STALE_WATCH_MS - 5;
  it("marks a row that has gone quiet or never started, whatever its age, and no row for being old", () => {
    const meta = { status: "watching" as const, background: bg({ watchingSince: 0 }), busyWith: { line: "Running the build" } };
    const row = (life?: object) => ({ key: "k", kind: "shell", label: "x", since: 0, ...(life ? { life } : {}) }) as never;
    expect(rowStale(row({ lastOutputAt: 5, quietSince: 5 }), meta, now)).toBe(true);
    expect(rowStale(row({ notStarted: true }), meta, now)).toBe(true);
    expect(rowStale(row({ lastOutputAt: now - 1_000 }), meta, now)).toBe(false);
    // Ten half-hours old and not known to be quiet: working, as far as anyone can tell.
    expect(rowStale(row(), meta, now)).toBe(false);
  });

  it("against an older host, marks old tasks, crons and the batch of a stale watcher, never dev servers or Mac calls", () => {
    const row = (kind: string, since = old) => ({ key: kind, kind, label: kind, since }) as never;
    expect(rowStale(row("monitor"), stale, now)).toBe(true);
    expect(rowStale(row("cron"), stale, now)).toBe(true);
    expect(rowStale(row("batch"), stale, now)).toBe(true);
    expect(rowStale(row("monitor", now - 60_000), stale, now)).toBe(false);
    expect(rowStale(row("dev"), stale, now)).toBe(false);
    expect(rowStale(row("mac"), stale, now)).toBe(false);
    expect(rowStale(row("monitor"), { status: "running", background: stale.background }, now)).toBe(false);
  });
});

describe("whose output shows", () => {
  const task = (id: string, over: object = {}) => ({ id, label: id, kind: "shell" as const, startedAt: 1, ...over });

  it("a press on the thread's line opens Activity on the command or monitor the line names", () => {
    const background = bg({ tasks: [task("t1"), task("call:c1", { callId: "c1", foreground: true })], agents: ["a1"] });
    expect(lineOpens({ background, busyWith: { line: "Running the suite", item: "call:c1" } })).toEqual({ section: "activity", pick: { key: "task:call:c1", callId: "c1" } });
    expect(lineOpens({ background, busyWith: { line: "Running the suite and 1 more", item: "t1" } })).toEqual({ section: "activity", pick: { key: "task:t1" } });
  });

  it("opens its subagents when the line names no command and it waits on any, else Activity", () => {
    expect(lineOpens({ background: bg({ agents: ["a1"], tasks: [task("ag", { kind: "agent" })] }), busyWith: { line: "Waiting on the reviewer", item: "ag" } })).toEqual({ section: "agents" });
    expect(lineOpens({ background: bg({ tasks: [task("t1")] }), busyWith: { line: "Landing, in review" } })).toEqual({ section: "activity" });
    expect(lineOpens(null)).toEqual({ section: "activity" });
  });

  it("keeps a pick per thread, and finds its row by key, then by the call it began as", () => {
    activityPick.clear();
    expect(activityPick.get("s1")).toBeNull();
    activityPick.set("s1", { key: "task:call:c1", callId: "c1" });
    expect(activityPick.get("s2")).toBeNull();
    const meta = (tasks: object[]) => ({ id: "s1", status: "watching" as const, background: bg({ tasks: tasks as BackgroundWork["tasks"] }) });
    const before = activityRows({ meta: meta([task("t0"), task("call:c1", { callId: "c1", foreground: true })]), devServers: [], macCalls: [] });
    expect(pickedRow(before, activityPick.get("s1"))?.taskId).toBe("call:c1");
    // The command moved to the background: a task with its own id, the same call.
    const after = activityRows({ meta: meta([task("t0"), task("bg9", { callId: "c1" })]), devServers: [], macCalls: [] });
    expect(pickedRow(after, activityPick.get("s1"))?.taskId).toBe("bg9");
    expect(pickedRow(activityRows({ meta: meta([task("t0")]), devServers: [], macCalls: [] }), activityPick.get("s1"))).toBeUndefined();
    activityPick.clear();
  });
});

describe("stopActivity", () => {
  it("routes each Stop to its own call", async () => {
    await stopActivity({ key: "k", kind: "shell", label: "x", since: 0, stop: { type: "task", sessionId: "s1", taskId: "t1" } });
    expect(stopTask).toHaveBeenCalledWith("s1", "t1");
    await stopActivity({ key: "k", kind: "dev", label: "x", since: 0, stop: { type: "dev", server } });
    expect(stopLiveServer).toHaveBeenCalledWith(server);
    const request = mac("running");
    await stopActivity({ key: "k", kind: "mac", label: "x", since: 0, stop: { type: "mac", request } });
    expect(stopMacBridgeAll).toHaveBeenCalledWith([request]);
    await stopActivity({ key: "k", kind: "batch", label: "x", since: 0 });
    await stopAll("s1");
    expect(killBackground).toHaveBeenCalledWith("s1");
  });
});

describe("computer rows", () => {
  const row = (over: Partial<ComputerSessionRow> = {}): ComputerSessionRow => ({
    threadId: "s1",
    since: 500,
    lastCallAt: 600,
    apps: [
      { name: "TextEdit", bundleId: "com.apple.TextEdit", window: "Untitled" },
      { name: "Mail", bundleId: "com.apple.mail", window: "Inbox" },
    ],
    running: null,
    tier: "ax",
    ...over,
  });
  /** A session this desktop cannot draw (the browser, a Linux desktop, another Mac): Activity keeps its row. */
  const entry = (r: ComputerSessionRow, previewable = false): ComputerEntry => ({ host: "local", row: r, previewable, ...(previewable ? { previewHost: "local", previewKey: r.threadId } : {}) });
  const rows = (computer: ComputerEntry[], macCalls: MacBridgeRequest[] = []) =>
    activityRows({ meta: { id: "s1", status: "running", background: bg({}) }, devServers: [], macCalls, computer });

  it("a session this desktop can draw is the Computer section's: no row here", () => {
    expect(rows([entry(row(), true)])).toEqual([]);
    // held or waiting on a card, it is still the section's
    expect(rows([entry(row({ running: { tool: "computer_act", words: "Waiting for another thread's turn on the Mac", startedAt: 1, held: true } }), true)])).toEqual([]);
    expect(rows([entry(row({ asking: { line: "Click Save in TextEdit?" } }), true)])).toEqual([]);
    // the rest stay: one drawable and one not, beside a Mac call
    const sub = entry(row({ threadId: "sub1", since: 100 }));
    expect(rows([entry(row(), true), sub], [mac("running")]).map((r) => r.key)).toEqual(["computer:local:sub1", "mac:m-running"]);
  });

  it("an idle page (the box's, after its last act) is nothing running: no row", () => {
    expect(rows([entry(row({ idle: true, computer: "browser:s1" }))])).toEqual([]);
  });

  it("is one row per session it cannot draw: the window in its last app, the tier in a person's words, its age and Stop", () => {
    const e = entry(row());
    const [r] = rows([e]);
    expect(r).toMatchObject({ key: "computer:local:s1", kind: "computer", label: "Untitled in TextEdit", tierWords: "in the background", since: 500, stop: { type: "computer", entry: e } });
    expect(rows([entry(row({ tier: "process" }))])[0].tierWords).toBe("to the app");
    expect(rows([entry(row({ tier: "session" }))])[0].tierWords).toBe("on the screen");
    expect(rows([entry(row({ tier: "front" }))])[0].tierWords).toBe("in front");
  });

  it("names the app alone for an untitled window, says Computer use before any app, and leaves the tier out until one ran", () => {
    expect(rows([entry(row({ apps: [{ name: "Finder", bundleId: null, window: null }] }))])[0].label).toBe("Finder");
    const first = rows([entry(row({ apps: [], tier: null }))])[0];
    expect(first.label).toBe("Computer use");
    expect(first).not.toHaveProperty("tierWords");
  });

  it("opens only for what it waits on: a held step, or a card on its Mac", () => {
    expect(rows([entry(row())])[0]).not.toHaveProperty("open");
    expect(rows([entry(row({ running: { tool: "computer_act", words: "Waiting for another thread's turn on the Mac", startedAt: 1, held: true } }))])[0].open).toBe("lines");
    expect(rows([entry(row({ asking: { line: "Click Save in TextEdit?" } }))])[0].open).toBe("lines");
  });

  it("sorts with the other rows by age, a subagent's session among them, and drops a bridged computer call's Mac row", () => {
    const sub = entry(row({ threadId: "sub1", since: 100 }));
    const call = { ...mac("running"), kind: "computer" } as unknown as MacBridgeRequest;
    expect(rows([entry(row()), sub], [call, mac("running")]).map((r) => r.key)).toEqual(["computer:local:sub1", "mac:m-running", "computer:local:s1"]);
  });

  it("never turns amber, and its Stop is computer.stop", async () => {
    const [r] = rows([entry(row())]);
    expect(rowStale(r, { status: "watching", background: bg({ watchingSince: 0 }) }, 10 * STALE_WATCH_MS)).toBe(false);
    await stopActivity(r);
    expect(stopComputer).toHaveBeenCalledWith(r.computer);
  });
});
