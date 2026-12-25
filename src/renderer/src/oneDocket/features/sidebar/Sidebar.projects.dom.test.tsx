// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { ownWork } from "@shared/mastersRules";
import { workspaceIdentity } from "../../identity";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { workStartPort, workSwitch } from "../../../lib/workSwitch";
import type { FramePorts, Route } from "../../ports";
import type { ActivityRow } from "../activity/activity";
import { saveFinished } from "../activity/reveal";
import { workspaceLayout } from "../layout";
import { projectSide } from "../projects/side";
import { putProjects, resetProjectsForTest } from "../projects/store";
import { putOneKind } from "../project/oneKind";
import entry from "./entry";

// The side column of a tab he has applied a project list for (docs/agents/one-docket.md "Workspace activity").

const Sidebar = entry.slots.sidebar;
const base = { primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]) };
const space = (id: string, extra = {}) => ({ id, name: id.toUpperCase(), path: "/" + id, environmentId: "box", createdAt: 1, git: true, ...extra });
const spaces = [space("job", { kind: "work", sector: "lab", name: "Lab", git: false }), space("web"), space("api")] as Parameters<typeof workspaceIdentity>[0]["workspaces"];
const identity = workspaceIdentity({
  ...base,
  workspaces: spaces,
  links: ["web", "api"].map((id, index) => ({
    id, workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab",
    codeHost: "box", codeWorkspaceId: id, codeLinkId: null, codeName: id.toUpperCase(), madeAt: index + 1,
  })),
});
const member = (ref: string, rowId: string) =>
  ({ kind: "code" as const, ref, rowId, name: ref, homeLinkId: "local:box:web", branch: null, mode: null, threads: 0, lastUsed: null, archived: false });
const made = (id: string, name: string, row: string, extra: Partial<WorkspaceProject> = {}): WorkspaceProject =>
  ({ id, name, lifeosProjectId: null, homeLinkId: "local:box:web", branch: null, state: "active", steps: [], rules: "", updatedAt: 1, members: [member("pl_" + id, row)], threads: 0, pending: [], ...extra });
const list = (projects: WorkspaceProject[]): ProjectList => ({
  sector: "lab", host: "box", revision: "r", looseThreads: 0, projects,
  repos: [{ homeLinkId: "local:box:web", name: "WEB", workspaceId: "web" }, { homeLinkId: "local:box:api", name: "API", workspaceId: "api" }],
});
const standing = [
  made("launch", "Launch", "p-launch"),
  made("notes", "Notes", "p-notes", { homeLinkId: null }),
  made("spring", "Spring", "p-spring", { state: "paused" as WorkspaceProject["state"] }),
  made("autumn", "Autumn", "p-autumn", { state: "backlog" as WorkspaceProject["state"] }),
  made("shipped", "Shipped", "p-shipped", { state: "done", homeLinkId: "local:box:api" }),
  made("old", "Old", "p-old", { state: "earlier" }),
];
const filedRows = standing.map(({ members }) => ({ id: members[0].rowId!, environmentId: "box", workspaceId: "web", linkId: members[0].ref }));

function row(id: string, projectId: string | null, partial: Partial<ActivityRow> = {}) {
  const row = {
    ref: { host: "box", sessionId: id }, environmentId: "box", title: id, projectId,
    workspace: { host: "box", workspaceId: projectId ? "web" : "job" }, scope: projectId ? "code" : "work",
    updatedAt: 200, readAt: 200, status: "idle", pendingChildren: [], threadType: "implementation", provider: "codex", model: "gpt-6.3-astra",
    ...partial,
  } as ActivityRow;
  return { atWork: ownWork(row), ...row };
}
const running: Partial<ActivityRow> = { status: "running" };
const NO_PINS = { pins: [] };
function show(rows: ActivityRow[], projects: WorkspaceProject[] | null = standing, selected?: string, extra: Partial<FramePorts> = {}) {
  if (projects) putProjects("job:lab", list(projects));
  const real = workspaceStore.getSnapshot();
  const snapshot = { ...real, workspaces: spaces, projects: filedRows.map(row => ({ ...row, cwd: "/web", mode: "local" })) as unknown as typeof real.projects };
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => snapshot);
  const host = { host: "box", state: "online", name: "Box", environmentId: "box", asOf: 100 } as const;
  const snap = { version: 1 as const, revision: 1, hosts: [host], rows };
  const getRoute = (): Route => selected
    ? { version: 2, kind: "thread", workspaceKey: "job:lab", thread: { host: "box", sessionId: selected } }
    : { version: 2, kind: "workspace", workspaceKey: "job:lab" };
  const ports = {
    identity, getRoute, navigate: vi.fn(), openThread: vi.fn(), interest: vi.fn(() => vi.fn()),
    activity: { getSnapshot: () => snap }, results: { getSnapshot: () => NO_PINS }, ...extra,
  } as unknown as FramePorts;
  return render(<Sidebar ports={ports} />);
}
const heads = () => [...document.querySelectorAll("button.local-section")].map(el => el.querySelector(".font-semibold")?.textContent);
const head = (name: string) => [...document.querySelectorAll<HTMLElement>("button.local-section")].find(el => el.querySelector(".font-semibold")?.textContent === name)!;
const titles = (scope: ParentNode = document) => [...scope.querySelectorAll(".local-title")].map(el => el.textContent);
/** The box in reach or away, with a shell to start a draft in. */
function shell(transport: "open" | "reconnecting" = "open") {
  const start = vi.fn(() => "draft");
  vi.spyOn(workStartPort, "get").mockReturnValue(start);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { transport }]]) as never);
  vi.spyOn(registry, "link").mockReturnValue({ connected: transport === "open", request: () => new Promise(() => {}), onPush: () => () => {} } as never);
  return start;
}
const plus = (name: string) => head(name).closest("section")!.querySelector<HTMLElement>(".local-start");
async function menuOf(name: string) {
  fireEvent.contextMenu(head(name));
  await screen.findByRole("menu");
  const items = screen.getAllByRole("menuitem").map(item => item.textContent);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  return items;
}
const rows = [
  row("Loose", null, running),
  row("In launch", "p-launch", running),
  row("In notes", "p-notes", running),
  row("In spring", "p-spring", { status: "queued" }),
  row("In autumn", "p-autumn", { status: "queued" }),
  row("In shipped", "p-shipped", { status: "queued" }),
  row("In old", "p-old", running),
];

beforeEach(() => vi.stubGlobal("ResizeObserver", undefined));
afterEach(() => {
  cleanup();
  projectSide.set("job:lab", { order: [], folds: {} });
  putOneKind("job:lab", false);
  localStorage.clear();
  vi.restoreAllMocks();
  workSwitch.reset();
  vi.unstubAllGlobals();
});

it("keeps the column by repo until he has applied a project list", () => {
  show(rows, standing.filter(project => project.state === "earlier"));
  expect(heads()).toEqual(["Lab", "WEB"]);
});

it("lists the workspace's own threads under No project, then each live project, the paused ones behind one line", () => {
  show(rows);
  expect(heads()).toEqual(["No project", "Launch", "Notes"]);
  // A thread of a project left as earlier stays with the workspace, under the repo it runs in.
  expect(titles(head("No project").closest("section")!).sort()).toEqual(["In old", "Loose"]);
  // A heading is led by its project's home repo's image; a project with no repo, and the workspace, have none.
  expect(head("Launch").querySelector("[data-project-mark]")?.getAttribute("data-project-mark")).toBe("code:box:web");
  expect(head("Notes").querySelector("[data-project-mark]")).toBeNull();
  expect(head("No project").querySelector("[data-project-mark]")).toBeNull();
  // Paused and backlog are one line under the live ones; a press lists them, and another puts them back.
  const line = screen.getByRole("button", { name: "2 paused" });
  expect(line.getAttribute("aria-expanded")).toBe("false");
  expect(line.closest("section")!.previousElementSibling).toBe(head("Notes").closest("section"));
  fireEvent.click(line);
  expect(heads()).toEqual(["No project", "Launch", "Notes", "Spring", "Autumn"]);
  expect(screen.getByRole("button", { name: "2 paused" }).closest("section")!.nextElementSibling).toBe(head("Spring").closest("section"));
  fireEvent.click(screen.getByRole("button", { name: "2 paused" }));
  expect(heads()).toEqual(["No project", "Launch", "Notes"]);
});

it("lists a finished project under Show finished, and at once while a thread of it works or is open", () => {
  const view = show(rows);
  expect(heads()).not.toContain("Shipped");
  view.unmount();
  saveFinished("sidebar", "job:lab", true);
  show(rows).unmount();
  saveFinished("sidebar", "job:lab", false);
  show(rows.map(each => each.title === "In shipped" ? row("In shipped", "p-shipped", running) : each));
  expect(heads()).toEqual(["No project", "Launch", "Notes", "Shipped"]);
  cleanup();
  show(rows, standing, "In spring");
  expect(heads()).toEqual(["No project", "Launch", "Notes", "Spring"]);
  expect(screen.getByRole("button", { name: "1 paused" })).toBeTruthy();
});

it("puts the finished projects behind a line of their own, after the paused line, once he asks for finished threads", () => {
  saveFinished("sidebar", "job:lab", true);
  show(rows);
  expect(heads()).toEqual(["No project", "Launch", "Notes"]);
  const section = (name: string) => screen.getByRole("button", { name }).closest("section")!;
  expect(section("2 paused").previousElementSibling).toBe(head("Notes").closest("section"));
  expect(section("2 paused").nextElementSibling).toBe(section("1 finished"));
  fireEvent.click(screen.getByRole("button", { name: "1 finished" }));
  expect(heads()).toEqual(["No project", "Launch", "Notes", "Shipped"]);
  expect(section("1 finished").nextElementSibling).toBe(head("Shipped").closest("section"));
  fireEvent.click(screen.getByRole("button", { name: "2 paused" }));
  expect(heads()).toEqual(["No project", "Launch", "Notes", "Spring", "Autumn", "Shipped"]);
  // Each line stands before the projects it lists.
  expect(section("2 paused").nextElementSibling).toBe(head("Spring").closest("section"));
  expect(section("1 finished").previousElementSibling).toBe(head("Autumn").closest("section"));
});

it("shows the finished line even with nothing paused, so a finished project never reads as live", () => {
  saveFinished("sidebar", "job:lab", true);
  show(rows, standing.filter(project => !["spring", "autumn"].includes(project.id)));
  expect(screen.queryByRole("button", { name: /paused$/ })).toBeNull();
  expect(screen.getByRole("button", { name: "1 finished" }).closest("section")!.previousElementSibling).toBe(head("Notes").closest("section"));
});

it("hides a live project whose threads are all finished, as a repo at rest, and lists it with its count under Show finished", () => {
  const rested = rows.map(each => each.title === "In notes" ? row("In notes", "p-notes") : each);
  show(rested);
  expect(heads()).toEqual(["No project", "Launch"]);
  cleanup();
  saveFinished("sidebar", "job:lab", true);
  show(rested);
  expect(heads()).toEqual(["No project", "Launch", "Notes"]);
  expect(head("Notes").querySelector(".font-semibold + span")?.textContent).toBe("1");
  expect(head("Notes").getAttribute("aria-expanded")).toBe("true");
  expect(head("Notes").querySelector("svg:last-child")).not.toBeNull();
});

it("draws a live project with no threads at all as its name alone, and a press on it starts its first thread", () => {
  const start = vi.fn(() => "draft");
  vi.spyOn(workStartPort, "get").mockReturnValue(start);
  vi.spyOn(registry, "link").mockReturnValue({ connected: true } as never);
  show(rows.filter(each => each.title !== "In launch"));
  expect(heads()).toEqual(["No project", "Launch", "Notes"]);
  const launch = head("Launch");
  expect(launch.closest("section")?.dataset.fold).toBe("closed");
  expect(launch.getAttribute("aria-expanded")).toBeNull();
  expect(launch.querySelector(".font-semibold + span")).toBeNull();
  fireEvent.click(launch);
  expect(projectSide.get("job:lab").folds).toEqual({});
  // Launch's draft opens in its own row of its home repo, as New thread starts a project's draft.
  expect(start).toHaveBeenCalledExactlyOnceWith("p-launch", "/web");
  // A paused project with no threads stays out, as does the workspace's own section with none.
  expect(screen.getByRole("button", { name: "2 paused" })).toBeTruthy();
  cleanup();
  show(rows.filter(each => !["In launch", "In spring", "Loose", "In old"].includes(each.title)));
  expect(heads()).toEqual(["Launch", "Notes"]);
  expect(screen.getByRole("button", { name: "1 paused" })).toBeTruthy();
});

it("holds the column in its bones while a new computer reads a job's list for the first time", () => {
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request: () => new Promise(() => {}), onPush: () => () => {} } as never);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { transport: "open" }]]) as never);
  const job = identity.tabs.find(tab => tab.key === "job:lab")!.job!;
  expect(job.home?.environmentId).toBe("box");
  resetProjectsForTest();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  show(rows, null);
  expect(screen.getByRole("status").textContent).toBe("Loading threads");
  expect(heads()).toEqual([]);
  cleanup();
  // A list kept from before draws at once while the new read is on its way.
  show(rows);
  expect(heads()).toEqual(["No project", "Launch", "Notes"]);
  link.mockRestore();
});

it("keeps a project section's fold and place in this window's storage, never in the synced layout", async () => {
  show(rows);
  fireEvent.click(head("Launch"));
  expect(head("Launch").closest("section")?.dataset.fold).toBe("running");
  expect(projectSide.get("job:lab").folds).toEqual({ launch: "running" });
  fireEvent.contextMenu(head("Notes"));
  // A project's heading holds its fold and its place, and no repo's rows.
  expect(await screen.findByRole("menu", { name: "Notes project options" })).toBeTruthy();
  expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["Move up", "Move down"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Move up" }));
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(heads()).toEqual(["No project", "Notes", "Launch"]);
  expect(projectSide.get("job:lab").order.slice(0, 3)).toEqual(["job:lab", "notes", "launch"]);
  expect(workspaceLayout.getSnapshot().side?.("job:lab")).toEqual({ order: [], folds: {} });
});

it("opens a tab of six or more live sections on what runs alone", () => {
  const many = Array.from({ length: 6 }, (_, index) => made("p" + index, "Project " + index, "row-" + index));
  vi.spyOn(workspaceStore, "getSnapshot");
  putProjects("job:lab", list(many));
  cleanup();
  const real = workspaceStore.getSnapshot();
  const projects = many.map(({ members }) => ({ id: members[0].rowId!, environmentId: "box", workspaceId: "web", linkId: members[0].ref }));
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => ({ ...real, projects: projects as unknown as typeof real.projects }));
  const host = { host: "box", state: "online", name: "Box", environmentId: "box", asOf: 100 } as const;
  const snap = { version: 1 as const, revision: 1, hosts: [host], rows: many.map((_, index) => row("T" + index, "row-" + index, index ? { status: "queued" } : running)) };
  render(<Sidebar ports={{
    identity, getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }), navigate: vi.fn(), openThread: vi.fn(),
    interest: vi.fn(() => vi.fn()), activity: { getSnapshot: () => snap }, results: { getSnapshot: () => NO_PINS },
  } as unknown as FramePorts} />);
  expect(head("Project 0").closest("section")?.dataset.fold).toBe("running");
  cleanup();
  // Sections with nothing to show are not counted: four with threads open in full.
  const four = { ...snap, rows: snap.rows.slice(0, 4) };
  render(<Sidebar ports={{
    identity, getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "job:lab" }), navigate: vi.fn(), openThread: vi.fn(),
    interest: vi.fn(() => vi.fn()), activity: { getSnapshot: () => four }, results: { getSnapshot: () => NO_PINS },
  } as unknown as FramePorts} />);
  expect(head("Project 0").closest("section")?.dataset.fold).toBe("open");
  expect(head("Project 5").closest("section")?.dataset.fold).toBe("closed");
});

it("names its project on a row in the group of what needs him, and nothing for the workspace's own", () => {
  show([row("Ask launch", "p-launch", { needsYou: true }), row("Ask loose", null, { needsYou: true })]);
  const needs = document.querySelector<HTMLElement>("section[data-needs]")!;
  const line = (title: string) => [...needs.querySelectorAll<HTMLElement>(".local-thread")].find(el => el.querySelector(".local-title")?.textContent === title)!;
  expect(line("Ask launch").textContent).toContain("Launch");
  expect(line("Ask launch").querySelector("[data-project-mark]")?.getAttribute("data-project-mark")).toBe("code:box:web");
  expect(line("Ask loose").textContent).not.toContain("No project");
});

it("in a flipped workspace, a heading's menu opens its project's sheet and starts a thread in its place", async () => {
  putOneKind("job:lab", true);
  shell();
  const newThread = vi.fn();
  show(rows, standing, undefined, { newThread });
  // A project with no repo and nothing to mirror has nowhere to start; its sheet says so.
  fireEvent.contextMenu(head("Notes"));
  await screen.findByRole("menu", { name: "Notes project options" });
  expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["Project settings…", "Move up", "Move down"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Project settings…" }));
  const sheet = await screen.findByRole("dialog", { name: "Notes" });
  expect(sheet.querySelector("[data-project-repo]")?.textContent).toBe("None");
  cleanup();
  show(rows, standing, undefined, { newThread });
  fireEvent.contextMenu(head("Launch"));
  await screen.findByRole("menu", { name: "Launch project options" });
  expect(screen.getAllByRole("menuitem").map(item => item.textContent).slice(0, 2)).toEqual(["New thread", "Project settings…"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Project settings…" }));
  expect((await screen.findByRole("dialog", { name: "Launch" })).querySelector("[data-project-repo]")?.textContent).toBe("WEB");
  cleanup();
  // With no shell to start in, the workspace's own New thread falls back to today's door.
  vi.spyOn(workStartPort, "get").mockReturnValue(null);
  show(rows, standing, undefined, { newThread });
  fireEvent.contextMenu(head("No project"));
  await screen.findByRole("menu");
  fireEvent.click(screen.getByRole("menuitem", { name: "New thread" }));
  expect(newThread).toHaveBeenCalledTimes(1);
});

it("names where New thread starts: the shown thread's project in a flipped workspace, else plain New thread", () => {
  vi.spyOn(sessionStore, "metaOf").mockImplementation(id => (id === "In launch" ? { environmentId: "box", projectId: "p-launch" } : undefined) as never);
  const newThread = vi.fn();
  const name = () => document.querySelector(".local-new")?.getAttribute("aria-label");
  show(rows, standing, "In launch", { newThread });
  expect(name()).toBe("New thread");
  cleanup();
  putOneKind("job:lab", true);
  show(rows, standing, "In launch", { newThread });
  expect(name()).toBe("New thread in Launch");
  // his limit switched on (or read back as stored) moves the mounted button's name at once, and back
  act(() => putOneKind("job:lab", false));
  expect(name()).toBe("New thread");
  act(() => putOneKind("job:lab", true));
  expect(name()).toBe("New thread in Launch");
  cleanup();
  show(rows, standing, "Loose", { newThread });
  expect(name()).toBe("New thread");
  cleanup();
  show(rows, standing, undefined, { newThread });
  expect(name()).toBe("New thread");
});

it("starts a thread from the + beside a project's heading, there and without a fold", () => {
  const start = shell();
  show(rows);
  const button = plus("Launch")!;
  expect(button.getAttribute("aria-label")).toBe("New thread in Launch");
  // Beside the heading's button, never in it.
  expect(button.closest("button.local-section")).toBeNull();
  fireEvent.click(button);
  expect(start).toHaveBeenCalledExactlyOnceWith("p-launch", "/web");
  expect(head("Launch").closest("section")?.dataset.fold).toBe("open");
  expect(projectSide.get("job:lab").folds).toEqual({});
  // The workspace's own section starts at the workspace, and is named by it.
  fireEvent.click(screen.getByRole("button", { name: "New thread in Lab" }));
  expect(start).toHaveBeenLastCalledWith(null, "/job");
});

it("drags a section by its heading and never by its +, and a drag presses no +", () => {
  const start = shell();
  show(rows);
  const drag = (from: HTMLElement) => {
    from.setPointerCapture = vi.fn();
    fireEvent.pointerDown(from, { button: 0, pointerId: 1, pointerType: "mouse", clientX: 5, clientY: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 5, clientY: 60 });
    const dragged = from.closest("section")!.className.includes("z-10");
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 5, clientY: 60 });
    return dragged;
  };
  expect(drag(plus("Launch")!)).toBe(false);
  expect(drag(head("Launch"))).toBe(true);
  expect(start).not.toHaveBeenCalled();
});

it.each([true, false])("draws the + exactly where the menu holds New thread, with one kind of thread %s", async oneKind => {
  putOneKind("job:lab", oneKind);
  shell();
  show(rows);
  // Notes has no repo and nothing to mirror: nowhere to start.
  for (const [name, starts] of [["No project", true], ["Launch", true], ["Notes", false]] as const) {
    expect(!!plus(name), name).toBe(starts);
    expect((await menuOf(name)).includes("New thread"), name).toBe(starts);
  }
  // A title filter takes the folds away and leaves both.
  fireEvent.change(screen.getByLabelText("Filter activity by title"), { target: { value: "launch" } });
  expect(plus("Launch")).not.toBeNull();
  expect(await menuOf("Launch")).toEqual(["New thread", ...(oneKind ? ["Project settings…"] : [])]);
});

it("draws no + and no New thread while no computer in reach can start one", async () => {
  putOneKind("job:lab", true);
  shell("reconnecting");
  show(rows);
  expect(document.querySelector(".local-start")).toBeNull();
  expect(await menuOf("Launch")).toEqual(["Project settings…", "Move up", "Move down"]);
  expect(await menuOf("No project")).toEqual(["Move up", "Move down"]);
});

it("reaches the + by Tab and keeps it out of the arrow keys' order", () => {
  shell();
  show(rows);
  expect(plus("Launch")!.tabIndex).toBe(0);
  const first = screen.getByText("In launch").closest<HTMLElement>("button")!;
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(document.activeElement).toBe(screen.getByText("In notes").closest("button"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(document.activeElement).toBe(first);
});
