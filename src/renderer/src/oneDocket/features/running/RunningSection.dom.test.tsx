// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { RunningReport, RunningService, RunningThing } from "@shared/running";
import { cancelConfirms, dropConfirm, headConfirm, type Pending } from "../../../chrome/confirmQueue";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { ComputerBody, ComputerRunning } from "./ComputerRunning";
import { sameThingRow } from "./rows";
import { BatchBody, RunningSection, ThreadBody } from "./RunningSection";
import type { Session } from "../../../lib/session";

const h = vi.hoisted(() => ({ stop: vi.fn(), reads: [] as unknown[] }));
// Plain mocks, never `importOriginal`: an async factory that first loads the real module deadlocked this file's
// loading (the workers sat idle for ever) once the list's module was imported after the tooltip's.
vi.mock("./useRunning", () => ({ stopRunning: h.stop, useRunning: () => ({ reads: h.reads, refresh: () => {} }) }));
vi.mock("../../../surfaces/threads/ActivitySection", () => ({ ActivitySection: ({ threadId }: { threadId: string }) => <div data-activity-of={threadId} /> }));

/** Answers the app's one confirm as he would, through its real queue: Cancel, or the verb, whose step runs inside it. */
async function answer(yes: boolean): Promise<Pending> {
  const entry = await waitFor(() => {
    const head = headConfirm();
    if (!head) throw new Error("no confirm is waiting");
    return head;
  });
  if (yes) await entry.run?.();
  entry.resolve(yes);
  dropConfirm(entry);
  return entry;
}

afterEach(() => {
  cleanup();
  cancelConfirms();
  h.stop.mockReset();
  h.reads = [];
});

const GB = 1024 ** 3;
const NOW = 1_800_000_000_000;
const thing = (id: string, over: Partial<RunningThing> = {}): RunningThing => ({
  id,
  kind: "command",
  name: "Build",
  detail: { head: "bun run build" },
  threadId: "t1",
  rootId: "t1",
  threadTitle: "Checkout page",
  threadState: "running",
  state: "running",
  since: NOW - 3 * 60_000,
  cpu: 10.8,
  memory: 5 * GB,
  processes: 3,
  tail: false,
  stop: true,
  ...over,
});
const THINGS = [
  thing("p:1@1"),
  thing("p:2@2", { kind: "server", name: "Dev server", detail: { port: 5173 }, since: NOW - 42 * 60_000, cpu: 0.1, memory: 612 * 1024 ** 2 }),
  thing("agent:3@3", { kind: "agent", name: "Agent app", detail: { what: "Claude Code", helpers: 3 }, cpu: 0.1, memory: 1.3 * GB, stop: false, stopNote: "Stop the thread to end its agent app" }),
  thing("p:4@4", {
    kind: "server",
    name: "Dev server",
    state: "ended",
    cpu: null,
    memory: 0,
    stop: false,
    ended: { at: NOW - 2 * 60_000, how: "failed", bad: true, reason: { kind: "port-taken", port: 5173, heldBy: { name: "Vite dev server", threadId: "t2", threadTitle: "Lodge booking" } } },
  }),
];
const REPORT: RunningReport = {
  at: NOW,
  host: { id: "mac", name: "MacBook Pro", platform: "darwin" },
  complete: true,
  things: THINGS,
  machine: { cores: 12, cpu: 11.3, memUsed: 22 * GB, memTotal: 36 * GB },
  sum: { cpu: 11, memory: 6.9 * GB, things: 2, threads: 1 },
  docket: [],
  others: [],
};

const draw = (node: React.ReactNode) => render(<TooltipProvider>{node}</TooltipProvider>);

it("lists each thing with its detail and cost, the thread's share under the meters, and an ended one's reason in red", () => {
  draw(<ThreadBody report={REPORT} threadId="t1" hostId="mac" scope={{ thread: "t1" }} mayStop onStopped={() => {}} />);
  expect(screen.getByText("MacBook Pro")).toBeTruthy();
  expect(screen.getByText("11.3 of 12 cores")).toBeTruthy();
  expect(screen.getByText("This thread 11.0 cores")).toBeTruthy();
  const list = screen.getByRole("list", { name: "Running" });
  const rows = within(list).getAllByRole("listitem");
  expect(rows.map((r) => r.getAttribute("data-running-thing"))).toEqual(["command", "server", "agent", "server"]);
  expect(within(rows[0]).getByText("bun run build, 3m")).toBeTruthy();
  expect(within(rows[1]).getByText("localhost:5173, 42m")).toBeTruthy();
  expect(within(rows[2]).getByText("Claude Code, 3 MCP servers")).toBeTruthy();
  const why = within(rows[3]).getByText("Ended 2m ago: port 5173 is taken by Vite dev server in Lodge booking");
  expect(why.className).toContain("text-destructive");
  // Stop on what the thread may stop alone: never its agent app, never an ended thing.
  expect(within(rows[0]).getByRole("button", { name: "Stop Build in Checkout page" })).toBeTruthy();
  expect(within(rows[2]).queryByRole("button", { name: /^Stop/ })).toBeNull();
  expect(within(rows[3]).queryByRole("button", { name: /^Stop/ })).toBeNull();
});

it("Stop asks first, naming the thing, its thread and its computer, and stops nothing until he says so", async () => {
  const stopped = vi.fn();
  draw(<ThreadBody report={REPORT} threadId="t1" hostId="mac" scope={{ thread: "t1" }} mayStop onStopped={stopped} />);
  fireEvent.click(screen.getByRole("button", { name: "Stop Build in Checkout page" }));
  const asked = await answer(false);
  expect(asked).toMatchObject({ title: "Stop Build in Checkout page on MacBook Pro?", body: "bun run build, 3m. Its 3 processes end now.", action: "Stop", danger: true });
  // Cancel: nothing was asked of the host.
  expect(h.stop).not.toHaveBeenCalled();
  expect(stopped).not.toHaveBeenCalled();
});

it("a confirmed Stop names the thread's scope; a refusal is the confirm's own line and nothing is read again", async () => {
  const stopped = vi.fn();
  h.stop.mockResolvedValueOnce({ stopped: true });
  draw(<ThreadBody report={REPORT} threadId="t1" hostId="mac" scope={{ thread: "t1" }} mayStop onStopped={stopped} />);
  fireEvent.click(screen.getByRole("button", { name: "Stop Build in Checkout page" }));
  const asked = await answer(true);
  await waitFor(() => expect(stopped).toHaveBeenCalled());
  expect(h.stop).toHaveBeenCalledWith("mac", "p:1@1", { thread: "t1" });
  // The host says no: the step rejects with its words, which the confirm shows in red and keeps open.
  h.stop.mockResolvedValueOnce({ stopped: false, why: "It is not this thread’s" });
  await expect(asked.run?.()).rejects.toThrow("It is not this thread’s");
  h.stop.mockRejectedValueOnce(new Error("socket closed"));
  await expect(asked.run?.()).rejects.toThrow("MacBook Pro did not answer");
});

it("each figure says its unit to a reader who cannot see the headings", () => {
  draw(<ThreadBody report={REPORT} threadId="t1" hostId="mac" scope={{ thread: "t1" }} mayStop onStopped={() => {}} />);
  const [build] = within(screen.getByRole("list", { name: "Running" })).getAllByRole("listitem");
  expect(build.textContent).toContain("10.8 cores busy");
  expect(build.textContent).toContain("5.0 GB");
});

it("a key that may not stop sees no Stop; an empty list says Nothing running", () => {
  const { unmount } = draw(<ThreadBody report={REPORT} threadId="t1" hostId="mac" scope={{ thread: "t1" }} mayStop={false} onStopped={() => {}} />);
  expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
  unmount();
  draw(<ThreadBody report={{ ...REPORT, things: [] }} threadId="t1" hostId="mac" scope={{ thread: "t1" }} mayStop onStopped={() => {}} />);
  expect(screen.getByText("Nothing running")).toBeTruthy();
});

it("a master's roll-up totals its batch over computers and unfolds a thread to its things", () => {
  const box: RunningReport = {
    ...REPORT,
    host: { id: "box", name: "Studio box", platform: "linux" },
    things: [thing("p:9@9", { threadId: "t3", rootId: "t3", threadTitle: "Ferry timetable", name: "Tests", cpu: 6.6, memory: 5.3 * GB })],
    sum: { cpu: 6.6, memory: 5.3 * GB, things: 1, threads: 1 },
  };
  draw(<BatchBody reports={[REPORT, box]} away={[]} scope={{ batch: "m" }} onStopped={() => {}} />);
  expect(screen.getByText("3 things in 2 threads, on 2 computers")).toBeTruthy();
  // The heaviest is open at first; each line names its computer.
  expect(screen.getByRole("button", { name: "Fold Checkout page" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("Studio box")).toBeTruthy();
  expect(document.querySelectorAll("[data-running-thing]")).toHaveLength(4);
  fireEvent.click(screen.getByRole("button", { name: "Unfold Ferry timetable" }));
  expect(document.querySelectorAll("[data-running-thing]")).toHaveLength(5);
});

const session = (over: Partial<Session> = {}): Session => ({ id: "t1", environmentId: "mac", title: "Checkout page", ...over }) as Session;

it("a thread on a computer from before the read keeps its Activity, under the line that says why", () => {
  h.reads = [{ hostId: "mac", state: "old" }];
  draw(<RunningSection session={session()} />);
  expect(screen.getByText(/^Update Docket on .+ to see what is running$/)).toBeTruthy();
  expect(document.querySelector('[data-activity-of="t1"]')).toBeTruthy();
  expect(document.querySelector("[data-running-thing]")).toBeNull();
});

it("a computer that cannot answer keeps the list its page held before; one that answers draws its threads", () => {
  h.reads = [{ hostId: "box", state: "old" }];
  const { unmount } = draw(<ComputerRunning environmentId="box" onOpenThread={() => {}} fallback={<div data-old-list />} />);
  expect(document.querySelector("[data-old-list]")).toBeTruthy();
  expect(document.querySelector("[data-running-computer]")).toBeNull();
  unmount();
  h.reads = [{ hostId: "box", state: "silent" }];
  const quiet = draw(<ComputerRunning environmentId="box" onOpenThread={() => {}} fallback={<div data-old-list />} />);
  expect(document.querySelector("[data-old-list]")).toBeTruthy();
  quiet.unmount();
  h.reads = [{ hostId: "box", state: "ok", report: REPORT }];
  draw(<ComputerRunning environmentId="box" onOpenThread={() => {}} fallback={<div data-old-list />} />);
  expect(document.querySelector("[data-old-list]")).toBeNull();
  expect(document.querySelector("[data-running-computer]")).toBeTruthy();
  // One batch on the page (none here): no line names it.
  expect(screen.queryByText(/^In /)).toBeNull();
});

const service = (name: string, memory: number, detail: RunningService["detail"], processes: number): RunningService => ({
  id: `service:${name}.service`,
  kind: "server",
  name,
  detail,
  state: "running",
  since: NOW - 8 * 3_600_000,
  cpu: 0,
  memory,
  processes,
  tail: false,
  stop: true,
});

it("a computer's services are one line with what they hold, which unfolds to each with a Stop that names it", async () => {
  const services = [service("shop-lab", 0.8 * GB, { swap: 7.5 * GB, slots: 1489 }, 37), service("trail-preview", 0.1 * GB, { swap: 1.5 * GB, slots: 57 }, 3)];
  h.stop.mockResolvedValue({ stopped: true });
  draw(<ComputerBody report={{ ...REPORT, host: { ...REPORT.host, id: "local" }, things: [], services }} onStopped={() => {}} />);
  expect(screen.getByText("9.0 GB in swap, 1,546 process slots")).toBeTruthy();
  expect(screen.queryByText("shop-lab")).toBeNull();
  // The line opens no thread: a press anywhere on it folds it, as its chevron does.
  fireEvent.click(document.querySelector('[data-running-thread="Services"] [data-row-open]')!);
  expect(screen.getByRole("button", { name: "Fold Services" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.queryByRole("button", { name: "Open Services" })).toBeNull();
  expect(screen.getByText("7.5 GB in swap, 1,489 process slots, 8h")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop shop-lab" }));
  const asked = await answer(true);
  expect(asked).toMatchObject({ title: "Stop shop-lab on MacBook Pro?", body: "7.5 GB in swap, 1,489 process slots, 8h. Its 37 processes end now." });
  expect(h.stop).toHaveBeenCalledWith("local", "service:shop-lab.service", { host: true });
});

it("a computer with no services says nothing of them", () => {
  draw(<ComputerBody report={REPORT} onStopped={() => {}} />);
  expect(screen.queryByText("Services")).toBeNull();
});

it("a reading that moves none of a row's figures draws the same row; one that moves a figure does not", () => {
  const props = { thing: THINGS[0], now: NOW, hostId: "mac", hostName: "MacBook Pro", scope: { thread: "t1" } as const, mayStop: true, onStopped: () => {} };
  // The host sends every thing anew each reading: a peak, bytes written, a few kilobytes and seconds draw nothing new.
  const again = { ...props, now: NOW + 5_000, onStopped: () => {}, thing: { ...THINGS[0], memory: THINGS[0].memory + 4096, written: 9, peak: { cpu: 11, memory: 6 * GB } } };
  expect(sameThingRow(props, again)).toBe(true);
  expect(sameThingRow(props, { ...again, thing: { ...again.thing, cpu: 9.2 } })).toBe(false);
  expect(sameThingRow(props, { ...again, now: NOW + 60_000 })).toBe(false);
  expect(sameThingRow(props, { ...again, mayStop: false })).toBe(false);
});
