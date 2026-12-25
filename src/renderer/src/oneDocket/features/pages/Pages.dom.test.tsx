// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_STATUS, registry } from "../../../lib/connection";
import { HELLO } from "../../../lib/connection/testing";
import { newTab } from "../../../lib/layout";
import { newSession } from "../../../lib/session";
import { PROJECT_MASCOTS, projectMascot } from "../../../lib/projectMascots";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { openWorkView, setWorkOn, workSwitch, workViewNow } from "../../../lib/workSwitch";
import { rightPanel } from "../../../lib/rightPanel";
import { project } from "../../../stores/project";
import { shell } from "../../../stores/shell";
import { initialWorkspaceTabsState, workspaceTabsStore } from "../../../stores/workspace";
import { workViewRows, WORK_VIEWS } from "../../../work/views/registry";
import { WORK_PLACES } from "../../../work/places/registry";
import { forgetReturnWindow } from "../../../work/shell/returnRecord";
import { openRoute, type Actions } from "../../navigation/resolve";
import { workspaceIdentity } from "../../identity";
import type { FramePorts, Route } from "../../ports";
import { focusSignal } from "../../../lib/tcserver/commands";
import { subagentPort } from "../../../lib/subagentPort";
import { coverFrame } from "../../../lib/paneCover";
import { BesideFocus, besideTab, useSplit } from "./beside";
import { directory, jobPages, matches, selected } from "./directory";
import { Favorites } from "./favorites";
import { createWorkspaceLayoutStore, workspaceLayout } from "../layout";
import { Pages } from "./Pages";
import { checkoutFor, reachable } from "./RepoChanges";
import { useDirectory } from "./useDirectory";

const job = { id: "job", name: "Operations", path: "/job", kind: "work", git: false, sector: "purdue", createdAt: 1 };
const repo = { id: "repo", name: "Code", path: "/repo", git: true, createdAt: 1 };
const target = { host: "box", workspaceId: job.id };

const workspaceKey = "job:purdue";
const actions = {
  onSelectProject: vi.fn((_path: string, after?: () => void) => after?.()),
  back: vi.fn(),
  chats: vi.fn(),
  workChats: vi.fn(),
  thread: vi.fn(async () => {}),
  draft: vi.fn(),
  newThread: vi.fn(),
  activateTab: vi.fn(),
} satisfies Actions & { draft: ReturnType<typeof vi.fn> };
function ports(route: Route = { version: 2, kind: "workspace", workspaceKey }): FramePorts {
  const snapshot = () => workspaceIdentity({
    workspaces: workspaceStore.getSnapshot().workspaces, links: [], primary: "local", box: "box",
    workOn: workSwitch.hosts(), reachable: new Set(["box"]), ownOrder: [],
  });
  return {
    version: 1,
    identity: snapshot(),
    workspaceOrder: [],
    getRoute: () => route,
    catalog: null,
    activity: null,
    results: null,
    catalogSync: null,
    preview: vi.fn(),
    previewed: null,
    interest: () => () => {},
    back: vi.fn(),
    openThread: vi.fn(),
    navigate: vi.fn((next) => {
      if (next.kind !== "overview") expect(openRoute(next, actions, null, snapshot)).toBeNull();
    }),
  };
}

const online = { ...IDLE_STATUS, transport: "open" as const, fresh: true, lastHello: { ...HELLO, environmentId: "box" } };
beforeEach(() => {
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", online]]));
  vi.spyOn(registry, "statusOf").mockReturnValue(online);
  vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "Box", routes: [], credentialRef: null });
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, repo], projects: [] }]);
  setWorkOn("box", true);
  project.setProjectCwd(job.path);
  forgetReturnWindow(true);
});
afterEach(() => {
  cleanup();
  workspaceTabsStore.setState(initialWorkspaceTabsState(), true);
  rightPanel.reset();
  shell.closeOverlays();
  sessionStore.reset();
  workSwitch.reset();
  workspaceStore.reset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});
const button = (name: string) => screen.getByRole("button", { name });
async function show() {
  fireEvent.click(button("Pages"));
  return screen.findByRole("textbox", { name: "Find a page" });
}

it("marks only the chat home with a running loose thread", async () => {
  render(<Pages ports={{ ...ports(), running: new Map([["workChats", 1]]) }} />);
  await show();
  expect(button("Open Chats across jobs").querySelector("[data-state=working]")).toBeTruthy();
  expect(button("Open Chats").querySelector("[data-state=working]")).toBeNull();
});

it.each(workViewRows())("opens the native $label view without a project or a thread", async (view) => {
  render(<Pages ports={ports()} />);
  await show();
  fireEvent.click(button("Open " + view.label));
  expect(workViewNow()).toEqual({ workspaceId: job.id, view: view.id });
  expect(workspaceTabsStore.getState().tabs).toHaveLength(0);
  expect(actions.draft).not.toHaveBeenCalled();
  expect(actions.newThread).not.toHaveBeenCalled();
  expect(actions.thread).not.toHaveBeenCalled();
});

it.each(Object.values(WORK_VIEWS).filter((view) => view.inside))("finds $label inside Agenda", async (child) => {
  const page = jobPages(workspaceKey).find((item) => matches(item, child.label))!;
  expect(page.id).toBe("agenda");
  expect(selected(page, { version: 2, kind: "page", workspaceKey, page: { view: child.id } })).toBe(true);
  render(<Pages ports={ports()} />);
  const input = await show();
  fireEvent.change(input, { target: { value: child.label } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(workViewNow()).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(workViewNow()?.view).toBe("agenda");
});

it("lists each registered place and keeps the two project routes distinct", () => {
  const groups = directory(true, false, true);
  expect(
    groups[0]!.items
      .filter((i) => i.favorite)
      .map((i) => i.id.slice(6))
      .sort(),
  ).toEqual(Object.keys(WORK_PLACES).sort());
  expect(groups[0]!.items.find((i) => i.label === "All projects")?.to).toMatchObject({ kind: "utility", utility: "projects" });
  expect(jobPages(workspaceKey).find((i) => i.label === "Projects")?.to).toMatchObject({ kind: "page", page: { view: "projects" } });
  expect(directory(false, true, true).flatMap((g) => g.items.map((i) => i.id))).toEqual([
    "search",
    "inbox",
    "awayHistory",
    "notes",
    "computers",
    "servers",
    "load",
    "global",
    "whatsNew",
    "settings",
  ]);
});

it("lists Away history only while its view is mounted to open", async () => {
  const ids = () => directory(false, true).flatMap((g) => g.items.map((i) => i.id));
  expect(ids()).not.toContain("awayHistory");
  const { onAwayHistoryDoor } = await import("../awayHistory/door");
  const stop = onAwayHistoryDoor(() => {});
  expect(ids()).toContain("awayHistory");
  stop();
  expect(ids()).not.toContain("awayHistory");
});

it.each(
  directory(true, false, true)
    .flatMap((g) => g.items)
    .filter((item) => typeof item.to !== "string"),
)("routes $label without a workspace", (item) => {
  project.setProjectCwd("~");
  const api = ports({ version: 2, kind: "chats", workspaceKey: "chats" });
  const { result } = renderHook(() => useDirectory(api));
  act(() => result.current.open(item));
  expect(api.navigate).toHaveBeenCalledWith(item.to);
  expect(actions.draft).not.toHaveBeenCalled();
  expect(actions.newThread).not.toHaveBeenCalled();
});

it("offers a specific job from global Chats and opens Files directly", async () => {
  project.setProjectCwd("~");
  render(<Pages ports={ports({ version: 2, kind: "chats", workspaceKey: "chats" })} />);
  await show();
  expect(screen.queryByText("Files")).toBeNull();
  fireEvent.click(button("Operations pages"));
  fireEvent.click(button("Open Files"));
  expect(workViewNow()).toEqual({ workspaceId: job.id, view: "files" });
  expect(actions.draft).not.toHaveBeenCalled();
});

it("lists jobs in the window’s tab order", async () => {
  const other = { ...job, id: "two", path: "/two", name: "Workshop", sector: "lab" };
  workspaceStore.hydrate([{ environmentId: "box", workspaces: [job, other], projects: [] }]);
  project.setProjectCwd("~");
  const api = ports({ version: 2, kind: "chats", workspaceKey: "chats" });
  api.workspaceOrder = ["job:lab", workspaceKey];
  render(<Pages ports={api} />);
  await show();
  expect(screen.getAllByRole("button", { name: /^(Operations|Workshop) pages$/ }).map(el => el.textContent))
    .toEqual(["Workshop", "Operations"]);
});

it("shows the same synced mascot as the workspace tab", async () => {
  const mascot = PROJECT_MASCOTS.find(m => m !== projectMascot(workspaceKey))!;
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({
    ...workspaceLayout.getSnapshot(),
    look: key => key === workspaceKey ? { mascot: mascot.name } : {},
  });
  project.setProjectCwd("~");
  render(<Pages ports={ports({ version: 2, kind: "chats", workspaceKey: "chats" })} />);
  await show();
  expect(button("Operations pages").querySelector("svg path")?.getAttribute("d")).toBe(mascot.restPath);
});

it("lists one job by sector and never matches a computer in the page filter", async () => {
  workspaceStore.hydrate([
    { environmentId: "other", workspaces: [{ ...job, id: "other-job", path: "/other" }], projects: [] },
    { environmentId: "box", workspaces: [job, repo], projects: [] },
  ]);
  setWorkOn("other", true);
  project.setProjectCwd("~");
  render(<Pages ports={ports({ version: 2, kind: "chats", workspaceKey: "chats" })} />);
  const input = await show();
  expect(screen.getAllByRole("button", { name: /Operations pages/ })).toHaveLength(1);
  const workspace = button("Operations pages");
  expect(workspace.textContent).toBe("Operations");
  expect(workspace.firstElementChild?.classList.contains("size-3.5")).toBe(true);
  expect(workspace.querySelector("svg path")?.getAttribute("d")).toBe(projectMascot(workspaceKey).restPath);
  fireEvent.change(input, { target: { value: "Operations Box" } });
  expect(screen.queryByText("Operations")).toBeNull();
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.click(button("Operations pages"));
  fireEvent.click(button("Open Files"));
  expect(workViewNow()).toEqual({ workspaceId: job.id, view: "files" });
});

it("hides job pages and shared edits when unavailable, keeping native shortcuts without sync", async () => {
  const api = ports();
  render(
    <>
      <Favorites ports={api} />
      <Pages ports={api} />
    </>,
  );
  fireEvent.click(button("Tasks"));
  expect(workViewNow()?.view).toBe("tasks");
  await show();
  expect(button("Pin Files")).toBeTruthy();
  act(() => setWorkOn("box", false));
  expect(screen.queryByLabelText("Open Files")).toBeNull();
  expect(screen.queryByLabelText("Open Today")).toBeNull();
  expect(button("Open Inbox")).toBeTruthy();
});

it("opens Changes on the owning Code thread only while the native panel fits", () => {
  project.setProjectCwd(repo.path);
  const api = ports({
    version: 2,
    kind: "thread",
    target: { host: "box", workspaceId: repo.id },
    thread: { host: "box", sessionId: "code" },
  });
  rightPanel.focus("code");
  rightPanel.setOwner("code", true);
  const { result } = renderHook(() => useDirectory(api));
  const change = result.current.groups[0]!.items.find((i) => i.id === "changes")!;
  act(() => result.current.open(change));
  expect(rightPanel.get("code")).toMatchObject({ open: true, section: "changes" });
  act(() => rightPanel.setRoom("code", false));
  act(() => result.current.open(change));
  expect(result.current.changes?.repo.key).toBe("code:box:repo");
  expect(result.current.changes?.beside).toBe(false);
});

it("keeps Files and Changes distinct on a project thread’s private checkout", () => {
  project.setProjectCwd(repo.path);
  const api = ports({
    version: 2, kind: "thread", target: { host: "box", workspaceId: repo.id },
    thread: { host: "box", sessionId: "code" },
  });
  api.rail = { onOpenFile: vi.fn() } as never;
  vi.spyOn(sessionStore, "metaOf").mockReturnValue({
    id: "code", environmentId: "box", workspaceId: repo.id, cwd: "/private",
    linkFrom: { by: "thread", projectSector: "purdue" },
  } as never);
  const { result } = renderHook(() => useDirectory(api));
  const items = result.current.groups[0]!.items;
  act(() => result.current.open(items.find(i => i.to === "files")!));
  expect(result.current.changes).toBeUndefined();
  expect(result.current.repoPage).toMatchObject({ props: { target: { cwd: "/private", thread: "code" } } });
  act(() => result.current.open(items.find(i => i.to === "changes")!));
  expect(result.current.changes?.checkout).toMatchObject({ cwd: "/private", thread: "code" });
});

it("keeps the native draft, Agenda position and Files tabs on return", async () => {
  const mail = await import("../../../work/mail/page");
  const files = await import("../../../work/files/store");
  const agenda = await import("../../../work/agenda/place");
  const api = ports();
  const go = (view: string) => api.navigate({ version: 2, kind: "page", workspaceKey, page: { view } });
  go("mail");
  mail.showDraft(job.id, { id: "unsent", threadId: "reply" });
  const compose = mail.pageOf(job.id).compose;
  go("agenda");
  agenda.agendaPlace.set({ view: "week", day: 123456789, adding: null });
  agenda.keepAgendaPlace(job.id);
  agenda.resetAgendaPlace();
  go("files");
  const folder = { name: "Office", at: { at: "place", id: "folder" } } as const;
  const tabs = () => files.useTabs("box", job.id, false, folder);
  const first = renderHook(tabs);
  await act(() => files.openPageTab("box", job.id, { ...folder, name: "Notes" }));
  const selected = first.result.current.selected;
  first.unmount();
  go("mail");
  expect(compose).toBeTruthy();
  expect(mail.pageOf(job.id)).toMatchObject({ threadId: "reply", compose });
  go("agenda");
  agenda.restoreAgendaPlace(job.id);
  expect(agenda.agendaPlace.get()).toMatchObject({ view: "week", day: 123456789 });
  go("files");
  const again = renderHook(tabs);
  expect(again.result.current.tabs.map((t) => t.name)).toEqual(["Office", "Notes"]);
  expect(again.result.current.selected).toBe(selected);
  again.unmount();
  files.resetFilesStore();
  mail.pages.clear();
  agenda.resetAgendaPlace();
});

it("keeps the matching pane beside each page on wide screens until explicitly parked", () => {
  const session = newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id });
  sessionStore.mutate([session]);
  const tab = newTab(session.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  const page = { workspaceId: job.id, view: "files" };
  openWorkView(page);
  const api = ports({ version: 2, kind: "page", workspaceKey, page });
  const body = document.createElement("div");
  body.className = "one-window";
  body.innerHTML = `<div class="app-shell"><div data-parked="true" class="tab-parked"><div data-pane-id="${session.id}"></div></div></div>`;
  Object.defineProperty(body.firstElementChild, "clientWidth", { value: 1000 });
  document.body.appendChild(body);
  try {
    vi.spyOn(focusSignal, "pane").mockImplementation(() => {});
    vi.spyOn(focusSignal, "left").mockImplementation(() => {});
    const { result } = renderHook(useSplit);
    render(<Pages ports={api} />);
    expect(besideTab(result.current, page, tab)).toBe(true);
    expect(besideTab(result.current, page, newTab(session.id))).toBe(false);
    act(() => openWorkView({ workspaceId: job.id, view: "mail" }));
    expect(result.current?.page.view).toBe("mail");
    fireEvent.click(button("Show thread beside page"));
    expect(result.current).toBeNull();
    act(() => openWorkView(page));
    expect(result.current).toBeNull();
    fireEvent.click(button("Show thread beside page"));
    expect(besideTab(result.current, page, tab)).toBe(true);
    expect(button("Return to thread").closest(".one-wide")).toBeNull();
    const label = button("Return to thread").querySelector("span")!;
    expect(label.textContent).toBe("Thread");
    expect(label.classList.contains("max-[390px]:hidden")).toBe(true);
    fireEvent.click(button("Return to thread"));
    expect(workViewNow()).toBeNull();
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
  } finally {
    body.remove();
  }
});

it("stars a job page locally and reads its removal in a second window", async () => {
  const left = createWorkspaceLayoutStore();
  const right = createWorkspaceLayoutStore();
  const peers = [left, right];
  const notify = new Set<(value: unknown) => void>();
  let workspaceLayout = {};
  const stop = peers.map(peer => peer.start({
    connected: true, onOpen: () => () => {},
    onPush(fn: (value: unknown) => void) { notify.add(fn); return () => notify.delete(fn); },
    async request(method: string, params: { workspaceLayout?: object }) {
      if (method === "workspaceLayout.set") {
        workspaceLayout = params.workspaceLayout!;
        for (const push of notify) push({ push: "workspaceLayout", workspaceLayout, follow: false });
      }
      return { workspaceLayout, follow: false };
    },
  } as never));
  await act(async () => {});
  left.star(workspaceKey, "files");
  expect(right.getSnapshot().favorites(workspaceKey)).toEqual(["files"]);
  right.unstar(workspaceKey, "files");
  expect(left.getSnapshot().favorites(workspaceKey)).toEqual([]);
  stop.forEach(close => close());
});

it("mixes job pages and repo changes and only writes stars under the project", async () => {
  const api = ports();
  const links = [{ workHost: "box", workWorkspaceId: job.id, codeHost: "box", codeWorkspaceId: repo.id }] as never;
  api.identity = workspaceIdentity({
    workspaces: workspaceStore.getSnapshot().workspaces, links, primary: "local", box: "box",
    workOn: workSwitch.hosts(), reachable: new Set(["box"]), ownOrder: [],
  });
  api.workspaceLinks = { identity: api.identity, links, state: () => "ready", add: vi.fn(), remove: vi.fn(), retry: vi.fn() };
  render(<><Favorites ports={api} /><Pages ports={api} /></>);
  await show();
  expect(button("Open Files in Code")).toBeTruthy();
  expect(screen.queryByLabelText("Open Go to file in Code")).toBeNull();
  expect(screen.getAllByRole("heading", { name: "Code", level: 4 })).toHaveLength(1);
  expect(button("Open Plan in Code")).toBeTruthy();
  const changes = button("Open Changes in Code");
  expect(changes.closest("li")?.contains(button("Remove Code"))).toBe(true);
  const section = changes.closest("section")!;
  expect(section.getAttribute("aria-label")).toBe("Projects");
  expect(section.previousElementSibling?.querySelector("h3")?.textContent).toBe(job.name);
  expect(section.nextElementSibling?.querySelector("h3")?.textContent).toBe("All jobs");
  expect(screen.queryByText("Code", { selector: "li span" })).toBeNull();
  expect(button("Open Mail")).toBeTruthy();
  expect(button("Add repo…")).toBeTruthy();
  expect(button("Pin Changes in Code").hasAttribute("disabled")).toBe(true);
  const stop = workspaceLayout.start({
    connected: true, onOpen: () => () => {}, onPush: () => () => {},
    request: async () => ({ workspaceLayout: {}, follow: false }),
  } as never);
  await waitFor(() => expect(button("Pin Changes in Code").hasAttribute("disabled")).toBe(false));
  fireEvent.click(button("Pin Changes in Code"));
  expect(workspaceLayout.getSnapshot().favorites(workspaceKey)).toContain("changes:code:box:repo");
  expect(workspaceLayout.getSnapshot().favorites("code:box:repo")).toEqual([]);
  fireEvent.click(button("Unpin Changes in Code"));
  expect(workspaceLayout.getSnapshot().favorites(workspaceKey)).not.toContain("changes:code:box:repo");
  stop();
  fireEvent.click(button("Remove Code"));
  expect(await screen.findByText("Remove Code from Operations?")).toBeTruthy();
  fireEvent.click(button("Remove"));
  await waitFor(() => expect(api.workspaceLinks?.remove).toHaveBeenCalledOnce());
  fireEvent.change(screen.getByLabelText("Find a page"), { target: { value: "Changes" } });
  expect(screen.getAllByLabelText("Open Changes in Code")).toHaveLength(1);
  expect(screen.queryByText("Add repo…")).toBeNull();
  expect(screen.getAllByLabelText("Remove Code")).toHaveLength(1);
  fireEvent.click(button("Open Changes in Code"));
  expect(await screen.findByRole("dialog", { name: "Changes in Code" })).toBeTruthy();
});

it("uses the Code section to add a repo and enter the folded tab", async () => {
  const api = ports();
  const navigate = vi.fn();
  api.navigate = navigate;
  const add = vi.fn(async () => {
    api.identity = workspaceIdentity({
      workspaces: workspaceStore.getSnapshot().workspaces,
      links: [{ workHost: "box", workWorkspaceId: job.id, codeHost: "box", codeWorkspaceId: repo.id }] as never,
      primary: "local", box: "box", workOn: workSwitch.hosts(), reachable: new Set(["box"]), ownOrder: [],
    });
  });
  api.workspaceLinks = { identity: api.identity, links: [], state: () => "ready", add, remove: vi.fn(), retry: vi.fn() };
  render(<Pages ports={api} />);
  await show();
  fireEvent.click(button("Add repo…"));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Code" }));
  fireEvent.click(button("Add"));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith({ version: 2, kind: "workspace", workspaceKey: "code:box:repo" }));
  expect(add).toHaveBeenCalledOnce();
});

it("uses the native Search jobs, connection, load and account actions", async () => {
  const { onWorkSearch } = await import("../../../lib/workSearchPort");
  const search = vi.fn();
  const stop = onWorkSearch(search);
  const settings = vi.spyOn(shell, "openSettings").mockImplementation(() => {});
  const computers = vi.spyOn(shell, "openComputers").mockImplementation(() => {});
  const accounts = vi.spyOn(shell, "openAccountsPage").mockImplementation(() => {});
  const { result } = renderHook(() => useDirectory(ports()));
  const items = directory(true, false, true).flatMap((g) => g.items);
  for (const id of ["workSearch", "connections", "load", "accounts", "stats"]) {
    act(() => result.current.open(items.find((item) => item.id === id)!));
  }
  stop();
  expect(search).toHaveBeenCalledOnce();
  expect(settings).toHaveBeenCalledWith("connections");
  expect(computers).toHaveBeenCalledWith("overview");
  expect(accounts.mock.calls).toEqual([["accounts"], ["stats"]]);
});

it("lists All chats while the status line mounts its picker, and opens it through its door", async () => {
  const { onAllChatsDoor } = await import("../footer/door");
  expect(directory(false, true, false).flatMap((g) => g.items.map((i) => i.id))).not.toContain("allChats");
  const opened = vi.fn();
  const stop = onAllChatsDoor(opened);
  expect(directory(false, true, false).flatMap((g) => g.items.map((i) => i.id)).slice(0, 2)).toEqual(["search", "allChats"]);
  render(<Pages ports={ports()} />);
  fireEvent.click(screen.getByRole("button", { name: "Pages" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open All chats" }));
  stop();
  expect(opened).toHaveBeenCalledOnce();
});

it("lists Away history among Docket's pages, with no pin, and opens it through its door", async () => {
  const { onAwayHistoryDoor } = await import("../awayHistory/door");
  const opened = vi.fn();
  const stop = onAwayHistoryDoor(opened);
  render(<Pages ports={ports()} />);
  fireEvent.click(screen.getByRole("button", { name: "Pages" }));
  const row = await screen.findByRole("button", { name: "Open Away history" });
  expect(row.parentElement?.querySelector(".page-pin")).toBeNull();
  fireEvent.click(row);
  stop();
  expect(opened).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Open Away history" })).toBeNull());
});

it("lists every pinned page in one group, with no overflow menu", () => {
  const api = ports();
  workspaceLayout.star(workspaceKey, "files");
  render(<Favorites ports={api} />);
  const pins = screen.getByRole("navigation", { name: "Pinned pages" });
  expect(Array.from(pins.querySelectorAll("button"), el => el.textContent)).toEqual(["Mail", "Tasks", "Agenda", "Messages", "Files"]);
  expect(screen.queryByLabelText("More favorites")).toBeNull();
  act(() => workspaceLayout.unstar(workspaceKey, "files"));
  expect(pins.querySelectorAll("button")).toHaveLength(4);
});

it("finds an exact page from global Chats without picking a workspace on the user's behalf", async () => {
  const api = ports({ version: 2, kind: "chats", workspaceKey: "chats" });
  render(<Pages ports={api} />);
  const input = await show();
  fireEvent.change(input, { target: { value: "Files" } });
  expect(screen.queryByLabelText("Open Files")).toBeNull();
  fireEvent.click(button("Operations pages"));
  expect(button("Open Files")).toBeTruthy();
  expect(screen.queryByLabelText("Open Mail")).toBeNull();
  expect(api.navigate).not.toHaveBeenCalled();
});

it("shows the native shortcuts and directory without a layout provider", async () => {
  const api = ports();
  render(<><Favorites ports={api} /><Pages ports={api} /></>);
  for (const name of ["Mail", "Tasks", "Agenda", "Messages"]) expect(button(name)).toBeTruthy();
  await show();
  expect(button("Open Files")).toBeTruthy();
  expect(button("Pin Files")).toBeTruthy();
});

it("reports only the visible beside thread or its shown child and yields to full views", () => {
  const thread = { id: "root", environmentId: "box" };
  const pane = vi.spyOn(focusSignal, "pane").mockImplementation(() => {});
  const left = vi.spyOn(focusSignal, "left").mockImplementation(() => {});
  const view = render(<BesideFocus thread={thread} />);
  expect(pane).toHaveBeenCalledWith("box", "root");
  let uncover = () => {};
  try {
    act(() => subagentPort.openSubagent("root", { id: "child", environmentId: "mac" }));
    expect(left).toHaveBeenLastCalledWith("root");
    expect(pane).toHaveBeenLastCalledWith("mac", "child");
    act(() => {
      uncover = coverFrame(() => {});
    });
    expect(left).toHaveBeenLastCalledWith("child");
    act(() => subagentPort.closeSubagent("root"));
    expect(pane).toHaveBeenCalledTimes(2);
    act(() => uncover());
    expect(pane).toHaveBeenLastCalledWith("box", "root");
    act(() => shell.openSettings());
    expect(left).toHaveBeenLastCalledWith("root");
    act(() => shell.closeSettings());
    expect(pane).toHaveBeenCalledTimes(4);
    view.unmount();
    expect(left).toHaveBeenCalledTimes(4);
  } finally {
    uncover();
    subagentPort.closeSubagent("root");
  }
});

it("keeps empty search and Mark all read out of Enter navigation", async () => {
  const api = ports();
  render(<Pages ports={api} />);
  const input = await show();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(api.navigate).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "mark" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const read = button("Mark all read");
  expect(read.parentElement?.classList.contains("border-border")).toBe(true);
  expect(read.closest(".page-items")).toBeNull();
  expect(read.parentElement?.nextElementSibling).toBeNull();
  expect(screen.queryByText("No matching pages")).toBeNull();
  expect(screen.getByRole("textbox")).toBe(input);
});

it("rechecks the repo owner when a computer drops out of the window", () => {
  const code = ports().identity.groups.get("code:box:repo");
  if (!code || code.kind !== "code") throw new Error("Missing repo");
  const copy = checkoutFor(code)!;
  expect(copy).toEqual({ environmentId: "box", workspaceId: repo.id, cwd: repo.path });
  expect(reachable(code, { ...copy, cwd: job.path })).toBe(false);
  vi.mocked(registry.holds).mockReturnValue(false);
  expect(reachable(code, copy)).toBe(false);
  expect(checkoutFor(code)).toBeUndefined();
});

it("keeps the repo thread behind a page when the native job selects a different tab", () => {
  const code = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  const work = newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id });
  sessionStore.mutate([code, work]);
  const tabs = [newTab(code.id), newTab(work.id)];
  workspaceTabsStore.setState(initialWorkspaceTabsState(tabs, tabs[0].id), true);
  let route: Route = { version: 2, kind: "thread", workspaceKey, target: { host: "box", workspaceId: repo.id },
    thread: { host: "box", sessionId: code.id } };
  const api = ports(route);
  api.getRoute = () => route;
  api.identity = workspaceIdentity({
    workspaces: workspaceStore.getSnapshot().workspaces,
    links: [{ workHost: "box", workWorkspaceId: job.id, codeHost: "box", codeWorkspaceId: repo.id }] as never,
    primary: "local", box: "box", workOn: workSwitch.hosts(), reachable: new Set(["box"]), ownOrder: [],
  });
  const view = render(<Pages ports={api} />);
  act(() => {
    const page = { workspaceId: job.id, view: "files" };
    route = { version: 2, kind: "page", workspaceKey, page };
    workspaceTabsStore.setState(initialWorkspaceTabsState(tabs, tabs[1].id), true);
    openWorkView(page);
    view.rerender(<Pages ports={api} />);
  });
  expect(workspaceTabsStore.getState().activeTabId).toBe(tabs[0].id);
  fireEvent.click(button("Return to thread"));
  expect(api.openThread).toHaveBeenCalledWith({ host: "box", sessionId: code.id });
});

it("shows out of reach and retries Files and Code on the project without a computer picker", async () => {
  const api = ports();
  const retry = vi.fn();
  api.workspaceLinks = { identity: api.identity, links: [], state: () => "offline", retry, add: vi.fn(), remove: vi.fn() };
  render(<Pages ports={api} />);
  await show();
  expect(screen.getByText("Files and code are out of reach.")).toBeTruthy();
  expect(screen.queryByLabelText("Open Files")).toBeNull();
  fireEvent.click(button("Retry"));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Box")).toBeNull();
});

it("opens project settings from Pages and reports another copy without a pretend Fold command", async () => {
  const api = ports();
  const status = { ...online, lastHello: { ...online.lastHello, build: { headless: true } } };
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", status as typeof online]]));
  const request = vi.fn(async () => ({
    homes: [{ home: "box", sector: "purdue", name: "Office" }],
    copies: [{ home: "box", sector: "purdue", workspaceId: "two", computer: "other" }],
  }));
  vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  api.workspaceLinks = { identity: api.identity, links: [], state: () => "readonly", retry: vi.fn(), add: vi.fn(), remove: vi.fn() };
  render(<Pages ports={api} />);
  await show();
  expect(button("Project settings").textContent?.trim()).toBe("Project settings");
  fireEvent.click(button("Project settings"));
  const settings = await screen.findByRole("dialog", { name: "Operations" });
  await waitFor(() => expect(document.querySelector(".page-directory")).toBeNull());
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getAllByText("Operations")).toHaveLength(1);
  expect(settings.textContent).toContain("Sector Purdue");
  expect(screen.queryByRole("heading", { name: "Projects" })).toBeNull();
  expect(settings.textContent).toContain("Lives on the box");
  expect(settings.textContent).not.toContain("Lives on Office");
  expect(settings.textContent).toContain("A second copy");
  expect(settings.textContent).not.toMatch(/Fold|Release|Remove stand-in/);
});
