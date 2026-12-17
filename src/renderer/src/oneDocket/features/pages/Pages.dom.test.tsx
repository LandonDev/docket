// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_STATUS, registry } from "../../../lib/connection";
import { HELLO } from "../../../lib/connection/testing";
import { newTab } from "../../../lib/layout";
import { newSession } from "../../../lib/session";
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
import type { CatalogSnapshot, FramePorts, Route } from "../../ports";
import { focusSignal } from "../../../lib/tcserver/commands";
import { subagentPort } from "../../../lib/subagentPort";
import { coverFrame } from "../../../lib/paneCover";
import { BesideFocus, besideTab, useSplit } from "./beside";
import { directory, jobPages, matches, selected } from "./directory";
import { Favorites, preferences } from "./favorites";
import { Pages } from "./Pages";
import { useDirectory } from "./useDirectory";

const job = { id: "job", name: "Operations", path: "/job", kind: "work", git: false, sector: "purdue", createdAt: 1 };
const repo = { id: "repo", name: "Code", path: "/repo", git: true, createdAt: 1 };
const target = { host: "box", workspaceId: job.id };
const key = ["workspace", "one"] as const;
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
  const groups = directory(true, false);
  expect(
    groups[0]!.items
      .filter((i) => i.favorite)
      .map((i) => i.id.slice(6))
      .sort(),
  ).toEqual(Object.keys(WORK_PLACES).sort());
  expect(groups[0]!.items.find((i) => i.label === "All projects")?.to).toMatchObject({ kind: "utility", utility: "projects" });
  expect(jobPages(workspaceKey).find((i) => i.label === "Projects")?.to).toMatchObject({ kind: "page", page: { view: "projects" } });
  expect(directory(false, true).flatMap((g) => g.items.map((i) => i.id))).toEqual([
    "search",
    "inbox",
    "notes",
    "computers",
    "load",
    "global",
    "read",
    "settings",
  ]);
});

it.each(
  directory(true, false)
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
  expect(button("Operations pages").textContent).toBe("Operations");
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
  expect(screen.queryByLabelText("Pin Files")).toBeNull();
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
  expect(result.current.groups[0]!.items).not.toContain(change);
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

it("shares only the matching single pane and parks it when the page changes", () => {
  const session = newSession("box", "codex", job.path, undefined, undefined, { workspaceId: job.id });
  sessionStore.mutate([session]);
  const tab = newTab(session.id);
  workspaceTabsStore.setState(initialWorkspaceTabsState([tab], tab.id), true);
  const page = { workspaceId: job.id, view: "files" };
  openWorkView(page);
  const api = ports({ version: 2, kind: "page", workspaceKey, page });
  const body = document.createElement("div");
  body.className = "one-window";
  body.innerHTML = "<div data-page-space></div>";
  Object.defineProperty(body.firstElementChild, "clientWidth", { value: 1000 });
  document.body.appendChild(body);
  try {
    const { result } = renderHook(useSplit);
    render(<Pages ports={api} />);
    fireEvent.click(button("Show thread beside page"));
    expect(besideTab(result.current, page, tab)).toBe(true);
    expect(besideTab(result.current, page, newTab(session.id))).toBe(false);
    act(() => openWorkView({ workspaceId: job.id, view: "mail" }));
    expect(result.current).toBeNull();
    expect(button("Return to thread").textContent).toContain("Thread");
    fireEvent.click(button("Return to thread"));
    expect(workViewNow()).toBeNull();
    expect(workspaceTabsStore.getState().activeTabId).toBe(tab.id);
  } finally {
    body.remove();
  }
});

function shared(ids = ["mail"]) {
  const api = ports();
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };
  const make = (revision: number, favorites: string[]) => ({
    version: 1,
    revision,
    workspaces: [
      { key, favorites },
      { key: ["workspace", "two"], favorites: ["people"] },
    ],
  });
  const projection = (revision: number): CatalogSnapshot => ({
    version: 1,
    revision,
    hosts: [],
    aliases: [],
    links: [],
    projects: [],
    workspaces: [{ key, label: "Team", job: target, copies: [target], projectKeys: [], repoKeys: [], state: "online" }],
  });
  let layout = make(4, ids);
  let catalog = projection(4);
  let status = { state: "ready" };
  const apply = vi.fn(async (): Promise<unknown> => ({ ok: true, revision: 5 }));
  const sync = { subscribe, dispose() {}, getSnapshot: () => layout, getStatus: () => status, apply };
  api.catalogSync = sync;
  api.catalog = { subscribe, dispose() {}, getSnapshot: () => catalog, resolveTarget: () => ({ status: "ready" }) };
  return {
    api,
    apply,
    publish(state: string, revision = 4, favorites = ids) {
      act(() => {
        layout = make(revision, favorites);
        catalog = projection(revision);
        status = { state };
        for (const notify of listeners) notify();
      });
    },
  };
}

it("waits for a confirmed revision, edits only this workspace and follows later pushes", async () => {
  const { api, apply, publish } = shared();
  render(
    <>
      <Favorites ports={api} />
      <Pages ports={api} />
    </>,
  );
  expect(button("Mail")).toBeTruthy();
  await show();
  await act(async () => fireEvent.click(button("Pin Files")));
  expect(apply).toHaveBeenCalledWith(
    { type: "workspace.update", key, patch: { favorites: ["mail", "files"] } },
    4,
    expect.any(String),
  );
  expect(button("Pin Files").getAttribute("aria-pressed")).toBe("false");
  publish("ready", 5, ["mail", "files"]);
  expect(button("Unpin Files")).toBeTruthy();
  await act(async () => fireEvent.click(button("Unpin Mail")));
  expect(apply).toHaveBeenLastCalledWith(
    { type: "workspace.update", key, patch: { favorites: ["files"] } },
    5,
    expect.any(String),
  );
  publish("ready", 6, ["files"]);
  fireEvent.click(button("Open Files"));
  await waitFor(() => expect(button("Files")).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Mail" })).toBeNull();
  publish("ready", 7, []);
  expect(screen.queryByLabelText("Favorite pages")).toBeNull();
});

it("keeps confirmed favorites offline and retries the same operation only on request", async () => {
  const { api, apply, publish } = shared();
  apply.mockRejectedValueOnce(new Error("offline"));
  render(<Pages ports={api} />);
  await show();
  await act(async () => fireEvent.click(button("Pin Tasks")));
  publish("offline");
  expect(button("Unpin Mail").hasAttribute("disabled")).toBe(true);
  expect(button("Retry").hasAttribute("disabled")).toBe(true);
  publish("ready");
  expect(apply).toHaveBeenCalledOnce();
  await act(async () => fireEvent.click(button("Retry")));
  expect(apply.mock.calls[1]).toEqual(apply.mock.calls[0]);
});

it("keeps a concurrent change and asks for a fresh choice after a conflict", async () => {
  const { api, apply, publish } = shared();
  apply.mockResolvedValueOnce({ ok: false, reason: "conflict" });
  render(<Pages ports={api} />);
  await show();
  await act(async () => fireEvent.click(button("Pin Files")));
  publish("ready", 5, ["agenda"]);
  expect(screen.getByText(/changed elsewhere/)).toBeTruthy();
  expect(button("Unpin Agenda")).toBeTruthy();
  fireEvent.click(button("Dismiss"));
  await act(async () => fireEvent.click(button("Pin Files")));
  expect(apply).toHaveBeenLastCalledWith(
    { type: "workspace.update", key, patch: { favorites: ["agenda", "files"] } },
    5,
    expect.any(String),
  );
  expect(apply.mock.calls[0]).not.toEqual(apply.mock.calls[1]);
});

it("does not infer a writable workspace from an old schema, an ambiguous key or a native ID", () => {
  const one = { key, favorites: ["mail"] };
  const layout = { version: 1, revision: 8, workspaces: [one] };
  expect(preferences(layout, key, true)).toEqual({ revision: 8, ids: ["mail"] });
  expect(preferences({ ...layout, version: 2 }, key, true).revision).toBeNull();
  expect(preferences({ ...layout, workspaces: [one, one] }, key, true).revision).toBeNull();
  expect(preferences(layout, ["job", "box", "one"], true).revision).toBeNull();
  expect(preferences({ ...layout, workspaces: [{ ...one, archived: true }] }, key, true).revision).toBeNull();
});

it("uses the native Work search, connection, load and account actions", async () => {
  const { onWorkSearch } = await import("../../../lib/workSearchPort");
  const search = vi.fn();
  const stop = onWorkSearch(search);
  const settings = vi.spyOn(shell, "openSettings").mockImplementation(() => {});
  const computers = vi.spyOn(shell, "openComputers").mockImplementation(() => {});
  const accounts = vi.spyOn(shell, "openAccountsPage").mockImplementation(() => {});
  const { result } = renderHook(() => useDirectory(ports()));
  const items = directory(true, false).flatMap((g) => g.items);
  for (const id of ["workSearch", "connections", "load", "accounts", "stats"]) {
    act(() => result.current.open(items.find((item) => item.id === id)!));
  }
  stop();
  expect(search).toHaveBeenCalledOnce();
  expect(settings).toHaveBeenCalledWith("connections");
  expect(computers).toHaveBeenCalledWith("overview");
  expect(accounts.mock.calls).toEqual([["accounts"], ["stats"]]);
});

it("offers the remaining favorites after the four shortcuts", () => {
  const { api } = shared(["tasks", "mail", "agenda", "messages", "files"]);
  render(<Favorites ports={api} />);
  expect(button("More favorites")).toBeTruthy();
  expect(button("Tasks")).toBeTruthy();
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
  expect(screen.queryByRole("button", { name: /^(Unpin|Pin) / })).toBeNull();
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
  expect(button("Open Mark all read")).toBeTruthy();
  expect(screen.getByRole("textbox")).toBe(input);
});
