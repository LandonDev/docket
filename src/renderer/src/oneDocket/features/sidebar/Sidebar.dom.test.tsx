// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { unreadByTab, workingByTab, workspaceIdentity } from "../../identity";
import { workspaceLayout } from "../layout";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import * as linkAccess from "../../../lib/linkMayCore";
import * as native from "../../../lib/native";
import { devRenders } from "../../../lib/devRenders";
import { dayShort, dayTime } from "../../../lib/duration";
import { clockForTest } from "../../../lib/turnClock";
import { setWorkOn, workStartPort, workSwitch } from "../../../lib/workSwitch";
import { mixedWorkspaces } from "../activity/membership";
import { saveFinished } from "../activity/reveal";
import { putProjects, resetProjectsForTest } from "../projects/store";
import type { FramePorts, Route } from "../../ports";
import type { ActivityRow } from "../activity/activity";
import entry from "./entry";
import { ownWork } from "@shared/mastersRules";
import { PLACE, activityRoots, scope, section } from "./scope";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", undefined);
});
afterEach(() => {
  cleanup();
  for (const key of ["job:lab", "code:box:w", "code:mac:w"] as const) workspaceLayout.setSide(key, { folds: {}, places: [] });
  localStorage.clear();
  vi.restoreAllMocks();
  workSwitch.reset();
  resetProjectsForTest();
  vi.unstubAllGlobals();
});
const Sidebar = entry.slots.sidebar;
const workspace = { host: "box", workspaceId: "w" };
const remote = { ...workspace, host: "mac" };
const route: Route = { version: 2, kind: "workspace", workspaceKey: "code:box:w" };
const base = { primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]) };
const copies = ["box", "mac"].map(environmentId => ({
  id: "w", name: "Site", path: "/" + environmentId, environmentId, createdAt: 1, git: true,
}));
const identity = workspaceIdentity({ ...base, workspaces: copies, links: [] });

function row(id: string, partial: Partial<ActivityRow> = {}) {
  const made = {
    ref: { host: "box", sessionId: id },
    environmentId: "box",
    title: id,
    workspace,
    updatedAt: 200,
    status: "running",
    pendingChildren: [],
    threadType: "implementation",
    provider: "codex",
    model: "gpt-6.3-astra",
    ...partial,
  } as ActivityRow;
  // As the window's own rows are made (activity.ts): the threads at work a row stands for.
  return { atWork: ownWork(made), ...made };
}
function setup(rows: ActivityRow[], pins: unknown[] = []) {
  const host = { host: "box", state: "online", name: "Box", environmentId: "box", asOf: 100 } as const;
  const snap = { version: 1 as const, revision: 1, hosts: [host], rows };
  const result = { pins };
  const release = vi.fn();
  const interest = vi.fn(() => release);
  const openThread = vi.fn();
  const navigate = vi.fn();
  const ports = {
    identity,
    navigate,
    getRoute: () => route,
    openThread,
    interest,
    activity: { getSnapshot: () => snap },
    results: { getSnapshot: () => result },
  } as unknown as FramePorts;
  return { ports, snap, interest, openThread, navigate, release };
}

/** The column's own rules, for a test that reads what they do to a row. */
function columnSheet() {
  const sheet = document.head.appendChild(document.createElement("style"));
  sheet.textContent = readFileSync(join(__dirname, "sidebar.css"), "utf8");
  return sheet;
}

it("releases the former workspace on switch, including host collisions and missing targets", () => {
  const one = row("First");
  const two = row("Second", { ref: { host: "mac", sessionId: "First" }, workspace: remote });
  const { ports, interest, release } = setup([one, two]);
  const view = render(<Sidebar ports={ports} />);
  expect(interest).toHaveBeenLastCalledWith([one.ref]);
  expect(screen.queryByText("Second")).toBeNull();
  view.rerender(<Sidebar ports={{ ...ports, member: remote, getRoute: () => ({ ...route, workspaceKey: "code:mac:w" }) }} />);
  expect(screen.queryByText("First")).toBeNull();
  expect(screen.getByText("Second")).toBeTruthy();
  expect(interest).toHaveBeenLastCalledWith([two.ref]);
  expect(release).toHaveBeenCalledOnce();
  view.rerender(
    <Sidebar ports={{ ...ports, member: undefined, getRoute: () => ({ kind: "chats", workspaceKey: "chats", version: 2 }) }} />,
  );
  expect(view.container.querySelector("[data-chat-lists]")).toBeTruthy();
  expect(release).toHaveBeenCalledTimes(2);
});
it("lists a job with every repo copy once and honors a shared repo’s origin", () => {
  const link = { id: "l", workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab",
    codeHost: "far", codeWorkspaceId: "missing", codeLinkId: "wl_site", codeName: "Site", madeAt: 1 };
  const job = { ...copies[0], kind: "work" as const, sector: "lab", id: "job", name: "Lab" };
  const identity = workspaceIdentity({
    ...base, workspaces: [...copies.map(w => ({ ...w, linkId: "wl_site" })), job, { ...job, id: "other", sector: "other" }],
    links: [link, { ...link, id: "l2", workWorkspaceId: "other", workSector: "other" }],
  });
  const { snap, ports } = setup([
    row("Copy", { workspace: remote, ref: { host: "mac", sessionId: "far" }, environmentId: "mac", projectName: "Alpha" }),
    row("Mail", { workspace: { host: "box", workspaceId: "job" }, scope: "work" }),
    row("Build", { latestStep: "Testing" }),
    row("Elsewhere", { linkFrom: { host: "box", workspaceId: "other", by: "thread" } }),
  ]);
  render(<Sidebar ports={{ ...ports, identity, getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) }} />);
  for (const text of ["Copy", "Mail", "Build", "Testing"]) expect(screen.getAllByText(text)).toHaveLength(1);
  // A code project's name is on no row.
  expect(screen.queryByText("Alpha")).toBeNull();
  expect(screen.queryByText("Elsewhere")).toBeNull();
  expect(mixedWorkspaces(identity, snap.rows)).toEqual(new Set(["job:lab"]));
  expect(mixedWorkspaces(identity, snap.rows.slice(1))).toEqual(new Set());
});

it("matches each tab badge to its unread rows, even while workspaces load", () => {
  const job = { ...copies[0], kind: "work" as const, sector: "lab", id: "job", name: "Lab" };
  const other = { ...job, id: "other", sector: "other" };
  const model = workspaceIdentity({
    ...base, workspaces: [copies[0], copies[1], job, other],
    links: [job, other].map(w => ({
      id: w.id, workHost: "box", workWorkspaceId: w.id, workName: w.name, workSector: w.sector,
      codeHost: "box", codeWorkspaceId: "w", codeLinkId: null, codeName: "Site", madeAt: 1,
    })),
  });
  const { snap } = setup([
    row("First owner"),
    row("Origin", { linkFrom: { host: "box", workspaceId: "other", by: "thread" } }),
    row("Unknown", { workspace: null, projectId: "late" }),
    row("By sector", { workspace: { host: "away", workspaceId: "late" }, scope: "work", sector: "other" }),
    row("Chat", { workspace: null }),
    row("Work chat", { workspace: null, scope: "work" }),
    row("Read", { workspace: remote, readAt: 200 }),
  ].map(r => ({ ...r, status: "done" as const })));
  const counts = unreadByTab(model, activityRoots(undefined, snap, undefined, {}, 0).values());
  expect(Object.fromEntries(counts)).toEqual({ "job:lab": 1, "job:other": 2, chats: 1, workChats: 1 });
  for (const key of [...model.tabs.map(t => t.key), "chats", "workChats"] as const) {
    const { groups } = scope(key, model, snap, undefined, {}, 0, true);
    const rows = key === "chats" ? groups.get("Chats")! : key === "workChats" ? groups.get("Chats across jobs")! : [...groups.values()].flat();
    expect(rows.filter(r => r.unread).length, key).toBe(counts.get(key) ?? 0);
  }
});

it("keeps loose Chats before Work Chats with no native member or unfiled project leak", () => {
  setWorkOn("box", true);
  const { ports, navigate } = setup([
    row("Loose", { workspace: null, status: "done", readAt: 200 }),
    row("Personal", { workspace: null, scope: "work" }),
    row("Missing", { workspace: null, projectId: "missing" }), row("Filed"),
  ]);
  const { container } = render(<Sidebar ports={{ ...ports, getRoute: () => ({ kind: "chats", workspaceKey: "chats", version: 2 }) }} />);
  expect(container.querySelector("[data-native-navigation]")).toBeNull();
  expect([...container.querySelectorAll(".local-title")].map(el => el.textContent)).toEqual(["Loose", "Personal"]);
  expect(screen.getByText("Chats across jobs").closest("button")?.querySelector("[data-state=working]")).toBeNull();
  expect(screen.getByText("Chats").closest("button")?.querySelector("[data-state=working]")).toBeNull();
  fireEvent.click(screen.getByText("Chats across jobs"));
  expect(navigate).toHaveBeenCalledWith({ version: 2, kind: "chats", workspaceKey: "workChats" });
  fireEvent.click(screen.getByText("Personal"));
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ kind: "thread", workspaceKey: "workChats" }));
});

it("only highlights the chat row and offers an empty Work home with no zero badge", () => {
  setWorkOn("box", true);
  const loose = row("Loose", { workspace: null });
  const { ports, navigate } = setup([loose]);
  const { container } = render(<Sidebar ports={{ ...ports, getRoute: () => ({
    kind: "thread", thread: loose.ref, workspaceKey: "chats", version: 2,
  }) }} />);
  expect(container.querySelector(".local-section[aria-current]")).toBeNull();
  expect(container.querySelector(".local-thread[aria-current]")).toBeTruthy();
  const empty = screen.getByRole("button", { name: "Open Chats across jobs" });
  expect(empty.textContent).toBe("No chats across jobs");
  fireEvent.click(empty);
  expect(navigate).toHaveBeenCalledWith({ version: 2, kind: "chats", workspaceKey: "workChats" });
});

it("turns each section and batch chevron in place with its expanded state", () => {
  const { at, show } = linked();
  const parent = row("Master", { ...at("api"), isMaster: true });
  show([parent, row("Child", { ...at("api"), master: parent.ref, housed: true }), row("Web build", at("web"))]);
  const section = screen.getByRole("button", { name: /^API/ });
  const batch = screen.getByLabelText("Threads in Master");
  // The chevron is the control's last glyph: a place's mark comes before its name.
  const chevron = (button: Element) => [...button.querySelectorAll("svg")].at(-1)!;
  const glyphs = [chevron(batch), chevron(section)];
  const reads = (button: Element, expanded: boolean) => {
    expect(button.getAttribute("aria-expanded")).toBe(String(expanded));
    expect(chevron(button).classList.contains("rotate-90")).toBe(expanded);
  };
  reads(batch, false);
  fireEvent.click(batch);
  reads(batch, true);
  // A place steps through three folds: everything, what is at work alone, its heading alone.
  reads(section, true);
  expect(section.getAttribute("aria-description")).toBeNull();
  fireEvent.click(section);
  reads(section, true);
  expect(section.getAttribute("aria-description")).toBe("Running only");
  fireEvent.click(section);
  reads(section, false);
  fireEvent.click(section);
  reads(section, true);
  expect([chevron(batch), chevron(section)]).toEqual(glyphs);
});

it("folds a remote child, replaces its pointer and keeps its saved anchors distinct", () => {
  const child = row("Child", {
    workspace: remote,
    ref: { host: "mac", sessionId: "c" },
    master: { host: "box", sessionId: "Master" },
    housed: true,
  });
  const master = row("Master", {
    isMaster: true,
    pendingChildren: [{ ref: child.ref, title: "Pointer", status: "queued" }],
  });
  const pin = { ref: { ...child.ref, seq: 7 }, available: true };
  const { ports, snap, openThread, interest } = setup(
    [master],
    [pin, pin, { ...pin, available: false, ref: { ...child.ref, seq: 9 } }],
  );
  const view = render(<Sidebar ports={ports} />);
  expect(interest).toHaveBeenLastCalledWith([master.ref]);
  fireEvent.click(screen.getByLabelText("Threads in Master"));
  fireEvent.click(screen.getByText("Pointer"));
  expect(openThread).toHaveBeenCalledWith(child.ref);
  const next = { ...snap, rows: [master, child] };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => next } }} />);
  expect(screen.queryByText("Pointer")).toBeNull();
  expect(screen.getAllByText("Child")).toHaveLength(1);
  expect(interest).toHaveBeenLastCalledWith([master.ref, child.ref]);
  fireEvent.click(screen.getByText("Saved result"));
  expect(ports.navigate).toHaveBeenCalledWith(expect.objectContaining({ thread: child.ref, workspaceKey: "code:mac:w", anchor: 7 }));
  expect(screen.getAllByText(/Saved result/)).toHaveLength(1);
  // Folding the batch lets go of the child it showed.
  fireEvent.click(screen.getByLabelText("Threads in Master"));
  expect(interest).toHaveBeenLastCalledWith([master.ref]);
});
it("puts a LifeOS project and the finish time on a resting row's one line, and no code project's name", () => {
  const { ports } = setup([
    row("Filed", { status: "done", projectName: "Pine", lifeosProject: true }),
    row("In code", { status: "idle", projectName: "Oak" }),
  ]);
  render(<Sidebar ports={ports} />);
  fireEvent.click(screen.getByText("Show 2 finished"));
  const times = screen.getAllByText(dayTime(200));
  expect(times).toHaveLength(2);
  // The place joins the name's line, before the time: no second line.
  const filed = screen.getByText("Filed").closest("button")!;
  expect(filed.querySelector(".local-heading")?.textContent).toBe("Filed" + "Pine" + dayTime(200));
  expect(filed.querySelector(".local-details")?.textContent).toBe("");
  // A code project's name is on no row: the row at rest is its name and its time, one line.
  expect(screen.queryByText("Oak")).toBeNull();
  const alone = screen.getByText("In code").closest("button")!;
  expect(alone.querySelector(".local-heading .tabular-nums")?.textContent).toBe(dayTime(200));
  expect(alone.querySelector(".local-details")?.textContent).toBe("");
});

it("drops only a finished checklist, and a done master says its count with no fold", () => {
  const parent = row("Release", { status: "done", isMaster: true });
  const { ports } = setup([
    row("Full", { status: "done", done: 7, total: 7 }),
    row("Partial", { status: "idle", done: 8, total: 9 }),
    parent,
    row("Child", { status: "done", master: parent.ref, housed: true }),
  ]);
  saveFinished("sidebar", "code:box:w", true);
  render(<Sidebar ports={ports} />);
  expect(screen.queryByText("7 of 7 tasks")).toBeNull();
  // A list left short at rest keeps its count and has no bar: a bar is an estimate of work under way.
  expect(screen.getByText("8/9 tasks").closest(".local-meter")?.querySelector(".local-progress")).toBeNull();
  // The master is over: its count stands on its one line, and nothing unfolds. Its board holds its threads.
  const count = screen.getByText("1 thread");
  expect(count.closest(".local-heading")).toBeTruthy();
  expect(screen.queryByLabelText("Threads in Release")).toBeNull();
  expect(screen.queryByText("Child")).toBeNull();
});

it("renders both models on one host and separates a closed checklist from a finishing forecast", () => {
  const task = row("Test", {
    currentTask: "Run checks",
    latestStep: "Check status",
    done: 4,
    total: 4,
    estimatedPercent: 93,
    forecast: { at: Date.now() + 900000, finishing: true } as ActivityRow["forecast"],
  });
  const { ports, snap } = setup([task, row("Plan", { provider: "claude", model: "claude-opus-5-5" })]);
  const view = render(<Sidebar ports={{ ...ports, results: null }} />);
  for (const text of ["Check status", "4/4 tasks", "93%", "Opus 5.5", /Astra/])
    expect(screen.getByText(text)).toBeTruthy();
  // One line under the name, the newest step. Its task and its stage are the tip's.
  expect(screen.queryByText("Finishing")).toBeNull();
  expect(screen.getByText("Check status").getAttribute("aria-description")).toBe("Run checks\nFinishing");
  expect(view.container.querySelectorAll("[data-type-glyph]")).toHaveLength(2);
  const offline = { ...snap, hosts: [{ ...snap.hosts[0], name: "The box", state: "offline" }] };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => offline } }} />);
  expect(screen.queryByText("93%")).toBeNull();
  expect(screen.queryByText("Offline")).toBeNull();
  expect(screen.getByText("The box is offline")).toBeTruthy();
  expect(view.container.querySelectorAll(".local-entry[data-offline]")).toHaveLength(2);
  expect(screen.getByText("4/4 tasks")).toBeTruthy();
});
it("says a job's stage on its line and a weak forecast as one time, with its range in the tip", () => {
  const at = new Date(2026, 11, 7, 15, 40).getTime();
  vi.spyOn(Date, "now").mockReturnValue(at - 40 * 60000);
  const time = (low: number, high: number) => ({ at, low: at + low * 60000, high: at + high * 60000, asOf: at }) as ActivityRow["forecast"];
  const { ports } = setup([
    row("Review", { forecast: time(-5, 5), job: { now: "review", by: "master", between: true }, status: "idle" }),
    row("Weak", { forecast: time(-10, 30), job: { now: "build", weak: true } }),
    row("Old", { forecast: time(-5, 5) }),
  ]);
  render(<Sidebar ports={{ ...ports, results: null }} />);
  expect(screen.getAllByText("In review")).toHaveLength(1);
  expect(screen.queryByText("3:30 to 4:10 PM")).toBeNull();
  const times = screen.getAllByText("~3:40 PM");
  expect(times).toHaveLength(3);
  expect(times.map(time => time.getAttribute("aria-description"))).toEqual([null, "3:30 to 4:10 PM", null]);
  vi.restoreAllMocks();
});
it("names only the offline row when chats span computers", () => {
  const { ports, snap } = setup([
    row("Local", { workspace: null }),
    row("Remote", { workspace: null, environmentId: "mac", ref: { host: "mac", sessionId: "far" } }),
  ]);
  const mixed = { ...snap, hosts: [...snap.hosts, { host: "mac", name: "Studio", state: "stale" }] };
  const { container } = render(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => mixed },
    getRoute: () => ({ kind: "chats", workspaceKey: "chats", version: 2 }) }} />);
  expect(screen.getByText("Offline").closest("button")).toBe(screen.getByText("Remote").closest("button"));
  expect(screen.queryByText(/is offline/)).toBeNull();
  expect(container.querySelector("[data-offline]")).toBeNull();
});

it("puts each read thread in Recent once and drops removed rows", () => {
  const done = row("Done", { status: "done", readAt: 100 });
  const { snap } = setup([
    done,
    row("Settled", { status: "idle", readAt: 200 }),
    row("Wait", { status: "queued" }),
    row("Ask", { needsYou: true }),
  ]);
  const results = {
    version: 1 as const,
    hosts: [],
    changes: [],
    pins: [{ ref: { ...done.ref, seq: 1 }, available: true, ts: 0 }],
  };
  const list = (seen = {}, from = snap) => scope(workspace, undefined, from, results, seen, 0)!.groups.get(PLACE)!
    .map((item) => [item.row.title, section(item) ?? "Recent"]);
  // One list under no heading, in the order of what each thread needs.
  expect(list()).toEqual([["Ask", "Needs you"], ["Done", "Unread"], ["Wait", "Waiting"], ["Settled", "Recent"]]);
  expect(list({ Done: 200 })).toEqual([["Ask", "Needs you"], ["Wait", "Waiting"], ["Done", "Review later"], ["Settled", "Recent"]]);
  expect(list({}, { ...snap, rows: [] })).toEqual([]);
});
it("stops interest while the compact drawer is hidden and offers no native sidebar", () => {
  let resize: (width: number) => void = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        if (!target.matches(".local-activity")) return;
        resize = (width) =>
          this.cb([{ contentRect: { width, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
    },
  );
  const thread = row("Focus");
  const { ports, interest } = setup([thread]);
  render(<Sidebar ports={ports} />);
  expect(screen.queryByLabelText("Show native sidebar")).toBeNull();
  act(() => resize(320));
  expect(interest).toHaveBeenLastCalledWith([thread.ref]);
  act(() => resize(0));
  expect(interest).toHaveBeenLastCalledWith([]);
});
it("counts a master's current pass on its card and names the batch's whole count beside it", () => {
  const master = row("Release", { isMaster: true, status: "running", passFloor: 1_000 });
  const under = (id: string, partial: Partial<ActivityRow>) => row(id, { master: master.ref, housed: true, ...partial });
  const old = Array.from({ length: 52 }, (_, i) => under("Old " + i, { status: "done", createdAt: 100 + i, updatedAt: 500 + i }));
  const tonight = [
    under("Landed", { status: "done", createdAt: 2_000, updatedAt: 2_500 }),
    ...Array.from({ length: 4 }, (_, i) => under("Live " + i, { createdAt: 2_000 + i, updatedAt: 2_600 })),
  ];
  const { ports, snap } = setup([master, ...old, ...tonight]);
  const view = render(<Sidebar ports={ports} />);
  // The pass in words: one landed of the five tonight. Yesterday's 52 are no part of the line.
  const line = screen.getByLabelText("Threads in Release");
  expect(screen.getByText("1/5 threads").closest("button")).toBe(line);
  expect(line.textContent).toBe("1/5 threads");
  // The bar is the host's estimate, never the count: with none there is no bar, for an empty one reads as nought.
  expect(line.querySelector(".local-progress")).toBeNull();

  // The pass ends when nothing is live: the whole count alone, no bar and no second number.
  const rested = { ...snap, rows: [{ ...master, status: "idle", atWork: 0 }, ...old, ...tonight.map((t) => ({ ...t, status: "done", atWork: 0 }))] };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => rested } }} />);
  saveFinished("sidebar", "code:box:w", true);
  const whole = screen.getByText("57 threads");
  expect(whole.closest("[data-thread-row]")?.querySelector(".local-progress")).toBeNull();
  expect(screen.queryByLabelText("Threads in Release")).toBeNull();
});
it("gives a pass of the whole batch one number, and counts a thread to start as part of it", () => {
  const master = row("First", { isMaster: true, status: "running", pendingChildren: [{ ref: { host: "box", sessionId: "Queued" }, title: "Queued", status: "queued" }] });
  const done = row("Done", { master: master.ref, housed: true, status: "done", createdAt: 10, updatedAt: 40 });
  const live = row("Live", { master: master.ref, housed: true, createdAt: 10, updatedAt: 50 });
  render(<Sidebar ports={setup([master, done, live]).ports} />);
  expect(screen.getByLabelText("Threads in First").textContent).toBe("1/3 threads");
});
it("keeps nested batches reachable in reverse arrival order and counts only closed children", () => {
  const root = row("Root", { isMaster: true, status: "idle" });
  const sub = row("Sub", { isMaster: true, master: root.ref, housed: true, status: "idle" });
  const leaf = row("Leaf", { master: sub.ref, housed: true, latestStep: "Inspect output", currentTask: "Run checks" });
  const { ports, interest, openThread, snap } = setup([leaf, sub, root]);
  const view = render(<Sidebar ports={ports} />);
  expect(screen.getByText("0/1 thread")).toBeTruthy();
  const first = screen.getByText("Root").closest("button")!;
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  fireEvent.click(screen.getByLabelText("Threads in Sub"));
  expect(interest).toHaveBeenLastCalledWith([root.ref, sub.ref, leaf.ref]);
  expect(screen.getByText("Inspect output").getAttribute("aria-description")).toContain("Run checks");
  fireEvent.keyDown(first, { key: "End" });
  expect(document.activeElement).toBe(screen.getByText("Leaf").closest("button"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(screen.getByLabelText("Threads in Sub"));
  fireEvent.keyDown(document.activeElement!, { key: "Home" });
  expect(document.activeElement).toBe(first);
  expect(screen.queryByText("Run checks")).toBeNull();
  fireEvent.click(screen.getByText("Leaf"));
  expect(ports.navigate).toHaveBeenCalledWith(expect.objectContaining({ thread: leaf.ref, workspaceKey: "code:box:w" }));
  const next = { ...snap, rows: [{ ...root, status: "running" }, { ...leaf, status: "done" }, sub] };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => next } }} />);
  // The sub-master is over with its thread: it folds under the root's Finished row.
  expect(screen.getAllByText("1 thread")).toHaveLength(1);
  expect(screen.queryByText("Sub")).toBeNull();
  expect(screen.getByLabelText("Finished threads in Root").textContent).toBe("Finished1");
  fireEvent.click(screen.getByLabelText("Threads in Root"));
  expect(interest).toHaveBeenLastCalledWith([root.ref]);
});
it("keeps running rows stable, queued pointers waiting and avoids duplicate status lines", () => {
  const a = row("A", { busySince: 10 }),
    b = row("B", { busySince: 20 });
  const master = row("Batch", {
    isMaster: true,
    status: "idle",
    pendingChildren: [{ ref: { host: "mac", sessionId: "q" }, title: "Remote", status: "queued" }],
  });
  const { ports, snap } = setup([b, a, master, row("Decision", { status: "waiting", latestStep: "Needs you" })]);
  const list = () => scope(workspace, undefined, snap, undefined, {}, 500)!.groups.get(PLACE)!;
  const order = () => list().filter((i) => section(i) === "Running").map((i) => i.row.title);
  expect(order()).toEqual(["A", "B"]);
  b.updatedAt = 400;
  expect(order()).toEqual(["A", "B"]);
  // The master waits on its queued thread, and leads the place all the same.
  expect([list()[0].row.title, section(list()[0])]).toEqual(["Batch", "Waiting"]);
  render(<Sidebar ports={ports} />);
  expect(screen.getAllByText("Needs you")).toHaveLength(1);
  fireEvent.click(screen.getByLabelText("Threads in Batch"));
  expect(screen.getByText("Queued")).toBeTruthy();
});
it("uses ordinals for multiple saved results and opens the original sequence", () => {
  const chat = row("Notes", { currentTask: "Write summary" });
  const { ports, openThread } = setup(
    [chat],
    [7, 27].map((seq) => ({ ref: { ...chat.ref, seq }, available: true })),
  );
  render(<Sidebar ports={ports} />);
  expect(screen.getByText("Write summary")).toBeTruthy();
  const last = screen.getByText("Saved result 2").closest("button")!;
  fireEvent.keyDown(screen.getByText("Saved result 1").closest("button")!, { key: "End" });
  expect(document.activeElement).toBe(last);
  fireEvent.click(last);
  expect(ports.navigate).toHaveBeenCalledWith(expect.objectContaining({ thread: chat.ref, anchor: 27 }));
});

it("limits mounted rows and subscriptions per section and focuses the first additional thread", () => {
  const rows = Array.from({ length: 45 }, (_, i) => row(`Run ${10 + i}`));
  const { ports, interest } = setup(rows);
  render(<Sidebar ports={ports} />);
  expect(heads()).toEqual([]);
  expect(screen.queryByText("Run 50")).toBeNull();
  expect(interest).toHaveBeenLastCalledWith(rows.slice(0, 40).map((item) => item.ref));
  const more = screen.getByRole("button", { name: "Show more threads" });
  more.focus();
  expect(document.activeElement).toBe(more);
  // Native keyboard activation produces a click without a pointer count.
  fireEvent.click(more, { detail: 0 });
  expect(document.activeElement).toBe(screen.getByText("Run 50").closest("button"));
  expect(interest).toHaveBeenLastCalledWith(rows.map((item) => item.ref));
  expect(screen.queryByText("Show more threads")).toBeNull();
});

it("finds a hidden title and updates counts and interest when it changes", () => {
  const rows = Array.from({ length: 50 }, (_, i) => row(`Run ${10 + i}`));
  const { ports, interest } = setup(rows);
  const view = render(<Sidebar ports={ports} />);
  const filter = screen.getByRole("searchbox");
  fireEvent.change(filter, { target: { value: "RUN 59" } });
  expect(titles()).toEqual(["Run 59"]);
  expect(interest).toHaveBeenLastCalledWith([rows[49].ref]);
  view.rerender(<Sidebar ports={{ ...ports, activity: setup(rows.slice(0, 49)).ports.activity }} />);
  expect(screen.getByText("No matching threads")).toBeTruthy();
  expect(interest).toHaveBeenLastCalledWith([]);
  fireEvent.change(filter, { target: { value: "" } });
  expect(titles()).toHaveLength(40);
  expect(screen.queryByText("Run 50")).toBeNull();
});

it("keeps the selected running thread beyond the first page without mounting intervening rows", () => {
  const rows = Array.from({ length: 90 }, (_, i) => row(`Run ${10 + i}`));
  const { ports, interest } = setup(rows);
  const target = rows[45];
  const current: Route = { version: 2, kind: "thread", thread: target.ref, workspaceKey: "code:box:w", target: workspace };
  render(<Sidebar ports={{ ...ports, getRoute: () => current }} />);
  expect(screen.queryByText("Run 54")).toBeNull();
  expect(screen.getByText("Run 55").closest("button")?.getAttribute("aria-current")).toBe("true");
  expect(interest).toHaveBeenLastCalledWith([...rows.slice(0, 40), target].map((item) => item.ref));
  fireEvent.click(screen.getByRole("button", { name: "Show more threads" }));
  expect(screen.getAllByText("Run 55")).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByText("Run 50").closest("button"));
  expect(interest).toHaveBeenLastCalledWith(rows.slice(0, 80).map((item) => item.ref));
});

it("marks failures and requests with the cause, omits a lone computer and dates a finished row", () => {
  const { ports } = setup([
    row("Fault", { status: "error", readAt: 0, latestStep: "Usage cap" }),
    row("Review", { status: "idle", needsYou: true, latestStep: "Approve Bash" }),
    row("Read this", { status: "idle", readAt: 0, updatedAt: Date.now() }),
  ]);
  render(<Sidebar ports={ports} />);
  expect(screen.getByText("Usage cap").closest('[data-state="failed"]')?.textContent).toContain("Failed");
  // Under the group's heading a need is its mark and its words.
  const need = screen.getByText("Approve Bash").closest(".local-need")!;
  expect(need.querySelector('[data-state="waiting"]')).toBeTruthy();
  expect(need.textContent).toBe("Approve Bash");
  expect(need.closest("section")?.querySelector("h2")?.textContent).toBe("Needs you1");
  expect(screen.queryByText("Box")).toBeNull();
  expect(screen.getByText("Read this").closest("button")?.textContent).toMatch(/\d+:\d{2}/);
});

it("says what a held send needs beside the amber mark, and keeps the last task on the second line", () => {
  const { ports } = setup([row("Draft", { status: "idle", needsYou: true, actionPending: true, heldNeed: "2 mails to send", latestStep: "Wrote both replies" })]);
  render(<Sidebar ports={ports} />);
  const need = screen.getByText("2 mails to send").closest(".local-need")!;
  expect(need.querySelector('[data-state="waiting"]')).toBeTruthy();
  expect(need.textContent).toBe("2 mails to send");
  expect(screen.getAllByText("2 mails to send")).toHaveLength(1);
  expect(screen.getByText("Wrote both replies")).toBeTruthy();
});

it("says what a thread's agent waits on him for, before any held send, while the thread works", () => {
  const { ports } = setup([row("Build", { status: "running", needsYou: true, actionPending: true, askNeed: "An agent has a question", heldNeed: "1 mail to send", latestStep: "Reading the brief" })]);
  render(<Sidebar ports={ports} />);
  expect(screen.getByText("An agent has a question").closest(".local-need")?.textContent).toBe("An agent has a question");
  expect(screen.queryByText("1 mail to send")).toBeNull();
});

it("uses the rail rename handler on a double click while the thread’s computer is linked", async () => {
  const { registry } = await import("../../../lib/connection");
  const holds = vi.spyOn(registry, "holds").mockReturnValue(true);
  const rename = vi.fn();
  const { ports } = setup([row("First")]);
  ports.rail = { onRenameSession: rename } as never;
  try {
    const view = render(<Sidebar ports={ports} />);
    fireEvent.doubleClick(screen.getByText("First"));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "A new title" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(rename).toHaveBeenCalledWith("First", "A new title");
    holds.mockReturnValue(false);
    view.rerender(<Sidebar ports={{ ...ports }} />);
    fireEvent.doubleClick(screen.getByText("First"));
    expect(screen.queryByRole("textbox")).toBeNull();
  } finally {
    holds.mockRestore();
  }
});

it("remembers revealed rows by workspace and window, including a workspace with only history", async () => {
  const slot = vi.spyOn(native, "windowSlot").mockReturnValue("first");
  const { ports, interest } = setup([
    row("Report", { status: "idle", readAt: 200 }),
    row("Earlier", { status: "done", readAt: 200, workspace: remote, ref: { host: "mac", sessionId: "old" } }),
  ]);
  ports.workspaceLinks = { identity, links: [], state: () => "ready" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() } as never;
  const view = render(<Sidebar ports={ports} />);
  expect(interest).toHaveBeenLastCalledWith([]);
  fireEvent.click(screen.getByRole("button", { name: "Show 1 finished" }));
  expect(screen.getByText("Report")).toBeTruthy();
  const other = { ...ports, getRoute: () => ({ ...route, workspaceKey: "code:mac:w" as const }) };
  view.rerender(<Sidebar ports={other} />);
  expect(screen.queryByText("Earlier")).toBeNull();
  slot.mockReturnValue("second");
  view.rerender(<Sidebar ports={ports} />);
  expect(screen.queryByText("Report")).toBeNull();
  view.rerender(<Sidebar ports={other} />);
  slot.mockReturnValue("first");
  view.rerender(<Sidebar ports={ports} />);
  // Shown, the switch is the one row of the head's menu that speaks of finished threads.
  expect(screen.queryByText(/finished$/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Thread actions" }));
  const hide = await screen.findByRole("menuitemcheckbox", { name: /Show finished threads/ });
  expect(hide.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(hide);
  expect(screen.queryByText("Report")).toBeNull();
  view.unmount();
  render(<Sidebar ports={ports} />);
  expect(screen.queryByText("Report")).toBeNull();
});

it("searches read rows and batch children, then restores the active list and keeps the open result", () => {
  const master = row("Lead", { isMaster: true, status: "idle", readAt: 200 });
  const child = row("Build A", { status: "done", master: master.ref, housed: true, readAt: 0 });
  const report = row("Build B", { status: "done", readAt: 200 });
  const { ports, interest } = setup([master, child, report]);
  const view = render(<Sidebar ports={ports} />);
  expect(interest).toHaveBeenLastCalledWith([master.ref]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Build" } });
  expect(screen.getAllByText(/^Build [AB]$/)).toHaveLength(2);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  expect(screen.queryByText("Build B")).toBeNull();
  for (const thread of [report.ref, child.ref]) {
    view.rerender(<Sidebar ports={{ ...ports, getRoute: () => ({ ...route, kind: "thread", thread }) }} />);
    expect(screen.getByText(thread.sessionId).closest("button")?.getAttribute("aria-current")).toBe("true");
  }
});

it("drops a newly read result without rendering its neighbor and uses the latest navigation", () => {
  const first = row("First");
  const second = row("Second");
  const { ports } = setup([first, second]);
  const view = render(<Sidebar ports={ports} />);
  const before = devRenders.activityLine;
  const next = setup([{ ...first }, { ...second, status: "done", readAt: 200, atWork: 0 }]);
  view.rerender(<Sidebar ports={next.ports} />);
  expect(screen.queryByText("Second")).toBeNull();
  expect(devRenders.activityLine).toBe(before);
  fireEvent.click(screen.getByText("First"));
  expect(next.navigate).toHaveBeenCalledWith(expect.objectContaining({ thread: first.ref }));
});

it("moves a running row's time each second without rendering the row, and leaves a still row alone", () => {
  vi.useFakeTimers();
  try {
    const start = Date.UTC(2026, 0, 1, 12);
    vi.setSystemTime(start);
    const { ports } = setup([
      row("Build", { activeSince: start - 59_000, activeElapsed: null }),
      row("Held", { status: "paused", activeSince: null, activeElapsed: 30_000 }),
    ]);
    const view = render(<Sidebar ports={ports} />);
    const times = () => [...view.container.querySelectorAll("[data-thread-row]")].map(el => /\d+m \d+s|\d+[ms]/.exec(el.textContent ?? "")?.[0]);
    expect(times()).toEqual(["59s", "30s"]);
    const rows = devRenders.activityLine;
    const leaves = devRenders.activityElapsed;
    const seen: unknown[] = [];
    for (let i = 0; i < 10; i++) {
      act(() => void vi.advanceTimersByTime(1000));
      seen.push(times()[0]);
    }
    expect(seen).toEqual(["1m", "1m 1s", "1m 2s", "1m 3s", "1m 4s", "1m 5s", "1m 6s", "1m 7s", "1m 8s", "1m 9s"]);
    expect(times()[1]).toBe("30s");
    expect(devRenders.activityLine).toBe(rows);
    // Ten ticks, one leaf: the paused row's time read no clock.
    expect(devRenders.activityElapsed - leaves).toBe(10);
    expect(clockForTest.listeners()).toBe(1);
    view.unmount();
    expect(clockForTest.listeners()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("draws a read thread at rest as one quiet line and keeps the card of every other", () => {
  const { ports } = setup([
    row("Build", { latestStep: "Run checks", done: 3, total: 5 }),
    row("Ask", { status: "idle", needsYou: true, latestStep: "Approve Bash" }),
    row("News", { status: "done", readAt: 0, updatedAt: 300, latestStep: "Renamed the trails" }),
    row("Later", { status: "queued", latestStep: "After Build" }),
    row("Rested", { status: "done", readAt: 300, updatedAt: 300, latestStep: "All checks pass", activeElapsed: 60_000 }),
  ]);
  saveFinished("sidebar", "code:box:w", true);
  render(<Sidebar ports={ports} />);
  const card = (title: string) => screen.getByText(title).closest(".local-entry")!;
  for (const title of ["Build", "Ask", "News", "Later"]) expect(card(title).hasAttribute("data-dormant"), title).toBe(false);
  // Clear has the model's place on the row that needs him.
  for (const title of ["Build", "News", "Later"]) expect(card(title).textContent, title).toMatch(/Astra/);
  expect(card("Ask").textContent).not.toMatch(/Astra/);
  expect(card("Build").textContent).toContain("Run checks");
  // Its checklist is words on its progress line. With no estimate there is no bar to read another number.
  expect(screen.getByText("3/5 tasks").closest(".local-meter")?.querySelector(".local-progress")).toBeNull();
  // What needs him stands in the group at the top, with what it needs.
  expect(card("Ask").closest("section")?.hasAttribute("data-needs")).toBe(true);
  expect(card("Ask").textContent).toContain("Approve Bash");
  expect(card("Later").textContent).toContain("Queued");
  expect(card("News").textContent).toContain("Renamed the trails");
  expect(screen.getByText("News").className).toContain("font-semibold");
  // Its name and when it rested: no model, no last step, no clock.
  expect(card("Rested").hasAttribute("data-dormant")).toBe(true);
  expect(card("Rested").textContent).toBe("Rested" + dayTime(300));
  expect(screen.getByText("Rested").className).toContain("font-normal");
});

it("sizes the chevron of a master's line and never its spinner's arc, which fills the box it turns in", () => {
  const sheet = columnSheet();
  const lead = row("Lead", { isMaster: true });
  const { ports } = setup([lead, row("Child", { master: lead.ref, housed: true })]);
  render(<Sidebar ports={ports} />);
  const line = screen.getByRole("button", { name: "Threads in Lead" });
  expect(getComputedStyle(line.querySelector(".local-pair > svg")!).width).toBe("14px");
  const spinners = [...document.querySelectorAll("[data-slot=spinner]")];
  expect(line.contains(spinners[0])).toBe(true);
  for (const box of spinners) {
    // Square, the arc in its middle and as large as it, and no size, margin or room of the column's on either.
    expect(box.className).toMatch(/\bsize-3\b.*\bplace-items-center\b|\bplace-items-center\b.*\bsize-3\b/);
    const arc = box.firstElementChild!;
    expect(arc.getAttribute("class")).toBe("size-full");
    for (const part of [box, arc]) {
      const style = getComputedStyle(part);
      for (const each of ["width", "height", "margin-top", "margin-left", "padding-top", "padding-left"]) expect(style.getPropertyValue(each), each).not.toMatch(/[1-9]/);
    }
  }
  sheet.remove();
});

it("draws a resting row's glyph in its title's ink, and keeps the glyph of every row that runs, wants him or is open", () => {
  const sheet = columnSheet();
  const rested = { status: "done", readAt: 300, updatedAt: 200 } as const;
  const { ports } = setup([
    row("Runs"),
    row("Asks", { status: "idle", needsYou: true }),
    row("Broke", { status: "error", readAt: 300 }),
    row("News", { status: "done", readAt: 0 }),
    row("Rested", rested),
    row("Lead", { ...rested, isMaster: true }),
    row("Open", rested),
  ]);
  saveFinished("sidebar", "code:box:w", true);
  render(<Sidebar ports={{ ...ports, getRoute: () => ({ ...route, kind: "thread", thread: { host: "box", sessionId: "Open" } }) }} />);
  const inks = (name: string) => {
    const title = screen.getByText(name);
    const glyph = title.closest(".local-heading")!.querySelector(":scope > svg:first-child")!;
    return [getComputedStyle(glyph).color, getComputedStyle(title).color];
  };
  const quiet = "var(--muted-foreground)";
  for (const name of ["Rested", "Lead"]) expect(inks(name), name).toEqual([quiet, quiet]);
  for (const name of ["Runs", "Asks", "Broke", "News", "Open"]) expect(inks(name)[0], name).not.toBe(quiet);
  sheet.remove();
});

it("keeps a resting master's count, the open row's mark and a LifeOS project's name on one quiet line", () => {
  const lead = row("Lead", { isMaster: true, status: "idle", readAt: 300 });
  const far = row("Elsewhere", { status: "done", readAt: 300, projectName: "Pine", lifeosProject: true });
  const { ports } = setup([lead, row("Child", { status: "done", master: lead.ref, housed: true }), far]);
  const view = render(<Sidebar ports={{ ...ports, getRoute: () => ({ ...route, kind: "thread", thread: far.ref }) }} />);
  const master = screen.getByText("Lead").closest(".local-entry")!;
  expect(master.hasAttribute("data-dormant")).toBe(true);
  // No fold and no second line: the count stands before the time, which is the day alone beside it.
  expect(master.querySelector(".local-batch")).toBeNull();
  expect(master.querySelector(".local-heading")?.textContent).toBe("Lead" + "1 thread" + dayShort(200));
  expect(master.querySelector(".local-details")?.textContent).toBe("");
  const open = screen.getByText("Elsewhere").closest(".local-entry")!;
  expect(open.matches("[data-dormant][data-current]")).toBe(true);
  expect(screen.getByText("Pine").className).not.toContain("text-foreground");
  expect(screen.getByText("Pine").closest(".local-heading")?.textContent).toBe("Elsewhere" + "Pine" + dayTime(200));
  // The same thread at work is a card again, its project in full ink.
  const busy = setup([{ ...far, status: "running" }]);
  view.rerender(<Sidebar ports={busy.ports} />);
  expect(screen.getByText("Elsewhere").closest(".local-entry")!.hasAttribute("data-dormant")).toBe(false);
  expect(screen.getByText("Pine").className).toContain("text-foreground");
});

it("shows an unread result when the master is missing without adding a tab badge", () => {
  const child = row("Report", { status: "done", readAt: 0, housed: true, master: { host: "mac", sessionId: "missing" } });
  const { ports, snap } = setup([child]);
  const view = render(<Sidebar ports={ports} />);
  expect(screen.getByText("Report")).toBeTruthy();
  expect(unreadByTab(identity, activityRoots(undefined, snap, undefined, {}, 0).values()).size).toBe(0);
  view.rerender(<Sidebar ports={setup([{ ...child, readAt: 200 }]).ports} />);
  expect(screen.queryByText("Report")).toBeNull();
  // Nothing but finished threads: the list's one row is the way to them.
  expect(screen.getByText("Show 1 finished")).toBeTruthy();
});

function linked() {
  const job = { ...copies[0], kind: "work" as const, sector: "lab", id: "job", name: "Lab", git: false };
  const repos = ["api", "web", "docs"].map((id, index) => ({ ...copies[0], id, name: id.toUpperCase(), path: "/" + id, createdAt: index }));
  // Linked in the order web, api, docs: the order of the sections.
  const links = ["web", "api", "docs"].map((id, index) => ({
    id, workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab",
    codeHost: "box", codeWorkspaceId: id, codeLinkId: null, codeName: id.toUpperCase(), madeAt: index + 1,
  }));
  const model = workspaceIdentity({ ...base, workspaces: [job, ...repos], links });
  const at = (workspaceId: string) => ({ workspace: { host: "box", workspaceId } });
  const jobRoute: Route = { version: 2, kind: "workspace", workspaceKey: "job:lab" };
  const show = (rows: ActivityRow[], selected?: string) => {
    const made = setup(rows);
    const getRoute = (): Route => selected
      ? { version: 2, kind: "thread", workspaceKey: "job:lab", thread: { host: "box", sessionId: selected } } : jobRoute;
    return { ...made, view: render(<Sidebar ports={{ ...made.ports, identity: model, getRoute }} />) };
  };
  return { model, at, show };
}
/** Each place's heading: its name and its count. */
const heads = () => [...document.querySelectorAll("button.local-section")].map(el =>
  (el.querySelector(".font-semibold")?.textContent ?? "") + (el.querySelector(".font-semibold + span")?.textContent ?? ""));
/** Step a place's heading until it is folded as asked. */
const heading = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button.local-section")].find(el => el.querySelector(".font-semibold")?.textContent === name)!;
function fold(name: RegExp | string, to: "open" | "running" | "closed") {
  const head = () => typeof name === "string" ? heading(name) : screen.getByRole("button", { name });
  for (let press = 0; press < 3 && head().closest("section")?.dataset.fold !== to; press++) fireEvent.click(head());
  expect(head().closest("section")?.dataset.fold).toBe(to);
}
const needs = () => document.querySelector<HTMLElement>("section[data-needs]");
const titles = (scopeEl: ParentNode = document) => [...scopeEl.querySelectorAll(".local-title")].map(el => el.textContent);

it("divides a tab of several projects by project under what needs him, the job first and repos in link order", () => {
  const { model, at, show } = linked();
  const rows = [
    row("Docs idle", { ...at("docs"), status: "queued", updatedAt: 900 }),
    row("Api build", at("api")),
    row("Web ask", { ...at("web"), needsYou: true, status: "idle" }),
    row("Web build", at("web")),
    row("Mail", { ...at("job"), scope: "work" }),
  ];
  const { snap } = show(rows);
  expect(heads()).toEqual(["Lab1", "WEB1", "API1", "DOCS1"]);
  // The thread that needs him leaves its project for the group at the top, which names the project it is of.
  expect(document.querySelector("section")).toBe(needs());
  expect(needs()!.querySelector("h2")?.textContent).toBe("Needs you1");
  expect(titles(needs()!)).toEqual(["Web ask"]);
  expect(needs()!.querySelector(".local-thread [data-project-mark]")?.parentElement?.textContent).toBe("WEB");
  expect(titles(document.querySelectorAll("section")[2])).toEqual(["Web build"]);
  // No row under a heading repeats the project that heading names.
  for (const name of ["Lab", "API", "DOCS"]) expect(screen.getAllByText(name)).toHaveLength(1);
  expect(screen.getAllByText("WEB")).toHaveLength(2);
  const view = scope("job:lab", model, snap, undefined, {}, 0, true);
  expect([...view.projects!.values()]).toEqual(["Lab", "WEB", "API", "DOCS"]);
  // An update moves a row inside its project and never moves a project.
  const later = { ...snap, rows: rows.map(r => r.title === "Docs idle" ? { ...r, status: "running" as const, updatedAt: 5000 } : r) };
  expect([...scope("job:lab", model, later, undefined, {}, 0, true).groups.keys()]).toEqual([...view.groups.keys()]);
});

it("gives a project with nothing to show no room and a single project no heading", async () => {
  const { model, at } = linked();
  const made = setup([row("Api build", at("api")), row("Docs done", { ...at("docs"), status: "done", readAt: 200 })]);
  const workspaceLinks = { identity: model, links: [], state: () => "ready" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  expect(heads()).toEqual(["API1"]);
  fireEvent.click(screen.getByRole("button", { name: "Thread actions" }));
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /Show finished threads/ }));
  expect(heads()).toEqual(["API1", "DOCS1"]);
  cleanup();
  const { ports } = setup([row("Alone")]);
  render(<Sidebar ports={ports} />);
  expect(heads()).toEqual([]);
  expect(document.querySelector("section [aria-expanded]")).toBeNull();
});

it("keeps a master's threads under it and names the other project they run in", () => {
  const { at, show } = linked();
  const master = row("Batch", { ...at("api"), isMaster: true });
  show([
    master,
    row("Far child", { ...at("web"), master: master.ref, housed: true }),
    row("Near child", { ...at("api"), master: master.ref, housed: true }),
  ]);
  expect(heads()).toEqual(["API1"]);
  fireEvent.click(screen.getByRole("button", { name: "Threads in Batch" }));
  expect(titles()).toEqual(["Batch", "Far child", "Near child"]);
  expect(screen.getAllByText("WEB")).toHaveLength(1);
  expect(screen.getAllByText("API")).toHaveLength(1);
  // The row in another project carries that project's mark beside its name; the one at home carries none.
  const rowMarks = [...document.querySelectorAll<HTMLElement>(".local-thread [data-project-mark]")];
  expect(rowMarks.map(mark => mark.dataset.projectMark)).toEqual(["code:box:web"]);
  expect(rowMarks[0].parentElement?.textContent).toContain("WEB");
  // A search lists the matching child flat, still under its master's project.
  fireEvent.change(screen.getByLabelText("Filter activity by title"), { target: { value: "far" } });
  expect(heads()).toEqual(["API1 of 3"]);
  expect(titles()).toEqual(["Far child"]);
});

it("lists a batch thread that needs him once, in the group at the top, naming its master and its place", () => {
  const { at, show } = linked();
  const master = row("Batch", { ...at("api"), isMaster: true, status: "idle" });
  show([
    master,
    row("Asker", { ...at("web"), master: master.ref, housed: true, needsYou: true, status: "idle", latestStep: "Approve the plan" }),
    row("Web build", at("web")),
  ]);
  expect(titles()).toEqual(["Asker", "Web build", "Batch"]);
  expect(titles(needs()!)).toEqual(["Asker"]);
  const asker = screen.getByText("Asker").closest(".local-thread")!;
  // By itself, with its master named and the repo it runs in.
  expect(asker.querySelector("[aria-label='Master']")?.parentElement?.textContent).toBe("Batch");
  expect(asker.querySelector("[data-project-mark]")?.parentElement?.textContent).toBe("WEB");
  // The need is said once: the group's heading. Its master's row and its project's heading say nothing of it.
  expect(screen.getAllByText("Needs you")).toHaveLength(1);
  const batch = [...document.querySelectorAll(".local-title")].find(el => el.textContent === "Batch")!.closest(".local-entry")!;
  expect(batch.querySelector('[data-state="waiting"]')).toBeNull();
  // Unfolded, the master lists it no second time.
  fireEvent.click(screen.getByRole("button", { name: "Threads in Batch" }));
  expect(titles()).toEqual(["Asker", "Web build", "Batch"]);
  // No fold hides it.
  fold(/^API/, "closed");
  fold(/^WEB/, "closed");
  expect(titles()).toEqual(["Asker"]);
  expect(document.querySelector(".local-section [data-state='waiting']")).toBeNull();
});

it("marks a failed thread once in a tab listed by project", () => {
  const { at, show } = linked();
  // A failed thread needs him itself: its own mark says so, and no second one joins it.
  show([row("Broke", { ...at("web"), needsYou: true, status: "error", readAt: 0 }), row("Api one", at("api"))]);
  expect(screen.getByText("Failed").closest(".local-thread")?.textContent).toContain("Broke");
  // The one Needs you is the heading of the group it stands in.
  expect(screen.getAllByText("Needs you")).toHaveLength(1);
  expect(screen.getByText("Broke").closest("section")).toBe(needs());
});

it("folds and pages one project at a time and steps through rows across projects", () => {
  const { at, show } = linked();
  const many = Array.from({ length: 42 }, (_, index) => row("Web " + String(index).padStart(2, "0"), { ...at("web"), busySince: index }));
  show([...many, row("Api one", at("api")), row("Api two", { ...at("api"), busySince: 1 }), row("Docs one", at("docs"))]);
  const [web, api] = [...document.querySelectorAll("section")];
  expect(titles(web)).toHaveLength(40);
  fireEvent.click(screen.getByRole("button", { name: "Show more threads in WEB" }));
  expect(titles(web)).toHaveLength(42);
  expect(titles(api)).toEqual(["Api one", "Api two"]);
  const first = api.querySelector<HTMLElement>(".local-thread")!;
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toContain("Api two");
  // An arrow past a project's edge steps into the next one, over a folded project.
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toContain("Docs one");
  fireEvent.keyDown(first, { key: "ArrowUp" });
  expect(document.activeElement?.textContent).toContain("Web 41");
  const docs = document.querySelectorAll("section")[2].querySelector<HTMLElement>(".local-thread")!;
  fold(/^API/, "closed");
  docs.focus();
  fireEvent.keyDown(docs, { key: "ArrowUp" });
  expect(document.activeElement?.textContent).toContain("Web 41");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(docs);
  fold(/^API/, "open");
  fold(/^WEB/, "closed");
  expect(titles()).toEqual(["Api one", "Api two", "Docs one"]);
  expect(screen.getByRole("button", { name: /^WEB/ }).getAttribute("aria-expanded")).toBe("false");
});

it("files a thread whose workspace is not one of the tab's projects under the job", () => {
  const { model, show } = linked();
  const stray = row("By sector", { workspace: { host: "away", workspaceId: "late" }, scope: "work", sector: "lab" });
  const { snap } = show([stray, row("Unread", { workspace: { host: "box", workspaceId: "docs" }, status: "done", readAt: 0 })]);
  expect(heads()).toEqual(["Lab1", "DOCS1"]);
  expect(scope("job:lab", model, snap, undefined, {}, 0, true).groups.get("job:lab")?.[0].unread).toBe(false);
  expect(document.querySelector("section:last-child .local-title")?.className).toContain("font-semibold");
});

it("marks each project heading with its own mark and opens that project's menu from it", async () => {
  const { model, at, show } = linked();
  const made = setup([row("Api build", at("api")), row("Mail", { ...at("job"), scope: "work" })]);
  const workspaceLinks = { identity: model, links: [], state: () => "ready" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  void show;
  // The layout this computer may write: each heading offers Customize.
  const layout = vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...workspaceLayout.getSnapshot(), follow: false, confirmed: true });
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  const marks = [...document.querySelectorAll<HTMLElement>(".local-section [data-project-mark]")];
  expect(marks.map(mark => mark.dataset.projectMark)).toEqual(["job:lab", "code:box:api"]);
  // No heading's mark carries a colour: no fill behind it and no style on it or inside it.
  for (const mark of marks) for (const node of [mark, ...mark.querySelectorAll<HTMLElement>("*")]) expect(node.getAttribute("style")).toBeNull();
  expect(document.querySelectorAll(".local-thread [data-project-mark]")).toHaveLength(0);
  const heading = marks[1].closest<HTMLElement>(".local-section")!;
  fireEvent.contextMenu(heading);
  expect(await screen.findByRole("menu", { name: "API project options" })).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(marks[0].closest(".local-section")!, { key: "F10", shiftKey: true });
  expect(await screen.findByRole("menu", { name: "Lab project options" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Customize…" })).toBeTruthy();
  layout.mockRestore();
});

it("starts a thread from a repo's heading, by its + and its menu alike, in a tab read by repo", async () => {
  const { model, at } = linked();
  const start = vi.fn(() => "draft");
  vi.spyOn(workStartPort, "get").mockReturnValue(start);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { transport: "open" }]]) as never);
  vi.spyOn(registry, "link").mockReturnValue({ connected: true, request: () => new Promise(() => {}), onPush: () => () => {} } as never);
  // The job's list is read and holds no project: the column stays by repo.
  putProjects("job:lab", { sector: "lab", host: "box", revision: "r", looseThreads: 0, projects: [], repos: [] });
  const leaders = [...model.groups.values()].flatMap(group => group.copies);
  const catalog = { ...workspaceStore.getSnapshot(), workspaces: leaders };
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => catalog);
  const made = setup([row("Api build", at("api")), row("Mail", { ...at("job"), scope: "work" })]);
  const workspaceLinks = { identity: model, links: [], state: () => "readonly" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  const paths = Object.fromEntries(leaders.map(each => [each.id, each.path]));
  fireEvent.click(screen.getByRole("button", { name: "New thread in API" }));
  expect(start).toHaveBeenLastCalledWith(null, paths.api);
  expect(heading("API").closest("section")?.dataset.fold).toBe("open");
  fireEvent.click(screen.getByRole("button", { name: "New thread in Lab" }));
  expect(start).toHaveBeenLastCalledWith(null, paths.job);
  fireEvent.contextMenu(heading("API"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "New thread" }));
  expect(start).toHaveBeenCalledTimes(3);
  expect(start).toHaveBeenLastCalledWith(null, paths.api);
});

it("offers the fold and the order, and nothing else, from the heading of a project this computer may not change", async () => {
  const { model, at } = linked();
  const made = setup([row("Api build", at("api")), row("Docs build", at("docs"))]);
  const workspaceLinks = { identity: model, links: [], state: () => "readonly" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  const holds = vi.spyOn(registry, "holds").mockReturnValue(true);
  const may = vi.spyOn(linkAccess, "linkMay").mockReturnValue(false);
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  fireEvent.contextMenu(screen.getByRole("button", { name: /^API/ }));
  expect(await screen.findByRole("menu", { name: "API project options" })).toBeTruthy();
  expect(screen.getAllByRole("menuitemcheckbox").map(item => [item.textContent, item.getAttribute("aria-checked")]))
    .toEqual([["Open", "true"], ["Show running only", "false"], ["Close", "false"]]);
  expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["Move up", "Move down"]);
  holds.mockRestore();
  may.mockRestore();
});

it("lists a tab of one place under no heading: what needs him, what is at work with its masters first, then what rests", () => {
  const live = row("Live master", { isMaster: true, createdAt: 10 });
  const newer = row("Newer master", { isMaster: true, status: "idle", needsYou: true, createdAt: 20 });
  const rested = row("Rested master", { isMaster: true, status: "idle", readAt: 300, createdAt: 30 });
  const { ports } = setup([
    row("Build", { busySince: 5 }),
    rested,
    row("Ask", { status: "idle", needsYou: true }),
    live,
    row("News", { status: "done", readAt: 0 }),
    newer,
  ]);
  render(<Sidebar ports={ports} />);
  // No heading names the place, and none says a state but the group of what needs him.
  expect(heads()).toEqual([]);
  for (const word of ["Running", "Unread", "Recent", "Masters", "Threads"]) expect(screen.queryByText(word), word).toBeNull();
  expect(titles()).toEqual(["Ask", "Newer master", "Live master", "Build", "Rested master", "News"]);
  expect(titles(needs()!)).toEqual(["Ask", "Newer master"]);
  // What is at work leads, its master first; the masters at rest stand together, then the other threads.
  expect(titles(document.querySelector(".local-working")!)).toEqual(["Live master", "Build"]);
  const masters = document.querySelector(".local-masters")!;
  expect(titles(masters)).toEqual(["Rested master"]);
  expect(titles(masters.nextElementSibling!)).toEqual(["News"]);
  expect(document.querySelectorAll(".local-masters")).toHaveLength(1);
});

it("lists a batch thread that needs him in the group and not under its master, in a tab of one place", () => {
  const master = row("Batch", { isMaster: true, status: "idle" });
  const { ports } = setup([master, row("Asker", { master: master.ref, housed: true, needsYou: true, status: "idle" })]);
  render(<Sidebar ports={ports} />);
  expect(titles()).toEqual(["Asker", "Batch"]);
  expect(titles(needs()!)).toEqual(["Asker"]);
  // One place: the tab names it, so the row names its master alone.
  expect(needs()!.querySelector("[data-project-mark]")).toBeNull();
  expect(needs()!.querySelector("[aria-label='Master']")?.parentElement?.textContent).toBe("Batch");
  expect(screen.getAllByText("Needs you")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Threads in Batch" }));
  expect(titles()).toEqual(["Asker", "Batch"]);
});

it("steps with the arrow keys from what is at work across the gap to a resting master and on into the next place", () => {
  const { at, show } = linked();
  show([
    row("Api thread", at("api")),
    row("Api master", { ...at("api"), isMaster: true, status: "idle", readAt: 300 }),
    row("Docs thread", at("docs")),
  ]);
  const stop = (title: string) => screen.getByText(title).closest<HTMLElement>(".local-thread")!;
  stop("Api thread").focus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(stop("Api master"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(stop("Docs thread"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(document.activeElement).toBe(stop("Api thread"));
  // One stop in a place, whichever side of the gap it is on.
  expect(document.querySelectorAll("section")[0].querySelectorAll("[tabindex='0']")).toHaveLength(1);
});

it("pages a place's masters at rest with its threads, and never a master at work", () => {
  const live = row("Live master", { isMaster: true, createdAt: 99 });
  const masters = Array.from({ length: 45 }, (_, i) => row("Master " + String(i).padStart(2, "0"), { isMaster: true, status: "idle", readAt: 300, updatedAt: 900 - i }));
  const rows = Array.from({ length: 3 }, (_, i) => row("Rest " + i, { status: "queued" }));
  const { ports, interest } = setup([...rows, ...masters, live]);
  render(<Sidebar ports={ports} />);
  // The master at work, then the first forty at rest: a tab that keeps every master it ever had stays short.
  expect(titles(document.querySelector(".local-working")!)).toEqual(["Live master"]);
  expect(titles(document.querySelector(".local-masters")!)).toHaveLength(40);
  expect(titles()).toHaveLength(41);
  expect(screen.queryByText("Master 40")).toBeNull();
  expect(screen.queryByText("Rest 0")).toBeNull();
  expect(interest).toHaveBeenLastCalledWith([live, ...masters.slice(0, 40)].map((item) => item.ref));
  const more = screen.getByRole("button", { name: "Show more threads" });
  more.focus();
  fireEvent.click(more, { detail: 0 });
  expect(titles()).toHaveLength(49);
  expect(document.activeElement).toBe(screen.getByText("Master 40").closest("button"));
  expect(screen.queryByText("Show more threads")).toBeNull();
});

it("pages the threads at work before the masters at rest", () => {
  const masters = Array.from({ length: 3 }, (_, i) => row("Master " + i, { isMaster: true, status: "idle", readAt: 300, createdAt: i }));
  const rows = Array.from({ length: 45 }, (_, i) => row(`Run ${10 + i}`, { busySince: i }));
  const { ports, interest } = setup([...rows, ...masters]);
  render(<Sidebar ports={ports} />);
  expect(titles()).toHaveLength(40);
  expect(document.querySelector(".local-masters")).toBeNull();
  expect(screen.getByText("Run 49")).toBeTruthy();
  expect(screen.queryByText("Run 50")).toBeNull();
  expect(interest).toHaveBeenLastCalledWith(rows.slice(0, 40).map((item) => item.ref));
  fireEvent.click(screen.getByRole("button", { name: "Show more threads" }));
  expect(titles(document.querySelector(".local-masters")!)).toHaveLength(3);
  expect(titles()).toHaveLength(48);
});

it("offers Clear on a row that needs him, sends that need alone and never opens the thread", async () => {
  const request = vi.fn(async () => ({}));
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
  const ask = row("Ask", { status: "waiting", needsYou: true });
  ask.clear = [{ ref: ask.ref, own: "waiting" }];
  const { ports, openThread } = setup([ask, row("Build")]);
  render(<Sidebar ports={ports} />);
  expect(screen.queryByRole("button", { name: "Clear Needs you for Build" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you for Ask" }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith("session.clearNeed", { items: [{ sessionId: "Ask", own: "waiting" }] }, { retry: false });
  expect(openThread).not.toHaveBeenCalled();
});

it("holds Clear, never hides it, for a need on a computer this window does not link to, and for a mark that stands for nothing he may put away", () => {
  const holds = vi.spyOn(registry, "holds").mockReturnValue(false);
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
  const ask = row("Ask", { status: "waiting", needsYou: true });
  ask.clear = [{ ref: ask.ref, own: "waiting" }];
  // A master's failed step marks the row and is seen on its board. Its batch's own needs are not what that mark says.
  const failed = row("Failed step", { needsYou: true, isMaster: true });
  const child = row("Halted", { master: failed.ref, housed: true, status: "stopped", needsYou: true });
  child.clear = [{ ref: child.ref, own: "stopped" }];
  const { ports } = setup([ask, failed, child]);
  const nothing = () => screen.getByRole("button", { name: "Clear Needs you for Failed step" }).getAttribute("aria-description");
  const view = render(<Sidebar ports={ports} />);
  const clear = () => screen.getByRole<HTMLButtonElement>("button", { name: "Clear Needs you for Ask" });
  expect(clear().getAttribute("aria-disabled")).toBe("true");
  expect(clear().getAttribute("aria-description")).toBeTruthy();
  expect(nothing()).toBe("Nothing here to clear");
  // The control hears the registry itself; a mock moves without a word, so the column is drawn again.
  view.unmount();
  holds.mockReturnValue(true);
  render(<Sidebar ports={ports} />);
  expect(clear().hasAttribute("aria-disabled")).toBe(false);
  expect(nothing()).toBe("Nothing here to clear");
});

it("clears a batch thread's need from its own row in the group, and offers none on its master", async () => {
  const request = vi.fn(async () => ({}));
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
  const { at, show } = linked();
  const master = row("Release", { ...at("api"), isMaster: true });
  const child = row("Child ask", { ...at("api"), master: master.ref, housed: true, status: "waiting", needsYou: true });
  child.clear = [{ ref: child.ref, own: "waiting" }];
  show([master, child]);
  expect(screen.queryByRole("button", { name: "Clear Needs you for Release" })).toBeNull();
  const clear = screen.getByRole("button", { name: "Clear Needs you for Child ask" });
  // The row keeps a slot for it, so nothing moves when it shows.
  expect(clear.closest(".local-entry")?.hasAttribute("data-lifted")).toBe(true);
  fireEvent.click(clear);
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith("session.clearNeed", { items: [{ sessionId: "Child ask", own: "waiting" }] }, { retry: false });
});

it("keeps Clear and the thread controls in a tab of one place: each need on its own row in the group, and the head", async () => {
  const request = vi.fn(async () => ({}));
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
  const failed = row("Failed master", { isMaster: true, status: "failed", needsYou: true, createdAt: 20 });
  failed.clear = [{ ref: failed.ref, own: "failed" }];
  const batch = row("Batch", { isMaster: true, status: "idle", createdAt: 10 });
  const asker = row("Asker", { master: batch.ref, housed: true, status: "waiting", needsYou: true });
  asker.clear = [{ ref: asker.ref, own: "waiting" }];
  const made = setup([row("Build"), batch, asker, failed]);
  const workspaceLinks = { identity, links: [], state: () => "ready" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  render(<Sidebar ports={{ ...made.ports, workspaceLinks } as FramePorts} />);
  expect(heads()).toEqual([]);
  // A master's own need and a batch thread's stand in the group, each with its own cross; no other row has one.
  expect(titles(needs()!)).toEqual(["Asker", "Failed master"]);
  expect([...document.querySelectorAll("button[aria-label^='Clear Needs you']")].map(el => [el.getAttribute("aria-label"), !!el.closest("section[data-needs]")]))
    .toEqual([["Clear Needs you for Asker", true], ["Clear Needs you for Failed master", true]]);
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you for Failed master" }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith("session.clearNeed", { items: [{ sessionId: "Failed master", own: "failed" }] }, { retry: false });
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you for Asker" }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request).toHaveBeenLastCalledWith("session.clearNeed", { items: [{ sessionId: "Asker", own: "waiting" }] }, { retry: false });
  expect(made.openThread).not.toHaveBeenCalled();
  // With no heading above the list, the head still holds the tab's controls.
  fireEvent.click(screen.getByRole("button", { name: "Thread actions" }));
  expect(await screen.findByRole("menu", { name: "Site thread actions" })).toBeTruthy();
});

it("holds the workspace's thread controls in one menu at its head, and none on the chat lists", async () => {
  const { model, at } = linked();
  const made = setup([row("Api build", at("api")), row("Mail", { ...at("job"), scope: "work" })]);
  const workspaceLinks = { identity: model, links: [], state: () => "ready" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  const view = render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  fireEvent.click(screen.getByRole("button", { name: "Thread actions" }));
  expect(await screen.findByRole("menu", { name: "Lab thread actions" })).toBeTruthy();
  expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual([
    "Mark all read", "Pause all…", "Resume all", "Stop all…", "Archive done…", "Archive dormant threads…",
    // Every place of the tab at once.
    "Show running only", "Open all", "Close all",
  ]);
  view.unmount();
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "chats", workspaceKey: "chats" }) } as FramePorts} />);
  expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();
});

// A job with six repos: a tab of seven places, more than a column lists open by default.
function wide() {
  const job = { ...copies[0], kind: "work" as const, sector: "lab", id: "job", name: "Lab", git: false };
  const names = ["r1", "r2", "r3", "r4", "r5", "r6"];
  const repos = names.map((id, index) => ({ ...copies[0], id, name: id.toUpperCase(), path: "/" + id, createdAt: index }));
  const links = names.map((id, index) => ({
    id, workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab",
    codeHost: "box", codeWorkspaceId: id, codeLinkId: null, codeName: id.toUpperCase(), madeAt: index + 1,
  }));
  const model = workspaceIdentity({ ...base, workspaces: [job, ...repos], links });
  const workspaceLinks = { identity: model, links: [], state: () => "ready" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  const at = (workspaceId: string) => ({ workspace: { host: "box", workspaceId } });
  const show = (rows: ActivityRow[], selected?: string) => {
    const made = setup(rows);
    const getRoute = (): Route => selected
      ? { version: 2, kind: "thread", workspaceKey: "job:lab", thread: { host: "box", sessionId: selected } }
      : { version: 2, kind: "workspace", workspaceKey: "job:lab" };
    const ports = { ...made.ports, identity: model, workspaceLinks, getRoute } as FramePorts;
    return { ...made, ports, view: render(<Sidebar ports={ports} />) };
  };
  return { model, at, show };
}
const folds = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>("section[data-fold]")].map(el =>
  [el.querySelector(".font-semibold")?.textContent, el.dataset.fold]));
const rested = (partial: Partial<ActivityRow> = {}): Partial<ActivityRow> => ({ status: "queued", ...partial });

it("adds the headings' working counts up to the tab's own number, whatever each place's fold", async () => {
  const { model, at, show } = wide();
  const master = row("Batch", { ...at("r2"), isMaster: true, status: "idle" });
  const asking = row("Lead", { ...at("r3"), isMaster: true, status: "idle", needsYou: true });
  const rows = [
    row("R1 run", at("r1")),
    master,
    ...["a", "b"].map(id => row("Batch " + id, { ...at("r2"), master: master.ref, housed: true })),
    row("Batch ask", { ...at("r2"), master: master.ref, housed: true, needsYou: true }),
    asking,
    row("Lead run", { ...at("r3"), master: asking.ref, housed: true }),
    row("R4 rest", { ...at("r4"), ...rested() }),
    row("Mail", { ...at("job"), scope: "work" }),
  ];
  const { snap } = show(rows);
  const whole = workingByTab(model, activityRoots(undefined, snap, undefined, {}, 0).values()).get("job:lab");
  expect(whole).toBe(6);
  const shown = () => [...document.querySelectorAll(".local-work")].reduce((sum, el) => sum + Number(el.lastElementChild?.textContent), 0);
  const marks = () => Object.fromEntries([...document.querySelectorAll(".local-work")].map(el =>
    [el.closest("button, h2")?.querySelector(".font-semibold")?.textContent, el.getAttribute("aria-label")]));
  // A thread at work that needs him, and a master that needs him with its thread at work, count under the group.
  expect(marks()).toEqual({ "Needs you": "2 working", Lab: "1 working", R1: "1 working", R2: "2 working" });
  expect(shown()).toBe(whole);
  expect(needs()!.querySelector("h2")?.textContent).toBe("Needs you22");
  for (const all of ["Close all", "Open all", "Show running only"]) {
    fireEvent.click(screen.getByRole("button", { name: "Thread actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: all }));
    expect(shown(), all).toBe(whole);
    // No fold hides what needs him.
    expect(titles(needs()!)).toEqual(["Batch ask", "Lead"]);
  }
});

it("starts a tab of many places on what is at work alone and a tab of few open, and remembers each place's fold", () => {
  const few = linked();
  few.show([row("Api run", few.at("api")), row("Api rest", { ...few.at("api"), ...rested() }), row("Web rest", { ...few.at("web"), ...rested() })]);
  expect(folds()).toEqual({ WEB: "open", API: "open" });
  cleanup();
  const { at, show } = wide();
  const rows = [
    row("R1 run", at("r1")), row("R1 rest", { ...at("r1"), ...rested() }), row("R1 news", { ...at("r1"), status: "done", readAt: 0 }),
    row("R2 rest", { ...at("r2"), ...rested() }),
    row("R3 run", at("r3")),
  ];
  const first = show(rows);
  expect(folds()).toEqual({ R1: "running", R2: "running", R3: "running" });
  // What is at work, then one row for the rest of the place. A place with nothing at work is its heading alone,
  // and says what is unread under it.
  expect(titles()).toEqual(["R1 run", "R3 run"]);
  const r1 = heading("R1");
  expect(r1.getAttribute("aria-expanded")).toBe("true");
  // The unread number with its word, then the working unit: no bare number sits between two others.
  expect(r1.querySelector(".local-marks")?.textContent).toBe("1 unread1");
  expect(heading("R2").getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: /more in R3/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show 2 more in R1" }));
  expect(folds()).toEqual({ R1: "open", R2: "running", R3: "running" });
  expect(titles()).toEqual(["R1 run", "R1 news", "R1 rest", "R3 run"]);
  expect(r1.querySelector(".local-marks")?.textContent).toBe("1");
  // With nothing at work the middle fold shows what the closed one does, so its press opens it.
  fireEvent.click(heading("R2"));
  expect(folds().R2).toBe("open");
  fireEvent.click(heading("R3"));
  expect(folds().R3).toBe("closed");
  expect(titles()).toEqual(["R1 run", "R1 news", "R1 rest", "R2 rest"]);
  // A new window reads the same choices: they are the workspace's, not this list's.
  first.view.unmount();
  show(rows);
  expect(folds()).toEqual({ R1: "open", R2: "open", R3: "closed" });
  expect(workspaceLayout.getSnapshot().side?.("job:lab").folds).toEqual({ "code:box:r1": "open", "code:box:r2": "open", "code:box:r3": "closed" });
});

it("keeps the open thread in sight in a place folded to what is at work, and hides it in a closed one", () => {
  const { at, show } = wide();
  show([row("R1 run", at("r1")), row("R1 rest", { ...at("r1"), ...rested() }), row("R1 other", { ...at("r1"), ...rested() })], "R1 rest");
  expect(titles()).toEqual(["R1 run", "R1 rest"]);
  expect(screen.getByRole("button", { name: "Show 1 more in R1" })).toBeTruthy();
  fold("R1", "closed");
  expect(titles()).toEqual([]);
});

it("names the three folds and moves a place from its heading's menu, and keeps the order across a restart", async () => {
  const { at, show } = wide();
  const rows = ["r1", "r2", "r3"].map(id => row(id.toUpperCase() + " run", at(id)));
  const first = show(rows);
  expect(heads()).toEqual(["R11", "R21", "R31"]);
  const pick = async (place: string, item: string, role = "menuitem") => {
    fireEvent.contextMenu(heading(place));
    fireEvent.click(await screen.findByRole(role, { name: item }));
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  };
  await pick("R3", "Move up");
  expect(heads()).toEqual(["R11", "R31", "R21"]);
  await pick("R1", "Move down");
  expect(heads()).toEqual(["R31", "R11", "R21"]);
  // The first has nowhere up to go.
  fireEvent.keyDown(heading("R3"), { key: "F10", shiftKey: true });
  expect((await screen.findByRole("menuitem", { name: "Move up" })).matches("[aria-disabled='true'], [data-disabled], :disabled")).toBe(true);
  expect(screen.getByRole("menuitem", { name: "Move down" }).matches("[aria-disabled='true'], [data-disabled], :disabled")).toBe(false);
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Close" }));
  expect(folds()).toEqual({ R3: "closed", R1: "running", R2: "running" });
  first.view.unmount();
  // A place he never moved, and one that shows only now, keep the order they were linked in after his.
  show([...rows, row("R5 run", at("r5")), row("R4 run", at("r4"))]);
  expect(heads()).toEqual(["R31", "R11", "R21", "R41", "R51"]);
  expect(folds().R3).toBe("closed");
});

it("lists under a master only its threads at work, the rest under one Finished row that pages", () => {
  const master = row("Proof", { isMaster: true });
  const under = (id: string, partial: Partial<ActivityRow> = {}) => row(id, { master: master.ref, housed: true, ...partial });
  const done = Array.from({ length: 45 }, (_, index) => under("Done " + String(index).padStart(2, "0"), { status: "done", readAt: 300 }));
  const live = ["Live a", "Live b", "Live c"].map(id => under(id));
  const { ports, snap } = setup([master, ...done, ...live]);
  const view = render(<Sidebar ports={ports} />);
  fireEvent.click(screen.getByLabelText("Threads in Proof"));
  const list = document.querySelector("[data-children]")!;
  expect(titles(list)).toEqual(["Live a", "Live b", "Live c"]);
  // One row holds everything over, closed, at the top of the list.
  const finished = screen.getByLabelText("Finished threads in Proof");
  expect(list.firstElementChild).toBe(finished);
  expect(finished.textContent).toBe("Finished45");
  expect(finished.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(finished);
  expect(titles(list)).toHaveLength(43);
  expect(titles(list).slice(0, 2)).toEqual(["Done 00", "Done 01"]);
  const more = screen.getByRole("button", { name: "Show more finished threads in Proof" });
  more.focus();
  fireEvent.click(more, { detail: 0 });
  expect(titles(list)).toHaveLength(48);
  expect(document.activeElement).toBe(screen.getByText("Done 40").closest("button"));
  // A thread settles: it leaves the list for Finished.
  const next = { ...snap, rows: snap.rows.map(r => r.title === "Live b" ? { ...r, status: "done" as const, readAt: 300, atWork: 0 } : r) };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => next } }} />);
  expect(screen.getByLabelText("Finished threads in Proof").textContent).toBe("Finished46");
  expect(titles(list).slice(-2)).toEqual(["Live a", "Live c"]);
  // The arrow keys run through the fold in the order it reads: the master, its count, Finished, then the threads.
  fireEvent.click(screen.getByLabelText("Finished threads in Proof"));
  const lead = screen.getByText("Proof").closest<HTMLElement>("button")!;
  lead.focus();
  const walk = () => { fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }); return document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.querySelector(".local-title")?.textContent; };
  expect([walk(), walk(), walk(), walk()]).toEqual(["Threads in Proof", "Finished threads in Proof", "Live a", "Live c"]);
});

it("unfolds a master whose batch is over but unread to its Finished row alone", () => {
  const master = row("Proof", { isMaster: true, status: "idle", readAt: 0, updatedAt: 500 });
  const { ports } = setup([master, row("Done", { master: master.ref, housed: true, status: "done", readAt: 300 })]);
  render(<Sidebar ports={ports} />);
  fireEvent.click(screen.getByLabelText("Threads in Proof"));
  const list = document.querySelector("[data-children]")!;
  expect(list.children).toHaveLength(1);
  expect(list.textContent).toBe("Finished1");
});

it("draws a master that is over with no fold: its last status and count under its name while recent, one line after", () => {
  const now = Date.now();
  const made = (id: string, updatedAt: number, latestStep: string | null) => {
    const master = row(id, { isMaster: true, status: "idle", updatedAt, readAt: now, latestStep });
    return [master, ...["a", "b"].map(n => row(id + " " + n, { master: master.ref, housed: true, status: "done", readAt: now }))];
  };
  const { ports } = setup([...made("Fresh", now - 3_600_000, "All twelve landed"), ...made("Old", now - 6 * 86_400_000, "Reprint sent"), ...made("Quiet", now - 3_600_000, null)]);
  render(<Sidebar ports={ports} />);
  const card = (title: string) => screen.getByText(title).closest<HTMLElement>(".local-entry")!;
  for (const title of ["Fresh", "Old", "Quiet"]) {
    expect(card(title).hasAttribute("data-dormant"), title).toBe(true);
    expect(card(title).querySelector("[aria-expanded]"), title).toBeNull();
    expect(card(title).querySelector("svg.rotate-90, .local-batch"), title).toBeNull();
  }
  // Recent: the name and the time, then what it ended on with how many threads it ran.
  expect(card("Fresh").querySelector(".local-heading")?.textContent).toBe("Fresh" + dayTime(now - 3_600_000));
  expect(card("Fresh").querySelector(".local-details")?.textContent).toBe("All twelve landed" + "2 threads");
  // Older, or with no status to show: one line, the count before the day.
  expect(card("Old").querySelector(".local-heading")?.textContent).toBe("Old" + "2 threads" + dayShort(now - 6 * 86_400_000));
  expect(card("Old").querySelector(".local-details")?.textContent).toBe("");
  expect(card("Quiet").querySelector(".local-heading")?.textContent).toBe("Quiet" + "2 threads" + dayShort(now - 3_600_000));
  // An unread one is not over for this: it keeps its card and its fold.
  cleanup();
  const news = setup(made("Fresh", now - 3_600_000, "All twelve landed").map((r, index) => index ? r : { ...r, readAt: 0 }));
  render(<Sidebar ports={news.ports} />);
  expect(card("Fresh").hasAttribute("data-dormant")).toBe(false);
  expect(screen.getByLabelText("Threads in Fresh").textContent).toBe("2 threads");
});

it("fills a bar by the percent the card prints, for a master's pass of unequal threads and for a thread's checklist", () => {
  const forecast = { at: Date.now() + 600_000 } as ActivityRow["forecast"];
  const master = row("Release", { isMaster: true, passFloor: 1_000, forecast, estimatedPercent: 37 });
  const under = (id: string, partial: Partial<ActivityRow>) => row(id, { master: master.ref, housed: true, createdAt: 2_000, ...partial });
  const { ports } = setup([
    master,
    // One landed of four, a day's thread and three short ones: the count says a quarter, the estimate says 37.
    under("Landed", { status: "done", updatedAt: 2_500 }), under("Day long", {}), under("Short a", {}), under("Short b", {}),
    // Yesterday's threads are no part of the pass, in the words or the fill.
    ...Array.from({ length: 9 }, (_, i) => under("Old " + i, { status: "done", createdAt: 100, updatedAt: 500 })),
    row("Build", { done: 1, total: 5, forecast, estimatedPercent: 64 }),
  ]);
  render(<Sidebar ports={ports} />);
  const line = screen.getByLabelText("Threads in Release");
  const bar = line.querySelector<HTMLElement>(".local-progress")!;
  expect(bar.dataset.progress).toBe("37");
  expect(bar.querySelector<HTMLElement>("span")?.style.width).toBe("37%");
  // The line is the bar, the threads of the pass, the percent and the about-time. No total, nothing else.
  expect(line.textContent).toMatch(/^1\/4 threadsEstimated progress 37%Estimated finish ~\d+:\d{2}/);
  expect(screen.queryByText(/total$/)).toBeNull();
  expect(line.closest(".local-entry")?.querySelectorAll(".local-progress")).toHaveLength(1);
  expect(line.closest(".local-entry")?.textContent?.match(/37%/g)).toHaveLength(1);
  // A thread's bar reads the same number: one task of five done, an estimate of 64.
  const tasks = screen.getByText("1/5 tasks").closest<HTMLElement>(".local-meter")!;
  expect(tasks.querySelector<HTMLElement>(".local-progress > span")?.style.width).toBe("64%");
  expect(tasks.textContent).toMatch(/^1\/5 tasksEstimated progress 64%Estimated finish ~\d+:\d{2}/);
  expect(tasks.closest(".local-entry")?.textContent).toContain("64%");
});

it("starts a thread from the head of the column, on the chat lists and while the list loads", () => {
  const newThread = vi.fn();
  const { ports } = setup([row("Build")]);
  const view = render(<Sidebar ports={{ ...ports, newThread }} />);
  // The head reads New thread, the filter when there is one, then the tab's actions.
  const start = screen.getByRole("button", { name: "New thread" });
  expect(start.closest("aside")?.querySelector("button")).toBe(start);
  expect(start.classList.contains("local-new")).toBe(true);
  fireEvent.click(start);
  expect(newThread).toHaveBeenCalledOnce();
  view.rerender(<Sidebar ports={{ ...ports, newThread, getRoute: () => ({ kind: "chats", workspaceKey: "chats", version: 2 }) }} />);
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  // The loading bones measure themselves.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  view.rerender(<Sidebar ports={{ ...ports, newThread, activity: null }} />);
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  expect(newThread).toHaveBeenCalledTimes(3);
  // A frame that offers none draws none.
  view.rerender(<Sidebar ports={ports} />);
  expect(screen.queryByRole("button", { name: "New thread" })).toBeNull();
});

it("steps with the arrow keys through the whole column in the order it reads", () => {
  const { at, show } = linked();
  show([
    row("Web rest", { ...at("web"), ...rested() }),
    row("Web run", at("web")),
    row("Api ask", { ...at("api"), status: "waiting" }),
    row("Api run", at("api")),
  ]);
  expect(titles()).toEqual(["Api ask", "Web run", "Web rest", "Api run"]);
  const first = screen.getByText("Api ask").closest<HTMLElement>("button")!;
  first.focus();
  const seen = ["Api ask"];
  for (let i = 0; i < 3; i++) {
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    seen.push(document.activeElement!.querySelector(".local-title")!.textContent!);
  }
  expect(seen).toEqual(titles());
});

it("names a row in the group by a mark and name that go together: a repo's, or a LifeOS project's name alone", () => {
  const { at, show } = linked();
  show([
    row("Filed", { ...at("job"), scope: "work", status: "waiting", projectName: "Pine", lifeosProject: true, busySince: 1 }),
    row("Loose", { ...at("job"), scope: "work", status: "waiting", busySince: 2 }),
    row("Code", { ...at("api"), status: "waiting", busySince: 3 }),
  ]);
  const place = (title: string) => {
    const line = screen.getByText(title).closest(".local-thread")!.querySelector(".local-details > .local-pair:last-child")!;
    return [line.querySelector<HTMLElement>("[data-project-mark]")?.dataset.projectMark ?? null, line.textContent];
  };
  // A LifeOS project has no mark of its own, and takes none from the job it is filed in.
  expect(place("Filed")).toEqual([null, "Pine"]);
  expect(place("Loose")).toEqual(["job:lab", "Lab"]);
  expect(place("Code")).toEqual(["code:box:api", "API"]);
});

it("holds a card at work to its name, one status line and one progress line", () => {
  const at = new Date(2026, 11, 7, 15, 40).getTime();
  vi.spyOn(Date, "now").mockReturnValue(at - 40 * 60000);
  const forecast = { at, low: at - 10 * 60000, high: at + 30 * 60000, asOf: at } as ActivityRow["forecast"];
  const master = row("Release", {
    isMaster: true, passFloor: 1_000, latestStep: "Land running", activeSince: at - 60 * 60000,
    heldBy: { why: "no-time", title: "How the app is used on his Mac", more: 0 } as ActivityRow["heldBy"],
  });
  const under = (id: string, partial: Partial<ActivityRow> = {}) => row(id, { master: master.ref, housed: true, createdAt: 2_000, ...partial });
  const { ports } = setup([
    master, under("Landed", { status: "done", updatedAt: 2_500 }), under("Out"),
    row("Fix", {
      latestStep: "Waiting on the rebuild", currentTask: "Rebuild the app", job: { now: "fixes", weak: true } as ActivityRow["job"],
      activeSince: at - 45 * 60000, done: 7, total: 9, forecast, estimatedPercent: 61,
    }),
    row("Plain", { latestStep: "Reading the brief", activeSince: at - 42 * 60000 }),
    // A finish and nothing else to count: with a clock the time spent leads; with none the finish stands by the mark.
    row("Timed", { latestStep: "Reading", activeSince: at - 42 * 60000, forecast: { at, asOf: at } as ActivityRow["forecast"] }),
    row("Bare", { latestStep: "Reading", forecast: { at, asOf: at } as ActivityRow["forecast"] }),
    ...(() => {
      const sure = row("Sure", { isMaster: true, passFloor: 1_000, latestStep: "Waiting on one thread", activeSince: at - 50 * 60000, forecast, estimatedPercent: 37 });
      const between = row("Between", { isMaster: true, latestStep: "Reading the results", activeSince: at - 50 * 60000, forecast, estimatedPercent: 98 });
      return [sure, row("Sure out", { master: sure.ref, housed: true, createdAt: 2_000 }), between, row("Between done", { master: between.ref, housed: true, status: "done" })];
    })(),
  ]);
  render(<Sidebar ports={ports} />);
  const card = (title: string) => screen.getByText(title).closest<HTMLElement>(".local-entry")!;
  const lines = (title: string) => [...card(title).querySelectorAll(".local-details > *")].map(el => el.className.split(" ")[0]);
  // A thread: its newest step alone, then the bar over the tasks done, the percent and one time.
  expect(lines("Fix")).toEqual(["truncate", "local-meter"]);
  expect(screen.getByText("Waiting on the rebuild").getAttribute("aria-description")).toBe("Rebuild the app\nFixing");
  const meter = card("Fix").querySelector<HTMLElement>(".local-meter")!;
  expect(meter.textContent).toBe("7/9 tasks" + "Estimated progress 61%" + "Estimated finish ~3:40 PM");
  expect(meter.querySelector<HTMLElement>(".local-progress > span")?.style.width).toBe("61%");
  // The range a weak forecast gives is the tip's: the line says one time.
  expect(meter.querySelector("[aria-description]")?.getAttribute("aria-description")).toBe("3:30 to 4:10 PM");
  expect(card("Fix").textContent).not.toMatch(/ to |\d+m/);
  // With no checklist the time spent takes the count's place; with no estimate there is no bar.
  expect(lines("Plain")).toEqual(["truncate", "local-meter"]);
  expect(card("Plain").querySelector(".local-meter")?.textContent).toBe("2m");
  expect(card("Plain").querySelector(".local-progress")).toBeNull();
  const pair = (title: string) => card(title).querySelector<HTMLElement>(".local-meter > .local-pair")!;
  expect(pair("Timed").textContent).toBe("2m" + "Estimated finish ~3:40 PM");
  expect(pair("Timed").lastElementChild?.className).toContain("ml-auto");
  expect(pair("Bare").textContent).toBe("Estimated finish ~3:40 PM");
  expect(pair("Bare").lastElementChild?.className).not.toContain("ml-auto");
  expect(pair("Bare").firstElementChild?.matches('[data-state="working"]')).toBe(true);
  // A master: one status line, then its progress line. The batch has no finish while a thread has no
  // estimate: three words say so where the time would be, and which thread is the tip's.
  expect(lines("Release")).toEqual(["truncate"]);
  const line = screen.getByLabelText("Threads in Release");
  expect(line.textContent).toBe("1/2 threads" + "No finish yet");
  expect(screen.getByText("No finish yet").getAttribute("aria-description")).toBe("No finish yet: How the app is used on his Mac has no estimate");
  expect(card("Release").textContent).not.toContain("has no estimate");
  expect(card("Release").textContent).not.toMatch(/\d+m/);
  expect(line.querySelector(".local-progress")).toBeNull();
  // With an estimate: the bar and its percent, the threads of the pass, one time.
  const sure = screen.getByLabelText("Threads in Sure");
  expect(lines("Sure")).toEqual(["truncate"]);
  expect(sure.querySelector<HTMLElement>(".local-progress")?.dataset.progress).toBe("37");
  expect(sure.textContent).toBe("0/1 thread" + "Estimated progress 37%" + "Estimated finish ~3:40 PM");
  // Between passes there is a count and no pass for a percent to be of: no percent and no bar, though the host
  // still sends one.
  const between = screen.getByLabelText("Threads in Between");
  expect(lines("Between")).toEqual(["truncate"]);
  expect(between.textContent).toBe("1 thread" + "Estimated finish ~3:40 PM");
  expect(between.querySelector(".local-progress")).toBeNull();
  // Each is its name, one line and its progress line, with one working mark.
  for (const title of ["Release", "Sure", "Between"]) {
    expect(card(title).querySelectorAll(":scope > button"), title).toHaveLength(2);
    expect(card(title).textContent, title).not.toMatch(/has no estimate|\d+m/);
  }
  for (const title of ["Fix", "Plain", "Release", "Sure", "Between"]) expect(card(title).querySelectorAll('[data-state="working"]'), title).toHaveLength(1);
});

it("opens no empty menu from a heading under a title filter, where it has no fold or move to offer", async () => {
  const { model, at } = linked();
  const master = row("Api batch", { ...at("api"), isMaster: true });
  const made = setup([master, row("Api build", { ...at("api"), master: master.ref, housed: true }), row("Web build", at("web"))]);
  const workspaceLinks = { identity: model, links: [], state: () => "readonly" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(linkAccess, "linkMay").mockReturnValue(false);
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "build" } });
  expect(heads()).toEqual(["WEB1 of 1", "API1 of 2"]);
  // The hits are a flat list: no fold, no order to change, and this computer may change nothing else.
  fireEvent.contextMenu(heading("API"));
  expect(screen.queryByRole("menu")).toBeNull();
  // The heading's own press still folds its hits away while he filters.
  fireEvent.click(heading("API"));
  expect(titles()).toEqual(["Web build"]);
});

it("moves a place by a mouse drag of its heading, and leaves a finger's press to scroll the list", () => {
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  const { at, show } = wide();
  show(["r1", "r2", "r3"].map(id => row(id.toUpperCase() + " run", at(id))));
  // Three sections of 100 px, one under the other.
  const sections = () => [...document.querySelectorAll<HTMLElement>("section[data-fold]")];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = sections().indexOf(this.closest<HTMLElement>("section[data-fold]") ?? this);
    const top = index < 0 ? 0 : index * 100;
    return { top, bottom: top + 100, left: 0, right: 280, width: 280, height: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  const drag = (pointerType: string) => {
    fireEvent.pointerDown(heading("R1"), { button: 0, pointerId: 1, pointerType, clientX: 40, clientY: 10 });
    act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 40, clientY: 160 })); });
    const dragging = !!document.querySelector("section[data-fold].z-10");
    act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 40, clientY: 160 })); });
    return dragging;
  };
  // A finger starts no drag: the list scrolls, and the heading's menu moves the place.
  expect(drag("touch")).toBe(false);
  expect(heads()).toEqual(["R11", "R21", "R31"]);
  expect(drag("mouse")).toBe(true);
  // R1 left the head of the column for a place below, and the order is saved with the workspace.
  expect(heads()[0]).toBe("R21");
  expect([...heads()].sort()).toEqual(["R11", "R21", "R31"]);
  const saved = workspaceLayout.getSnapshot().side!("job:lab").order.filter(key => /r[123]$/.test(key));
  expect(saved.map(key => key.slice(-2).toUpperCase() + "1")).toEqual(heads());
  // The press that ended a drag folds nothing.
  fireEvent.click(heading("R1"), { detail: 1 });
  expect(folds().R1).toBe("running");
});
