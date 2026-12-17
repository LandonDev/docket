// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeTasksClient } from "work-kit/views";
import { tooltipChunk } from "../../components/ui/tooltip";
import { IDLE_STATUS, registry } from "../../lib/connection";
import { HELLO } from "../../lib/connection/testing";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { choose, stillChosen, openWorkView, setWorkOn, workEnterPort, workOpenPort, workSwitch, workViewNow } from "../../lib/workSwitch";
import { newTab, newFileTab } from "../../lib/layout";
import * as scheme from "../../lib/placeScheme";
import { changeChats, enterSavedView, enterWorkPage } from "../switch/places";
import { placeState } from "../../lib/placeScheme";
import { newSession } from "../../lib/session";
import { initialWorkspaceTabsState, workspace, workspaceTabsStore } from "../../stores/workspace";
import { fileDestination, fileWorkDraft, parkForeignWorkPane, project, projectStore } from "../../stores/project";
import { shell } from "../../stores/shell";
import { goTo, openToday } from "../../work/today/open";
import { Tasks } from "../../work/tasks/TasksView";
import * as native from "../navigation/native";
import { openNative, loadThreadOwner, hostOf, provisional } from "../navigation/native";
import { usePlaces } from "../navigation/usePlaces";
import { refKey, validRoute } from "../navigation/routes";
import { foreignWorkPane } from "../switch/paneOwnership";
import { EmptyWorkPane } from "./Mount";
import Frame, { canEscape } from "./Frame";
import { groupedRows } from "./rows";
import { readFileSync } from "node:fs";
import { hostHint, visibleRows } from "./WorkspaceRow";

const target = { host: "box", workspaceId: "job" };
const job = { id: "job", path: "/job", name: "Operations", kind: "work", sector: "purdue", git: false, createdAt: 1 };
const repo = { id: "repo", path: "/repo", name: "Repository", git: true, createdAt: 2 };
const actions = {
  restore: vi.fn(),
  thread: vi.fn(async () => {}),
  activateTab: vi.fn(),
  chats: vi.fn(),
  workChats: vi.fn(),
  back: vi.fn(),
  newThread: vi.fn(),
  draft: vi.fn(),
};
const props = { actions, backRef: { current: null }, navigationOpen: false, showNavigation: vi.fn(), park: vi.fn() };
const online = { ...IDLE_STATUS, transport: "open" as const, fresh: true, lastHello: { ...HELLO, environmentId: "box" } };
const thread = { host: "box", sessionId: "linked" };

function mockTabs() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.matches(".one-sample, .one-sample-more") ? 100 : 600, 32);
  });
}

beforeEach(() => {
  mockTabs();
  const statuses = new Map([["box", online]]);
  vi.spyOn(registry, "statuses").mockReturnValue(statuses);
  vi.spyOn(registry, "statusOf").mockReturnValue(online);
  vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "Box", routes: [], credentialRef: null });
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo], projects: [] }]);
  setWorkOn("box", true);
  project.setProjectCwd(job.path);
  sessionStore.hydrate([
    {
      environmentId: "box",
      sessions: [
        {
          id: "linked",
          workspaceId: job.id,
          provider: "codex",
          title: "Review schedule",
          scope: "work",
          cwd: job.path,
          status: "idle",
          threadType: "chat",
          updatedAt: 1,
          createdAt: 1,
          parentId: null,
          projectId: null,
          archived: false,
        } as never,
      ],
    },
  ]);
});

afterEach(() => {
  cleanup();
  placeState.pending = null;
  workspaceTabsStore.setState(initialWorkspaceTabsState(), true);
  sessionStore.reset();
  shell.closeOverlays();
  workOpenPort.set(null);
  workEnterPort.set(null);
  workSwitch.reset();
  workspaceStore.reset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

it("opens native Tasks and its existing linked thread without starting a second thread", async () => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  expect(workViewNow()).toEqual({ workspaceId: job.id, view: "tasks" });
  workOpenPort.set(actions.thread);
  render(
    <Tasks
      client={fakeTasksClient([{ _id: "task", title: "Review the schedule", sector: "purdue", status: "todo" }])}
      useThread={(id) => (id === "task" ? "linked" : null)}
      startThread={actions.newThread}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Open thread" }));
  expect(actions.thread).toHaveBeenCalledWith("linked");
  expect(actions.newThread).not.toHaveBeenCalled();
  expect(actions.draft).not.toHaveBeenCalled();
});

it("restores a consumed task on workspace entry, while a direct page ignores memory", () => {
  const route = { version: 1, kind: "workspace", target } as const;
  const last = () => ({ ...target, page: { view: "tasks", task: "id" } });
  expect(openNative(route, actions, null, last)).toBeNull();
  expect(workViewNow()?.task).toBe("id");
  openNative({ ...route, kind: "page", page: { view: "agenda", event: "event" } }, actions, null, last);
  expect(workViewNow()).toEqual({ workspaceId: "job", view: "agenda", event: "event" });
  expect(openNative({ ...route, kind: "page", page: { view: "removed" } }, actions, null, last)).toBeTruthy();
  expect(actions.draft).not.toHaveBeenCalled();
});

it("guards the native target, scopes and exact anchor", () => {
  const last = () => ({ ...target, threadId: "linked" });
  const route = { version: 1, kind: "workspace", target } as const;
  openNative(route, actions, null, last);
  expect(actions.thread).toHaveBeenCalledWith("linked", undefined, undefined, expect.objectContaining({ id: job.id }));
  openNative({ version: 1, kind: "thread", thread, anchor: 23 }, actions, null, last);
  expect(actions.thread).toHaveBeenLastCalledWith("linked", 23, undefined, expect.objectContaining({ id: job.id }));
  expect(openNative({ version: 1, kind: "thread", thread: { ...thread, host: "mac" } }, actions, null, last)).toBeTruthy();
  expect(openNative({ ...route, target: { ...target, projectId: "wrong" } }, actions, null, last)).toBeTruthy();
  expect(openNative(route, actions, null, last, { resolveTarget: () => ({ status: "denied" }) } as never)).toBeTruthy();
  expect(actions.thread).toHaveBeenCalledTimes(2);
  for (const scope of ["global", "work"] as const) openNative({ version: 1, kind: "chats", scope, target: null }, actions, null, last);
  expect(actions.chats).toHaveBeenCalledOnce();
  expect(actions.workChats).toHaveBeenCalledOnce();
  openNative(
    { version: 1, kind: "chats", scope: "workspace", target: { ...target, workspaceId: "repo", projectId: null } },
    actions,
    null,
    last,
  );
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "box", workspaceId: repo.id, projectId: null, cwd: repo.path });
});

it("keeps a failed destination through Retry, then opens that exact workspace", async () => {
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", { ...online, transport: "offline" }]]));
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Operations on Box/ }));
  expect(screen.getByRole("alert").textContent).toContain("offline");
  expect(actions.thread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledWith("box");
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", online]]));
  frame.rerender(<Frame {...props} />);
  await waitFor(() => expect(actions.thread).toHaveBeenCalledWith("linked", undefined, expect.any(Number), expect.objectContaining({ id: job.id })));
});

it("supports keyboard workspace navigation, Space preview and instant full open with focus return", async () => {
  render(<Frame {...props} />);
  const home = screen.getByRole("button", { name: "Chats" });
  home.focus();
  fireEvent.keyDown(home, { key: "ArrowRight" });
  expect(document.activeElement?.textContent).toContain("Operations");
  fireEvent.keyDown(document.activeElement!, { key: "Home" });
  expect(document.activeElement).toBe(home);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const row = screen.getByRole("button", { name: /Review schedule/ });
  row.focus();
  fireEvent.keyDown(row, { key: " " });
  expect(actions.thread).not.toHaveBeenCalled();
  expect(screen.getByText("Open thread")).toBeTruthy();
  fireEvent.keyDown(row, { key: "Escape" });
  await act(async () => {
    fireEvent.click(row);
  });
  expect(actions.thread).toHaveBeenCalledWith("linked", undefined, expect.any(Number), expect.objectContaining({ id: job.id }));
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to Overview" }));
  expect(document.activeElement).toBe(row);
  const edit = document.createElement("textarea");
  document.body.appendChild(edit);
  fireEvent.keyDown(edit, { key: "Escape" });
  edit.remove();
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  expect(canEscape(new KeyboardEvent("keydown", { key: "Escape", isComposing: true }))).toBe(false);
  await act(async () => {
    await tooltipChunk.load();
    openWorkView(null);
  });
});

it.each(["Close", "Escape"])("returns keyboard focus to the row on preview %s", command => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const row = screen.getByRole("button", { name: /Review schedule/ });
  row.focus();
  fireEvent.keyDown(row, { key: " " });
  const close = screen.getByRole("button", { name: "Close" });
  close.focus();
  if (command === "Escape") fireEvent.keyDown(close, { key: "Escape" });
  else fireEvent.click(close);
  expect(document.activeElement).toBe(row);
  expect(screen.queryByText("Open thread")).toBeNull();
});

it("returns focus to the thread row after opening its preview button", async () => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const row = screen.getByRole("button", { name: /Review schedule/ });
  row.focus();
  fireEvent.keyDown(row, { key: " " });
  const open = screen.getByRole("button", { name: "Open thread" });
  open.focus();
  await act(async () => { fireEvent.click(open); });
  fireEvent.click(screen.getByRole("button", { name: "Back to Overview" }));
  expect(document.activeElement).toBe(row);
});

it("hides locally archived workspaces until the native rail restores them", async () => {
  const { archiveProject, loadArchivedProjects, rememberProject } = await import("../../lib/recents");
  render(<Frame {...props} />);
  const row = () => screen.queryByRole("button", { name: /Repository on/ });
  expect(row()).toBeTruthy();
  act(() => project.setRecents(archiveProject(repo.path)));
  expect(row()).toBeNull();
  expect(loadArchivedProjects().map(item => item.path)).toContain(repo.path);
  expect(actions.thread).not.toHaveBeenCalled();
  act(() => project.setRecents(rememberProject(repo.path)));
  expect(row()).toBeTruthy();
});

it("keeps the real workspace label on an Overview thread after a local archive", async () => {
  const { archiveProject } = await import("../../lib/recents");
  project.setProjectCwd(repo.path);
  project.setRecents(archiveProject(job.path));
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  expect(screen.getByRole("button", { name: /Review schedule/ }).textContent).toContain(job.name);
});

it("drops a pending workspace change when the frame unmounts on switch-off", () => {
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { placeState.pending = run; });
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Repository on/ }));
  expect(placeState.pending).toBeTruthy();
  frame.unmount();
  placeState.pending?.();
  expect(actions.draft).not.toHaveBeenCalled();
});

it("reserves space for whole tabs and puts only the selected workspace in the Tab order", () => {
  render(<Frame {...props} />);
  const selected = screen.getByRole("button", { name: /Operations on/ });
  expect(selected.getAttribute("aria-current")).toBe("true");
  const nav = selected.closest("nav")!;
  expect(Array.from(nav.querySelectorAll("button")).filter(b => b.tabIndex === 0)).toEqual([selected]);
  expect(selected.querySelector("[data-tab-name]")).toBeTruthy();
  expect(document.querySelector(".one-back")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Repository on/ }).querySelector("[data-tab-name]")).toBeTruthy();
});

describe("computer hints for same-name workspaces with the same glyph", () => {
  const copy = (host: string, hostName: string, count: number) => ({
    label: "Docket",
    target: { host, workspaceId: String(count) },
    hostName,
    glyph: "Docket",
    count,
    offline: false,
  });
  const build = [copy("box", "Build server", 22), copy("box", "Build server", 11)];

  it("adds no hint for multiple rows on one computer", () => {
    expect(build.map(row => hostHint(row, build))).toEqual(["", ""]);
  });

  it("uses one initial per computer even when its workspace repeats", () => {
    const peers = [...build, copy("mac", "Laptop", 3)];
    expect(peers.map(row => hostHint(row, peers))).toEqual(["B", "B", "L"]);
  });

  it("keeps fallback letters distinct from initials, counts and each other after reordering", () => {
    const peers = [...build, copy("b", "Backup", 4), copy("a", "Archive", 5), copy("n", "123", 6)];
    const hints = peers.map(row => hostHint(row, peers));
    expect(hints[0]).toBe(hints[1]);
    expect(hints[3]).toBe("A");
    expect(new Set(hints).size).toBe(4);
    for (const hint of hints) expect(hint).toMatch(/^[A-Z]$/);
    expect(peers.map(row => hostHint(row, [...peers].reverse()))).toEqual(hints);
  });

  it("keeps assigning letters when more than 26 computers have identical names", () => {
    const peers = Array.from({ length: 28 }, (_, i) => copy(String(i), "Office", i));
    const hints = peers.map(row => hostHint(row, peers));
    expect(new Set(hints).size).toBe(peers.length);
    for (const hint of hints) expect(hint).toMatch(/^[A-Z]+$/);
  });
});

it("keeps the active copy visible in a narrow window and groups only catalog copies", () => {
  const rows = ["box", "mac", "linux"].map((host) => ({
    label: "Same name",
    target: { ...target, host },
    glyph: host,
    hostName: host,
    offline: false,
    count: 1,
  }));
  expect(hostHint(rows[0], rows)).toBe("B");
  const twins = rows.map(row => ({ ...row, hostName: "Office" }));
  expect(new Set(twins.map(row => hostHint(row, twins))).size).toBe(3);
  const key = refKey(rows[2]!.target);
  expect(visibleRows(rows, key, 160, [90, 90, 90], 48)).toEqual([rows[2]]);
  expect(visibleRows(rows, key, 235, [90, 90, 90], 48)).toEqual([rows[2]]);
  expect(visibleRows(rows, key, 236, [90, 90, 90], 48)).toEqual(rows.slice(1));
  expect(visibleRows(rows, key, 278, [90, 90, 90], 48)).toEqual(rows);
  expect(groupedRows(rows, undefined, key)).toEqual(rows);
  const grouped = groupedRows(
    rows,
    { workspaces: [], repos: [{ label: "Shared", copies: rows.slice(1).map((r) => r.target) }] } as never,
    key,
  );
  expect(grouped).toHaveLength(2);
  expect(grouped[0]).toMatchObject({ label: "Shared", count: 2, target: rows[2]!.target });
});

it("uncovers a native search shortcut even when Overview has parked the board", () => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  act(() => shell.openSearchView());
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
  expect(props.park).toHaveBeenLastCalledWith(false);
});

it.each(["host", "workspace", "path", "offline", "project", "archive", "provider", "draft", "unchanged"])(
  "rechecks the selected copy before committing a delayed draft (%s)",
  async change => {
    const { archiveProject } = await import("../../lib/recents");
    const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
    const box = { ...repo, linkId: "linked-repo" };
    const code = { id: "p", name: "Code", workspaceId: box.id, cwd: box.path, linkId: "shared" };
    const hydrate = (environmentId = "box", w = box, projects = [code]) =>
      workspaceStore.hydrate([{ environmentId, workspaces: [w], projects: projects as never }]);
    hydrate();
    const route = { kind: "workspace", version: 1, target: { host: "box", workspaceId: repo.id, projectId: code.id } } as const;
    const resolveTarget = vi.fn(() => ({ status: "ready", environmentId: "box", ...route.target }));
    let commit!: () => void;
    vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { commit = run; });
    expect(openNative(route, actions, null, () => undefined, { resolveTarget } as never)).toBeNull();
    expect(actions.draft).not.toHaveBeenCalled();
    if (change === "host") {
      workspaceStore.reset();
      hydrate("mac");
    }
    if (change === "workspace") hydrate("box", { ...box, id: "other" });
    if (change === "path") hydrate("box", { ...box, path: "/moved" });
    if (change === "offline") vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
    if (change === "project") hydrate("box", box, []);
    if (change === "archive") archiveProject(box.path);
    if (change === "provider") resolveTarget.mockReturnValue({ status: "denied" } as never);
    if (change === "draft") {
      const mac = newSession("mac", "codex", "/mac", undefined, undefined, { workspaceId: "other", projectId: "macCode" });
      vi.spyOn(projectDrafts, "get").mockReturnValue({ ...draftPicks(mac), segments: [{ text: "private" }] } as never);
    }
    commit();
    expect(actions.draft).toHaveBeenCalledTimes(change === "unchanged" ? 1 : 0);
    expect(projectStore.getState().projectCwd).toBe(change === "unchanged" ? repo.path : job.path);
  },
);

it("keeps a delayed page and an ordinary workspace on the selected host and reports a late disconnect", () => {
  let commit!: () => void;
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { commit = run; });
  project.setProjectCwd(repo.path);
  render(<Frame {...props} />);
  const open = () => fireEvent.click(screen.getByRole("button", { name: /Operations on Box/ }));
  openNative({ kind: "page", version: 1, target, page: { view: "tasks" } }, actions, null, () => undefined);
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  act(() => commit());
  expect(workViewNow()).toBeNull();
  vi.mocked(registry.statusOf).mockReturnValue(online);
  open();
  expect(actions.thread).not.toHaveBeenCalled();
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  act(() => commit());
  expect(screen.getByRole("alert").textContent).toContain("offline");
  expect(actions.thread).not.toHaveBeenCalled();
  expect(projectStore.getState().projectCwd).toBe(repo.path);
});

it("keeps a selected linked checkout on its own host, including when the optional resolver fails", () => {
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [{ ...repo, linkId: "shared" }], projects: [] }]);
  const route = { version: 1, kind: "workspace", target: { ...target, workspaceId: "repo" } } as const;
  const other = { resolveTarget: () => ({ status: "ready", ...route.target, environmentId: "mac" }) };
  expect(openNative(route, actions, null, () => undefined, other as never)).toBeTruthy();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(actions.draft).not.toHaveBeenCalled();
  const broken = {
    resolveTarget: () => {
      throw Error("provider failed");
    },
  };
  expect(openNative(route, actions, null, () => undefined, broken as never)).toBeNull();
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "box", workspaceId: repo.id, projectId: null, cwd: repo.path });
  expect(actions.thread).not.toHaveBeenCalled();
});

it("checks a cold thread against the named computer and leaves provisional hosts out of saved places", async () => {
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([registry.environment("box")!]);
  const ensure = vi.spyOn(sessionStore, "ensureMeta").mockResolvedValue({ environmentId: "other" } as never);
  const cold = { host: "box", sessionId: "cold" };
  expect(await loadThreadOwner(cold, null)).toBe(false);
  expect(ensure).toHaveBeenCalledWith("cold", "box");
  ensure.mockResolvedValue({ environmentId: "box" } as never);
  expect(await loadThreadOwner(cold, null)).toBe(true);
  expect(provisional(hostOf("local", undefined, null))).toBe(true);
  expect(loadThreadOwner({ ...cold, host: hostOf("web", undefined, null) }, null)).toBeNull();
});

it("respects missing copies, permits a verified native copy on older hosts and rejects an ambiguous path", () => {
  const route = { version: 1, kind: "workspace", target } as const;
  const provider = (status: string) => ({ resolveTarget: () => ({ status }) }) as never;
  expect(openNative(route, actions, null, () => undefined, provider("missing"))).toBeTruthy();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(openNative(route, actions, null, () => undefined, provider("unsupported"))).toBeNull();
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [job], projects: [] },
    { environmentId: "mac", workspaces: [{ ...job, id: "copy" }], projects: [] },
  ]);
  const other = { host: "mac", workspaceId: "copy" };
  const collision = openNative({ ...route, target: other }, actions, null, () => undefined);
  expect(collision?.reason).toContain("share this folder path");
  expect(actions.draft).not.toHaveBeenCalled();
});

it("leaves Escape to a driven screen and uncovers native dialogs and new drafts", () => {
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const driven = document.createElement("div");
  driven.dataset.driving = "";
  document.body.appendChild(driven);
  fireEvent.keyDown(driven, { key: "Escape" });
  driven.remove();
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  frame.rerender(<Frame {...props} nativeOverlay />);
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
  const close = vi.spyOn(shell, "closeOverlays");
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  expect(close).toHaveBeenCalled();
  expect(actions.newThread).toHaveBeenCalled();
});

it("never borrows a linked draft from the other connected project copy", async () => {
  const { projectDrafts } = await import("../../lib/projectDrafts");
  const code = { id: "code", name: "Code", linkId: "shared", workspaceId: repo.id, cwd: repo.path };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [repo], projects: [code as never] },
    {
      environmentId: "mac",
      workspaces: [{ ...repo, path: "/other", id: "copy" }],
      projects: [{ ...code, workspaceId: "copy", id: "macCode", cwd: "/other" } as never],
    },
  ]);
  const route = { version: 1, kind: "workspace", target: { host: "box", workspaceId: repo.id, projectId: code.id } } as const;
  const draft = vi
    .spyOn(projectDrafts, "get")
    .mockReturnValue({ id: "unsent", environmentId: "mac", projectId: "macCode", workspaceId: "copy" } as never);
  expect(openNative(route, actions, null, () => undefined)?.reason).toContain("another computer");
  expect(actions.draft).not.toHaveBeenCalled();
  draft.mockReturnValue(undefined);
  expect(openNative(route, actions, null, () => undefined)).toBeNull();
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "box", workspaceId: repo.id, projectId: "code", cwd: repo.path });
});

it("returns to the remembered project draft when no live thread remains on a linked copy", async () => {
  const { projectDrafts } = await import("../../lib/projectDrafts");
  const code = { id: "p", name: "Code", workspaceId: repo.id, cwd: repo.path };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [{ ...repo, linkId: "shared" }], projects: [code as never] }]);
  vi.spyOn(projectDrafts, "get").mockReturnValue({ id: "unsent", environmentId: "box", workspaceId: repo.id, projectId: "p" } as never);
  const copy = { host: "box", workspaceId: repo.id };
  expect(openNative({ version: 1, kind: "workspace", target: copy }, actions, null, () => ({ ...copy, projectId: "p" }))).toBeNull();
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "box", workspaceId: repo.id, projectId: "p", cwd: repo.path });
});

it("keeps the environment for an offline thread whose metadata has not loaded", () => {
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([registry.environment("box")!]);
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  const cold = { host: "box", sessionId: "not-loaded" };
  expect(loadThreadOwner(cold, null)).toBeNull();
  expect(openNative({ version: 1, kind: "thread", thread: cold }, actions, null, () => undefined)).toMatchObject({ environmentId: "box" });
  expect(actions.thread).not.toHaveBeenCalled();
});

it("does not signal an uncovered frame between Overview and Activity", async () => {
  const { frameCovered, onCoverChange } = await import("../switch/cover");
  const transitions: boolean[] = [];
  const off = onCoverChange(() => transitions.push(frameCovered()));
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  frame.rerender(<Frame {...props} navigationOpen />);
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  expect(transitions).toEqual([true]);
  frame.unmount();
  off();
  expect(transitions).toEqual([true, false]);
});

it("keeps Escape for the active popup but not a Files list mounted behind Overview", () => {
  render(
    <>
      <div data-parked>
        <div role="listbox" aria-label="Files" />
      </div>
      <Frame {...props} />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const row = screen.getByRole("button", { name: /Review schedule/ });
  fireEvent.keyDown(row, { key: " " });
  const portal = document.createElement("div");
  portal.dataset.baseUiPortal = "";
  portal.innerHTML = '<div role="listbox"></div>';
  document.body.appendChild(portal);
  fireEvent.keyDown(row, { key: "Escape" });
  portal.remove();
  expect(screen.getByText("Open thread")).toBeTruthy();
  fireEvent.keyDown(row, { key: "Escape" });
  expect(screen.queryByText("Open thread")).toBeNull();
  fireEvent.keyDown(row, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it.each(["Escape", "Back", "Cancel"])("cancels a delayed owner lookup with %s", async (action) => {
  let finish!: (value: boolean) => void;
  const request = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const load = vi.spyOn(native, "loadThreadOwner").mockReturnValueOnce(request);
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  expect(screen.queryByText("Opening thread")).toBeNull();
  expect((await screen.findByRole("status", { name: "Opening thread" })).closest(".one-notice")).toBeTruthy();
  if (action === "Escape") fireEvent.keyDown(window, { key: "Escape" });
  else fireEvent.click(screen.getByRole("button", { name: action }));
  await act(async () => finish(true));
  expect(load).toHaveBeenCalledOnce();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(screen.queryByText("Opening thread")).toBeNull();
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
});

it("retries a thread just once across status changes while its owner lookup runs", async () => {
  const down = { ...online, transport: "offline" as const };
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", down]]));
  vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const selected = screen.getByRole("button", { name: /Review schedule/ });
  selected.focus();
  fireEvent.click(selected);
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  fireEvent.click(retry);
  let finish!: (value: boolean) => void;
  const request = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const load = vi.spyOn(native, "loadThreadOwner").mockReturnValueOnce(request);
  vi.mocked(registry.statusOf).mockReturnValue(online);
  for (let i = 0; i < 3; i++) {
    vi.mocked(registry.statuses).mockReturnValue(new Map([["box", { ...online }]]));
    frame.rerender(<Frame {...props} />);
  }
  expect(load).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => finish(true));
  expect(actions.thread).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Back to Overview" }));
  expect(document.activeElement).toBe(selected);
});

it("keeps the old thread covered until the theme callback commits the new pane", async () => {
  const { frameCovered, onCoverChange } = await import("../switch/cover");
  const a = newTab("previous"),
    b = newTab("linked");
  sessionStore.mutate([
    { ...newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id }), id: "previous" },
    { ...newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id }), id: "linked" },
  ]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([a, b], a.id), true);
  project.setProjectCwd(repo.path);
  const seen: string[] = [];
  const stop = onCoverChange(() => {
    if (!frameCovered()) seen.push(workspaceTabsStore.getState().activeTabId);
  });
  let release!: () => void;
  actions.thread.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    placeState.pending = () => {
      placeState.pending = null;
      project.setProjectCwd(job.path);
      workspace.setActiveTabId(b.id);
    };
  });
  try {
    render(<Frame {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
    const selected = screen.getByRole("button", { name: /Review schedule/ });
    selected.focus();
    fireEvent.click(selected);
    expect(frameCovered()).toBe(true);
    expect(seen).toEqual([]);
    expect(placeState.pending).toBeNull();
    await act(async () => release());
    expect(frameCovered()).toBe(true);
    expect(seen).toEqual([]);
    act(() => {
      placeState.pending?.();
    });
    expect(frameCovered()).toBe(false);
    expect(seen).toEqual([b.id]);
    fireEvent.click(screen.getByRole("button", { name: "Back to Overview" }));
    expect(document.activeElement).toBe(selected);
  } finally {
    stop();
  }
});

it("keeps the selected linked computer for a thread and the following workspace chat", () => {
  const a = { ...repo, linkId: "pair" };
  const b = { ...a, id: "mac-copy", path: "/mac" };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [a], projects: [] },
    { environmentId: "mac", workspaces: [b], projects: [] },
  ]);
  project.setProjectCwd(a.path);
  const copy = { host: "mac", workspaceId: b.id };
  const local = { ...newSession("mac", "codex", b.path, undefined, undefined, { workspaceId: b.id }), id: "in-copy" };
  sessionStore.mutate([local]);
  actions.thread.mockImplementationOnce(async () => {
    project.enterWorkspace(b.path);
    project.followWorkspace(b.path);
  });
  const tab = newTab(local.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  const places = renderHook(() => usePlaces());
  expect(places.result.current.target).toEqual(copy);
  expect(projectStore.getState().projectCwd).toBe(a.path);
  places.unmount();
  const remembered = () => ({ ...copy, threadId: local.id });
  expect(openNative({ version: 1, kind: "workspace", target: copy }, actions, null, remembered)).toBeNull();
  expect(actions.thread).toHaveBeenCalledWith(local.id, undefined, undefined, expect.objectContaining({ id: b.id }));
  expect(projectStore.getState().projectCwd).toBe(b.path);
  expect(
    openNative({ version: 1, kind: "chats", scope: "workspace", target: { ...copy, projectId: null } }, actions, null, remembered),
  ).toBeNull();
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "mac", workspaceId: b.id, projectId: null, cwd: b.path });
  expect(projectStore.getState().projectCwd).toBe(b.path);
});

it("cancels a retry when compact Activity takes over", () => {
  const down = { ...online, transport: "offline" as const };
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", down]]));
  vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Operations on Box/ }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  expect(screen.queryByRole("alert")).toBeNull();
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", online]]));
  frame.rerender(<Frame {...props} navigationOpen />);
  expect(actions.thread).not.toHaveBeenCalled();
});

it("returns focus to the workspace when dismissing an offline alert", () => {
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  render(<Frame {...props} />);
  const origin = screen.getByRole("button", { name: /Operations on Box/ });
  origin.focus();
  fireEvent.click(origin);
  const dismiss = screen.getByRole("button", { name: "Dismiss" });
  dismiss.focus();
  fireEvent.click(dismiss);
  expect(document.activeElement).toBe(origin);
});

it("opens the current thread even while an unrelated theme change is pending", async () => {
  sessionStore.mutate([{ ...newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id }), id: "linked" }]);
  const tab = newTab("linked");
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  placeState.pending = () => {};
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  });
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it.each(["work", "code"] as const)("keeps the previous page covered until %s Chats commits, and drops a stale commit", (kind) => {
  let commit!: () => void;
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => {
    commit = run;
  });
  const page = { workspaceId: job.id, view: "tasks" } as const;
  openWorkView(page);
  const enter = vi.fn();
  const chats = () => changeChats(true, kind, enter);
  const open = () =>
    openNative(
      { version: 1, kind: "chats", scope: kind === "code" ? "global" : "work", target: null },
      { ...actions, chats, workChats: chats },
      null,
      () => undefined,
    );
  open();
  expect(workViewNow()).toEqual(page);
  const latest = choose();
  commit();
  expect(stillChosen(latest, null, "")).toBe(true);
  expect(enter).not.toHaveBeenCalled();
  expect(workViewNow()).toEqual(page);
  open();
  expect(workViewNow()).toEqual(page);
  commit();
  expect(enter).toHaveBeenCalledOnce();
  expect(workViewNow()).toBeNull();
});

it("keeps native Chats behavior with the frame switched off", () => {
  const enter = vi.fn();
  const page = { workspaceId: job.id, view: "tasks" } as const;
  openWorkView(page);
  const active = choose();
  changeChats(false, "code", enter);
  expect(stillChosen(active, null, "")).toBe(true);
  expect(workViewNow()).toEqual(page);
  changeChats(false, "work", enter);
  expect(stillChosen(active, null, "")).toBe(false);
  expect(workViewNow()).toBeNull();
  expect(enter).toHaveBeenCalledTimes(2);
});

it("ignores reconnect if a newer native choice is still awaiting its own commit", () => {
  const down = { ...online, transport: "offline" as const };
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", down]]));
  vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Operations on Box/ }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  const active = choose();
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", online]]));
  frame.rerender(<Frame {...props} />);
  expect(stillChosen(active, null, "")).toBe(true);
  expect(actions.thread).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["Back", "Escape", "Cancel"])("keeps Overview open after %s cancels a delayed native thread open", async (how) => {
  let finish!: () => void;
  actions.thread.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  expect(await screen.findByText("Opening thread")).toBeTruthy();
  if (how === "Escape") fireEvent.keyDown(window, { key: "Escape" });
  else fireEvent.click(screen.getByRole("button", { name: how }));
  await act(async () => finish());
  expect(screen.queryByText("Opening thread")).toBeNull();
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
});

it("keeps Overview on a failed native open and retries the selected thread", async () => {
  actions.thread.mockRejectedValueOnce(new Error("missing"));
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  });
  expect(screen.getByRole("alert").textContent).toContain("could not open");
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  });
  expect(actions.thread).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it.each(["code", "work"] as const)("Back and Escape invalidate a pending %s Chats commit without uncovering the old thread", (kind) => {
  const page = { workspaceId: job.id, view: "tasks" } as const;
  openWorkView(page);
  const enter = vi.fn();
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => {
    placeState.pending = () => {
      placeState.pending = null;
      run();
    };
  });
  const chats = () => changeChats(true, kind, enter);
  render(<Frame {...props} actions={{ ...actions, chats }} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  for (const key of ["Back", "Escape"]) {
    fireEvent.click(screen.getByRole("button", { name: "Chats" }));
    expect(placeState.pending).toBeTruthy();
    if (key === "Back") fireEvent.click(screen.getByRole("button", { name: "Back" }));
    else fireEvent.keyDown(window, { key: "Escape" });
    act(() => {
      placeState.pending?.();
    });
    expect(enter).not.toHaveBeenCalled();
    expect(workViewNow()).toEqual(page);
    expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
    expect(props.park).toHaveBeenLastCalledWith(true);
  }
});

it("keeps Activity in front when Escape cancels a delayed page change", () => {
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => {
    placeState.pending = () => {
      placeState.pending = null;
      run();
    };
  });
  render(<Frame {...props} navigationOpen />);
  props.showNavigation.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  expect(placeState.pending).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  act(() => {
    placeState.pending?.();
  });
  expect(workViewNow()).toBeNull();
  expect(props.showNavigation).not.toHaveBeenCalled();
});

it("retries a cached local workspace after hello gives its link a permanent host id", () => {
  const down = { ...IDLE_STATUS, transport: "offline" as const };
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["local", down]]));
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  workspaceStore.reset();
  workspaceStore.hydrate([{ environmentId: "local", workspaces: [repo], projects: [] }]);
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Repository on Box/ }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledWith("local");
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["local", online]]));
  frame.rerender(<Frame {...props} />);
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "local", workspaceId: repo.id, projectId: null, cwd: repo.path });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("revalidates a provisional target on that link only, including a catalog refusal", () => {
  const cold = { host: hostOf("local", undefined, null), workspaceId: repo.id };
  const route = { version: 1, kind: "workspace", target: cold } as const;
  const resolveTarget = vi.fn(() => ({ status: "denied" }));
  expect(openNative(route, actions, null, () => undefined)).toBeTruthy();
  expect(openNative({ version: 1, kind: "thread", thread: { ...thread, host: cold.host } }, actions, null, () => undefined)).toBeTruthy();
  expect(actions.thread).not.toHaveBeenCalled();
  workspaceStore.reset();
  workspaceStore.hydrate([{ environmentId: "local", workspaces: [repo], projects: [] }]);
  expect(openNative(route, actions, null, () => undefined, { resolveTarget } as never)).toBeTruthy();
  expect(resolveTarget).toHaveBeenCalledWith({ ...cold, host: "box" });
  expect(actions.thread).not.toHaveBeenCalled();
});

it("restores the rail's saved thread behind its page without starting a draft or borrowing a different thread", () => {
  const work = workspaceStore.getSnapshot().workspaces.find((w) => w.id === job.id)!;
  const restore = vi.fn();
  const spot = { view: "agenda", event: "meeting", thread: "linked" };
  const landing = { id: "linked", environmentId: "box" };
  expect(enterSavedView(job.path, work, { thread: "linked" }, landing, restore)).toBe(false);
  for (const different of [null, { ...landing, id: "other" }, { ...landing, environmentId: "mac" }]) {
    expect(enterSavedView(job.path, work, spot, different, restore)).toBe(true);
    expect(workViewNow()).toEqual({ workspaceId: job.id, view: "agenda", event: "meeting" });
    expect(workspaceTabsStore.getState().tabs).toHaveLength(0);
    openWorkView(null);
  }
  expect(restore).not.toHaveBeenCalled();
  expect(enterSavedView(job.path, work, spot, landing, restore)).toBe(true);
  expect(restore).toHaveBeenCalledWith("linked", job.path, expect.any(Number), true);
  const choice = restore.mock.calls[0]![2];
  expect(stillChosen(choice, null, "")).toBe(true);
  choose();
  expect(stillChosen(choice, null, "")).toBe(false);
});

it("opens a task from Today in an empty job without creating a tab or replacing the existing draft", () => {
  const original = newTab("unsent");
  workspaceTabsStore.setState(initialWorkspaceTabsState([original], original.id), true);
  sessionStore.reset();
  const unsent = { ...newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id }), id: "unsent" };
  sessionStore.mutate([unsent]);
  project.setProjectCwd(repo.path);
  workEnterPort.set((path, after) => enterWorkPage(path, after!, actions.restore));
  openToday();
  goTo({ path: job.path, workspaceId: job.id }, { view: "tasks", task: "t1" });
  expect(projectStore.getState().projectCwd).toBe(job.path);
  expect(workViewNow()).toEqual({ workspaceId: job.id, view: "tasks", task: "t1" });
  expect(workspaceTabsStore.getState().tabs).toEqual([original]);
  expect(workspaceTabsStore.getState().activeTabId).toBe("");
  openWorkView(null);
  expect(foreignWorkPane(job.path, unsent, workspaceStore.getSnapshot())).toBe(true);
  expect(renderHook(() => usePlaces()).result.current.route.kind).toBe("workspace");
  expect(actions.restore).not.toHaveBeenCalled();
  render(<EmptyWorkPane name={job.name} open={actions.newThread} />);
  expect(screen.getByText("No thread open in Operations")).toBeTruthy();
  expect(actions.newThread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  expect(actions.newThread).toHaveBeenCalledOnce();
});

it("parks a legacy Work page’s foreign tab on opt-in and rejects a late file in either direction", () => {
  const draft = { ...newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id }), id: "moving" };
  const tab = newTab(draft.id);
  sessionStore.mutate([draft]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.setProjectCwd(repo.path);
  const inRepo = fileDestination();
  expect(inRepo.current()).toBe(true);
  project.setProjectCwd(job.path);
  expect(inRepo.current()).toBe(false);
  expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
  parkForeignWorkPane(job.path);
  const empty = fileDestination();
  expect(empty.parked).toBe(true);
  expect(empty.current()).toBe(true);
  workspace.setActiveTabId(tab.id);
  expect(empty.current()).toBe(false);
});

it("accepts a normalized editor folder but requires a host when the same path is on two computers", async () => {
  const { localEditor } = await import("../switch/paneOwnership");
  const { openFileInWorkspace } = await import("../../stores/workspaceActions");
  const file = newFileTab("/job/notes.md", "/job/");
  const state = openFileInWorkspace(initialWorkspaceTabsState(), file, false);
  const catalog = workspaceStore.getSnapshot();
  const work = catalog.workspaces.find(w => w.id === job.id)!;
  expect(localEditor(state.tabs[0]!, work, catalog)).toBe(true);
  const copies = { ...catalog, workspaces: [work, { ...work, environmentId: "mac" }] };
  expect(localEditor(state.tabs[0]!, work, copies)).toBe(false);
  file.environmentId = "box";
  expect(localEditor(state.tabs[0]!, work, copies)).toBe(true);
});

it.each([undefined, null, "project"])("round-trips a native thread route with project ID %s", projectId => {
  if (projectId) workspaceStore.hydrate([{ environmentId: "box", workspaces: [job], projects: [{ id: projectId, name: "Project", workspaceId: job.id, cwd: job.path }] }]);
  const session = { ...newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id }), projectId };
  const tab = newTab(session.id);
  sessionStore.mutate([session]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  const { route } = renderHook(() => usePlaces()).result.current;
  expect(route.kind).toBe("thread");
  expect(validRoute(route)).toBe(true);
  expect(JSON.parse(JSON.stringify(route))).toEqual(route);
  if (route.kind === "thread") expect(route.target).toStrictEqual(projectId === undefined ? target : { ...target, projectId });
});

it.each([true, false])("keeps the active composer when filing into another job with its own draft (frame %s)", async enabled => {
  const { setEnabled } = await import("../switch");
  const { draftPicks, projectDrafts } = await import("../../lib/projectDrafts");
  const { installProjectDraftWriter } = await import("../../stores/subscriptions");
  setEnabled(enabled);
  const source = { ...job, id: "source", path: "/source", name: "Source" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [source, job], projects: [] }]);
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  const picks = { draftTitle: "Typed title", draftMaster: true, threadType: "chat" as const, threadRules: { instructions: "Keep notes" } };
  const draft = { ...newSession("box", "codex", source.path, undefined, undefined, { workspaceId: source.id }), id: "moving", ...picks };
  const other = { ...draft, cwd: job.path, workspaceId: job.id, id: "other" };
  const tab = newTab(draft.id);
  sessionStore.mutate([draft, other]);
  project.setProjectCwd(source.path);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab, newTab(other.id)], tab.id), true);
  projectDrafts.put("loose:source", { ...draftPicks(draft), segments: [{ text: "moving" }], attachments: [] });
  projectDrafts.put("loose:job", { ...draftPicks(other), segments: [{ text: "already here" }], attachments: [] });
  let stop = installProjectDraftWriter();
  const changes = vi.fn();
  const off = workspaceTabsStore.subscribe(s => s.activeTabId, changes);
  try {
    expect(fileWorkDraft(draft.id, { workspaceId: job.id, projectId: null, cwd: job.path, environmentId: "box" })).toBe(true);
    await Promise.resolve();
    expect(changes).not.toHaveBeenCalled();
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
    expect(projectStore.getState().projectCwd).toBe(job.path);
    expect(sessionStore.get(draft.id)?.workspaceId).toBe(job.id);
    expect(projectDrafts.get("loose:job#draft:moving")).toMatchObject({ id: draft.id, workspaceId: job.id, segments: [{ text: "moving" }] });
    expect(projectDrafts.get("loose:job")?.segments).toEqual([{ text: "already here" }]);

    const tabs = workspaceTabsStore.getState().tabs;
    const saved = collectWorkspaceSnapshot(tabs, sessionStore.getSnapshot(), tab.id, job.path);
    const restored = hydrateWorkspaceSnapshot(saved, new Map(), undefined, { keyOf: s => "loose:" + s.workspaceId })!;
    stop();
    sessionStore.reset();
    sessionStore.mutate(restored.sessions);
    stop = installProjectDraftWriter();
    expect(projectDrafts.get("loose:job#draft:moving")).toMatchObject({
      title: picks.draftTitle, master: true, threadRules: picks.threadRules, segments: [{ text: "moving" }],
    });
    expect(sessionStore.get(draft.id)).toMatchObject(picks);
    expect(projectDrafts.get("loose:job")?.segments).toEqual([{ text: "already here" }]);
  } finally {
    off();
    stop();
    for (const key of ["loose:source", "loose:job", "loose:job#draft:moving"]) projectDrafts.clear(key);
  }
});

it.each(["box", "mac"])("reopens only a retained draft from the chosen computer (owner %s)", async environmentId => {
  const { draftPicks, projectDrafts } = await import("../../lib/projectDrafts");
  const held = { ...newSession(environmentId, "codex", job.path, undefined, undefined, { workspaceId: job.id }), id: "retained" };
  sessionStore.mutate([held]);
  sessionStore.mutate([]);
  projectDrafts.put("loose:job#draft:retained", { ...draftPicks(held), segments: [{ text: "keep" }], attachments: [] });
  try {
    expect(sessionStore.get(held.id)).toBeDefined();
    expect(sessionStore.isOpen(held.id)).toBe(false);
    openNative({ version: 1, kind: "workspace", target }, actions, null, () => ({ ...target, threadId: held.id }));
    expect(sessionStore.isOpen(held.id)).toBe(environmentId === "box");
    if (environmentId === "box") expect(actions.restore).toHaveBeenCalledWith(held.id, job.path, expect.any(Number), false);
    else expect(actions.restore).not.toHaveBeenCalled();
  } finally {
    projectDrafts.clear("loose:job#draft:retained");
  }
});

it.each([true, false])("returns to the moved draft after switching away and relaunching (under page %s)", async underPage => {
  const { draftKeyOf, draftPicks, projectDrafts } = await import("../../lib/projectDrafts");
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  const { createPlaces } = await import("../navigation/routes");
  const { installProjectDraftWriter } = await import("../../stores/subscriptions");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  const draft = { ...newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id }), id: "moving" };
  const other = { ...draft, cwd: job.path, workspaceId: job.id, id: "other" };
  const away = { ...draft, id: "away" };
  const tabs = [draft, other, away].map(s => newTab(s.id));
  project.setProjectCwd(repo.path);
  sessionStore.mutate([draft, other, away]);
  workspaceTabsStore.setState(initialWorkspaceTabsState(tabs, tabs[0]!.id), true);
  projectDrafts.put("loose:repo", { ...draftPicks(draft), segments: [{ text: "moved text" }], attachments: [] });
  projectDrafts.put("loose:job", { ...draftPicks(other), segments: [{ text: "prior text" }], attachments: [] });
  const stop = installProjectDraftWriter();
  try {
    expect(fileWorkDraft(draft.id, { workspaceId: job.id, projectId: null, cwd: job.path, environmentId: "box" })).toBe(true);
    await Promise.resolve();
    const memory = renderHook(() => usePlaces());
    if (underPage) act(() => openWorkView({ workspaceId: job.id, view: "tasks" }));
    expect(memory.result.current.places.get(target)?.threadId).toBe(draft.id);
    memory.unmount();
    openWorkView(null);
    project.setProjectCwd(repo.path);
    workspace.setActiveTabId(tabs[2]!.id);
    const snap = collectWorkspaceSnapshot(tabs, sessionStore.getSnapshot(), tabs[2]!.id, repo.path);
    const restored = hydrateWorkspaceSnapshot(snap, new Map(), undefined, {
      keyOf: s => draftKeyOf(s, workspaceStore.getSnapshot()),
    })!;
    sessionStore.reset();
    sessionStore.mutate(restored.sessions);
    workspaceTabsStore.setState(initialWorkspaceTabsState(restored.tabs, restored.activeTabId), true);
    expect(sessionStore.get(draft.id)).toBeUndefined();
    expect(openNative({ version: 1, kind: "workspace", target }, actions, null, createPlaces().get)).toBeNull();
    expect(actions.restore).toHaveBeenCalledWith(draft.id, job.path, expect.any(Number), underPage);
    expect(sessionStore.get(draft.id)?.workspaceId).toBe(job.id);
    expect(workViewNow()?.view).toBe(underPage ? "tasks" : undefined);
    expect(projectDrafts.get("loose:job#draft:moving")?.segments).toEqual([{ text: "moved text" }]);
    expect(projectDrafts.get("loose:job")?.segments).toEqual([{ text: "prior text" }]);
  } finally {
    stop();
    for (const key of ["loose:repo", "loose:job", "loose:job#draft:moving"]) projectDrafts.clear(key);
  }
});

it("keeps the job’s editor behind its page and parks an editor from another workspace", async () => {
  const { openFileInWorkspace } = await import("../../stores/workspaceActions");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  const state = openFileInWorkspace(initialWorkspaceTabsState(), newFileTab("/job/notes.md", "/job", false, undefined, "box"), false);
  workspaceTabsStore.setState(state, true);
  enterWorkPage(job.path, () => openWorkView({ workspaceId: job.id, view: "files" }), actions.restore);
  expect(workspaceTabsStore.getState().activeTabId).toBe(state.activeTabId);
  openWorkView(null);
  const other = openFileInWorkspace(initialWorkspaceTabsState(), newFileTab("/repo/log.md", "/repo"), false);
  workspaceTabsStore.setState(other, true);
  project.setProjectCwd(job.path);
  expect(workspaceTabsStore.getState().activeTabId).toBe("");
  expect(workspaceTabsStore.getState().tabs).toEqual(other.tabs);
});

it("remembers a closed page as an empty workspace on reactivation, even after a reload", async () => {
  const { createPlaces } = await import("../navigation/routes");
  const original = newTab("unsent");
  workspaceTabsStore.setState(initialWorkspaceTabsState([original], ""), true);
  const memory = renderHook(() => usePlaces());
  expect(memory.result.current.places.get(target)).toEqual({ ...target, empty: true });
  memory.unmount();
  project.setProjectCwd(repo.path);
  workspace.setActiveTabId(original.id);
  expect(openNative({ version: 1, kind: "workspace", target }, actions, null, createPlaces().get)).toBeNull();
  expect(projectStore.getState().projectCwd).toBe(job.path);
  expect(workspaceTabsStore.getState().activeTabId).toBe("");
  expect(workViewNow()).toBeNull();
  expect(actions.draft).not.toHaveBeenCalled();
  expect(actions.thread).not.toHaveBeenCalled();
});

it("returns with Back to a draft holding only a task chip", async () => {
  const { installPlaceVisits, placeVisits, restorePlace } = await import("../../stores/placeVisits");
  const { installDraftTabSweep, keepDraftPane } = await import("../../stores/subscriptions");
  const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
  const { addContextChip, contextChipsOf, removeContextChip } = await import("../../work/canvas/chips");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  const draft = newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id });
  const [caller, next] = [newTab(draft.id), newTab("linked")];
  sessionStore.mutate([draft]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([caller, next], caller.id), true);
  projectDrafts.put("loose:job", { ...draftPicks(draft), segments: [], attachments: [] });
  const task = { kind: "task", label: "Agenda", ref: { at: "lifeos", table: "tasks", id: "t1" } } as const;
  addContextChip(draft.id, task);
  placeVisits.reset();
  const stop = installPlaceVisits();
  const sweep = installDraftTabSweep();
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  try {
    await settle();
    workspace.setActiveTabId(next.id);
    await settle();
    expect(await placeVisits.step("back", place => restorePlace(place, id => workspace.setActiveTabId(id)))).toBe(true);
    expect(workspaceTabsStore.getState().activeTabId).toBe(caller.id);
    expect(contextChipsOf(draft.id)).toEqual([task]);
    expect(keepDraftPane(draft.id)).toBe(true);
    removeContextChip(draft.id, 0);
    expect(keepDraftPane(draft.id)).toBe(false);
  } finally {
    sweep();
    stop();
    placeVisits.reset();
    removeContextChip(draft.id, 0);
    projectDrafts.clear("loose:job");
  }
});

it("returns from New chat to the empty job and keeps both drafts through Back, Forward and switch-off", async () => {
  const { installPlaceVisits, placeNow, placeVisits, restorePlace } = await import("../../stores/placeVisits");
  const { installDraftTabSweep } = await import("../../stores/subscriptions");
  const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  const original = newTab("unsent");
  const chat = newTab("new");
  const drafts = [repo, job].map((w, i) => ({
    ...newSession("box", "codex", w.path, undefined, undefined, { workspaceId: w.id }),
    id: i ? "new" : "unsent",
  }));
  sessionStore.reset();
  sessionStore.mutate(drafts);
  workspaceTabsStore.setState(initialWorkspaceTabsState([original], original.id), true);
  project.setProjectCwd(repo.path);
  workEnterPort.set((path, after) => enterWorkPage(path, after!, actions.restore));
  placeVisits.reset();
  const stop = installPlaceVisits();
  const sweep = installDraftTabSweep();
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const step = (dir: "back" | "forward") => placeVisits.step(dir, place => restorePlace(place, id => {
    openWorkView(null);
    project.setProjectCwd(id === chat.id ? job.path : repo.path);
    workspace.setActiveTabId(id);
  }));
  const empty = { kind: "workspace", workspaceId: job.id, environmentId: "box" };
  try {
    projectDrafts.put(repo.id, { ...draftPicks(drafts[0]!), segments: [{ text: "finish this" }], attachments: [] });
    await settle();
    openToday();
    await settle();
    goTo({ path: job.path, workspaceId: job.id }, { view: "tasks", task: "t1" });
    await settle();
    openWorkView(null);
    await settle();
    expect.soft(placeNow()).toEqual(empty);
    workspace.setTabs([original, chat]);
    workspace.setActiveTabId(chat.id);
    projectDrafts.put(job.id, { ...draftPicks(drafts[1]!), segments: [{ text: "second draft" }], attachments: [] });
    await settle();
    expect(await step("back")).toBe(true);
    expect.soft(placeNow()).toEqual(empty);
    expect.soft(projectStore.getState().projectCwd).toBe(job.path);
    expect(await step("forward")).toBe(true);
    expect(placeNow()).toEqual({ kind: "tab", tabId: chat.id });
    shell.openSettings();
    setEnabled(false);
    shell.closeOverlays();
    expect(await step("back")).toBe(true);
    await settle();
    expect(placeNow()).toEqual(empty);
    expect(workspaceTabsStore.getState().tabs).toEqual([original, chat]);
    expect(projectDrafts.get(repo.id)?.segments).toEqual([{ text: "finish this" }]);
    expect(projectDrafts.get(job.id)?.segments).toEqual([{ text: "second draft" }]);
    expect(await step("forward")).toBe(true);
    expect(workspaceTabsStore.getState().activeTabId).toBe(chat.id);
  } finally {
    stop();
    sweep();
    placeVisits.reset();
    projectDrafts.clear(repo.id);
    projectDrafts.clear(job.id);
  }
});

it("uses only one Back to cancel a pending commit, then lets the next Back leave Overview", () => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  placeState.pending = () => {};
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it.each(["top row", "rail", "Today", "explicit page"])("closes Tasks onto its own existing thread from %s", (entry) => {
  const a = newTab("previous"),
    b = newTab("linked");
  const old = { ...newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id }), id: "previous" };
  const own = { ...newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id }), id: "linked" };
  sessionStore.mutate([old, own]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([a, b], a.id), true);
  project.setProjectCwd(repo.path);
  const catalog = workspaceStore.getSnapshot();
  const work = catalog.workspaces.find((w) => w.id === job.id)!;
  const restore = vi.fn((id: string, cwd: string, choice: number, behind: boolean) => {
    expect([id, cwd, stillChosen(choice, null, ""), behind]).toEqual(["linked", job.path, true, true]);
    if (entry !== "Today") expect(workViewNow()?.view).toBe("tasks");
    workspace.setActiveTabId(b.id);
  });
  if (entry === "rail") enterSavedView(job.path, work, { view: "tasks", thread: "linked" }, own, restore);
  else if (entry === "Today") {
    workEnterPort.set((path, after) => enterWorkPage(path, after!, restore));
    goTo({ path: job.path, workspaceId: job.id }, { view: "tasks", task: "id" });
  } else {
    const route =
      entry === "top row"
        ? ({ version: 1, kind: "workspace", target } as const)
        : ({ version: 1, kind: "page", target, page: { view: "tasks" } } as const);
    expect(openNative(route, { ...actions, restore }, null, () => ({ ...target, threadId: "linked", page: { view: "tasks" } }))).toBeNull();
  }
  expect(restore).toHaveBeenCalledOnce();
  expect(workViewNow()?.view).toBe("tasks");
  expect(actions.draft).not.toHaveBeenCalled();
  openWorkView(null);
  expect(workspaceTabsStore.getState().activeTabId).toBe(b.id);
  expect(workspaceTabsStore.getState().tabs).toHaveLength(2);
  expect(foreignWorkPane(job.path, own, catalog)).toBe(false);
  expect(renderHook(() => usePlaces()).result.current.route).toMatchObject({ kind: "thread", thread });
});

it("uses only the saved thread of the chosen computer on a cold page return", () => {
  const route = { version: 1, kind: "workspace", target } as const;
  const last = () => ({ ...target, threadId: "linked", page: { view: "tasks" } });
  expect(openNative(route, actions, null, last)).toBeNull();
  expect(actions.restore).toHaveBeenCalledWith("linked", job.path, expect.any(Number), true);
  openWorkView(null);
  sessionStore.reset();
  const wrong = { ...newSession("other", "codex", job.path, undefined, undefined, { workspaceId: job.id }), id: "linked" };
  sessionStore.mutate([wrong]);
  const tab = newTab("linked");
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  expect(openNative(route, actions, null, last)).toBeNull();
  expect(actions.restore).toHaveBeenCalledOnce();
  expect(foreignWorkPane(job.path, wrong, workspaceStore.getSnapshot())).toBe(true);
});

it.each(["box", "mac"])("keeps ordinary Work and Code landings on the first same-path copy (%s)", async first => {
  const other = first === "box" ? "mac" : "box";
  setWorkOn("mac", true);
  for (const source of [repo, job]) {
    const path = source.path;
    const rows = [first, other].map(environmentId => ({
      environmentId, projects: [], workspaces: [{ ...source, id: environmentId, path: environmentId === first ? path : path + "/" }],
    }));
    workspaceStore.reset();
    workspaceStore.hydrate(rows);
    const meta = sessionStore.metaOf("linked")!;
    const candidates = [first, other].map((environmentId, i) => ({
      ...meta, id: environmentId + "-thread", environmentId, workspaceId: environmentId, cwd: path, updatedAt: 1000 + i,
    }));
    const list = vi.spyOn(sessionStore, "metas").mockReturnValue(candidates);
    const opened: string[] = [];
    const ports = {
      ...actions,
      thread: async (id: string) => { opened.push(id); },
    };
    const route = (host: string) => ({ version: 1, kind: "workspace", target: { host, workspaceId: host } } as const);
    expect(openNative(route(other), ports, null, () => undefined)?.reason).toContain("share this folder path");
    expect(opened).toEqual([]);
    expect(openNative(route(first), ports, null, () => undefined)).toBeNull();
    expect(opened).toEqual([first + "-thread"]);
    list.mockRestore();
  }
});

it.each(["box", "mac"])("uses the exact copy for a fresh draft when only the other computer has a thread (%s)", first => {
  const other = first === "box" ? "mac" : "box";
  workspaceStore.reset();
  workspaceStore.hydrate([first, other].map(environmentId => ({
    environmentId, workspaces: [{ ...repo, id: environmentId }], projects: [],
  })));
  vi.spyOn(sessionStore, "metas").mockReturnValue([
    { ...sessionStore.metaOf("linked")!, environmentId: other, workspaceId: other, cwd: repo.path },
  ]);
  const copy = { host: first, workspaceId: first };
  expect(openNative({ version: 1, kind: "workspace", target: copy }, actions, null, () => ({ ...copy, threadId: "linked" }))).toBeNull();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: first, workspaceId: first, projectId: null, cwd: repo.path });
});

it.each(["Search", "Settings", "Inbox", "Files", "Today", "refresh"])(
  "honors a newer native destination during a delayed workspace open (%s)",
  async next => {
    const { setEnabled } = await import("../switch");
    const { shellStore } = await import("../../stores/shell");
    setEnabled(true);
    project.setProjectCwd(repo.path);
    vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { placeState.pending = run; });
    render(<Frame {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Operations on/ }));
    expect(placeState.pending).toBeTruthy();
    act(() => {
      if (next === "Search") shell.openSearchView();
      if (next === "Settings") shell.openSettings();
      if (next === "Inbox") shell.openInbox();
      if (next === "Files") shell.openFilePicker();
      if (next === "Today") shell.openWorkPlace("today");
      if (next === "refresh") workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo], projects: [] }]);
    });
    act(() => { placeState.pending?.(); });
    if (next === "refresh") expect(actions.draft.mock.calls.length + actions.thread.mock.calls.length).toBe(1);
    else {
      expect(actions.thread).not.toHaveBeenCalled();
      expect(actions.draft).not.toHaveBeenCalled();
      expect(projectStore.getState().projectCwd).toBe(repo.path);
      if (next === "Search") expect(shellStore.getState().searchViewOpen).toBe(true);
    }
  },
);

it("uses only the chosen workspace's folder project, even with matching foreign paths and linked aliases", () => {
  const local = { ...repo, linkId: "pair" };
  const copy = { ...local, id: "copy", path: "/other" };
  const folder = { id: "folder", workspaceId: repo.id, cwd: repo.path + "/", name: "Folder" };
  workspaceStore.reset();
  workspaceStore.hydrate([
    { environmentId: "mac", workspaces: [copy], projects: [{ ...folder, id: "foreign", workspaceId: copy.id }] },
    { environmentId: "box", workspaces: [local], projects: [folder] },
  ]);
  const route = { version: 1, kind: "workspace", target: { host: "box", workspaceId: repo.id } } as const;
  expect(openNative(route, actions, null, () => undefined)).toBeNull();
  expect(actions.draft).toHaveBeenCalledWith({ environmentId: "box", workspaceId: repo.id, projectId: folder.id, cwd: folder.cwd });
});

it("does not open a shared draft when the local session belongs to a foreign computer", async () => {
  const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
  const own = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  sessionStore.mutate([{ ...own, environmentId: "mac" }]);
  projectDrafts.put("loose:repo", { ...draftPicks(own), segments: [{ text: "other" }], attachments: [] });
  try {
    const route = { version: 1, kind: "workspace", target: { host: "box", workspaceId: repo.id } } as const;
    expect(openNative(route, actions, null, () => undefined)?.reason).toContain("another computer");
    expect(actions.draft).not.toHaveBeenCalled();
    expect(projectStore.getState().projectCwd).toBe(job.path);
  } finally {
    projectDrafts.clear("loose:repo");
  }
});

it.each(["lookup", "load"] as const)("keeps Search in front of a pending thread %s, even in the same tick", async phase => {
  const { shellStore } = await import("../../stores/shell");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  let release!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  if (phase === "lookup") vi.spyOn(native, "loadThreadOwner").mockReturnValueOnce(wait.then(() => true));
  const commit = vi.fn();
  const thread = vi.fn(async (_id: string, _anchor?: number, choice?: number) => {
    await wait;
    if (choice !== undefined && stillChosen(choice, null, "")) commit();
  });
  render(<Frame {...props} actions={{ ...actions, thread }} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  expect(await screen.findByText("Opening thread")).toBeTruthy();
  await act(async () => {
    shell.openSearchView();
    release();
    await wait;
  });
  expect(thread).toHaveBeenCalledTimes(phase === "load" ? 1 : 0);
  expect(commit).not.toHaveBeenCalled();
  expect(shellStore.getState().searchViewOpen).toBe(true);
  expect(screen.queryByText("Opening thread")).toBeNull();
});

it("keeps a pending lookup through passive catalog discovery", async () => {
  let finish!: (found: boolean) => void;
  vi.spyOn(native, "loadThreadOwner").mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  project.setProjectCwd("/discovered");
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  act(() => workspaceStore.hydrate([{ environmentId: "box", projects: [], workspaces: [job, { ...repo, path: "/discovered" }] }]));
  expect(await screen.findByText("Opening thread")).toBeTruthy();
  await act(async () => finish(true));
  expect(actions.thread).toHaveBeenCalledOnce();
  expect(screen.queryByText("Opening thread")).toBeNull();
});

it.each(["refresh", "offline", "replacement", "moved", "removed"])("rechecks the landing owner after a thread wait (%s)", async change => {
  const { threadOwner } = await import("../switch/paneOwnership");
  const selected = workspaceStore.getSnapshot().workspaces.find(w => w.id === job.id)!;
  const valid = threadOwner("linked", selected);
  expect(valid()).toBe(true);
  const before = sessionStore.metaOf("linked")!;
  if (change === "refresh") workspaceStore.hydrate([{ environmentId: "box", workspaces: [{ ...job, name: "Updated" }], projects: [] }]);
  if (change === "offline") vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  if (change === "replacement") vi.mocked(registry.statusOf).mockReturnValue({ ...online, lastHello: { ...HELLO, environmentId: "other" } });
  if (change === "moved") vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...before, workspaceId: repo.id });
  if (change === "removed") workspaceStore.reset();
  expect(valid()).toBe(change === "refresh");
});

it.each([job, repo])("refuses a thread hidden by the first computer's $path before any open", row => {
  const other = { ...row, id: "foreign" };
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [other], projects: [] }]);
  sessionStore.adopt({ ...sessionStore.metaOf("linked")!, environmentId: "mac", id: "second", cwd: row.path, workspaceId: other.id });
  const route = { version: 1, kind: "thread", thread: { host: "mac", sessionId: "second" } } as const;
  expect(openNative(route, actions, null, () => undefined)).toBeTruthy();
  expect(actions.thread).not.toHaveBeenCalled();
  const session = { ...newSession("mac", "codex", row.path, undefined, undefined, { workspaceId: other.id }), id: "second" };
  sessionStore.mutate([session]);
  const tab = newTab(session.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.setProjectCwd(row.path);
  const actual = renderHook(() => usePlaces()).result.current.route;
  if (actual.kind === "thread") expect(actual.target).toBeUndefined();
});

it("keeps Overview covered through passive discovery and cancels its deferred workspace on switch-off", async () => {
  const { frameCovered } = await import("../switch/cover");
  project.setProjectCwd("/discovered");
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { placeState.pending = run; });
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Operations on/ }));
  expect(placeState.pending).toBeTruthy();
  act(() => workspaceStore.hydrate([{ environmentId: "box", projects: [], workspaces: [job, { ...repo, path: "/discovered" }] }]));
  expect(frameCovered()).toBe(true);
  frame.unmount();
  placeState.pending?.();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(actions.draft).not.toHaveBeenCalled();
  expect(projectStore.getState().projectCwd).toBe("/discovered");
});

it.each(["lookup", "load"])("lets a new Space preview supersede another thread's pending %s", async phase => {
  sessionStore.adopt({ ...sessionStore.metaOf("linked")!, id: "second", title: "New preview" });
  let finish!: () => void;
  const wait = new Promise<void>(done => { finish = done; });
  if (phase === "lookup") vi.spyOn(native, "loadThreadOwner").mockReturnValueOnce(wait.then(() => true));
  const commit = vi.fn();
  const thread = vi.fn(async (_id: string, _anchor?: number, choice?: number) => {
    await wait;
    if (choice !== undefined && stillChosen(choice, null, "")) commit();
  });
  render(<Frame {...props} actions={{ ...actions, thread }} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  fireEvent.keyDown(screen.getByRole("button", { name: /New preview/ }), { key: " " });
  await act(async () => { finish(); await wait; });
  expect(commit).not.toHaveBeenCalled();
  expect(screen.getByText("Open thread")).toBeTruthy();
  expect(screen.queryByText("Opening thread")).toBeNull();
});

it.each(["computer", "sector", "matching"])("checks the native saved event's %s before restoring it", async variant => {
  const { RETURN_KEY, returnWindow } = await import("../../lib/workReturn");
  const spot = { view: "agenda", event: "meeting", environmentId: variant === "computer" ? "mac" : "box", sector: variant === "sector" ? "other" : "purdue" };
  localStorage.setItem(RETURN_KEY, JSON.stringify({ [returnWindow()]: { at: 1, spots: { job: spot } } }));
  expect(openNative({ version: 1, kind: "workspace", target }, actions, null, () => undefined)).toBeNull();
  expect(workViewNow()?.event).toBe(variant === "matching" ? "meeting" : undefined);
});

it("leaves the previous copy selected until a linked thread can commit", () => {
  const copy = { ...job, linkId: "copies" };
  workspaceStore.hydrate([{ environmentId: "box", projects: [], workspaces: [repo, copy] }]);
  project.setProjectCwd(repo.path);
  expect(openNative({ version: 1, kind: "workspace", target }, actions, null, () => ({ ...target, threadId: "linked" }))).toBeNull();
  expect(actions.thread).toHaveBeenCalledOnce();
  expect(projectStore.getState().projectCwd).toBe(repo.path);
});

it("does not reuse a remembered page after the workspace changes sectors", () => {
  const last = () => ({ ...target, sector: "old", page: { view: "prep", event: "old-event" } });
  expect(openNative({ version: 1, kind: "workspace", target }, actions, null, last)).toBeNull();
  expect(workViewNow()).toBeNull();
});

it("rejects a thread with an explicit target on a different workspace", () => {
  const route = { version: 1, kind: "thread", thread, target: { ...target, workspaceId: repo.id } } as const;
  expect(openNative(route, actions, null, () => undefined)).toBeTruthy();
  expect(actions.thread).not.toHaveBeenCalled();
});

it("cannot reuse a sent thread's tab when its live session is on another computer", async () => {
  const { threadOwner } = await import("../switch/paneOwnership");
  const w = workspaceStore.getSnapshot().workspaces.find(row => row.id === job.id)!;
  const current = threadOwner("linked", w);
  expect(current()).toBe(true);
  sessionStore.mutate([{ ...newSession("mac", "codex", job.path, undefined, undefined, { workspaceId: job.id }), id: "linked" }]);
  expect(current()).toBe(false);
});

it("opens an active thread in an archived project by name, never as the default landing", async () => {
  const { threadOwner } = await import("../switch/paneOwnership");
  const p = { id: "archive", name: "Archive", cwd: job.path, workspaceId: job.id, archived: true };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job], projects: [p] }]);
  sessionStore.adopt({ ...sessionStore.metaOf("linked")!, projectId: p.id, updatedAt: 2 });
  expect(openNative({ version: 1, kind: "workspace", target }, actions, null, () => undefined)).toBeNull();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(openNative({ version: 1, kind: "thread", thread }, actions, null, () => undefined)).toBeNull();
  expect(actions.thread).toHaveBeenCalledOnce();
  expect(threadOwner("linked")()).toBe(true);
});

it("checks the exact project after a thread wait, including moves inside one job", async () => {
  const { threadOwner } = await import("../switch/paneOwnership");
  const projects = ["p", "q"].map(id => ({ id, name: id, cwd: job.path, workspaceId: job.id }));
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job], projects }]);
  const row = sessionStore.metaOf("linked")!;
  sessionStore.adopt({ ...row, projectId: "p", updatedAt: 2 });
  const current = threadOwner("linked");
  expect(current()).toBe(true);
  sessionStore.adopt({ ...row, projectId: "q", updatedAt: 3 });
  expect(current()).toBe(false);
});

it.each(["rail", "page"])("uses exact-host Retry for a native %s press delayed by the theme", entry => {
  const w = workspaceStore.getSnapshot().workspaces.find(row => row.id === job.id)!;
  const railRef = { current: null as null | ((workspace: typeof w, after?: () => void) => void) };
  const after = vi.fn();
  const down = { ...online, transport: "offline" as const };
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  project.setProjectCwd(repo.path);
  vi.spyOn(scheme, "changePlace").mockImplementationOnce((_, run) => { placeState.pending = run; });
  const frame = render(<Frame {...props} railRef={railRef} />);
  act(() => railRef.current!(w, entry === "page" ? after : undefined));
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", down]]));
  act(() => { const run = placeState.pending!; placeState.pending = null; run(); });
  expect(projectStore.getState().projectCwd).toBe(repo.path);
  expect(actions.thread).not.toHaveBeenCalled();
  expect(actions.draft).not.toHaveBeenCalled();
  expect(after).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Retry"));
  expect(retry).toHaveBeenCalledWith("box");
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", online]]));
  frame.rerender(<Frame {...props} railRef={railRef} />);
  expect(after).toHaveBeenCalledTimes(entry === "page" ? 1 : 0);
  expect(actions.thread).toHaveBeenCalledTimes(entry === "rail" ? 1 : 0);
  frame.unmount();
  expect(railRef.current).toBeNull();
});

it("keeps Today's owner when another computer has the same folder", async () => {
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  const second = { ...job, id: "second" };
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [second], projects: [] }]);
  const enter = vi.fn();
  workEnterPort.set(enter);
  const source = { workspaceId: second.id, path: job.path, environmentId: "mac", sector: "purdue" as const };
  goTo(source, { view: "tasks", task: "B" });
  expect(enter).toHaveBeenCalledWith(job.path, expect.any(Function), expect.objectContaining({ workspaceId: "second", environmentId: "mac" }));
  const { entryWorkspace, currentCopy } = await import("../switch/paneOwnership");
  const catalog = workspaceStore.getSnapshot();
  const selected = entryWorkspace(catalog, job.path, enter.mock.calls[0]![2]);
  expect(selected?.environmentId).toBe("mac");
  expect(currentCopy(selected!, catalog)).toBeUndefined();
  expect(entryWorkspace(catalog, job.path, { ...source, sector: "other" })).toBeUndefined();
  expect(entryWorkspace(catalog, job.path, { ...source, environmentId: "box" })).toBeUndefined();
});

it("keeps Forward and Today when a Back to Tasks cannot enter the job", async () => {
  const { setEnabled } = await import("../switch");
  const { placeVisits, placeVisitsStore, restorePlace } = await import("../../stores/placeVisits");
  setEnabled(true);
  shell.openWorkPlace("today");
  const before = { entries: [
    { kind: "view", view: { workspaceId: job.id, view: "tasks" } },
    { kind: "page", page: "today" },
    { kind: "page", page: "review" },
  ], cursor: 1, restoring: null } as const;
  placeVisitsStore.setState(before, true);
  const enter = vi.fn();
  workEnterPort.set(enter);
  try {
    expect(await placeVisits.step("back", p => restorePlace(p, actions.activateTab))).toBe(false);
    expect(enter).toHaveBeenCalledOnce();
    expect(placeVisitsStore.getState()).toEqual(before);
    expect(await placeVisits.step("forward", p => restorePlace(p, actions.activateTab))).toBe(true);
    expect(placeVisitsStore.getState().cursor).toBe(2);
  } finally {
    placeVisits.reset();
  }
});

it.each(["B", undefined])("lets the native Tasks selection replace a consumed link on return (%s)", async selected => {
  const { keepPlace } = await import("../../work/shell/place");
  const { forgetReturnWindow } = await import("../../work/shell/returnRecord");
  forgetReturnWindow(true);
  keepPlace(job.id, "tasks", { task: selected });
  const last = () => ({ ...target, page: { view: "tasks", task: "A" } });
  expect(openNative({ version: 1, kind: "workspace", target }, actions, null, last)).toBeNull();
  expect(workViewNow()?.task).toBe(selected);
  forgetReturnWindow(true);
});

it.each([repo, job])("keeps the active computer when refreshing $path behind another copy", async row => {
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  project.setProjectCwd(row.path);
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...row, id: "second" }], projects: [] }]);
  const session = newSession("box", "codex", row.path, undefined, undefined, { workspaceId: row.id });
  sessionStore.mutate([session]);
  const tab = newTab(session.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  const places = renderHook(() => usePlaces());
  const before = places.result.current.route;
  expect(before.kind).toBe("thread");
  act(() => workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo], projects: [] }]));
  expect(places.result.current.route).toEqual(before);
  expect(places.result.current.current?.environmentId).toBe("box");
  expect(foreignWorkPane(row.path, session, workspaceStore.getSnapshot())).toBe(false);
});

it.each(["mac", "box"])("rejects duplicate Work IDs even on different paths on %s", host => {
  setWorkOn("mac", true);
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...job, path: "/mac", sector: "other" }], projects: [] }]);
  const route = { version: 1, kind: "page", target: { ...target, host }, page: { view: "tasks" } } as const;
  project.setProjectCwd(repo.path);
  expect(openNative(route, actions, null, () => undefined)).toBeTruthy();
  expect(workViewNow()).toBeNull();
  expect(projectStore.getState().projectCwd).toBe(repo.path);
});

it.each(["sector", "computer"])("does not read or merge a previous job's task across a changed %s", async change => {
  const { setEnabled } = await import("../switch");
  const { keepPlace, keptPlace } = await import("../../work/shell/place");
  const { keepReturn, forgetReturnWindow, returnOf } = await import("../../work/shell/returnRecord");
  forgetReturnWindow(true);
  setEnabled(true);
  keepReturn(job.id, { environmentId: "box", sector: job.sector, view: "tasks", places: { tasks: { task: "old" } } });
  const next = { ...job, sector: change === "sector" ? "other" : job.sector };
  const environmentId = change === "sector" ? "box" : "mac";
  workspaceStore.reset();
  workspaceStore.hydrate([{ environmentId, workspaces: [next], projects: [] }]);
  expect(keptPlace(job.id, "tasks", { task: "string" })).toEqual({});
  keepReturn(job.id, { environmentId, sector: next.sector, view: "agenda" });
  keepPlace(job.id, "agenda", { view: "week" });
  expect(returnOf(job.id).places).toEqual({ agenda: { view: "week" } });
  forgetReturnWindow(true);
});

it("updates the native Tasks visit after a new selection so Back restores the latest task", async () => {
  const { setEnabled } = await import("../switch");
  const { keepPlace } = await import("../../work/shell/place");
  const { placeVisits, placeVisitsStore, restorePlace } = await import("../../stores/placeVisits");
  const { forgetReturnWindow } = await import("../../work/shell/returnRecord");
  setEnabled(true);
  forgetReturnWindow(true);
  placeVisits.reset();
  try {
    openWorkView({ workspaceId: job.id, view: "tasks", task: "A" });
    placeVisits.record();
    openWorkView({ workspaceId: job.id, view: "tasks" });
    keepPlace(job.id, "tasks", { task: "A", byId: true });
    keepPlace(job.id, "tasks", { task: undefined });
    keepPlace(job.id, "tasks", { task: "B" });
    const tab = newTab("linked");
    workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
    openWorkView(null);
    placeVisits.record();
    expect(placeVisitsStore.getState().entries).toHaveLength(2);
    expect(await placeVisits.step("back", p => restorePlace(p, actions.activateTab))).toBe(true);
    expect(workViewNow()?.task).toBe("B");
  } finally {
    placeVisits.reset();
    forgetReturnWindow(true);
  }
});

it("rejects an empty visit and New chat if a different host gains the job ID", async () => {
  const { setEnabled } = await import("../switch");
  const { restorePlace } = await import("../../stores/placeVisits");
  const { workspaceDraft } = await import("../switch/paneOwnership");
  setEnabled(true);
  const place = { kind: "workspace", workspaceId: job.id, environmentId: "box" } as const;
  const first = workspaceStore.getSnapshot().workspaces.find(w => w.id === job.id)!;
  expect(workspaceDraft(first, null)).toEqual({ workspaceId: job.id, environmentId: "box", projectId: null, cwd: job.path });
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...job, path: "/other" }], projects: [] }]);
  project.setProjectCwd(repo.path);
  expect(await restorePlace(place, actions.activateTab)).toBe(false);
  expect(projectStore.getState().projectCwd).toBe(repo.path);
  expect(workspaceDraft(first, null)).toBeNull();
});

it.each(["workspace", "chats"])("lets closing the current Tasks page cancel an outstanding %s change", kind => {
  openWorkView({ workspaceId: job.id, view: "tasks" });
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { placeState.pending = run; });
  if (kind === "workspace") {
    openNative({ version: 1, kind: "workspace", target: { host: "box", workspaceId: repo.id } }, actions, null, () => undefined);
  } else changeChats(true, "code", actions.chats);
  openWorkView(null);
  placeState.pending?.();
  expect(projectStore.getState().projectCwd).toBe(job.path);
  expect(actions.chats).not.toHaveBeenCalled();
  expect(actions.draft).not.toHaveBeenCalled();
});

it.each(["dismiss", "follow", "refresh", "escape", "outside", "missing"])("records a Tasks sheet close according to the user's action (%s)", async action => {
  const { setEnabled } = await import("../switch");
  const { keepPlace } = await import("../../work/shell/place");
  const { openTaskThread } = await import("../../work/tasks/links");
  const { placeVisits, placeVisitsStore, restorePlace } = await import("../../stores/placeVisits");
  const { forgetReturnWindow } = await import("../../work/shell/returnRecord");
  setEnabled(true);
  forgetReturnWindow(true);
  placeVisits.reset();
  try {
    openWorkView({ workspaceId: job.id, view: "tasks" });
    placeVisits.record();
    keepPlace(job.id, "tasks", { task: "B" });
    const before = choose();
    if (action === "follow") {
      workOpenPort.set(actions.thread);
      await openTaskThread("linked");
    }
    const failed = action === "missing" ? (await import("../../work/shell/place")).followingTaskThread() : undefined;
    if (action === "missing") choose();
    if (action === "dismiss" || action === "escape" || action === "outside") {
      render(<><Frame {...props} /><div data-slot="sheet-content"><button data-slot="sheet-close">Close sheet</button></div>
        <div data-slot="sheet-overlay" data-testid="scrim" /></>);
      const close = screen.getByRole("button", { name: "Close sheet" });
      if (action === "dismiss") fireEvent.click(close);
      else if (action === "escape") fireEvent.keyDown(close, { key: "Escape" });
      else fireEvent.pointerDown(screen.getByTestId("scrim"));
    }
    keepPlace(job.id, "tasks", { task: undefined });
    failed?.();
    expect(stillChosen(before, null, "")).toBe(action === "refresh");
    cleanup();
    const tab = newTab("linked");
    workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
    openWorkView(null);
    placeVisits.record();
    expect(placeVisitsStore.getState().entries).toHaveLength(2);
    expect(await placeVisits.step("back", p => restorePlace(p, actions.activateTab))).toBe(true);
    expect(workViewNow()?.view).toBe("tasks");
    expect(workViewNow()?.task).toBe(action === "follow" ? "B" : undefined);
  } finally {
    placeVisits.reset();
    forgetReturnWindow(true);
  }
});

it("keeps the selected Mac job when an earlier host adds that path, then refuses its replacement", async () => {
  const { setEnabled } = await import("../switch");
  const { workspaceDraft } = await import("../switch/paneOwnership");
  const { workspaceByPath } = await import("../../lib/tcserver/workspaces");
  setEnabled(true);
  const copy = { ...job, id: "macJob", path: "/shared" };
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [copy], projects: [] }]);
  project.enterWorkspace(copy.path);
  const read = () => workspaceByPath(workspaceStore.getSnapshot().workspaces, copy.path);
  const selected = read()!;
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo, { ...copy, id: "boxJob" }], projects: [] }]);
  expect(read()?.environmentId).toBe("mac");
  expect(workspaceDraft(read()!, null)?.workspaceId).toBe(copy.id);
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [job], projects: [] }]);
  expect(projectStore.getState().selectedWorkspace).toEqual({ id: selected.id, environmentId: selected.environmentId });
  expect(renderHook(() => usePlaces()).result.current.current).toBeUndefined();
  const { placeNow } = await import("../../stores/placeVisits");
  expect(placeNow()).toBeNull();
});

it("uses the local twin of a project remembered from another linked job", async () => {
  const { workspaceDraft } = await import("../switch/paneOwnership");
  const box = { ...job, linkId: "shared" };
  const mac = { ...box, id: "macJob", path: "/other" };
  const p = { id: "p", workspaceId: job.id, cwd: job.path, linkId: "shared-project" };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [box], projects: [p] },
    { environmentId: "mac", workspaces: [mac], projects: [{ ...p, id: "twin", workspaceId: mac.id, cwd: mac.path }] },
  ]);
  const selected = workspaceStore.getSnapshot().workspaces.find(w => w.id === mac.id)!;
  expect(workspaceDraft(selected, "p")).toMatchObject({ environmentId: "mac", projectId: "twin", workspaceId: mac.id });
  expect(workspaceDraft(selected, "unknown")).toBeNull();
});

it.each([true, false])("checks the destination before moving an unsent draft and taking the window (collision %s)", async collision => {
  const { setEnabled } = await import("../switch");
  const { draftPicks, projectDrafts } = await import("../../lib/projectDrafts");
  setEnabled(true);
  const mac = { ...job, id: "macJob", path: collision ? job.path : "/other" };
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [mac], projects: [] }]);
  const draft = newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id });
  sessionStore.mutate([draft]);
  const tab = newTab(draft.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  projectDrafts.put("loose:job", { ...draftPicks(draft), segments: [{ text: "Still here" }], attachments: [] });
  const before = choose();
  try {
    expect(fileWorkDraft(draft.id, { environmentId: "mac", workspaceId: mac.id, cwd: mac.path, projectId: null })).toBe(!collision);
    expect(stillChosen(before, null, "")).toBe(collision);
    expect(sessionStore.get(draft.id)?.workspaceId).toBe(collision ? job.id : mac.id);
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
    expect(projectDrafts.get(collision ? "loose:job" : "loose:macJob")?.segments).toEqual([{ text: "Still here" }]);
  } finally {
    projectDrafts.clear("loose:job");
    projectDrafts.clear("loose:macJob");
  }
});

it.each([true, false])("guards a native Work link to a same-path copy (collision %s)", async collision => {
  const { openWorkLink } = await import("../switch/workPane");
  const mac = { ...job, id: "macJob", path: collision ? job.path : "/other" };
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [mac], projects: [] }]);
  sessionStore.hydrate([{ environmentId: "mac", sessions: [{ ...sessionStore.metaOf("linked")!, id: "macLink", workspaceId: mac.id, cwd: mac.path } as never] }]);
  const open = vi.fn(async () => {});
  const failed = vi.fn();
  const stale = choose();
  const live = choose();
  await openWorkLink("macLink", open, failed, stale, () => stillChosen(stale, null, ""));
  expect(open).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
  await openWorkLink("macLink", open, failed, live, () => stillChosen(live, null, ""));
  expect(failed).toHaveBeenCalledTimes(collision ? 1 : 0);
  expect(open).toHaveBeenCalledTimes(collision ? 0 : 1);
  if (!collision) expect(open.mock.calls[0]).toMatchObject(["macLink", undefined, { owner: { id: mac.id, environmentId: "mac" }, frameChoice: expect.any(Number) }]);
});

it("keeps a deferred open alive when a task disappears from the list", async () => {
  const { keepPlace } = await import("../../work/shell/place");
  const { setEnabled } = await import("../switch");
  const { forgetReturnWindow } = await import("../../work/shell/returnRecord");
  setEnabled(true);
  forgetReturnWindow(true);
  openWorkView({ workspaceId: job.id, view: "tasks" });
  keepPlace(job.id, "tasks", { task: "gone" });
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { placeState.pending = run; });
  changeChats(true, "code", actions.chats);
  render(<Tasks client={fakeTasksClient([])} startThread={actions.newThread} workspaceId={job.id} />);
  placeState.pending?.();
  expect(actions.chats).toHaveBeenCalledOnce();
  forgetReturnWindow(true);
});

it("updates an empty workspace after rename, linking, sector change and removal", async () => {
  const { setEnabled } = await import("../switch");
  const { visitWorkspace } = await import("../../stores/project");
  const { workspaceDraft } = await import("../switch/paneOwnership");
  const { placeNow } = await import("../../stores/placeVisits");
  setEnabled(true);
  project.enterWorkspace(job.path);
  const pinned = projectStore.getState().selectedWorkspace;
  const updated = { ...job, name: "Renamed", sector: "cosmic", linkId: "new-link" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [updated], projects: [] }]);
  const read = () => visitWorkspace(job.path, pinned, workspaceStore.getSnapshot());
  expect(read()).toMatchObject(updated);
  expect(workspaceDraft(read()!, null)).toMatchObject({ workspaceId: job.id, environmentId: "box" });
  const { result } = renderHook(() => usePlaces());
  expect(result.current.current?.name).toBe("Renamed");
  act(() => workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo], projects: [] }]));
  expect(result.current.current).toBeUndefined();
  expect(placeNow()).toBeNull();
  expect(read()).toBeNull();
});

it("restores the computer for an empty job even when the other host answers first", async () => {
  const { setEnabled } = await import("../switch");
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot, parseWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { visitWorkspace } = await import("../../stores/project");
  setEnabled(true);
  const session = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const tab = newTab(session.id);
  const owner = { id: "macJob", environmentId: "mac" };
  const snapshot = collectWorkspaceSnapshot([tab], [session], "", job.path, [], undefined, owner);
  expect(parseWorkspaceSnapshot({ ...snapshot, selectedWorkspace: { id: 2 } })?.selectedWorkspace).toBeUndefined();
  expect(parseWorkspaceSnapshot({ ...snapshot, activeTabId: tab.id })?.selectedWorkspace).toBeUndefined();
  const resumed = hydrateWorkspaceSnapshot(JSON.parse(JSON.stringify(snapshot)), new Map([[session.id, session]]));
  expect(resumed?.selectedWorkspace).toEqual(owner);
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...job, id: owner.id }], projects: [] }]);
  bootstrapWorkspace({ resumed, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
  const state = projectStore.getState();
  expect(state.selectedWorkspace).toEqual(owner);
  const read = () => visitWorkspace(state.projectCwd, state.selectedWorkspace, workspaceStore.getSnapshot());
  expect(read()).toMatchObject(owner);
  expect(fileDestination().job).toMatchObject(owner);
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...repo, id: "unrelated" }], projects: [] }]);
  expect(read()).toBeNull();
  render(<EmptyWorkPane unavailable open={actions.newThread} />);
  const blocked = screen.getByRole("button", { name: "New chat" });
  fireEvent.click(blocked);
  expect(actions.newThread).not.toHaveBeenCalled();
  expect(fileDestination().current()).toBe(false);
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const stop = installActiveSessionSync();
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...job, id: owner.id }], projects: [] }]);
  await waitFor(() => expect(read()).toMatchObject(owner));
  stop();
  expect(fileDestination().job).toMatchObject(owner);
});

it("returns to the exact tab between linked Work jobs and opens files on the selected computer", async () => {
  const { setEnabled } = await import("../switch");
  const { restorePlace } = await import("../../stores/placeVisits");
  const { localEditor } = await import("../switch/paneOwnership");
  const { openFileInWorkspace } = await import("../../stores/workspaceActions");
  setEnabled(true);
  const box = { ...job, linkId: "shared" };
  const mac = { ...box, id: "macJob", path: "/other" };
  const p = { id: "p", workspaceId: job.id, cwd: job.path, linkId: "shared-project" };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [box], projects: [p] },
    { environmentId: "mac", workspaces: [mac], projects: [{ ...p, id: "twin", workspaceId: mac.id, cwd: mac.path }] },
  ]);
  const session = newSession("box", "codex", box.path, undefined, undefined, { workspaceId: job.id });
  const tab = newTab(session.id);
  sessionStore.mutate([session]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(box.path);
  project.selectProject(p.id);
  project.enterWorkspace(mac.path);
  expect(workspaceTabsStore.getState().activeTabId).toBe("");
  const file = fileDestination();
  expect(file.cwd).toBe(mac.path);
  expect(file.job?.environmentId).toBe("mac");
  const editor = newFileTab("/other/report", file.cwd, false, undefined, file.job?.environmentId);
  const state = openFileInWorkspace(initialWorkspaceTabsState(), editor, false);
  expect(localEditor(state.tabs[0]!, file.job!, workspaceStore.getSnapshot())).toBe(true);
  expect(await restorePlace({ kind: "tab", tabId: tab.id }, id => {
    workspace.setActiveTabId(id);
    project.followSession(session);
  })).toBe(true);
  expect(projectStore.getState().projectCwd).toBe(job.path);
  expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
  expect(foreignWorkPane(projectStore.getState().projectCwd, session, workspaceStore.getSnapshot())).toBe(false);
});

it("clears the task in Back when a known linked thread cannot open on its computer", async () => {
  const { setEnabled } = await import("../switch");
  const { keepPlace } = await import("../../work/shell/place");
  const { openTaskThread } = await import("../../work/tasks/links");
  const { placeVisits, placeVisitsStore } = await import("../../stores/placeVisits");
  const { forgetReturnWindow } = await import("../../work/shell/returnRecord");
  setEnabled(true);
  forgetReturnWindow(true);
  placeVisits.reset();
  try {
    openWorkView({ workspaceId: job.id, view: "tasks" });
    placeVisits.record();
    keepPlace(job.id, "tasks", { task: "B" });
    let refused: (() => void) | undefined;
    workOpenPort.set((_, failed?: () => void) => { refused = failed; });
    await openTaskThread("linked");
    keepPlace(job.id, "tasks", { task: undefined });
    refused?.();
    expect(placeVisitsStore.getState().entries[0]).toEqual(expect.objectContaining({ view: { workspaceId: job.id, view: "tasks" } }));
  } finally {
    placeVisits.reset();
    forgetReturnWindow(true);
  }
});

it.each(["now", "later"])("restores an active draft to its computer when a competing host answers first (%s)", async timing => {
  const { setEnabled } = await import("../switch");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const { workspaceByPath } = await import("../../lib/tcserver/workspaces");
  setEnabled(true);
  const mac = { ...job, id: "macJob" };
  const draft = newSession("mac", "codex", mac.path, undefined, undefined, { workspaceId: mac.id });
  const tab = newTab(draft.id);
  const add = () => workspaceStore.hydrate([{ environmentId: "mac", workspaces: [mac], projects: [] }]);
  if (timing === "now") add();
  const resumed = { sessions: [draft], tabs: [tab], activeTabId: tab.id, projectCwd: mac.path };
  bootstrapWorkspace({ resumed, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
  const stop = installActiveSessionSync();
  try {
    expect(projectStore.getState().selectedWorkspace).toEqual({ id: mac.id, environmentId: "mac" });
    if (timing === "later") add();
    await waitFor(() => expect(workspaceByPath(workspaceStore.workspaces, mac.path)?.environmentId).toBe("mac"));
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
    expect(foreignWorkPane(mac.path, draft, workspaceStore.getSnapshot())).toBe(false);
  } finally { stop(); }
});

it("drops the frame's saved owner at switch-off and ignores it on a legacy relaunch", async () => {
  const { setEnabled } = await import("../switch");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const { workspaceByPath } = await import("../../lib/tcserver/workspaces");
  setEnabled(true);
  project.enterWorkspace(job.path);
  const stop = installActiveSessionSync();
  try {
    expect(projectStore.getState().selectedWorkspace?.id).toBe(job.id);
    setEnabled(false);
    expect(projectStore.getState().selectedWorkspace).toBeUndefined();
    const owner = { environmentId: "mac", id: "macJob" };
    workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...job, id: owner.id }], projects: [] }]);
    const resumed = { sessions: [], tabs: [], activeTabId: "", projectCwd: job.path, selectedWorkspace: owner };
    bootstrapWorkspace({ resumed, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
    expect(projectStore.getState().selectedWorkspace).toBeUndefined();
    expect(workspaceByPath(workspaceStore.workspaces, job.path)?.environmentId).toBe("box");
  } finally { stop(); }
});

it.each(["file", "project", "older project"])("preserves the computer of a restored %s tab through late catalog data", async kind => {
  const { setEnabled } = await import("../switch");
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const { openFileInWorkspace } = await import("../../stores/workspaceActions");
  const { focusedFileTab } = await import("../../lib/layout");
  setEnabled(true);
  const mac = { ...job, id: "macJob" };
  const owner = { id: mac.id, environmentId: "mac" };
  const draft = newSession("mac", "codex", mac.path, undefined, undefined, { projectId: "p" });
  const file = newFileTab("/job/report", job.path, false, undefined, "mac");
  const tab = kind === "file" ? openFileInWorkspace(initialWorkspaceTabsState(), file, false).tabs[0]! : newTab(draft.id);
  const sessions = kind === "file" ? [] : [draft];
  const saved = collectWorkspaceSnapshot([tab], sessions, tab.id, mac.path, [], undefined, kind === "older project" ? undefined : owner);
  const resumed = hydrateWorkspaceSnapshot(JSON.parse(JSON.stringify(saved)), new Map(sessions.map(s => [s.id, s])))!;
  if (kind === "file") expect(focusedFileTab(resumed.tabs[0]!)?.environmentId).toBe("mac");
  if (kind !== "older project") expect(resumed.selectedWorkspace).toEqual(owner);
  bootstrapWorkspace({ resumed, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
  const stop = installActiveSessionSync();
  try {
    expect(projectStore.getState().selectedWorkspace?.environmentId).toBe("mac");
    const { result } = renderHook(() => usePlaces());
    expect(result.current.current).toBeUndefined();
    act(() => workspaceStore.hydrate([{ environmentId: "mac", workspaces: [mac], projects: [{ id: "p", workspaceId: mac.id, cwd: mac.path }] }]));
    await waitFor(() => expect(result.current.current).toMatchObject(owner));
    expect(projectStore.getState().selectedWorkspace).toEqual(owner);
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
  } finally { stop(); }
});

it("reconciles a legacy linked folder with the active session's own path on relaunch", async () => {
  const { setEnabled } = await import("../switch");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  setEnabled(true);
  const box = { ...repo, linkId: "linked" };
  const mac = { ...box, path: "/macRepo", id: "mac" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [box], projects: [] }, { environmentId: "mac", workspaces: [mac], projects: [] }]);
  const session = newSession("mac", "codex", mac.path, undefined, undefined, { workspaceId: mac.id });
  const tab = newTab(session.id);
  const resumed = { sessions: [session], tabs: [tab], activeTabId: tab.id, projectCwd: box.path };
  bootstrapWorkspace({ resumed, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
  expect(projectStore.getState().projectCwd).toBe(mac.path);
  expect(renderHook(() => usePlaces()).result.current.current?.id).toBe(mac.id);
});

it("moves to global Chats before showing a loose chat on a computer with no folders", async () => {
  const { enterLooseChat } = await import("../switch/places");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  project.enterWorkspace(job.path);
  openWorkView({ workspaceId: job.id, view: "tasks" });
  const create = vi.fn(() => {
    expect(workViewNow()).toBeNull();
    expect(projectStore.getState().projectCwd).toBe("~");
    expect(projectStore.getState().selectedWorkspace).toBeUndefined();
    expect(projectStore.getState().selectedProjectId).toBeNull();
  });
  enterLooseChat(create);
  expect(create).toHaveBeenCalledOnce();
});

it("rejects a draft in an active Code visit after its owner leaves a shared path", async () => {
  const { visitWorkspace } = await import("../../stores/project");
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  const session = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const tab = newTab(session.id);
  sessionStore.mutate([session]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(repo.path);
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...repo, id: "macRepo" }], projects: [] },
    { environmentId: "box", workspaces: [job], projects: [] }]);
  expect(visitWorkspace(repo.path, projectStore.getState().selectedWorkspace, workspaceStore.getSnapshot())).toBeNull();
  expect(fileDestination().current()).toBe(false);
});

it("does not create a fallback draft on the first responding host when resuming a window", async () => {
  const { setEnabled } = await import("../switch");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { rememberProject } = await import("../../lib/recents");
  const { projectDrafts } = await import("../../lib/projectDrafts");
  setEnabled(true);
  const first = { ...repo, id: "first", path: "/same" };
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [first], projects: [] }]);
  rememberProject(first.path);
  const session = newSession("box", "codex", first.path, undefined, undefined, { workspaceId: "saved" });
  const tab = newTab(session.id);
  const resumed = { sessions: [session], tabs: [tab], activeTabId: tab.id, projectCwd: first.path };
  try {
    bootstrapWorkspace({ resumed, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
    expect(projectDrafts.get("loose:first")).toBeUndefined();
  } finally {
    projectDrafts.clear("loose:first");
  }
});

it("draft ownership at startup uses the remote-only recent folder, even without a saved layout", async () => {
  const { setEnabled } = await import("../switch");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { rememberProject } = await import("../../lib/recents");
  const { projectDrafts } = await import("../../lib/projectDrafts");
  setEnabled(true);
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as never);
  rememberProject(repo.path);
  try {
    bootstrapWorkspace({ resumed: null, windowTransfer: null, installedUpdate: null, history: [], historyCwd: null });
    expect(projectDrafts.get("loose:repo")).toMatchObject({ environmentId: "box", workspaceId: repo.id });
    expect(projectStore.getState().selectedWorkspace).toEqual({ id: repo.id, environmentId: "box" });
  } finally {
    projectDrafts.clear("loose:repo");
  }
});

it("draft ownership refuses a missing project twin instead of making a loose chat", async () => {
  const { workspaceDraft } = await import("../switch/paneOwnership");
  const box = { ...repo, linkId: "linked" };
  const mac = { ...box, id: "mac", path: "/local" };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [box], projects: [{ id: "only", workspaceId: box.id, cwd: box.path, linkId: "p" }] },
    { environmentId: "mac", workspaces: [mac], projects: [] },
  ]);
  const local = workspaceStore.workspaces.find(w => w.id === mac.id)!;
  expect(workspaceDraft(local, "only")).toBeNull();
  expect(workspaceDraft(local, null)).toMatchObject({ workspaceId: mac.id, projectId: null });
});

it.each(["off/on", "explicit tab"])("draft ownership handles %s with a replacement at the same path", async action => {
  const { setEnabled } = await import("../switch");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const { visitWorkspace } = await import("../../stores/project");
  setEnabled(true);
  const session = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const tab = newTab(session.id);
  sessionStore.mutate([session]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(repo.path);
  const stop = installActiveSessionSync();
  try {
    const other = { ...repo, id: "replacement" };
    workspaceStore.hydrate([{ environmentId: "mac", workspaces: [other], projects: [] },
      { environmentId: "box", workspaces: [job], projects: [] }]);
    const read = () => visitWorkspace(repo.path, projectStore.getState().selectedWorkspace, workspaceStore.getSnapshot());
    expect(read()).toBeNull();
    if (action === "off/on") {
      setEnabled(false);
      setEnabled(true);
      expect(read()).toBeNull();
      expect(projectStore.getState().selectedWorkspace).toEqual({ environmentId: "box", id: repo.id });
    } else {
      const next = newSession("mac", "codex", repo.path, undefined, undefined, { workspaceId: other.id });
      const opened = newTab(next.id);
      sessionStore.mutate([session, next]);
      workspaceTabsStore.setState(initialWorkspaceTabsState([tab, opened], opened.id), true);
      project.followSession(next);
      expect(read()).toMatchObject({ environmentId: "mac", id: other.id });
    }
  } finally { stop(); }
});

it("draft ownership rejects an ambiguous recent folder and a missing remembered project without a fallback", async () => {
  const { setEnabled } = await import("../switch");
  const { newBootSeed } = await import("../../stores/bootstrap");
  const { projectDrafts } = await import("../../lib/projectDrafts");
  setEnabled(true);
  const copy = { host: "box", workspaceId: repo.id };
  const route = { version: 1, kind: "workspace", target: copy } as const;
  expect(openNative(route, actions, null, () => ({ ...copy, projectId: "lost" }))).toBeNull();
  expect(projectStore.getState().projectCwd).toBe(repo.path);
  expect(workspaceTabsStore.getState().activeTabId).toBe("");
  expect(actions.draft).not.toHaveBeenCalled();
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...repo, id: "other" }], projects: [] }]);
  const put = vi.spyOn(projectDrafts, "put");
  expect(newBootSeed(repo.path)).toBeNull();
  expect(put).not.toHaveBeenCalled();
});

it("draft ownership survives a replacement Work row until the user picks it", async () => {
  const { setEnabled } = await import("../switch");
  const { draftTarget } = await import("../../stores/project");
  setEnabled(true);
  const session = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const tab = newTab(session.id);
  sessionStore.mutate([session]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(repo.path);
  const draft = () => draftTarget({}, workspaceStore.getSnapshot());
  expect(draft()).toMatchObject({ environmentId: "box", workspaceId: repo.id });
  workspaceStore.hydrate([{ environmentId: "mac", workspaces: [{ ...job, path: repo.path, id: "foreign" }], projects: [] },
    { environmentId: "box", workspaces: [job], projects: [] }]);
  expect(draft()).toBeNull();
  expect(renderHook(() => usePlaces()).result.current.route).toMatchObject({ kind: "thread", thread: { sessionId: session.id } });
  project.enterWorkspace(repo.path);
  expect(workspaceTabsStore.getState().activeTabId).toBe("");
  expect(draft()).toMatchObject({ environmentId: "mac", workspaceId: "foreign" });
});

it("releases an archived project but holds its selection while its computer is missing", async () => {
  const { setEnabled } = await import("../switch");
  const { draftTarget } = await import("../../stores/project");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  setEnabled(true);
  const p = { id: "one", workspaceId: repo.id, cwd: repo.path };
  const publish = (archived: boolean) => workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo], projects: [{ ...p, archived }] }]);
  publish(false);
  project.enterWorkspace(repo.path);
  project.selectProject(p.id);
  const stop = installActiveSessionSync();
  try {
    workspaceStore.hydrate([{ environmentId: "box", workspaces: [job], projects: [] }]);
    await Promise.resolve();
    expect(projectStore.getState().selectedProjectId).toBe(p.id);
    expect(draftTarget({}, workspaceStore.getSnapshot())).toBeNull();
    publish(true);
    await waitFor(() => expect(projectStore.getState().selectedProjectId).toBeNull());
    expect(draftTarget({}, workspaceStore.getSnapshot())).toMatchObject({ workspaceId: repo.id, projectId: null });
  } finally { stop(); }
});

it("a linked card may open its existing thread even without a local project twin", async () => {
  const { cardLanding } = await import("../switch/paneOwnership");
  const other = { ...job, id: "other", path: "/mac", linkId: "group" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [{ ...job, linkId: "group" }],
    projects: [{ id: "boxOnly", workspaceId: job.id, cwd: job.path }] },
    { environmentId: "mac", workspaces: [other], projects: [] }]);
  sessionStore.adopt({ ...sessionStore.metaOf("linked")!, projectId: "boxOnly", updatedAt: 2 });
  expect(cardLanding("boxOnly", workspaceStore.workspaces.find(w => w.id === other.id)!, undefined))
    .toMatchObject({ id: "linked", owner: { id: job.id, environmentId: "box" } });
});

it("only a confirmed project deletion releases the selected project", async () => {
  const { setEnabled } = await import("../switch");
  const { deleteLinked } = await import("../../lib/projectHome");
  const api = await import("../../lib/tcserver/projects");
  const remove = vi.spyOn(api, "deleteProject").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  setEnabled(true);
  project.enterWorkspace(repo.path);
  project.selectProject("removed");
  const row = { id: "removed", environmentId: "box" } as never;
  await expect(deleteLinked(row, [])).rejects.toThrow("offline");
  expect(projectStore.getState().selectedProjectId).toBe("removed");
  await deleteLinked(row, []);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(projectStore.getState().selectedProjectId).toBeNull();
});

it("restores a saved empty job even when the window never had a tab", async () => {
  const { setEnabled } = await import("../switch");
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  setEnabled(true);
  const owner = { environmentId: "box", id: job.id };
  const snap = collectWorkspaceSnapshot([], [], "", job.path, [], undefined, owner);
  expect(hydrateWorkspaceSnapshot(snap, new Map())).toMatchObject({ selectedWorkspace: owner, activeTabId: "", tabs: [], sessions: [] });
});

it("never hydrates a shared project record from another computer into the selected tab", async () => {
  const { setEnabled } = await import("../switch");
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
  setEnabled(true);
  const mac = newSession("mac", "codex", "/mac", undefined, undefined, { projectId: "local", workspaceId: "macRepo" });
  const box = newSession("box", "codex", repo.path, undefined, undefined, { projectId: "remote", workspaceId: repo.id });
  const tab = newTab(mac.id);
  const owner = { environmentId: "mac", id: "macRepo" };
  const snap = collectWorkspaceSnapshot([tab], [mac], tab.id, mac.cwd, [], undefined, owner);
  projectDrafts.put("shared", { ...draftPicks(box), segments: [{ text: "Box words" }], attachments: [] });
  try {
    const restored = hydrateWorkspaceSnapshot(snap, new Map(), undefined, { keyOf: () => "shared" });
    expect(restored?.selectedWorkspace).toEqual(owner);
    expect(restored?.sessions.some(s => s.environmentId === "box")).toBe(false);
    expect(projectDrafts.get("shared")).toMatchObject({ id: box.id, segments: [{ text: "Box words" }] });
  } finally { projectDrafts.clear("shared"); }
});

it.each(["switch", "resume"])("parks an unrelated legacy tab under a Work folder on %s", async how => {
  const { setEnabled } = await import("../switch");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const { bootstrapWorkspace } = await import("../../stores/bootstrap");
  const { draftTarget } = await import("../../stores/project");
  const session = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const tab = newTab(session.id);
  setEnabled(how === "resume");
  const resumed = { tabs: [tab], activeTabId: tab.id, projectCwd: job.path, sessions: [session] };
  bootstrapWorkspace({ resumed, history: [], historyCwd: null, windowTransfer: null, installedUpdate: null });
  const stop = installActiveSessionSync();
  try {
    if (how === "switch") setEnabled(true);
    expect(projectStore.getState().selectedWorkspace?.id).toBe(job.id);
    expect(workspaceTabsStore.getState().activeTabId).toBe("");
    expect(draftTarget({}, workspaceStore.getSnapshot())?.workspaceId).toBe(job.id);
  } finally { stop(); }
});

it("a Work visit made with the frame off supersedes a stale owner on the same path", async () => {
  const { setEnabled } = await import("../switch");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  setEnabled(true);
  project.enterWorkspace(job.path);
  const stop = installActiveSessionSync();
  try {
    setEnabled(false);
    workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo], projects: [] },
      { environmentId: "mac", workspaces: [{ ...job, id: "newJob" }], projects: [] }]);
    setWorkOn("mac", true);
    project.enterWorkspace(job.path);
    openWorkView({ workspaceId: "newJob", view: "tasks" });
    setEnabled(true);
    expect(projectStore.getState().selectedWorkspace).toEqual({ id: "newJob", environmentId: "mac" });
    expect(workViewNow()?.workspaceId).toBe("newJob");
  } finally { stop(); }
});

it("skips an unavailable tab on Back but leaves it in the window", async () => {
  const { setEnabled } = await import("../switch");
  const { placeVisits, placeVisitsStore } = await import("../../stores/placeVisits");
  setEnabled(true);
  const sessions = [repo, { ...job, id: "gone", path: "/gone" }, job].map(row =>
    newSession("box", "codex", row.path, undefined, undefined, { workspaceId: row.id }));
  const tabs = sessions.map(s => newTab(s.id));
  sessionStore.mutate(sessions);
  workspaceTabsStore.setState(initialWorkspaceTabsState(tabs, tabs[2]!.id), true);
  placeVisitsStore.setState({ entries: tabs.map(t => ({ kind: "tab", tabId: t.id })), cursor: 2 });
  const restore = vi.fn(() => true);
  try {
    await placeVisits.step("back", restore);
    expect(restore).toHaveBeenCalledWith({ kind: "tab", tabId: tabs[0]!.id });
    expect(workspaceTabsStore.getState().tabs).toHaveLength(3);
  } finally { placeVisits.reset(); }
});

it("an explicit linked draft move changes the next New and Split target", async () => {
  const { setEnabled } = await import("../switch");
  const { draftTarget } = await import("../../stores/project");
  const { retargetDraft } = await import("../../chrome/DraftHostPicker");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  setEnabled(true);
  const box = { ...repo, linkId: "same" };
  const mac = { ...box, id: "other", path: "/mac" };
  const p = { id: "p", workspaceId: box.id, linkId: "shared", cwd: box.path };
  const twin = { ...p, id: "twin", workspaceId: mac.id, cwd: mac.path, environmentId: "mac" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [box], projects: [p] },
    { environmentId: "mac", workspaces: [mac], projects: [twin] }]);
  const session = newSession("box", "codex", box.path, undefined, undefined, { projectId: p.id, workspaceId: box.id });
  const tab = newTab(session.id);
  sessionStore.mutate([session]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(box.path);
  const stop = installActiveSessionSync();
  try {
    retargetDraft(session.id, twin);
    await waitFor(() => expect(draftTarget({}, workspaceStore.getSnapshot())).toMatchObject({
      environmentId: "mac", workspaceId: mac.id, projectId: twin.id,
    }));
  } finally { stop(); }
});

it("follows a cross-workspace Search split and the pane chosen on return", async () => {
  const { setEnabled } = await import("../switch");
  const { workspaceActions } = await import("../../stores/workspaceActions");
  const { currentActivePane } = await import("../../stores/project");
  setEnabled(true);
  const work = newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id });
  const code = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const tab = newTab(work.id);
  sessionStore.mutate([work, code]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(job.path);
  expect(workspaceActions.splitBeside(work.id, code.id)).toBe(true);
  project.followSession(code);
  expect(projectStore.getState().selectedWorkspace?.id).toBe(repo.id);
  expect(currentActivePane().active?.id).toBe(code.id);
  workspaceActions.focusPane(work.id);
  project.followSession(work);
  expect(projectStore.getState().selectedWorkspace?.id).toBe(job.id);
  expect(currentActivePane().active?.id).toBe(work.id);
  expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
});

it("filing a global draft and then choosing No project moves its record and selection together", async () => {
  const { setEnabled } = await import("../switch");
  const { draftTarget } = await import("../../stores/project");
  const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
  setEnabled(true);
  const p = { id: "chosen", workspaceId: repo.id, cwd: repo.path };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo], projects: [p] }]);
  const draft = newSession("box", "codex", "~");
  const tab = newTab(draft.id);
  project.setProjectCwd("~");
  sessionStore.mutate([draft]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  projectDrafts.put("loose:", { ...draftPicks(draft), segments: [{ text: "Unsent" }], attachments: [] });
  const to = { environmentId: "box", workspaceId: repo.id, cwd: p.cwd, projectId: p.id };
  try {
    expect(fileWorkDraft(draft.id, to)).toBe(true);
    expect(projectDrafts.get("loose:")).toBeUndefined();
    expect(draftTarget({}, workspaceStore.getSnapshot())).toEqual(to);
    expect(fileWorkDraft(draft.id, { ...to, projectId: null })).toBe(true);
    expect(draftTarget({}, workspaceStore.getSnapshot())).toEqual({ ...to, projectId: null });
    expect(projectDrafts.get("loose:repo")).toMatchObject({ id: draft.id, projectId: null, segments: [{ text: "Unsent" }] });
  } finally { projectDrafts.clear(projectDrafts.keyOfDraft(draft.id)!); }
});

it.each([0, 1])("closing side %s of a cross-workspace split follows the survivor immediately", async side => {
  const { setEnabled } = await import("../switch");
  const { installActiveSessionSync } = await import("../../stores/subscriptions");
  const { closeLeaf, splitPane } = await import("../../lib/layout");
  setEnabled(true);
  const rows = [job, repo];
  const sessions = rows.map(w => newSession("box", "codex", w.path, undefined, undefined, { workspaceId: w.id }));
  sessionStore.mutate(sessions);
  const closing = sessions[side]!;
  const tab = newTab(closing.id);
  tab.layout = splitPane(tab.layout, closing.id, "right", sessions[1 - side]!.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  project.enterWorkspace(rows[side]!.path);
  const stop = installActiveSessionSync();
  try {
    workspace.setTabs([closeLeaf(tab, closing.id)!]);
    expect(projectStore.getState().selectedWorkspace?.id).toBe(rows[1 - side]!.id);
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
  } finally { stop(); }
});

it("closing the only file in an empty job skips the parked foreign tab and Back skips a missing file owner", async () => {
  const { setEnabled } = await import("../switch");
  const { placeAlive } = await import("../../stores/placeVisits");
  const { openFileInWorkspace } = await import("../../stores/workspaceActions");
  const { planEditorClose } = await import("../../stores/project");
  setEnabled(true);
  const s = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  sessionStore.mutate([s]);
  const parked = newTab(s.id);
  project.enterWorkspace(job.path);
  const file = newFileTab("/job/doc", job.path, false, "monaco", "box");
  const opened = openFileInWorkspace(initialWorkspaceTabsState([parked], ""), file, false);
  workspaceTabsStore.setState(opened, true);
  const place = { kind: "tab", tabId: opened.activeTabId } as const;
  expect(placeAlive(place)).toBe(true);
  expect(planEditorClose(opened.activeTabId)).toEqual({ action: "park" });
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo], projects: [] }]);
  expect(placeAlive(place)).toBe(false);
});

it.each(["success", "wrong host", "failed", "superseded"])("filing into a chosen unlisted folder on a specific computer: %s", async outcome => {
  const { setEnabled } = await import("../switch");
  const { registerDraftFolder } = await import("../../stores/project");
  const { projectDrafts, draftPicks } = await import("../../lib/projectDrafts");
  setEnabled(true);
  const draft = newSession("box", "codex", "~");
  const tab = newTab(draft.id);
  project.setProjectCwd("~");
  sessionStore.mutate([draft]);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  projectDrafts.put("loose:", { ...draftPicks(draft), segments: [{ text: "Keep" }], attachments: [] });
  const row = { ...repo, id: "sub", path: "/repo/sub", environmentId: outcome === "wrong host" ? "box" : "mac" };
  const create = vi.spyOn(await import("../../lib/tcserver/projects"), "createWorkspace").mockImplementation(async () => {
    if (outcome === "failed") throw Error("No connection");
    if (outcome === "superseded") choose();
    workspaceStore.hydrate([{ environmentId: row.environmentId, workspaces: [row], projects: [] }]);
    return row;
  });
  try {
    const result = await registerDraftFolder(draft.id, row.path, "mac", choose());
    expect(create).toHaveBeenCalledWith("mac", row.path);
    expect(result).toBe(outcome === "success" ? true : outcome === "superseded" ? undefined : false);
    expect(sessionStore.get(draft.id)?.environmentId).toBe(outcome === "success" ? "mac" : "box");
    expect(projectDrafts.get(outcome === "success" ? "loose:sub" : "loose:")?.segments).toEqual([{ text: "Keep" }]);
  } finally { projectDrafts.clear(projectDrafts.keyOfDraft(draft.id)!); }
});

it.each(["/checkout", "~", "~work"])("a host-tagged file keeps its opening visit from %s through relaunch and Back", async cwd => {
  const { setEnabled } = await import("../switch");
  const { placeAlive } = await import("../../stores/placeVisits");
  const { openFileInWorkspace } = await import("../../stores/workspaceActions");
  const { collectWorkspaceSnapshot, hydrateWorkspaceSnapshot } = await import("../../lib/workspaceSnapshot");
  setEnabled(true);
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [repo, job], projects: [{ id: "project", cwd: "/checkout", workspaceId: repo.id }] }]);
  const file = { ...newFileTab("/doc", cwd, false, "monaco", "box"), ...(cwd.startsWith("~") && { visit: { path: cwd } }) };
  const state = openFileInWorkspace(initialWorkspaceTabsState(), file, false);
  const saved = collectWorkspaceSnapshot(state.tabs, [], state.activeTabId, cwd);
  const restored = hydrateWorkspaceSnapshot(saved, new Map())!;
  workspaceTabsStore.setState(initialWorkspaceTabsState(restored.tabs, restored.activeTabId), true);
  expect(placeAlive({ kind: "tab", tabId: restored.activeTabId })).toBe(true);
  expect(project.followEditor(restored.tabs[0]!)).toBe(true);
  expect(projectStore.getState().projectCwd).toBe(cwd.startsWith("~") ? cwd : repo.path);
});

it("remembers an empty job even when the last editor left no tabs", async () => {
  const { setEnabled } = await import("../switch");
  setEnabled(true);
  project.enterWorkspace(job.path);
  workspaceTabsStore.setState(initialWorkspaceTabsState(), true);
  expect(renderHook(() => usePlaces()).result.current.places.get(target)).toEqual({ ...target, empty: true });
});

it.each(["", "Later"])("refused first send returns to an unfocused split before %s without moving focus", async later => {
  const { restoreRefusedDraft } = await import("../switch/refusedDraft");
  const { container } = render(<>
    <section data-session-drop="first"><div data-composer-input="">{later}</div></section>
    <section data-session-drop="second"><div data-composer-input="" tabIndex={0}>Other</div></section>
  </>);
  const [first, second] = container.querySelectorAll<HTMLElement>("[data-composer-input]");
  second!.focus();
  const save = vi.fn();
  first!.addEventListener("input", save);
  const draft = { segments: [{ text: "First" }], attachments: [] };
  restoreRefusedDraft("closed", draft);
  restoreRefusedDraft("first", draft);
  expect(first!.textContent).toBe(later ? "First\n\nLater" : "First");
  expect(save).toHaveBeenCalledOnce();
  expect(second!.textContent).toBe("Other");
  expect(document.activeElement).toBe(second);
});

it("leaves Escape with composition, held keys, editors and popups that close before the event bubbles", () => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  const list = screen.getByRole("region", { name: "Overview" });
  for (const extra of [{ repeat: true }, { ctrlKey: true }, { shiftKey: true }, { keyCode: 229 }, { isComposing: true }]) {
    fireEvent.keyDown(list, { key: "Escape", ...extra });
  }
  const editor = document.createElement("div");
  editor.setAttribute("role", "textbox");
  document.body.appendChild(editor);
  fireEvent.keyDown(editor, { key: "Escape" });
  editor.remove();
  const popup = document.createElement("div");
  popup.dataset.slot = "popover-content";
  document.body.appendChild(popup);
  popup.onkeydown = () => popup.remove();
  fireEvent.keyDown(popup, { key: "Escape" });
  list.addEventListener("keydown", event => event.preventDefault(), { once: true });
  fireEvent.keyDown(list, { key: "Escape" });
  expect(screen.getByRole("region", { name: "Overview" })).toBe(list);
  fireEvent.keyDown(list, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it("returns through Overview to the exact Work page after the native pane switched", async () => {
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([registry.environment("box")!]);
  openWorkView({ workspaceId: job.id, view: "agenda", event: "specific" });
  const tab = newTab("linked");
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab]), true);
  actions.thread.mockImplementationOnce(async () => { openWorkView(null); });
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  fireEvent.click(await screen.findByLabelText("Back to Overview"));
  expect(workViewNow()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(workViewNow()).toEqual({ workspaceId: job.id, view: "agenda", event: "specific" });
  expect(actions.draft).not.toHaveBeenCalled();
});

it("lets Back leave Overview after dismissing a lost caller instead of retrying it forever", async () => {
  openWorkView({ workspaceId: job.id, view: "agenda", event: "old" });
  actions.thread.mockImplementationOnce(async () => { openWorkView(null); });
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review schedule/ }));
  fireEvent.click(await screen.findByLabelText("Back to Overview"));
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.click(screen.getByText("Dismiss"));
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it("drops toolbar details before moving a whole inactive tab to the menu", () => {
  const steps: string[] = [];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const step = this.closest("header")?.dataset.fit;
    if (step && this.matches(".one-sample-more")) steps.push(step);
    const width = this.matches(".one-probe > div") ? 408 : this.matches(".one-sample") ? 202 :
      this.matches(".one-sample-more") ? 48 : 320;
    return new DOMRect(0, 0, width, 32);
  });
  render(<Frame {...props} />);
  expect(steps.slice(0, 5)).toEqual(["full", "counts", "history", "favorites", "pages"]);
  const active = screen.getByRole("button", { name: /Operations on/ });
  expect(active.tabIndex).toBe(0);
  expect(active.closest("nav")?.querySelectorAll("button.one-choice")).toHaveLength(2);
  expect(document.querySelector("header")?.dataset.fit).toBe("full");
  const more = screen.getByLabelText("More workspaces");
  expect(more.textContent).toBe("+1");
  fireEvent.keyDown(active, { key: "End" });
  expect(document.activeElement).toBe(more);
  expect(document.querySelector(".one-side")?.classList.contains("row-end-4")).toBe(true);
});

it("moves only the empty Mac inset into the frame and preserves both native controls", () => {
  const css = readFileSync(__dirname + "/frame.css", "utf8");
  const page = (enabled: boolean) => (
    <div className={enabled ? "one-window" : ""}>
      <style>{css}</style>
      <div className="app-shell">
        <header data-tauri-drag-region="deep">
          <div className="w-[78px] shrink-0" />
          <button>Sidebar</button>
          <button>Back</button>
        </header>
      </div>
    </div>
  );
  const { container, rerender } = render(page(true));
  expect(css).toContain("78px");
  const spacer = container.querySelector("header > div")!;
  expect(getComputedStyle(spacer).display).toBe("none");
  for (const control of screen.getAllByRole("button")) expect(getComputedStyle(control).display).not.toBe("none");
  rerender(page(false));
  expect(getComputedStyle(spacer).display).not.toBe("none");
});

it.each([
  ["counts", 212, 212, 212],
  ["dense", 190, 212, 212],
  ["compact", 190, 190, 212],
])("keeps the earliest toolbar layout that fits a second tab at %s", (expected, regular, dense, compact) => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const fit = this.closest("header")?.dataset.fit;
    const room = fit === "full" ? 160 : fit === "dense" ? dense : fit === "compact" ? compact : regular;
    const width = this.matches(".one-sample") ? 104 : this.matches(".one-sample-more") ? 40 : Number(room);
    return new DOMRect(0, 0, width, 32);
  });
  render(<Frame {...props} />);
  expect(document.querySelector("header")?.dataset.fit).toBe(expected);
  expect(screen.getByRole("button", { name: /Repository on/ })).toBeTruthy();
  expect(screen.queryByLabelText("More workspaces")).toBeNull();
});
