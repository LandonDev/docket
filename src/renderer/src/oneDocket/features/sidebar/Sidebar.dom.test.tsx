// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { unreadByTab, workspaceIdentity } from "../../identity";
import { workspaceLayout } from "../layout";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import * as linkAccess from "../../../lib/linkMay";
import * as native from "../../../lib/native";
import { devRenders } from "../../../lib/devRenders";
import { dayTime } from "../../../lib/duration";
import { clockForTest } from "../../../lib/turnClock";
import { setWorkOn, workSwitch } from "../../../lib/workSwitch";
import { mixedWorkspaces } from "../activity/membership";
import type { FramePorts, Route } from "../../ports";
import type { ActivityRow } from "../activity/activity";
import entry from "./entry";
import { PLACE, activityRoots, scope, section } from "./scope";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", undefined);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  workSwitch.reset();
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
  return {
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
    const rows = key === "chats" ? groups.get("Chats")! : key === "workChats" ? groups.get("Work Chats")! : [...groups.values()].flat();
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
  expect(screen.getByText("Work Chats").closest("button")?.querySelector("[data-state=working]")).toBeNull();
  expect(screen.getByText("Chats").closest("button")?.querySelector("[data-state=working]")).toBeNull();
  fireEvent.click(screen.getByText("Work Chats"));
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
  const empty = screen.getByRole("button", { name: "Open Work Chats" });
  expect(empty.textContent).toBe("No Work chats");
  fireEvent.click(empty);
  expect(navigate).toHaveBeenCalledWith({ version: 2, kind: "chats", workspaceKey: "workChats" });
});

it("turns each section and batch chevron in place with its expanded state", () => {
  const { at, show } = linked();
  const parent = row("Master", { ...at("api"), isMaster: true });
  show([parent, row("Child", { ...at("api"), master: parent.ref, housed: true }), row("Web build", at("web"))]);
  const section = screen.getByRole("button", { name: /^API/ });
  const batch = screen.getByLabelText("Threads in Master");
  for (const [button, expanded] of [[batch, false], [section, true]] as const) {
    // The chevron is the heading's last glyph: a place's mark comes before its name.
    const chevron = () => [...button.querySelectorAll("svg")].at(-1)!;
    const glyph = chevron();
    expect(button.getAttribute("aria-expanded")).toBe(String(expanded));
    expect(glyph.classList.contains("rotate-90")).toBe(expanded);
    fireEvent.click(button);
    expect(chevron()).toBe(glyph);
    expect(button.getAttribute("aria-expanded")).toBe(String(!expanded));
    expect(glyph.classList.contains("rotate-90")).toBe(!expanded);
  }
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
it("places the finish time beside a LifeOS project, and beside the title where the project is a code one", () => {
  const { ports } = setup([
    row("Filed", { status: "done", projectName: "Pine", lifeosProject: true }),
    row("In code", { status: "idle", projectName: "Oak" }),
  ]);
  render(<Sidebar ports={ports} />);
  fireEvent.click(screen.getByText("Show 2 finished"));
  const times = screen.getAllByText(dayTime(200));
  expect(times).toHaveLength(2);
  expect(screen.getByText("Pine").closest(".local-pair")?.textContent).toBe("Pine" + dayTime(200));
  // A code project's name is on no row: the row at rest is its name and its time, one line.
  expect(screen.queryByText("Oak")).toBeNull();
  const alone = screen.getByText("In code").closest("button")!;
  expect(alone.querySelector(".local-heading[data-resting] .tabular-nums")?.textContent).toBe(dayTime(200));
  expect(alone.querySelector(".local-details")?.textContent).toBe("");
});

it("drops only a finished checklist and keeps a completed batch fold", () => {
  const parent = row("Release", { status: "done", isMaster: true });
  const { ports } = setup([
    row("Full", { status: "done", done: 7, total: 7 }),
    row("Partial", { status: "idle", done: 8, total: 9 }),
    parent,
    row("Child", { status: "done", master: parent.ref, housed: true }),
  ]);
  render(<Sidebar ports={ports} />);
  fireEvent.click(screen.getByText("Show 2 finished"));
  expect(screen.queryByText("7 of 7 tasks")).toBeNull();
  expect(screen.getByText("8 of 9 tasks")).toBeTruthy();
  // A list left short at rest keeps its count and loses the bar: a bar is work under way.
  expect(screen.getByText("8 of 9 tasks").parentElement?.querySelector(".local-progress")).toBeNull();
  expect(screen.getByText("1 thread").parentElement?.querySelector(".local-progress")).toBeNull();
  fireEvent.click(screen.getByText("1 thread"));
  expect(screen.getByText("Child")).toBeTruthy();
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
  for (const text of ["Check status", "4 of 4 tasks", "Finishing", "93%", "Opus 5.5", /Astra/])
    expect(screen.getByText(text)).toBeTruthy();
  expect(view.container.querySelectorAll("[data-type-glyph]")).toHaveLength(2);
  const offline = { ...snap, hosts: [{ ...snap.hosts[0], name: "The box", state: "offline" }] };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => offline } }} />);
  expect(screen.queryByText("93%")).toBeNull();
  expect(screen.queryByText("Offline")).toBeNull();
  expect(screen.getByText("The box is offline")).toBeTruthy();
  expect(view.container.querySelectorAll(".local-entry[data-offline]")).toHaveLength(2);
  expect(screen.getByText("4 of 4 tasks")).toBeTruthy();
});
it("says a job's stage on its line and a weak forecast as a range", () => {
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
  expect(screen.getByText("3:30 to 4:10 PM")).toBeTruthy();
  expect(screen.getAllByText("~3:40 PM")).toHaveLength(2);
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
  const count = screen.getByText("1 of 5 threads");
  expect(count.parentElement?.querySelector<HTMLElement>(".local-progress > span")?.style.width).toBe("20%");
  expect(count.parentElement?.querySelector(".local-all")?.textContent).toBe("57 total");
  expect(screen.queryByText("53 of 57 threads")).toBeNull();

  // The pass ends when nothing is live: the whole count alone, no bar and no second number.
  const rested = { ...snap, rows: [{ ...master, status: "idle" }, ...old, ...tonight.map((t) => ({ ...t, status: "done" }))] };
  view.rerender(<Sidebar ports={{ ...ports, activity: { ...ports.activity!, getSnapshot: () => rested } }} />);
  const whole = screen.getByText("57 threads");
  expect(whole.parentElement?.querySelector(".local-progress")).toBeNull();
  expect(whole.parentElement?.querySelector(".local-all")).toBeNull();
});
it("gives a pass of the whole batch one number, and counts a thread to start as part of it", () => {
  const master = row("First", { isMaster: true, status: "running", pendingChildren: [{ ref: { host: "box", sessionId: "Queued" }, title: "Queued", status: "queued" }] });
  const done = row("Done", { master: master.ref, housed: true, status: "done", createdAt: 10, updatedAt: 40 });
  const live = row("Live", { master: master.ref, housed: true, createdAt: 10, updatedAt: 50 });
  render(<Sidebar ports={setup([master, done, live]).ports} />);
  expect(screen.getByText("1 of 3 threads").parentElement?.querySelector(".local-all")).toBeNull();
});
it("keeps nested batches reachable in reverse arrival order and counts only closed children", () => {
  const root = row("Root", { isMaster: true, status: "idle" });
  const sub = row("Sub", { isMaster: true, master: root.ref, housed: true, status: "idle" });
  const leaf = row("Leaf", { master: sub.ref, housed: true, latestStep: "Inspect output", currentTask: "Run checks" });
  const { ports, interest, openThread, snap } = setup([leaf, sub, root]);
  const view = render(<Sidebar ports={ports} />);
  expect(screen.getByText("0 of 1 thread")).toBeTruthy();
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
  expect(screen.getAllByText("1 thread")).toHaveLength(2);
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
  expect(screen.getByText("Approve Bash").closest('[data-state="waiting"]')?.textContent).toContain("Needs you");
  expect(screen.queryByText("Box")).toBeNull();
  expect(screen.getByText("Read this").closest("button")?.textContent).toMatch(/\d+:\d{2}/);
});

it("says what a held send needs after Needs you, and keeps the last task on the second line", () => {
  const { ports } = setup([row("Draft", { status: "idle", needsYou: true, actionPending: true, heldNeed: "2 mails to send", latestStep: "Wrote both replies" })]);
  render(<Sidebar ports={ports} />);
  const mark = screen.getByText("2 mails to send").closest('[data-state="waiting"]');
  expect(mark?.textContent).toBe("Needs you2 mails to send");
  expect(screen.getAllByText("2 mails to send")).toHaveLength(1);
});

it("says what a thread's agent waits on him for after Needs you, before any held send, while the thread works", () => {
  const { ports } = setup([row("Build", { status: "running", needsYou: true, actionPending: true, askNeed: "An agent has a question", heldNeed: "1 mail to send", latestStep: "Reading the brief" })]);
  render(<Sidebar ports={ports} />);
  const mark = screen.getByText("An agent has a question").closest('[data-state="waiting"]');
  expect(mark?.textContent).toBe("Needs youAn agent has a question");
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

it("remembers revealed rows by workspace and window, including a workspace with only history", () => {
  const slot = vi.spyOn(native, "windowSlot").mockReturnValue("first");
  const { ports, interest } = setup([
    row("Report", { status: "idle", readAt: 200 }),
    row("Earlier", { status: "done", readAt: 200, workspace: remote, ref: { host: "mac", sessionId: "old" } }),
  ]);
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
  fireEvent.click(screen.getByText("Hide 1 finished"));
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
  const next = setup([{ ...first }, { ...second, status: "done", readAt: 200 }]);
  view.rerender(<Sidebar ports={next.ports} />);
  expect(screen.getByText("Show 1 finished")).toBeTruthy();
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
  render(<Sidebar ports={ports} />);
  fireEvent.click(screen.getByText("Show 1 finished"));
  const card = (title: string) => screen.getByText(title).closest(".local-entry")!;
  for (const title of ["Build", "Ask", "News", "Later"]) {
    expect(card(title).hasAttribute("data-dormant"), title).toBe(false);
    expect(card(title).textContent, title).toMatch(/Astra/);
  }
  expect(card("Build").textContent).toContain("Run checks");
  expect(screen.getByText("3 of 5 tasks").parentElement?.querySelector(".local-progress")).toBeTruthy();
  expect(card("Ask").textContent).toContain("Needs you");
  expect(card("Later").textContent).toContain("Queued");
  expect(card("News").textContent).toContain("Renamed the trails");
  expect(screen.getByText("News").className).toContain("font-semibold");
  // Its name and when it rested: no model, no last step, no clock.
  expect(card("Rested").hasAttribute("data-dormant")).toBe(true);
  expect(card("Rested").textContent).toBe("Rested" + dayTime(300));
  expect(screen.getByText("Rested").className).toContain("font-normal");
});

it("keeps a resting master's threads, the open row's mark and a LifeOS project's name on a quiet line", () => {
  const lead = row("Lead", { isMaster: true, status: "idle", readAt: 300 });
  const far = row("Elsewhere", { status: "done", readAt: 300, projectName: "Pine", lifeosProject: true });
  const { ports } = setup([lead, row("Child", { status: "done", master: lead.ref, housed: true }), far]);
  const view = render(<Sidebar ports={{ ...ports, getRoute: () => ({ ...route, kind: "thread", thread: far.ref }) }} />);
  const master = screen.getByText("Lead").closest(".local-entry")!;
  expect(master.hasAttribute("data-dormant")).toBe(true);
  expect(master.querySelector(".local-batch")?.textContent).toBe("1 thread");
  const open = screen.getByText("Elsewhere").closest(".local-entry")!;
  expect(open.matches("[data-dormant][data-current]")).toBe(true);
  expect(screen.getByText("Pine").className).not.toContain("text-foreground");
  expect(screen.getByText("Pine").closest(".local-pair")?.textContent).toBe("Pine" + dayTime(200));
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
const heads = () => [...document.querySelectorAll(".local-section")].map(el => el.textContent);
const titles = (scopeEl: ParentNode = document) => [...scopeEl.querySelectorAll(".local-title")].map(el => el.textContent);

it("divides a tab of several projects by project, the job first and repos in link order", () => {
  const { model, at, show } = linked();
  const rows = [
    row("Docs idle", { ...at("docs"), status: "queued", updatedAt: 900 }),
    row("Api build", at("api")),
    row("Web ask", { ...at("web"), needsYou: true, status: "idle" }),
    row("Web build", at("web")),
    row("Mail", { ...at("job"), scope: "work" }),
  ];
  const { snap } = show(rows);
  expect(heads()).toEqual(["Lab1", "WEB2", "API1", "DOCS1"]);
  // A thread's state orders it inside its project and stays on its own row.
  expect(titles(document.querySelectorAll("section")[1])).toEqual(["Web ask", "Web build"]);
  expect(screen.getByText("Needs you").closest(".local-thread")?.textContent).toContain("Web ask");
  // No row repeats the project its section already names.
  for (const name of ["Lab", "WEB", "API", "DOCS"]) expect(screen.getAllByText(name)).toHaveLength(1);
  const view = scope("job:lab", model, snap, undefined, {}, 0, true);
  expect([...view.projects!.values()]).toEqual(["Lab", "WEB", "API", "DOCS"]);
  // An update moves a row inside its project and never moves a project.
  const later = { ...snap, rows: rows.map(r => r.title === "Docs idle" ? { ...r, status: "running" as const, updatedAt: 5000 } : r) };
  expect([...scope("job:lab", model, later, undefined, {}, 0, true).groups.keys()]).toEqual([...view.groups.keys()]);
});

it("gives a project with nothing to show no room and a single project no heading", () => {
  const { at, show } = linked();
  show([row("Api build", at("api")), row("Docs done", { ...at("docs"), status: "done", readAt: 200 })]);
  expect(heads()).toEqual(["API1"]);
  fireEvent.click(screen.getByRole("button", { name: "Show 1 finished" }));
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

it("says Needs you on a folded master, and on a folded project, when a thread inside needs him", () => {
  const { at, show } = linked();
  const master = row("Batch", { ...at("api"), isMaster: true, status: "idle" });
  show([
    master,
    row("Asker", { ...at("web"), master: master.ref, housed: true, needsYou: true, status: "idle" }),
    row("Web build", at("web")),
  ]);
  // The batch starts folded: its master's line carries the mark its thread would.
  expect(titles()).toEqual(["Web build", "Batch"]);
  expect(screen.getByText("Needs you").closest(".local-thread")?.textContent).toContain("Batch");
  // Open, the thread says it itself and the master's line stops repeating it.
  fireEvent.click(screen.getByRole("button", { name: "Threads in Batch" }));
  expect(screen.getByText("Needs you").closest(".local-thread")?.textContent).toContain("Asker");
  // Folding the project moves the one mark to its heading; a project with none shows none.
  fireEvent.click(screen.getByRole("button", { name: /^API/ }));
  expect(screen.getByText("Needs you").closest(".local-section")?.textContent).toContain("API");
  fireEvent.click(screen.getByRole("button", { name: /^WEB/ }));
  expect(screen.getAllByText("Needs you")).toHaveLength(1);
});

it("marks a failed thread once in a tab listed by project", () => {
  const { at, show } = linked();
  // A failed thread needs him itself: its own mark says so, and no second one joins it.
  show([row("Broke", { ...at("web"), needsYou: true, status: "error", readAt: 0 }), row("Api one", at("api"))]);
  expect(screen.getByText("Failed").closest(".local-thread")?.textContent).toContain("Broke");
  expect(screen.queryByText("Needs you")).toBeNull();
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
  fireEvent.click(screen.getByRole("button", { name: /^API/ }));
  docs.focus();
  fireEvent.keyDown(docs, { key: "ArrowUp" });
  expect(document.activeElement?.textContent).toContain("Web 41");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(docs);
  fireEvent.click(screen.getByRole("button", { name: /^API/ }));
  fireEvent.click(screen.getByRole("button", { name: /^WEB/ }));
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

it("opens no empty menu from the heading of a project this computer may not change", () => {
  const { model, at } = linked();
  const made = setup([row("Api build", at("api"))]);
  const workspaceLinks = { identity: model, links: [], state: () => "readonly" as const, retry: vi.fn(), remove: vi.fn(), add: vi.fn() };
  const holds = vi.spyOn(registry, "holds").mockReturnValue(true);
  const may = vi.spyOn(linkAccess, "linkMay").mockReturnValue(false);
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }) } as FramePorts} />);
  fireEvent.contextMenu(document.querySelector(".local-section [data-project-mark]")!.closest(".local-section")!);
  expect(screen.queryByRole("menu")).toBeNull();
  holds.mockRestore();
  may.mockRestore();
});

it("lists a tab of one place under no heading, its masters first and a gap before the other threads", () => {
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
  // No heading says a state or names the place: each row says its own.
  expect(heads()).toEqual([]);
  for (const word of ["Running", "Unread", "Recent", "Masters", "Threads"]) expect(screen.queryByText(word), word).toBeNull();
  expect(titles()).toEqual(["Newer master", "Live master", "Rested master", "Ask", "Build", "News"]);
  // The masters stand together; the first other thread is the row after them.
  const masters = document.querySelector(".local-masters")!;
  expect(titles(masters)).toEqual(["Newer master", "Live master", "Rested master"]);
  expect(titles(masters.nextElementSibling!)).toEqual(["Ask"]);
  expect(document.querySelectorAll(".local-masters")).toHaveLength(1);
});

it("says Needs you on a folded master in a tab of one place, and stops when the thread shows", () => {
  const master = row("Batch", { isMaster: true, status: "idle" });
  const { ports } = setup([master, row("Asker", { master: master.ref, housed: true, needsYou: true, status: "idle" })]);
  render(<Sidebar ports={ports} />);
  expect(titles()).toEqual(["Batch"]);
  expect(screen.getByText("Needs you").closest(".local-thread")?.textContent).toContain("Batch");
  fireEvent.click(screen.getByRole("button", { name: "Threads in Batch" }));
  expect(screen.getAllByText("Needs you")).toHaveLength(1);
  expect(screen.getByText("Needs you").closest(".local-thread")?.textContent).toContain("Asker");
});

it("steps with the arrow keys from a master across the gap and on into the next place", () => {
  const { at, show } = linked();
  show([
    row("Api thread", at("api")),
    row("Api master", { ...at("api"), isMaster: true, status: "idle", readAt: 300 }),
    row("Docs thread", at("docs")),
  ]);
  const stop = (title: string) => screen.getByText(title).closest<HTMLElement>(".local-thread")!;
  stop("Api master").focus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(stop("Api thread"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(stop("Docs thread"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(document.activeElement).toBe(stop("Api master"));
  // One stop in a place, whichever side of the gap it is on.
  expect(document.querySelectorAll("section")[0].querySelectorAll("[tabindex='0']")).toHaveLength(1);
});

it("never cuts a master at the 40-row page: the page counts the other threads", () => {
  const masters = Array.from({ length: 3 }, (_, i) => row("Master " + i, { isMaster: true, status: "idle", readAt: 300, createdAt: i }));
  const rows = Array.from({ length: 45 }, (_, i) => row(`Run ${10 + i}`, { busySince: i }));
  const { ports, interest } = setup([...rows, ...masters]);
  render(<Sidebar ports={ports} />);
  expect(titles(document.querySelector(".local-masters")!)).toHaveLength(3);
  expect(titles()).toHaveLength(43);
  expect(screen.getByText("Run 49")).toBeTruthy();
  expect(screen.queryByText("Run 50")).toBeNull();
  expect(interest).toHaveBeenLastCalledWith([...masters, ...rows.slice(0, 40)].map((item) => item.ref));
  fireEvent.click(screen.getByRole("button", { name: "Show more threads" }));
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

it("offers no Clear for a need on a computer this window does not link to, or one with nothing he may put away", () => {
  const holds = vi.spyOn(registry, "holds").mockReturnValue(false);
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
  const ask = row("Ask", { status: "waiting", needsYou: true });
  ask.clear = [{ ref: ask.ref, own: "waiting" }];
  // A master's raised item marks the row and is the board's to dismiss.
  const raised = row("Raised", { needsYou: true, isMaster: true });
  const { ports } = setup([ask, raised]);
  const view = render(<Sidebar ports={ports} />);
  expect(screen.queryByRole("button", { name: /^Clear Needs you/ })).toBeNull();
  holds.mockReturnValue(true);
  view.rerender(<Sidebar ports={{ ...ports }} />);
  expect(screen.getByRole("button", { name: "Clear Needs you for Ask" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear Needs you for Raised" })).toBeNull();
});

it("clears a folded batch's needs from the row that carries their mark, and leaves an open batch's to its own rows", async () => {
  const request = vi.fn(async () => ({}));
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
  const { at, show } = linked();
  const master = row("Release", { ...at("api"), isMaster: true });
  const child = row("Child ask", { ...at("api"), master: master.ref, housed: true, status: "waiting", needsYou: true });
  child.clear = [{ ref: child.ref, own: "waiting" }];
  show([master, child]);
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you for Release" }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith("session.clearNeed", { items: [{ sessionId: "Child ask", own: "waiting" }] }, { retry: false });
  fireEvent.click(screen.getByLabelText("Threads in Release"));
  expect(screen.queryByRole("button", { name: "Clear Needs you for Release" })).toBeNull();
  expect(screen.getByRole("button", { name: "Clear Needs you for Child ask" })).toBeTruthy();
});

it("keeps Clear and the thread controls in a tab of one place: a master's own need among the masters, a folded master's, and the head", async () => {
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
  // Both masters carry the cross inside their block: one for its own need, one for the thread it hides.
  const masters = document.querySelector(".local-masters")!;
  expect(titles(masters)).toEqual(["Failed master", "Batch"]);
  expect([...masters.querySelectorAll("button[aria-label^='Clear Needs you']")].map(el => el.getAttribute("aria-label")))
    .toEqual(["Clear Needs you for Failed master", "Clear Needs you for Batch"]);
  expect(screen.queryByRole("button", { name: "Clear Needs you for Build" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you for Failed master" }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith("session.clearNeed", { items: [{ sessionId: "Failed master", own: "failed" }] }, { retry: false });
  fireEvent.click(screen.getByRole("button", { name: "Clear Needs you for Batch" }));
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
  ]);
  view.unmount();
  render(<Sidebar ports={{ ...made.ports, identity: model, workspaceLinks,
    getRoute: () => ({ version: 2, kind: "chats", workspaceKey: "chats" }) } as FramePorts} />);
  expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();
});
