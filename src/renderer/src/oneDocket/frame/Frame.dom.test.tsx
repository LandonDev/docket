// @vitest-environment jsdom
import { awayPlace, awaySpaces } from "../../lib/awayPlace";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindActivityCommand } from "../features/doors/activityCommand";
import { openAwayHistory } from "../features/awayHistory/door";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { fakeTasksClient } from "work-kit/views";
import { tooltipChunk } from "../../components/ui/tooltip";
import { registerToastAnchor, toastAnchor } from "../../lib/toastAnchor";
import { IDLE_STATUS, registry } from "../../lib/connection";
import { HELLO } from "../../lib/connection/testing";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { choose, stillChosen, openWorkView, setWorkOn, workEnterPort, workOpenPort, workSwitch, workViewNow } from "../../lib/workSwitch";
import { newTab } from "../../lib/layout";
import * as scheme from "../../lib/placeScheme";
import { placeState } from "../../lib/placeScheme";
import { newSession } from "../../lib/session";
import { initialWorkspaceTabsState, workspace, workspaceTabsStore } from "../../stores/workspace";
import { fileWorkDraft, project, projectStore } from "../../stores/project";
import { shell } from "../../stores/shell";
import { Tasks } from "../../work/tasks/TasksView";
import * as native from "../navigation/resolve";
import * as links from "../features/combine/useWorkspaceLinks";
import { workspaceIdentity } from "../identity";
import { loadThreadOwner } from "../navigation/resolve";
import { hostOf, provisional } from "../navigation/host";
import * as columnProjects from "../features/projects/store";
import Frame, { canEscape } from "./Frame";
import { readFileSync } from "node:fs";

const job = { id: "job", path: "/job", name: "Operations", kind: "work", sector: "purdue", git: false, createdAt: 1 };
const repo = { id: "repo", path: "/repo", name: "Repository", git: true, createdAt: 2 };
const actions = {
  onSelectProject: vi.fn((_path: string, after?: () => void) => after?.()),
  thread: vi.fn(async () => {}),
  activateTab: vi.fn(),
  chats: vi.fn(),
  workChats: vi.fn(),
  back: vi.fn(),
  newThread: vi.fn(),
  onNewChat: vi.fn(),
};
const props = { actions, backRef: { current: null }, activityOpen: false, setActivityOpen: vi.fn(), park: vi.fn() };
const online = { ...IDLE_STATUS, transport: "open" as const, fresh: true, lastHello: { ...HELLO, environmentId: "box", build: { headless: true } } } as typeof IDLE_STATUS;

function mockTabs(room = 600) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.matches(".one-sample, .one-sample-more") ? 100 : room, 32);
  });
}

beforeEach(() => {
  mockTabs();
  vi.spyOn(registry, "holds").mockReturnValue(true);
  // Overview and the Pages marks read and subscribe to the box Outbox.
  const linkOf = registry.linkOf.bind(registry);
  const subscribe = () => () => {};
  const box = {
    environmentId: "box", request: async () => ({ items: [], waiting: 0, offers: [] }),
    onOpen: subscribe, onPush: subscribe, onClose: subscribe,
  };
  vi.spyOn(registry, "linkOf").mockImplementation(id => id === "box" ? box as never : linkOf(id));
  vi.spyOn(registry, "link").mockImplementation(id => id === "box" ? box as never : undefined);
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

it("names the shown workspace to Away by its tab's key, and gives the word back when it goes", () => {
  const view = render(<Frame {...props} />);
  expect(awayPlace()).toEqual({ key: `job:${job.sector}`, label: job.name });
  // Every workspace Away can name here: Chats, Work chats (Work is on) and each tab, by the tabs' own keys.
  const keys = awaySpaces().map(space => space.key);
  expect(keys.slice(0, 2)).toEqual(["chats", "workChats"]);
  expect(keys).toContain(`job:${job.sector}`);
  expect(new Set(keys).size).toBe(keys.length);
  expect(awaySpaces().every(space => !/^(code|job):(local|web):/.test(space.key))).toBe(true);
  view.unmount();
  // The rail's place answers again: the job's row, its key not yet asked of its computer.
  expect(awayPlace().key).not.toBe(`job:${job.sector}`);
});

it("keeps the origin badge and pending project out of Chats before activity loads", () => {
  const second = { ...job, id: "second", sector: "other", name: "Other", path: "/other" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, second, repo], projects: [] }]);
  const shared = [job, second].map(w => ({
    id: w.id, madeAt: 1, workHost: "box", workWorkspaceId: w.id, workName: w.name, workSector: w.sector,
    codeHost: "box", codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: null,
  }));
  vi.spyOn(links, "useWorkspaceLinks").mockImplementation(input => ({
    identity: workspaceIdentity({ ...input, links: shared }), links: shared, state: () => "ready",
    retry: vi.fn(), add: vi.fn(), remove: vi.fn(),
  }));
  const base = { ...sessionStore.metaOf("linked")!, scope: "code" as const, updatedAt: Date.now() + 1000 };
  sessionStore.hydrate([{ environmentId: "box", sessions: [
    { ...base, id: "from-other", cwd: repo.path, workspaceId: repo.id,
      linkFrom: { host: "box", workspaceId: second.id, by: "thread" } },
    { ...base, id: "pending", cwd: "/loading", workspaceId: null, projectId: "pending" },
  ] }]);
  render(<Frame {...props} />);
  const badge = (name: string) => screen.getByRole("button", { name }).querySelector(".one-count")?.textContent;
  expect(badge("Other")).toBe("1");
  expect(badge("Operations")).toBeUndefined();
  expect(badge("Chats")).toBeUndefined();
});

it("counts a resting master's batch on its tab and loose Code and Work threads in Chats, never a queued one, before Activity loads", () => {
  const base = sessionStore.metaOf("linked")!;
  const loose = { ...base, workspaceId: null, cwd: "~", status: "running" as const };
  sessionStore.reset();
  sessionStore.hydrate([{ environmentId: "box", sessions: [
    { ...base, isMaster: true },
    { ...loose, id: "member", masterId: base.id },
    { ...loose, id: "work", scope: "work" },
    { ...loose, id: "chat", scope: "code" },
    { ...loose, id: "queued", status: "queued" },
  ] }]);
  render(<Frame {...props} />);
  const running = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-description");
  expect(running("Operations")).toBe("1 working");
  // A queued thread is not working, so Chats counts the Work run and the Code run.
  expect(running("Chats")).toBe("2 working");
  expect(document.querySelectorAll(".one-chats [data-state=working]")).toHaveLength(1);
});

it("puts the drawer toast above its controls and returns it to the focused pane on close", () => {
  const pane = document.createElement("div");
  const release = registerToastAnchor(pane);
  try {
    const frame = render(<Frame {...props} />);
    expect(toastAnchor()).toBe(pane);
    frame.rerender(<Frame {...props} activityOpen />);
    expect(toastAnchor()?.closest(".one-side[data-open]")).toBeTruthy();
    expect(toastAnchor()?.classList.contains("one-side-foot")).toBe(true);
    frame.rerender(<Frame {...props} />);
    expect(toastAnchor()).toBe(pane);
  } finally {
    release?.();
  }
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
  expect(actions.onNewChat).not.toHaveBeenCalled();
});

it("keeps a failed destination through Retry, then opens that exact workspace", async () => {
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", { ...online, transport: "offline" }]]));
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Operations" }));
  expect(screen.getByRole("alert").textContent).toContain("out of reach");
  expect(actions.thread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledWith("box");
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", online]]));
  frame.rerender(<Frame {...props} />);
  await waitFor(() => expect(actions.onSelectProject).toHaveBeenCalledWith(job.path));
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
  expect(actions.thread).toHaveBeenCalledWith("linked", undefined, expect.any(Number));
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
  const row = () => screen.queryByRole("button", { name: /Repository/ });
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

it("opens and leaves Overview in one change of place", () => {
  const change = vi.spyOn(scheme, "changePlace");
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  expect(change).toHaveBeenLastCalledWith("dark", expect.any(Function));
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(change.mock.calls.length).toBeGreaterThan(1);
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it("starts a new thread from Overview in one change of place, to the tab's theme", () => {
  vi.spyOn(scheme, "schemeOf").mockReturnValue("light");
  const change = vi.spyOn(scheme, "changePlace");
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  change.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith("light", expect.any(Function));
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
});

it("reserves space for whole tabs and puts only the selected workspace in the Tab order", () => {
  render(<Frame {...props} />);
  const selected = screen.getByRole("button", { name: "Operations" });
  expect(selected.getAttribute("aria-current")).toBe("true");
  const nav = selected.closest("nav")!;
  expect(Array.from(nav.querySelectorAll("button")).filter(b => b.tabIndex === 0)).toEqual([selected]);
  expect(selected.querySelector("[data-tab-name]")).toBeTruthy();
  expect(document.querySelector(".one-back")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Repository/ }).querySelector("[data-tab-name]")).toBeTruthy();
});

it.each(["Overview", "Search", "Settings", "Away history"])("clears the current tab while %s covers the pane", async cover => {
  project.setProjectCwd("~");
  const { container } = render(<div className="one-window"><Frame {...props} /></div>);
  const selected = () => container.querySelector("nav .one-choice[aria-current=true]");
  expect(selected()?.getAttribute("aria-label")).toBe("Chats");
  if (cover === "Settings") act(() => shell.openSettings());
  else if (cover === "Search") act(() => shell.openSearchView());
  else if (cover === "Away history") {
    // Pages lists it; the top row has no control of its own for it.
    expect(screen.queryByRole("button", { name: cover })).toBeNull();
    // The feature's slot mounts a moment after the frame.
    await waitFor(() => {
      act(() => openAwayHistory());
      expect(screen.getByLabelText("Back from Away history")).toBeTruthy();
    });
  } else fireEvent.click(await screen.findByRole("button", { name: cover }));
  expect(selected()).toBeNull();
  if (cover === "Away history") {
    fireEvent.click(screen.getByLabelText("Back from Away history"));
    expect(selected()?.getAttribute("aria-label")).toBe("Chats");
  }
});

it("uncovers a native search shortcut even when Overview has parked the board", () => {
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  act(() => shell.openSearchView());
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
  expect(props.park).toHaveBeenLastCalledWith(false);
});

it("checks a cold thread against its own computer and rejects provisional hosts", async () => {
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

it("does not signal an uncovered frame between Overview and Activity", async () => {
  const { frameCovered, onCoverChange } = await import("../../lib/paneCover");
  const transitions: boolean[] = [];
  const off = onCoverChange(() => transitions.push(frameCovered()));
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  frame.rerender(<Frame {...props} activityOpen />);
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
  const { frameCovered, onCoverChange } = await import("../../lib/paneCover");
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

it("cancels a retry when compact Activity takes over", () => {
  const down = { ...online, transport: "offline" as const };
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", down]]));
  vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Operations" }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  expect(screen.queryByRole("alert")).toBeNull();
  vi.mocked(registry.statusOf).mockReturnValue(online);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", online]]));
  frame.rerender(<Frame {...props} activityOpen />);
  expect(actions.thread).not.toHaveBeenCalled();
});

it("returns focus to the workspace when dismissing an offline alert", () => {
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "offline" });
  render(<Frame {...props} />);
  const origin = screen.getByRole("button", { name: "Operations" });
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

it("ignores reconnect if a newer native choice is still awaiting its own commit", () => {
  const down = { ...online, transport: "offline" as const };
  vi.mocked(registry.statusOf).mockReturnValue(down);
  vi.mocked(registry.statuses).mockReturnValue(new Map([["box", down]]));
  vi.spyOn(registry, "retry").mockImplementation(() => {});
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Operations" }));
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

it("keeps Activity in front when Escape cancels a delayed page change", () => {
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => {
    placeState.pending = () => {
      placeState.pending = null;
      run();
    };
  });
  render(<Frame {...props} activityOpen />);
  props.setActivityOpen.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  expect(placeState.pending).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  act(() => {
    placeState.pending?.();
  });
  expect(workViewNow()).toBeNull();
  expect(props.setActivityOpen).not.toHaveBeenCalled();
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

it("keeps Overview covered through passive discovery and cancels its deferred workspace on switch-off", async () => {
  const { frameCovered } = await import("../../lib/paneCover");
  project.setProjectCwd("/discovered");
  const frame = render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  vi.spyOn(scheme, "changePlace").mockImplementation((_, run) => { placeState.pending = run; });
  fireEvent.click(screen.getByRole("button", { name: "Operations" }));
  expect(placeState.pending).toBeTruthy();
  act(() => workspaceStore.hydrate([{ environmentId: "box", projects: [], workspaces: [job, { ...repo, path: "/discovered" }] }]));
  expect(frameCovered()).toBe(true);
  frame.unmount();
  placeState.pending?.();
  expect(actions.thread).not.toHaveBeenCalled();
  expect(actions.onNewChat).not.toHaveBeenCalled();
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
  expect(actions.onNewChat).not.toHaveBeenCalled();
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

it("keeps the opening tab order through a press and a session meta push until the next window", async () => {
  const other = { ...job, id: "two", path: "/two", name: "Workshop", sector: "lab" };
  const extra = { ...repo, id: "tools", path: "/tools", name: "Tools" };
  mockTabs(320);
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, other, repo, extra], projects: [] }]);
  const original = sessionStore.metaOf("linked")!;
  const update = (updatedAt: number) => sessionStore.injectPush({
    push: "session", session: { ...original, id: "second", workspaceId: other.id, cwd: other.path, updatedAt },
  }, "box");
  update(0);
  const labels = () => Array.from(document.querySelectorAll<HTMLElement>(".one-sample .one-name"), el => el.dataset.label);
  const view = render(<Frame {...props} />);
  const initial = labels();
  expect(initial.slice(0, 2)).toEqual(["Operations", "Workshop"]);
  actions.onSelectProject.mockImplementationOnce(path => project.setProjectCwd(path));
  fireEvent.click(screen.getByRole("button", { name: "Workshop" }));
  expect(labels()).toEqual(initial);
  const selected = () => document.querySelector(".one-choice[aria-current=true]")?.getAttribute("aria-label");
  expect(selected()).toBe("Workshop");
  fireEvent.click(screen.getByRole("button", { name: "More workspaces" }));
  const menu = () => screen.getAllByRole("menuitem").map(el => el.textContent);
  await screen.findByRole("menuitem", { name: "Repository" });
  expect(menu()).toEqual(["Repository", "Tools"]);
  await act(async () => {
    await new Promise<void>(resolve => {
      const unsubscribe = sessionStore.onMetaChange(() => {
        unsubscribe();
        resolve();
      });
      update(50);
    });
  });
  expect(sessionStore.metaOf("second")?.updatedAt).toBe(50);
  expect(labels()).toEqual(initial);
  expect(selected()).toBe("Workshop");
  expect(menu()).toEqual(["Repository", "Tools"]);
  view.unmount();
  render(<Frame {...props} />);
  expect(labels().slice(0, 2)).toEqual(["Workshop", "Operations"]);
});

it("drops toolbar details before moving a whole inactive tab to the menu", () => {
  const steps: string[] = [];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const step = this.closest("header")?.dataset.fit;
    if (step && this.matches(".one-sample-more")) steps.push(step);
    const width = this.matches(".one-probe > div") ? 408 : this.matches(".one-sample") ? 202 :
      this.matches(".one-sample-more") ? 48 : 350;
    return new DOMRect(0, 0, width, 32);
  });
  render(<Frame {...props} />);
  expect(steps.slice(0, 4)).toEqual(["full", "counts", "history", "pages"]);
  const active = screen.getByRole("button", { name: "Operations" });
  expect(active.tabIndex).toBe(0);
  expect(active.closest("nav")?.querySelectorAll("button.one-choice")).toHaveLength(2);
  expect(document.querySelector("header")?.dataset.fit).toBe("full");
  const more = screen.getByLabelText("More workspaces");
  expect(more.textContent).toBe("+1");
  fireEvent.keyDown(active, { key: "End" });
  expect(document.activeElement).toBe(more);
  expect(document.querySelector(".one-side")?.classList.contains("row-end-3")).toBe(true);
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
  expect(screen.getByRole("button", { name: /Repository/ })).toBeTruthy();
  expect(screen.queryByLabelText("More workspaces")).toBeNull();
});

it("opens equal names by repo, without computer text or a submenu", async () => {
  const twin = { ...repo, id: "twin", path: "/twin", githubRepo: "team/two" };
  workspaceStore.hydrate([{ environmentId: "box", projects: [], workspaces: [{ ...repo, githubRepo: "team/one" }, twin] }]);
  project.setProjectCwd(repo.path);
  render(<Frame {...props} />);
  for (const [label, path] of [["team/one", "/repo"], ["team/two", "/twin"]] as const) {
    const tab = screen.getByRole("button", { name: "Repository, " + label });
    expect(tab.hasAttribute("aria-haspopup")).toBe(false);
    expect(tab.textContent).toBe("Repository");
    fireEvent.click(tab);
    expect(actions.onSelectProject).toHaveBeenLastCalledWith(path);
  }
  expect(screen.queryByRole("menu")).toBeNull();
});

it("offers only Dismiss when a workspace disappears during navigation", () => {
  let finish!: () => void;
  vi.spyOn(scheme, "changePlace").mockImplementation((_theme, run) => { finish = run; });
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Repository" }));
  act(() => workspaceStore.hydrate([{ environmentId: "box", workspaces: [job], projects: [] }]));
  act(() => finish());
  expect(screen.getByRole("alert").textContent).toContain("no longer available");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(actions.onSelectProject).not.toHaveBeenCalled();
});

it("keeps the job tab and Retry when this window has no link to its home", () => {
  vi.mocked(registry.holds).mockReturnValue(false);
  vi.mocked(registry.link).mockReturnValue(undefined);
  const lookup = vi.spyOn(registry, "linkOf").mockImplementation(() => { throw Error("no link"); });
  render(<Frame {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Operations" }));
  expect(screen.getByRole("alert").textContent).toContain("This job is out of reach.");
  expect(screen.getByRole("alert").textContent).not.toContain("Failed");
  expect(screen.getByRole("button", { name: "Operations" })).toBeTruthy();
  vi.mocked(registry.holds).mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(actions.onSelectProject).toHaveBeenCalledWith(job.path);
  expect(lookup).not.toHaveBeenCalled();
});

it("keeps the active composer when filing into another job with its own draft", async () => {
  const { draftPicks, projectDrafts } = await import("../../lib/projectDrafts");
  const { installProjectDraftWriter } = await import("../../stores/subscriptions");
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

it("holds the activity slot while Overview covers the list", () => {
  render(<Frame {...props} rail={{} as never} />);
  const slot = screen.getByLabelText("Hide activity").closest(".one-toggle");
  expect(slot).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Overview/ }));
  expect(document.querySelector(".one-leading .one-toggle")).toBe(slot);
  expect(slot?.querySelector("button")).toBeNull();
});

it("folds only One Docket’s activity column and sends a phone sidebar command to its drawer", () => {
  const original = shell.toggleProjectRail;
  const release = bindActivityCommand();
  let compact = false;
  vi.stubGlobal("matchMedia", () => ({
    matches: compact,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  try {
    render(<Frame {...props} rail={{} as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide activity" }));
    expect(document.querySelector(".one-side[data-folded]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show activity" }));
    expect(document.querySelector(".one-side[data-folded]")).toBeNull();
    expect(screen.getByLabelText("Hide activity").closest(".one-leading")).toBeTruthy();
    compact = true;
    act(() => shell.toggleProjectRail());
    expect(props.setActivityOpen).toHaveBeenLastCalledWith(true);
    expect(document.querySelector(".one-side[data-folded]")).toBeNull();
    expect(document.querySelector("[data-native-navigation]")).toBeNull();
    act(() => shell.toggleProjectRail());
  } finally {
    release();
    expect(shell.toggleProjectRail).toBe(original);
    vi.unstubAllGlobals();
  }
});

it("heads the side column with the pinned pages and keeps them out of the top row", async () => {
  render(<Frame {...props} />);
  const pins = await screen.findByRole("navigation", { name: "Pinned pages" });
  const side = document.querySelector(".one-side")!;
  expect(side.contains(pins)).toBe(true);
  expect(document.querySelector("header")?.contains(pins)).toBe(false);
  expect(document.querySelectorAll(".side-pins")).toHaveLength(1);
  const list = side.querySelector(".local-activity");
  expect(list && pins.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

// The top row's New thread steps back only while the side column shows its own (frame.css). jsdom reads no width query,
// so the sheet's rules for one width are taken out of theirs.
const atWidth = (query: string) => {
  const blocks = [...readFileSync(__dirname + "/frame.css", "utf8").matchAll(/@media \(([^)]+)\) \{\n([\s\S]*?)\n\}/g)];
  const sheet = document.head.appendChild(document.createElement("style"));
  sheet.textContent = blocks.filter(([, media]) => media === query).map(([, , rules]) => rules).join("\n");
  onTestFinished(() => sheet.remove());
};
const inWindow = (more: object = {}) => <div className="one-window"><Frame {...props} rail={{} as never} {...more} /></div>;
const topShows = () => getComputedStyle(document.querySelector(".one-new")!).display !== "none";
const marked = () => document.querySelector(".one-window")!.hasAttribute("data-side-new");
const WIDE = "min-width: 761px";
const NARROW = "max-width: 760px";

it("hides the top New thread while the open column holds its own, and shows it when the column folds", async () => {
  atWidth(WIDE);
  render(inWindow());
  await waitFor(() => expect(document.querySelector(".one-side .local-new")).toBeTruthy());
  expect([marked(), topShows()]).toEqual([true, false]);
  fireEvent.click(screen.getByRole("button", { name: "Hide activity" }));
  expect(topShows()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Show activity" }));
  expect(topShows()).toBe(false);
});

it("at 760 px and under, hides the top New thread only while the drawer is open", async () => {
  atWidth(NARROW);
  const view = render(inWindow());
  await waitFor(() => expect(marked()).toBe(true));
  expect(topShows()).toBe(true);
  view.rerender(inWindow({ activityOpen: true }));
  expect(topShows()).toBe(false);
  view.rerender(inWindow());
  expect(topShows()).toBe(true);
});

it("shows the top New thread on Overview, where no column stands", async () => {
  atWidth(WIDE);
  render(inWindow());
  await waitFor(() => expect(marked()).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  await waitFor(() => expect(document.querySelector(".one-side")).toBeNull());
  expect([marked(), topShows()]).toEqual([false, true]);
});

it("shows the top New thread when the column fails, before it drew or after", async () => {
  atWidth(WIDE);
  const view = render(inWindow());
  await waitFor(() => expect([marked(), topShows()]).toEqual([true, false]));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = vi.spyOn(columnProjects, "useProjects").mockImplementation(() => { throw new Error("no column"); });
  view.rerender(inWindow({ titleActions: undefined, nativeOverlay: true }));
  await waitFor(() => expect(document.querySelector(".local-new")).toBeNull());
  expect([marked(), topShows()]).toEqual([false, true]);
  view.unmount();
  failing.mockClear();
  render(inWindow());
  await waitFor(() => expect(failing).toHaveBeenCalled());
  expect([document.querySelector(".local-new"), marked(), topShows()]).toEqual([null, false, true]);
});
