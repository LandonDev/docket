// @vitest-environment jsdom
// A workspace tab reopens on the pane last shown in it (navigation/lastPlace.ts).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_STATUS, registry } from "../../lib/connection";
import { HELLO } from "../../lib/connection/testing";
import { newFileTab, newTab, newTerminalWorkspaceTab } from "../../lib/layout";
import { placeState } from "../../lib/placeScheme";
import { newSession } from "../../lib/session";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { openWorkView, setWorkOn, workEnterPort, workOpenPort, workSwitch, workViewNow } from "../../lib/workSwitch";
import { project, projectStore } from "../../stores/project";
import { shell, shellStore } from "../../stores/shell";
import { initialWorkspaceTabsState, workspaceTabsStore } from "../../stores/workspace";
import { forgetReturnWindow } from "../../work/shell/returnRecord";
import * as links from "../features/combine/useWorkspaceLinks";
import { workspaceIdentity } from "../identity";
import Frame from "./Frame";

const job = { id: "job", path: "/job", name: "Operations", kind: "work", sector: "purdue", git: false, createdAt: 1 };
const repo = { id: "repo", path: "/repo", name: "Repository", git: true, createdAt: 2 };
const site = { id: "site", path: "/site", name: "Site", git: true, createdAt: 3 };
const online = { ...IDLE_STATUS, transport: "open" as const, fresh: true, lastHello: { ...HELLO, environmentId: "box", build: { headless: true } } } as typeof IDLE_STATUS;
const actions = {
  onSelectProject: vi.fn((_path: string, _after?: () => void) => {}),
  thread: vi.fn(async (_id: string) => {}),
  activateTab: vi.fn((_id: string) => {}),
  chats: vi.fn(),
  workChats: vi.fn(),
  back: vi.fn(),
  newThread: vi.fn(),
  onNewChat: vi.fn(),
};
const props = { actions, backRef: { current: null }, activityOpen: false, setActivityOpen: vi.fn(), park: vi.fn() };

const thread = (id: string, workspace: typeof repo, updatedAt: number) => ({
  ...newSession("box", "codex", workspace.path, undefined, undefined, { workspaceId: workspace.id }),
  id, title: id, scope: workspace === job ? "work" : "code", status: "idle", threadType: "chat", updatedAt, createdAt: 1,
  parentId: null, projectId: null, archived: false,
});

/** The rail, as far as a place needs it: each thread in a native tab, a folder entered at its newest thread. A `draft…` id is unsent. */
function rail(...sessions: ReturnType<typeof thread>[]) {
  const sent = sessions.filter(s => !s.id.startsWith("draft"));
  sessionStore.hydrate([...new Set(sent.map(s => s.environmentId))].map(environmentId => (
    { environmentId, sessions: sent.filter(s => s.environmentId === environmentId) as never }
  )));
  sessionStore.mutate(() => sessions as never);
  const tabs = new Map(sessions.map(session => [session.id, newTab(session.id)]));
  const show = (id: string | undefined) => {
    const session = sessions.find(s => s.id === id);
    if (session) project.setProjectCwd(session.cwd);
    openWorkView(null);
    shell.closeOverlays();
    workspaceTabsStore.setState({ activeTabId: (id && tabs.get(id)?.id) || "" });
  };
  actions.thread.mockImplementation(async id => show(id));
  actions.activateTab.mockImplementation(id => show([...tabs].find(([, tab]) => tab.id === id)?.[0]));
  actions.onSelectProject.mockImplementation((path, after) => {
    // The rail's own entry: it leaves Settings open, and does nothing for the folder it is in.
    shell.closeViews();
    if (path !== projectStore.getState().projectCwd) {
      openWorkView(null);
      project.setProjectCwd(path);
      const landing = sessions.filter(s => s.cwd === path && sessionStore.metaOf(s.id) && !sessionStore.metaOf(s.id)!.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      workspaceTabsStore.setState({ activeTabId: (landing && tabs.get(landing.id)?.id) || "" });
    }
    after?.();
  });
  workspaceTabsStore.setState(initialWorkspaceTabsState([...tabs.values()], ""), true);
  return { show, tabs, shown: () => [...tabs].find(([, tab]) => tab.id === workspaceTabsStore.getState().activeTabId)?.[0] };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const join = {
  id: "join", madeAt: 1, workHost: "box", workWorkspaceId: job.id, workName: job.name, workSector: job.sector,
  codeHost: "box", codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: null,
};
/** The repo linked into the job, or apart again: `shared` is read at each render. */
function linking(shared: (typeof join)[]) {
  vi.spyOn(links, "useWorkspaceLinks").mockImplementation(input => ({
    identity: workspaceIdentity({ ...input, links: shared }), links: shared, state: () => "ready",
    retry: vi.fn(), add: vi.fn(), remove: vi.fn(),
  }));
}
const threads = () => [thread("older", repo, 1), thread("newer", repo, 9), thread("other", site, 5), thread("own", job, 7)];

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.matches(".one-sample, .one-sample-more") ? 100 : 600, 32);
  });
  vi.spyOn(registry, "holds").mockReturnValue(true);
  const linkOf = registry.linkOf.bind(registry);
  const subscribe = () => () => {};
  const box = {
    environmentId: "box", request: async () => ({ items: [], waiting: 0, offers: [] }),
    onOpen: subscribe, onPush: subscribe, onClose: subscribe,
  };
  vi.spyOn(registry, "linkOf").mockImplementation(id => id === "box" ? box as never : linkOf(id));
  vi.spyOn(registry, "link").mockImplementation(id => id === "box" ? box as never : undefined);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", online]]));
  vi.spyOn(registry, "statusOf").mockReturnValue(online);
  vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "Box", routes: [], credentialRef: null });
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([registry.environment("box")!]);
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo, site], projects: [] }]);
  setWorkOn("box", true);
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
  sessionStorage.clear();
  forgetReturnWindow();
});

it("returns to the thread left in a tab, not the folder's newest", () => {
  const native = rail(...threads());
  native.show("older");
  render(<Frame {...props} />);
  press("Site");
  expect(native.shown()).toBe("other");
  press("Repository");
  expect(native.shown()).toBe("older");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("returns to a job's page over the thread behind it", () => {
  const native = rail(...threads());
  native.show("own");
  render(<Frame {...props} />);
  act(() => openWorkView({ workspaceId: job.id, view: "mail" }));
  press("Site");
  expect(workViewNow()).toBeNull();
  actions.thread.mockClear();
  press("Operations");
  // The job's own start: Work return puts its view back, and no thread is opened over it.
  expect(actions.onSelectProject).toHaveBeenLastCalledWith(job.path);
  expect(actions.thread).not.toHaveBeenCalled();
});

it("returns to a linked repo's thread from Overview", async () => {
  linking([join]);
  const native = rail(...threads());
  native.show("older");
  render(<Frame {...props} />);
  press(/Overview/);
  expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
  await act(async () => press("Operations"));
  expect(native.shown()).toBe("older");
  expect(screen.queryByRole("region", { name: "Overview" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Back to Overview" })).toBeNull();
});

it("returns to the thread from Settings, and closes Settings", () => {
  const native = rail(...threads());
  native.show("older");
  render(<Frame {...props} />);
  act(() => shell.openSettings());
  press("Repository");
  expect(shellStore.getState().settingsOpen).toBe(false);
  expect(native.shown()).toBe("older");
});

it("leaves Settings for the page a tab is on", () => {
  const native = rail(...threads());
  native.show("own");
  render(<Frame {...props} />);
  act(() => openWorkView({ workspaceId: job.id, view: "mail" }));
  act(() => shell.openSettings());
  press("Operations");
  expect(shellStore.getState().settingsOpen).toBe(false);
  expect(workViewNow()?.view).toBe("mail");
});

it("keeps each tab's thread through a reload", () => {
  const native = rail(...threads());
  native.show("older");
  const first = render(<Frame {...props} />);
  press("Site");
  first.unmount();
  forgetReturnWindow();
  render(<Frame {...props} />);
  press("Repository");
  expect(native.shown()).toBe("older");
});

it("follows a repo into a job and out again", () => {
  const shared: (typeof join)[] = [];
  linking(shared);
  const native = rail(...threads());
  native.show("older");
  const view = render(<Frame {...props} />);
  press("Site");
  shared.push(join);
  view.rerender(<Frame {...props} />);
  expect(screen.queryByRole("button", { name: "Repository" })).toBeNull();
  press("Operations");
  expect(native.shown()).toBe("older");

  act(() => native.show("newer"));
  press("Site");
  shared.pop();
  view.rerender(<Frame {...props} />);
  press("Repository");
  expect(native.shown()).toBe("newer");
  press("Site");
  press("Operations");
  expect(native.shown()).toBe("own");
});

it("opens the tab's start when its thread was archived", () => {
  const all = threads();
  const native = rail(...all);
  native.show("older");
  render(<Frame {...props} />);
  press("Site");
  act(() => {
    // An archive closes the thread's pane and leaves its row, marked.
    sessionStore.reset();
    sessionStore.hydrate([{ environmentId: "box", sessions: all.map(s => s.id === "older" ? { ...s, archived: true } : s) as never }]);
    sessionStore.mutate(() => all.filter(s => s.id !== "older") as never);
  });
  expect(sessionStore.metaOf("older")?.archived).toBe(true);
  press("Repository");
  expect(native.shown()).toBe("newer");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("opens the tab's start when its thread is gone from the computer", async () => {
  const all = threads();
  const native = rail(...all);
  native.show("older");
  render(<Frame {...props} />);
  press("Site");
  const rest = all.filter(s => s.id !== "older");
  act(() => {
    sessionStore.reset();
    sessionStore.hydrate([{ environmentId: "box", sessions: rest as never }]);
    sessionStore.mutate(() => rest as never);
  });
  expect(sessionStore.metaOf("older")).toBeNull();
  press("Repository");
  await waitFor(() => expect(native.shown()).toBe("newer"));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("returns to the file left in a tab, and to the tab's start once it is closed", async () => {
  const native = rail(...threads());
  const file = newTerminalWorkspaceTab(newFileTab("notes.md", repo.path));
  const open = (id: string) => {
    project.setProjectCwd(repo.path);
    workspaceTabsStore.setState({ activeTabId: id });
  };
  workspaceTabsStore.setState(state => ({ tabs: [...state.tabs, file] }));
  open(file.id);
  actions.activateTab.mockImplementation(open);
  render(<Frame {...props} />);
  press("Site");
  expect(native.shown()).toBe("other");
  press("Repository");
  await waitFor(() => expect(workspaceTabsStore.getState().activeTabId).toBe(file.id));
  expect(actions.onSelectProject).not.toHaveBeenLastCalledWith(repo.path);

  press("Site");
  act(() => workspaceTabsStore.setState(state => ({ tabs: state.tabs.filter(tab => tab.id !== file.id) })));
  press("Repository");
  expect(native.shown()).toBe("newer");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps a pane in each job a repo is linked into", () => {
  const field = { ...job, id: "field", path: "/field", name: "Field", sector: "field", createdAt: 4 };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo, site, field], projects: [] }]);
  linking([join, { ...join, id: "join2", madeAt: 2, workWorkspaceId: field.id, workName: field.name, workSector: field.sector }]);
  const theirs = { ...thread("theirs", repo, 9), linkFrom: { host: "box", workspaceId: field.id, by: "thread" } };
  const native = rail(thread("older", repo, 1), theirs, thread("own", job, 7));
  native.show("own");
  render(<Frame {...props} />);
  const selected = () => document.querySelector(".one-choice[aria-current=true]")?.getAttribute("aria-label");
  press("Field");
  act(() => native.show("theirs"));
  expect(selected()).toBe("Field");
  press("Operations");
  expect(native.shown()).toBe("own");
  expect(selected()).toBe("Operations");
  press("Field");
  expect(native.shown()).toBe("theirs");
  expect(selected()).toBe("Field");

  // The same repo's thread in the first job: each tab still returns to its own.
  press("Operations");
  act(() => native.show("older"));
  expect(selected()).toBe("Operations");
  press("Field");
  expect(native.shown()).toBe("theirs");
  expect(selected()).toBe("Field");
  press("Operations");
  expect(native.shown()).toBe("older");
  expect(selected()).toBe("Operations");
});

it("returns to an unsent draft left in a tab", () => {
  const native = rail(...threads(), thread("draft", repo, 20));
  expect(sessionStore.isDraft("draft")).toBe(true);
  native.show("draft");
  render(<Frame {...props} />);
  press("Site");
  expect(native.shown()).toBe("other");
  press("Repository");
  expect(native.shown()).toBe("draft");
});

it("opens the tab's start when its thread's computer is out of reach", () => {
  // One repo on two computers; the thread left in the tab lives on the one that goes away.
  const far = { ...repo, id: "far", path: "/far/repo", linkId: "wl_repo", createdAt: 5 };
  workspaceStore.hydrate([
    { environmentId: "box", workspaces: [job, { ...repo, linkId: "wl_repo" }, site], projects: [] },
    { environmentId: "mac", workspaces: [far], projects: [] },
  ]);
  const mac = { id: "mac", name: "Mac", routes: [], credentialRef: null };
  vi.mocked(registry.environmentsSnapshot).mockReturnValue([registry.environment("box")!, mac]);
  const away = { ...thread("away", far, 20), environmentId: "mac" };
  const native = rail(...threads(), away);
  native.show("away");
  render(<Frame {...props} />);
  press("Site");
  press("Repository");
  expect(native.shown()).toBe("away");

  press("Site");
  vi.mocked(registry.statusOf).mockImplementation(id => id === "mac" ? { ...online, transport: "closed" } as typeof IDLE_STATUS : online);
  actions.thread.mockClear();
  press("Repository");
  expect(actions.thread).not.toHaveBeenCalled();
  expect(native.shown()).toBe("newer");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says the workspace is out of reach, not the thread, when no computer answers", () => {
  const native = rail(...threads());
  native.show("older");
  render(<Frame {...props} />);
  press("Site");
  vi.mocked(registry.statusOf).mockReturnValue({ ...online, transport: "closed" } as typeof IDLE_STATUS);
  press("Repository");
  expect(native.shown()).toBe("other");
  expect(screen.getByRole("alert").textContent).toContain("This workspace is out of reach.");
});

it("opens the tab's start when the file's native tab now shows another workspace", () => {
  const native = rail(...threads());
  const file = newTerminalWorkspaceTab(newFileTab("notes.md", repo.path));
  workspaceTabsStore.setState(state => ({ tabs: [...state.tabs, file] }));
  project.setProjectCwd(repo.path);
  workspaceTabsStore.setState({ activeTabId: file.id });
  render(<Frame {...props} />);
  press("Site");
  const reused = { ...newTerminalWorkspaceTab(newFileTab("other.md", site.path)), id: file.id };
  act(() => workspaceTabsStore.setState(state => ({ tabs: state.tabs.map(tab => tab.id === file.id ? reused : tab) })));
  actions.activateTab.mockClear();
  press("Repository");
  expect(actions.activateTab).not.toHaveBeenCalled();
  expect(native.shown()).toBe("newer");
});

it("loses no place to a second press during a slow open", async () => {
  const native = rail(...threads());
  native.show("older");
  render(<Frame {...props} />);
  press("Site");
  let release = () => {};
  actions.thread.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
  press("Repository");
  press("Operations");
  await act(async () => release());
  expect(native.shown()).toBe("own");
  press("Site");
  expect(native.shown()).toBe("other");
  press("Repository");
  expect(native.shown()).toBe("older");
});
