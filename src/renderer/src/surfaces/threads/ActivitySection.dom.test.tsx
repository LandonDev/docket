// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundWork, Busy } from "@server/shared/events";
import type { TaskLog } from "@server/shared/contract";
import { PaneVisibilityContext } from "../../hooks/paneVisibility";
import { STALE_WATCH_MS } from "@server/shared/watch";
import type { LiveServer } from "../../lib/devServers";

const { stopTask, taskLog, stopLiveServer } = vi.hoisted(() => ({
  stopTask: vi.fn(() => Promise.resolve()),
  taskLog: vi.fn(() => Promise.resolve({ source: "file", data: "listening on :5173\n", next: 19 })),
  stopLiveServer: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../lib/tcserver/commands", () => ({ stopTask, taskLog, killBackground: vi.fn() }));
vi.mock("../../lib/devServers", () => ({ stopLiveServer, useLiveDevServers: () => [] }));
vi.mock("../../lib/macBridge", () => ({ stopMacBridgeAll: vi.fn(), useMacBridgeRunning: () => [] }));
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("../../lib/tcserver/store", () => ({ useSessionMeta: () => null, useSessionMetas: () => [] }));

// jsdom has no Web Animations; Base UI's collapsible asks the panel for its running ones.
if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

import type { ReactNode } from "react";
import { FELL_RETRY_MS, activityPick, activityRows, type ActivityRow } from "../../lib/activity";
import { resetTooltips, tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { ActivityRows } from "./ActivitySection";

afterEach(() => {
  cleanup();
  activityPick.clear();
  vi.clearAllMocks();
});

const now = 1_800_000_000_000;
const MIN = 60_000;
const server: LiveServer = {
  key: "env/r1",
  environmentId: "env",
  title: "bun run dev",
  thread: "t",
  port: { number: 5173, environmentId: "env", forwards: undefined },
  runId: null,
  resource: { id: "r1", sessionId: "s1" },
  startedAt: now - 2 * MIN,
};

/** The console's stand-in: what it was asked to read, and the row it was given. */
const consoles: { taskId: string; source?: number; command?: string | null; active: boolean; dated?: number; datedFrom?: string }[] = [];
const consoleOwn: ((() => void) | undefined)[] = [];
function Console({ source, active, lead, trailing, onOwn, dated, datedFrom }: { source: { sessionId: string; taskId: string; source?: number; command?: string | null }; active: boolean; lead?: ReactNode; trailing?: ReactNode; onOwn?: () => void; dated?: number; datedFrom?: string }) {
  consoles.push({ taskId: source.taskId, source: source.source, command: source.command, active, dated, datedFrom });
  consoleOwn.push(onOwn);
  return (
    <div data-slot="run-console" data-task={source.taskId} data-source={source.source ?? "own"}>
      <div data-slot="console-lead">{lead}</div>
      <div data-slot="console-trailing">{trailing}</div>
    </div>
  );
}
beforeEach(() => {
  consoles.length = 0;
  consoleOwn.length = 0;
});

const bg = (over: Partial<BackgroundWork>): BackgroundWork => ({ tasks: [], agents: [], batch: null, watchingSince: null, ...over });
type Meta = { id: string; status: "watching" | "running" | "idle"; background: BackgroundWork; busyWith?: Busy };
function mount(meta: Meta, extra: { devServers?: LiveServer[]; held?: string | null } = {}) {
  const rows = activityRows({ meta, devServers: extra.devServers ?? [], macCalls: [] });
  return { rows, ...render(<ActivityRows threadId="s1" rows={rows} meta={meta} at={now} Console={Console} held={extra.held ?? null} />) };
}
const rowOf = (key: string): HTMLElement => document.querySelector(`[data-kind][data-key="${key}"]`) ?? (document.querySelectorAll("[data-kind]")[Number(key)] as HTMLElement);
const rowsOn = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-kind]")];
const byLabel = (label: string): HTMLElement => rowsOn().find((r) => r.textContent?.includes(label))!;
const openOf = (row: HTMLElement): HTMLButtonElement => row.querySelector("[data-row-open]") as HTMLButtonElement;
const consoleEl = (): HTMLElement | null => document.querySelector('[data-slot="run-console"]');

const suite: Meta = {
  id: "s1",
  status: "watching",
  background: bg({
    watchingSince: now - 42 * MIN,
    tasks: [
      {
        id: "suite",
        label: "Whole suite then bundle check",
        kind: "shell",
        startedAt: now - 42 * MIN,
        command: "bunx vitest run > /tmp/psugg/suite10.log 2>&1; bun run check:bundle > /tmp/psugg/bundle10.log 2>&1",
        sources: ["suite10.log", "bundle10.log", "Output"],
        life: { lastOutputAt: now - 2_000, count: { done: 412, total: 1471 } },
      },
    ],
  }),
  busyWith: { line: "Running whole suite then bundle check", since: now - 42 * MIN, item: "suite" },
};

const three: Meta = {
  id: "s1",
  status: "watching",
  background: bg({
    watchingSince: now - 22 * MIN,
    tasks: [
      { id: "wait", label: "Wait for the gate to finish", kind: "shell", startedAt: now - 23 * MIN, command: 'until grep -q "^EXIT" /tmp/p/gate.log; do sleep 20; done', sources: ["gate.log", "Output"], life: { watches: "gate.log" } },
      { id: "gate", label: "Run the commit-tier gate", kind: "shell", startedAt: now - 22 * MIN, command: "bun run gate > /tmp/p/gate.log 2>&1", sources: ["gate.log", "Output"], life: { lastOutputAt: now - 8_000 }, callId: "c-gate" },
      { id: "build", label: "Build the phone app", kind: "shell", startedAt: now - 20 * MIN, sources: ["Output"], life: { lastOutputAt: now - 11 * MIN, quietSince: now - 11 * MIN, count: { done: 79, total: 94 } } },
    ],
    ended: [{ id: "package", label: "Build the Linux package", kind: "shell", startedAt: now - 30 * MIN, command: "bun run package:linux", endedAt: now - 3 * MIN, outcome: "failed" }],
  }),
  busyWith: { line: "Running the commit-tier gate and 2 more", since: now - 22 * MIN, item: "gate" },
};

describe("one thing running, the one the thread's line names", () => {
  it("draws no list, and while it prints says nothing over the output: Stop on the output's row, which reads the log its command names first", () => {
    mount(suite);
    expect(rowsOn()).toHaveLength(0);
    // The thread's line has the count and the output is moving: a fact here would say both again.
    expect(document.querySelector('[data-slot="run-alone"]')).toBeNull();
    expect(document.querySelector('[data-slot="run-fact"]')).toBeNull();
    expect(document.querySelector('[data-slot="console-trailing"] [aria-label="Stop"]')).not.toBeNull();
    // Its name is the thread's own line, said once, there.
    expect(document.body.textContent).not.toContain("Whole suite then bundle check");
    expect(consoleEl()?.dataset.task).toBe("suite");
    expect(consoleEl()?.dataset.source).toBe("0");
    expect(consoles.at(-1)?.active).toBe(true);
  });

  it("offers each place its output is read from, and reads its own output with no index", () => {
    mount(suite);
    const from = screen.getByRole("group", { name: "Output from" });
    const names = [...from.querySelectorAll("button")].map((b) => b.textContent);
    expect(names).toEqual(["suite10.log", "bundle10.log", "Output"]);
    fireEvent.click(screen.getByRole("button", { name: "bundle10.log" }));
    expect(consoleEl()?.dataset.source).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Output" }));
    expect(consoleEl()?.dataset.source).toBe("own");
    // The command is the first line of its own output only: a log does not repeat it.
    expect(consoles.at(-1)?.command).toContain("bunx vitest run");
  });

  it("says when it last printed once that is a while ago: on the output's own row with one place to read, on a line over it with several", () => {
    const slow = { ...suite.background.tasks[0], life: { lastOutputAt: now - 6 * MIN, count: { done: 412, total: 1471 } } };
    const one: Meta = { ...suite, background: bg({ ...suite.background, tasks: [{ ...slow, sources: ["Output"] }] }) };
    const view = mount(one);
    expect(document.querySelector('[data-slot="run-alone"]')).toBeNull();
    expect(document.querySelector('[data-slot="console-lead"] [data-slot="run-fact"]')?.textContent).toBe("Last output 6m ago, 412 of 1471");
    expect(document.querySelector('[data-slot="console-trailing"] [aria-label="Stop"]')).not.toBeNull();
    expect(screen.queryByRole("group", { name: "Output from" })).toBeNull();
    view.unmount();
    mount({ ...suite, background: bg({ ...suite.background, tasks: [slow] }) });
    expect(document.querySelector('[data-slot="run-alone"] [data-slot="run-fact"]')?.textContent).toBe("Last output 6m ago, 412 of 1471");
    expect(document.querySelector('[data-slot="run-alone"] [aria-label="Stop"]')).toBeNull();
    expect(document.querySelectorAll('[aria-label="Stop"]')).toHaveLength(1);
  });

  it("says in amber that it has gone quiet, and nothing else is amber", () => {
    const quiet: Meta = {
      ...suite,
      background: bg({ tasks: [{ ...suite.background.tasks[0], life: { lastOutputAt: now - 11 * MIN, quietSince: now - 11 * MIN, count: { done: 79, total: 94 } } }] }),
      busyWith: { ...suite.busyWith!, quietSince: now - 11 * MIN },
    };
    mount(quiet);
    const amber = document.querySelectorAll(".text-warning");
    expect(amber).toHaveLength(1);
    expect(amber[0].textContent).toBe("No output for 11m, 79 of 94");
    // The count is a count, not the alarm.
    expect(amber[0].querySelector(".text-muted-foreground")?.textContent).toBe(", 79 of 94");
  });

  it("a command the open turn waits on has no Stop of its own: the turn's Stop ends it", () => {
    const running: Meta = {
      id: "s1",
      status: "running",
      background: bg({ tasks: [{ id: "call:c1", label: "Run the whole suite", kind: "shell", startedAt: now - 5 * MIN, command: "bunx vitest run", callId: "c1", foreground: true, sources: ["Output"], life: { lastOutputAt: now - 2 * MIN } }] }),
      busyWith: { line: "Running the whole suite", since: now - 5 * MIN, item: "call:c1" },
    };
    mount(running);
    expect(document.querySelector('[aria-label="Stop"]')).toBeNull();
    expect(document.querySelector('[data-slot="run-fact"]')?.textContent).toBe("Last output 2m ago");
    expect(consoleEl()?.dataset.task).toBe("call:c1");
  });
});

describe("several things running", () => {
  it("lists them oldest first, what just ended last, each command saying one fact under its name", () => {
    mount(three);
    const rows = rowsOn();
    expect(rows.map((r) => r.querySelector(".text-\\[13px\\]")?.textContent)).toEqual(["Wait for the gate to finish", "Run the commit-tier gate", "Build the phone app", "Build the Linux package"]);
    expect(rows.map((r) => r.querySelector('[data-slot="run-fact"]')?.textContent)).toEqual(["Watches gate.log", "Last output just now", "No output for 11m, 79 of 94", "Failed 3m ago"]);
    // Two lines a row, the name's line carrying the glyph, the age and Stop.
    for (const row of rows) expect(row.className).toContain("min-h-11");
    expect(rows.map((r) => r.querySelector('[data-slot="row-age"]')?.textContent ?? null)).toEqual(["23m", "22m", "20m", null]);
    expect(rows.map((r) => !!r.querySelector('[aria-label="Stop"]'))).toEqual([true, true, true, false]);
  });

  it("uses colour only for what is wrong: amber for the quiet one, red for the one that failed", () => {
    mount(three);
    expect([...document.querySelectorAll(".text-warning")].map((e) => e.textContent)).toEqual(["No output for 11m, 79 of 94"]);
    expect([...document.querySelectorAll(".text-destructive")].map((e) => e.textContent)).toEqual(["Failed 3m ago"]);
    expect(byLabel("Build the Linux package").hasAttribute("data-ended")).toBe(true);
  });

  it("shows the output of the row the thread's line names, until the reader presses another", () => {
    mount(three);
    expect(consoleEl()?.dataset.task).toBe("gate");
    expect(openOf(byLabel("Run the commit-tier gate")).getAttribute("aria-pressed")).toBe("true");
    expect(openOf(byLabel("Wait for the gate to finish")).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(openOf(byLabel("Build the Linux package")));
    expect(consoleEl()?.dataset.task).toBe("package");
    expect(openOf(byLabel("Build the Linux package")).getAttribute("aria-pressed")).toBe("true");
    expect(byLabel("Build the Linux package").className).toContain("bg-muted");
    // Its Stop is on its row, never doubled over the output.
    expect(document.querySelector('[data-slot="console-trailing"]')?.children).toHaveLength(0);
  });

  it("keeps the reader's pick when the command moves to the background under another id", () => {
    const fore: Meta = {
      id: "s1",
      status: "running",
      background: bg({
        tasks: [
          { id: "call:c1", label: "Build the app", kind: "shell", startedAt: now - 2 * MIN, callId: "c1", foreground: true, sources: ["Output"] },
          { id: "t9", label: "Serve the fixtures on :3137", kind: "shell", startedAt: now - 9 * MIN, sources: ["Output"] },
        ],
      }),
    };
    const view = mount(fore);
    fireEvent.click(openOf(byLabel("Build the app")));
    expect(consoleEl()?.dataset.task).toBe("call:c1");
    const moved: Meta = { ...fore, status: "watching", background: bg({ tasks: [{ id: "bw1", label: "Build the app", kind: "shell", startedAt: now - 2 * MIN, callId: "c1", sources: ["Output"] }, fore.background.tasks[1]] }) };
    const rows = activityRows({ meta: moved, devServers: [], macCalls: [] });
    view.rerender(<ActivityRows threadId="s1" rows={rows} meta={moved} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.task).toBe("bw1");
  });

  it("keeps the output a reader is on when its command ends, and follows the thread's line to the next one", () => {
    const task = { id: "call:c1", label: "Build the app", kind: "shell" as const, startedAt: now - 2 * MIN, callId: "c1", sources: ["Output"] };
    const other = { id: "t9", label: "Serve the fixtures on :3137", kind: "shell" as const, startedAt: now - 9 * MIN, sources: ["Output"] };
    const running: Meta = { id: "s1", status: "running", background: bg({ tasks: [{ ...task, foreground: true }, other] }), busyWith: { line: "Building the app", item: "call:c1" } };
    const view = mount(running);
    expect(consoleEl()?.dataset.task).toBe("call:c1");
    const mounts = consoles.length;
    // It ended: its row is what just ended, and the console is still its own (never the other row's, never remounted).
    const ended: Meta = { id: "s1", status: "running", background: bg({ tasks: [other], ended: [{ ...task, endedAt: now, outcome: "finished" }] }) };
    view.rerender(<ActivityRows threadId="s1" rows={activityRows({ meta: ended, devServers: [], macCalls: [] })} meta={ended} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.task).toBe("call:c1");
    expect(byLabel("Build the app").hasAttribute("data-ended")).toBe(true);
    expect(openOf(byLabel("Build the app")).getAttribute("aria-pressed")).toBe("true");
    expect(consoles.slice(mounts).every((c) => c.taskId === "call:c1")).toBe(true);
    // The thread's line names its next command: the output follows it.
    const next = { id: "call:c2", label: "Run the tests", kind: "shell" as const, startedAt: now, callId: "c2", foreground: true, sources: ["Output"] };
    const after: Meta = { id: "s1", status: "running", background: bg({ tasks: [other, next], ended: ended.background.ended }), busyWith: { line: "Running the tests", item: "call:c2" } };
    view.rerender(<ActivityRows threadId="s1" rows={activityRows({ meta: after, devServers: [], macCalls: [] })} meta={after} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.task).toBe("call:c2");
  });

  it("keeps the place the reader chose to read from when the command ends", () => {
    const task = { id: "call:c1", label: "Build the app", kind: "shell" as const, startedAt: now - 2 * MIN, callId: "c1", sources: ["build.log", "Output"] };
    const running: Meta = { id: "s1", status: "running", background: bg({ tasks: [{ ...task, foreground: true }] }), busyWith: { line: "Building the app", item: "call:c1" } };
    const view = mount(running);
    expect(consoleEl()?.dataset.source).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Output" }));
    expect(consoleEl()?.dataset.source).toBe("own");
    const ended: Meta = { id: "s1", status: "running", background: bg({ ended: [{ ...task, endedAt: now, outcome: "finished" }] }) };
    view.rerender(<ActivityRows threadId="s1" rows={activityRows({ meta: ended, devServers: [], macCalls: [] })} meta={ended} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.task).toBe("call:c1");
    expect(consoleEl()?.dataset.source).toBe("own");
  });

  it("opens the place the host says to read first, and moves to Output when the host read that in a log's place", () => {
    const task = { id: "b1", label: "Run the suite", kind: "shell" as const, startedAt: now - 2 * MIN, sources: ["suite.log", "Output"], opens: 1 };
    const meta: Meta = { id: "s1", status: "watching", background: bg({ tasks: [task] }), busyWith: { line: "Running the suite", item: "b1" } };
    // The log is not there yet: its own output is read first, with no index.
    const view = mount(meta);
    expect(consoleEl()?.dataset.source).toBe("own");
    // The log is there now: the default follows the host.
    const ready: Meta = { ...meta, background: bg({ tasks: [{ ...task, opens: undefined }] }) };
    view.rerender(<ActivityRows threadId="s1" rows={activityRows({ meta: ready, devServers: [], macCalls: [] })} meta={ready} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.source).toBe("0");
    // The host could not read the log and read the item's own output in its place: the choice shown is Output.
    act(() => consoleOwn.at(-1)?.());
    expect(consoleEl()?.dataset.source).toBe("own");
    expect(screen.getByRole("button", { name: "Output" }).getAttribute("aria-pressed")).toBe("true");
    // That was no pick of the reader's: once the host's word moves (the log is gone, then back), the log opens again.
    view.rerender(<ActivityRows threadId="s1" rows={activityRows({ meta, devServers: [], macCalls: [] })} meta={meta} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.source).toBe("own");
    view.rerender(<ActivityRows threadId="s1" rows={activityRows({ meta: ready, devServers: [], macCalls: [] })} meta={ready} at={now} Console={Console} />);
    expect(consoleEl()?.dataset.source).toBe("0");
  });

  it("tells the console the last output its row says, so the quieter of two logs is dated by its own write", () => {
    // `cargo build > build.out 2> build.err`: build.err printed just now, build.out has sat for minutes. A second
    // command runs beside it, so the build has a row, and the row says when it last printed.
    const task = { id: "b1", label: "Build", kind: "shell" as const, startedAt: now - 9 * MIN, sources: ["build.out", "build.err", "Output"], life: { lastOutputAt: now - 5_000, lastFrom: "build.err" } };
    const other = { id: "b2", label: "Lint", kind: "shell" as const, startedAt: now - 2 * MIN };
    const meta: Meta = { id: "s1", status: "watching", background: bg({ tasks: [task, other] }), busyWith: { line: "Building", item: "b1" } };
    mount(meta);
    expect(consoleEl()?.dataset.source).toBe("0");
    expect(consoles.at(-1)?.dated).toBe(now - 5_000);
    // With its source: build.err's time, so the console dates build.out by its own write.
    expect(consoles.at(-1)?.datedFrom).toBe("build.err");
  });

  it("alone and printing, nothing on screen says when the log was written (the thread's line gives a count), so the console is told no time and dates the log itself", () => {
    const fresh = { id: "b1", label: "Suite", kind: "shell" as const, startedAt: now - 42 * MIN, sources: ["suite.log", "Output"], life: { lastOutputAt: now - 5_000, lastFrom: "suite.log", count: { done: 412, total: 1471 } } };
    const meta: Meta = { id: "s1", status: "watching", background: bg({ tasks: [fresh] }), busyWith: { line: "Running the whole suite, 412 of 1471", item: "b1" } };
    const view = mount(meta);
    // No row and no fact: a fresh count is the line's.
    expect(document.querySelector('[data-slot="run-fact"]')).toBeNull();
    expect(consoles.at(-1)?.dated).toBeUndefined();
    expect(consoles.at(-1)?.datedFrom).toBeUndefined();
    view.unmount();
    // Gone a while without printing, its fact says when: the console is told, and does not say the same time twice.
    const slow = { ...fresh, life: { ...fresh.life, lastOutputAt: now - 6 * MIN } };
    mount({ ...meta, background: bg({ tasks: [slow] }) });
    expect(document.querySelector('[data-slot="run-fact"]')?.textContent).toContain("Last output 6m ago");
    expect(consoles.at(-1)?.dated).toBe(now - 6 * MIN);
    expect(consoles.at(-1)?.datedFrom).toBe("suite.log");
  });

  it("moves back to the log from Output on the first read of it that succeeds, with nothing else changed; his own Output stays", async () => {
    vi.useFakeTimers();
    try {
      const task = { id: "b1", label: "Run the suite", kind: "shell" as const, startedAt: now - 2 * MIN, sources: ["suite.log", "Output"] };
      const meta: Meta = { id: "s1", status: "watching", background: bg({ tasks: [task] }), busyWith: { line: "Running the suite", item: "b1" } };
      const answers: TaskLog[] = [{ source: "file", data: "own\n", next: 4, own: true }, { source: "none", data: "", next: 0 }, { source: "file", data: "", next: 0 }];
      const readLog = vi.fn((): Promise<TaskLog> => Promise.resolve(answers.shift() ?? { source: "file", data: "", next: 0 }));
      const rows = activityRows({ meta, devServers: [], macCalls: [] });
      const view = render(<ActivityRows threadId="s1" rows={rows} meta={meta} at={now} Console={Console} readLog={readLog} />);
      const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(FELL_RETRY_MS); });
      // Nothing fell: the log is read by the console alone, never tried here.
      await wait();
      expect(readLog).not.toHaveBeenCalled();
      act(() => consoleOwn.at(-1)?.());
      expect(consoleEl()?.dataset.source).toBe("own");
      // Still another run's, then nothing there: Output stays.
      await wait();
      await wait();
      expect(consoleEl()?.dataset.source).toBe("own");
      expect(readLog).toHaveBeenLastCalledWith("s1", "b1", undefined, 0);
      // The log reads as the run's again: the automatic choice is the log once more.
      await wait();
      expect(readLog).toHaveBeenCalledTimes(3);
      expect(consoleEl()?.dataset.source).toBe("0");
      // His own pick of Output, after a fall, is his: nothing tries the log over it.
      act(() => consoleOwn.at(-1)?.());
      fireEvent.click(screen.getByRole("button", { name: "suite.log" }));
      fireEvent.click(screen.getByRole("button", { name: "Output" }));
      readLog.mockClear();
      await wait();
      await wait();
      expect(readLog).not.toHaveBeenCalled();
      expect(consoleEl()?.dataset.source).toBe("own");
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps his own pick of a log through a refusal: Output stands in, one read of his log at a time, and the first good one returns him to it", async () => {
    vi.useFakeTimers();
    try {
      const reads: ((log: TaskLog) => void)[] = [];
      const readLog = vi.fn(() => new Promise<TaskLog>((resolve) => reads.push(resolve)));
      const rows = activityRows({ meta: suite, devServers: [], macCalls: [] });
      const view = render(<ActivityRows threadId="s1" rows={rows} meta={suite} at={now} Console={Console} readLog={readLog} />);
      const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(FELL_RETRY_MS); });
      fireEvent.click(screen.getByRole("button", { name: "bundle10.log" }));
      expect(consoleEl()?.dataset.source).toBe("1");
      // His log cannot be read for a moment: Output stands in for it, never the host's first log.
      act(() => consoleOwn.at(-1)?.());
      expect(consoleEl()?.dataset.source).toBe("own");
      expect(screen.getByRole("button", { name: "Output" }).getAttribute("aria-pressed")).toBe("true");
      // The retry asks for his log, and a slow answer holds the next: one read in flight across many intervals.
      for (let i = 0; i < 4; i++) await wait();
      expect(readLog).toHaveBeenCalledTimes(1);
      expect(readLog).toHaveBeenLastCalledWith("s1", "suite", undefined, 1);
      // It answers as the run's: back on his log, not the first one.
      await act(async () => { reads[0]({ source: "file", data: "", next: 0 }); });
      expect(consoleEl()?.dataset.source).toBe("1");
      expect(screen.getByRole("button", { name: "bundle10.log" }).getAttribute("aria-pressed")).toBe("true");
      await wait();
      expect(readLog).toHaveBeenCalledTimes(1);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps one read of his log in flight across a pane hidden and shown again, and its answer still returns him to it", async () => {
    vi.useFakeTimers();
    try {
      const reads: ((log: TaskLog) => void)[] = [];
      const readLog = vi.fn(() => new Promise<TaskLog>((resolve) => reads.push(resolve)));
      const rows = activityRows({ meta: suite, devServers: [], macCalls: [] });
      const at = (shown: boolean) => (
        <PaneVisibilityContext.Provider value={shown}>
          <ActivityRows threadId="s1" rows={rows} meta={suite} at={now} Console={Console} readLog={readLog} />
        </PaneVisibilityContext.Provider>
      );
      const view = render(at(true));
      const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(FELL_RETRY_MS); });
      fireEvent.click(screen.getByRole("button", { name: "bundle10.log" }));
      act(() => consoleOwn.at(-1)?.());
      await wait();
      expect(readLog).toHaveBeenCalledTimes(1);
      // He switches panes and comes back while that read is unanswered: the shown pane waits on it, sending no other.
      view.rerender(at(false));
      view.rerender(at(true));
      for (let i = 0; i < 3; i++) await wait();
      expect(readLog).toHaveBeenCalledTimes(1);
      // It answers as the run's: back on his log.
      await act(async () => { reads[0]({ source: "file", data: "", next: 0 }); });
      expect(consoleEl()?.dataset.source).toBe("1");
      await wait();
      expect(readLog).toHaveBeenCalledTimes(1);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("an ended row with no output of its own still says how it ended", () => {
    mount({ id: "s1", status: "idle", background: bg({ ended: [{ id: "w1", label: "Review the plan", kind: "workflow", startedAt: now - 9 * MIN, endedAt: now - 2 * MIN, outcome: "failed" }] }) });
    expect(byLabel("Review the plan").querySelector('[data-slot="run-fact"]')?.textContent).toBe("Failed 2m ago");
  });

  it("Stop reaches the task's session.stopTask and the dev server's own stop, and a failure says so", async () => {
    mount(three, { devServers: [server] });
    fireEvent.click(byLabel("Run the commit-tier gate").querySelector('[aria-label="Stop"]')!);
    expect(stopTask).toHaveBeenCalledWith("s1", "gate");
    fireEvent.click(byLabel("bun run dev").querySelector('[aria-label="Stop"]')!);
    expect(stopLiveServer).toHaveBeenCalledWith(server);
    stopTask.mockRejectedValueOnce(new Error("no"));
    fireEvent.click(byLabel("Build the phone app").querySelector('[aria-label="Stop"]')!);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(toastError).toHaveBeenCalledWith("Couldn't stop it", { description: "Build the phone app" });
  });

  it("a row that opens is a container with its open control laid over it, Stop beside it, pressing to /12", () => {
    mount(three, { devServers: [server] });
    // (A row that is not the chosen one: the chosen row holds its fill under the pointer.)
    for (const row of [byLabel("Wait for the gate to finish"), byLabel("bun run dev")]) {
      const open = openOf(row);
      // A native button over the whole row: Enter and Space open it, and no button holds a button.
      expect(open.tagName).toBe("BUTTON");
      expect(open.getAttribute("type")).toBe("button");
      expect(open.className.split(/\s+/)).toEqual(expect.arrayContaining(["absolute", "inset-0"]));
      expect(row.getAttribute("role")).toBeNull();
      const stop = row.querySelector('[aria-label="Stop"]')!;
      expect(open.contains(stop)).toBe(false);
      expect(row.className).toContain("hover:bg-foreground/5");
      expect(row.className).toContain("has-[>[data-row-open]:active]:bg-foreground/12");
      // What the row shows takes no pointer, so a click anywhere on it reaches the open control; Stop alone takes its own.
      expect(row.querySelector('[data-slot="item-content"]')!.className).toContain("pointer-events-none");
      expect(row.querySelector('[data-slot="item-actions"]')!.className.split(/\s+/)).toEqual(expect.arrayContaining(["pointer-events-none", "relative"]));
      expect(stop.className.split(/\s+/)).toContain("pointer-events-auto");
    }
    expect(openOf(byLabel("Run the commit-tier gate")).getAttribute("aria-label")).toBe("Run the commit-tier gate, Last output just now");
    // A dev server row is one line and opens its pane, never a console.
    expect(byLabel("bun run dev").className).toContain("min-h-7");
    expect(openOf(byLabel("bun run dev")).hasAttribute("aria-pressed")).toBe(false);
  });
});

describe("the edges", () => {
  it("nothing runs: what ended last shows its output, in a row that says how it ended", () => {
    mount({ id: "s1", status: "idle", background: bg({ ended: three.background.ended }) });
    expect(rowsOn()).toHaveLength(1);
    expect(rowsOn()[0].querySelector('[data-slot="run-fact"]')?.textContent).toBe("Failed 3m ago");
    expect(consoleEl()?.dataset.task).toBe("package");
  });

  it("rows with no output (a wake-up, a batch) are one line each and fill the section: no console", () => {
    mount({ id: "s1", status: "watching", background: bg({ watchingSince: now - 5 * MIN, batch: { out: 2, total: 5 }, tasks: [{ id: "cron:1", label: "one-shot wake-up (50 3 * * *)", kind: "cron", startedAt: now - 5 * MIN }] }) });
    expect(rowsOn().map((r) => r.className.includes("min-h-7"))).toEqual([true, true]);
    expect(consoleEl()).toBeNull();
    expect(document.querySelector('[data-slot="activity-scroller"]')?.className).toContain("flex-1");
  });

  it("against an older host, which says nothing of a row's life: its name and its age, amber once the watch is stale, and its output still opens", () => {
    const old: Meta = { id: "s1", status: "watching", background: bg({ watchingSince: now - 2 * STALE_WATCH_MS, tasks: [{ id: "t1", label: "Serve the app", kind: "shell", startedAt: now - 2 * STALE_WATCH_MS, command: "bun run dev --port 5173" }] }) };
    mount(old);
    const row = rowsOn()[0];
    expect(row.className).toContain("min-h-7");
    expect(row.querySelector('[data-slot="run-fact"]')).toBeNull();
    expect(row.querySelector(".text-warning")?.textContent).toBe("1h");
    expect(consoleEl()?.dataset.task).toBe("t1");
    expect(consoleEl()?.dataset.source).toBe("own");
  });

  it("holds Stop with the link's words while the host is away", () => {
    mount(three, { held: "The box is not connected" });
    const stop = byLabel("Run the commit-tier gate").querySelector<HTMLButtonElement>('[aria-label="Stop"]')!;
    expect(stop.disabled).toBe(true);
  });

  it("mounts no tooltip trigger for a label that fits, and keeps its rows when tooltips warm", async () => {
    await act(async () => { await tooltipChunk.load(); warmTooltips(); });
    mount(three);
    expect(screen.getAllByText("Run the commit-tier gate")[0].getAttribute("data-slot")).not.toBe("tooltip-trigger");
    expect(rowsOn()).toHaveLength(4);
    resetTooltips();
  });

  it("a hidden pane's console is told so: nothing is read while it cannot be seen", () => {
    const rows: ActivityRow[] = activityRows({ meta: suite, devServers: [], macCalls: [] });
    render(
      <PaneVisibilityContext.Provider value={false}>
        <ActivityRows threadId="s1" rows={rows} meta={suite} at={now} Console={Console} />
      </PaneVisibilityContext.Provider>,
    );
    expect(consoles.at(-1)?.active).toBe(false);
  });
});
