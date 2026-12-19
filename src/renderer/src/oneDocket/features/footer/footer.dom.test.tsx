// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createKeyResolver } from "../../../lib/appCommands";
import { saveComposerDraft, takeComposerDraft } from "../../../lib/composerDrafts";
import { IDLE_STATUS, registry } from "../../../lib/connection";
import { HELLO } from "../../../lib/connection/testing";
import { newTab } from "../../../lib/layout";
import { dayTime } from "../../../lib/duration";
import { draftKeyOf, projectDrafts } from "../../../lib/projectDrafts";
import { newSession } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { registerToastAnchor, toastAnchor } from "../../../lib/toastAnchor";
import { workStartPort, workSwitch, setWorkOn } from "../../../lib/workSwitch";
import { project, projectStore } from "../../../stores/project";
import { initialWorkspaceTabsState, workspace, workspaceTabsStore } from "../../../stores/workspace";
import Frame from "../../frame/Frame";
import { fitTabs, readClosed } from "./chats";
import { briefOfMeta, foldMasterPush, type MastersByHost } from "@shared/mastersMenu";
import type { MastersState } from "@shared/mastersRules";
import type { SessionMeta } from "@shared/events";

// The window's one masters watch (lib/masters.ts), caught at its first subscription so a test can push to it as the
// main process does.
let pushMasters: (state: MastersState) => void = () => {};
(window as unknown as { api: { masters: { watch(cb: (state: MastersState) => void): void } } }).api.masters.watch = (cb) => {
  pushMasters = cb;
};

const online = {
  ...IDLE_STATUS,
  transport: "open" as const,
  fresh: true,
  lastHello: { ...HELLO, environmentId: "box", name: "Box" },
};
const file = { id: "img", name: "Photo.png", data: "bytes", mimeType: "image/png", kind: "image" as const, size: 12 };
const reply = { segments: [{ text: "Do not lose this" }], attachments: [file] };
const button = (name: string) => screen.getByRole("button", { name });
const strip = () => within(screen.getByRole("navigation", { name: "Open chats" }));
const titles = () => strip().getAllByRole("button", { name: /^Chat / });
const selected = () => titles().find((el) => el.hasAttribute("aria-current"))!;
const search = () => fireEvent.click(strip().getByRole("button", { name: /Search/ }));

beforeEach(() => {
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", online]]));
  vi.spyOn(registry, "holds").mockReturnValue(true);
  // Overview subscribes to the Outbox as soon as Work turns on.
  const subscribe = () => () => {};
  const box = { request: async () => ({ items: [], waiting: 0 }), onOpen: subscribe, onPush: subscribe, onClose: subscribe };
  vi.spyOn(registry, "link").mockImplementation(id => id === "box" ? box as never : undefined);
  vi.spyOn(registry, "statusOf").mockReturnValue(online);
  vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "Box", routes: [], credentialRef: null });
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([registry.environment("box")!]);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.stubGlobal("innerWidth", 1440);
  setWorkOn("box", true);
  project.setProjectCwd("/src");
});

afterEach(() => {
  cleanup();
  workspaceTabsStore.setState(initialWorkspaceTabsState(), true);
  sessionStore.reset();
  workspaceStore.reset();
  workSwitch.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

async function setup(count: number, draft = false, names: string[] = [], includeLoose = false, over: Record<string, object> = {}) {
  const repo = { id: "repo", name: "Source", path: "/src", git: true, createdAt: 1 };
  const p = {
    id: "alpha",
    workspaceId: "repo",
    name: "Alpha",
    cwd: "/src",
    mode: "local",
    archived: false,
    createdAt: 1,
    branch: null,
  };
  const row = (id: string, title: string) => ({
    id,
    title,
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
    threadType: "chat",
    provider: "codex",
    model: "gpt-5",
    cwd: repo.path,
    projectId: p.id,
    workspaceId: null,
    archived: false,
    parentId: null,
  });
  const sessions = [
    ...Array.from({ length: count }, (_, i) => ({ ...row("s" + i, names[i] ?? "Title " + i), ...over["s" + i] })),
    { ...row("child", "Needle in a child"), parentId: "s0", status: "running" },
    { ...row("secret", "Archived"), archived: true },
    { ...row("global", "Global"), projectId: null, cwd: "~" },
    { ...row("work", "Work"), projectId: null, scope: "work", cwd: "~" },
    { ...row("loose", "Workspace"), projectId: null, workspaceId: repo.id },
  ];
  const hosts = [{ environmentId: "box", workspaces: [repo], projects: [p], sessions, cursor: null, writtenAt: 1 }];
  workspaceStore.hydrate(hosts);
  sessionStore.hydrate(hosts);
  const open = sessions.filter((s) => !s.parentId && !s.archived && (includeLoose || s.id !== "loose")).map((s) => sessionStore.get(s.id)!);
  if (draft) open.unshift({ ...newSession("box", "codex", "/src"), id: "draft", projectId: p.id, draftTitle: "Local draft" });
  sessionStore.mutate(open);
  const tabs = open.map((s) => newTab(s.id));
  workspaceTabsStore.setState(initialWorkspaceTabsState(tabs), true);
  const thread = vi.fn(async (id: string) => {
    const tab = tabs.find((t) => t.focusedId === id);
    if (tab) workspace.setActiveTabId(tab.id);
  });
  const actions = {
    onSelectProject: vi.fn(),
    thread,
    activateTab: vi.fn(),
    newThread: vi.fn(),
    back: vi.fn(),
    restore: vi.fn(),
    chats: vi.fn(),
    workChats: vi.fn(),
    draft: vi.fn(),
  };
  const view = render(
    <Frame actions={actions} backRef={{ current: null }} park={vi.fn()} activityOpen={false} setActivityOpen={vi.fn()} />,
  );
  await screen.findByRole("navigation", { name: "Open chats" }, { timeout: 4000 });
  return { view, actions, tabs };
}

it("fits whole tabs around the active one, even after shrinking below one title", () => {
  const widths = [120, 180, 230, 150, 90, 190, 180, 170, 240];
  for (const space of [95, 196, 320, 390, 680, 864, 1440]) {
    for (let active = 0; active < 9; active++) {
      const { start, end } = fitTabs(widths, 2, active, space);
      expect(start).toBeLessThanOrEqual(active);
      expect(end).toBeGreaterThan(active);
      expect(widths.slice(start, end).reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(Math.max(space, widths[active]!));
    }
  }
});

it("uses the live slots, cycles nine project chats and a workspace chat and holds focus through a late composer mount", async () => {
  await setup(9, false, [], true);
  expect(titles()).toHaveLength(10);
  expect(selected().getAttribute("aria-description")).toBe("Chat, gpt-5, Idle");
  for (const [key, number] of [
    ["End", "loose"],
    ["ArrowRight", 0],
    ["ArrowLeft", "loose"],
    ["Home", 0],
    ["ArrowRight", 1],
  ] as const) {
    fireEvent.keyDown(selected(), { key });
    await waitFor(() => expect(document.activeElement).toBe(button(number === "loose" ? "Chat Workspace" : "Chat Title " + number)));
  }
  const composer = document.createElement("textarea");
  composer.dataset.composerInput = "";
  document.body.append(composer);
  composer.focus();
  await waitFor(() => expect(document.activeElement).toBe(selected()));
  fireEvent.pointerDown(composer);
  composer.focus();
  expect(document.activeElement).toBe(composer);
  composer.remove();
  fireEvent.keyDown(selected(), { key: "Delete" });
  await waitFor(() => expect(selected()).toBe(button("Chat Title 2")));
  expect(document.activeElement).toBe(selected());
  expect(titles()).toHaveLength(9);
});

it.each([1, 2, 9])("uses uncapped chat titles until all %i tabs no longer fit", async count => {
  const style = document.createElement("style");
  style.textContent = ".od-chat-measure > span { width: 325px }";
  document.head.appendChild(style);
  try {
    await setup(count, false, Array.from({ length: count }, (_, i) => "Review the long report for chapter " + i));
    expect(titles()).toHaveLength(Math.min(count, 3));
    for (const title of titles()) {
      expect(title.closest<HTMLElement>(".od-chat-slot")!.style.width).toBe(count === 9 ? "240px" : "365px");
      expect(!!title.querySelector("[data-middle-cut]")).toBe(count === 9);
    }
  } finally {
    style.remove();
  }
});

it("keeps the whole short name after End even when nine tabs share prefixes", async () => {
  await setup(9, false, ["Review the tables", "Release checklist", "A", "B", "C", "D", "E", "F", "Revisit layout"]);
  fireEvent.keyDown(selected(), { key: "End" });
  await waitFor(() => expect(selected()).toBe(button("Chat Revisit layout")));
  expect(selected().querySelector("[data-middle-cut]")).toBeNull();
  expect(selected().textContent).toBe("Revisit layout");
});

it("releases keyboard focus on window blur so an external open can focus the composer", async () => {
  const { tabs } = await setup(3);
  fireEvent.keyDown(selected(), { key: "End" });
  await waitFor(() => expect(document.activeElement).toBe(button("Chat Title 2")));
  fireEvent.blur(window);
  const composer = document.createElement("textarea");
  composer.dataset.composerInput = "";
  document.body.append(composer);
  composer.focus();
  await act(async () => workspace.setActiveTabId(tabs[1]!.id));
  expect(document.activeElement).toBe(composer);
  composer.remove();
});

it("tabs straight to the selection and accepts Mac Delete while switching asynchronously", async () => {
  const { actions, tabs } = await setup(3);
  expect(titles().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
  expect(button("Close tab Title 1").tabIndex).toBe(-1);
  let finish!: () => void;
  actions.thread.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    workspace.setActiveTabId(tabs[1]!.id);
  });
  fireEvent.keyDown(selected(), { key: "Backspace" });
  fireEvent.keyDown(selected(), { key: "Shift", shiftKey: true });
  await act(async () => finish());
  await waitFor(() => expect(titles()).toHaveLength(2));
  expect(selected()).toBe(button("Chat Title 1"));
  expect(selected().tabIndex).toBe(0);
  expect(document.activeElement).toBe(selected());
});

it("closes and reopens without losing the native tab, thread, reply or first draft", async () => {
  const { actions, tabs } = await setup(2, true);
  const draft = sessionStore.get("draft")!;
  const key = draftKeyOf(draft, workspaceStore.getSnapshot());
  projectDrafts.put(key, { ...reply, id: draft.id, model: draft.model });
  saveComposerDraft("s0", reply);
  fireEvent.click(button("Close tab Title 0"));
  expect(actions.thread).not.toHaveBeenCalled();
  fireEvent.click(button("Close tab Local draft"));
  await waitFor(() => expect(titles()).toHaveLength(1));
  expect(strip().queryByRole("button", { name: /Close tab/ })).toBeNull();
  expect(sessionStore.metaOf("s0")?.archived).toBe(false);
  expect(workspaceTabsStore.getState().tabs).toEqual(tabs);
  expect(readClosed().size).toBe(2);
  expect(JSON.stringify(sessionStorage)).not.toContain("bytes");
  search();
  const input = await screen.findByRole("textbox");
  fireEvent.change(input, { target: { value: "local draft" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(selected()).toBe(button("Chat Local draft")));
  expect(projectDrafts.get(key)).toMatchObject({ ...reply, model: draft.model });
  search();
  fireEvent.click(await screen.findByRole("button", { name: "Title 0" }));
  await waitFor(() => expect(titles()).toHaveLength(3));
  expect(readClosed().size).toBe(0);
  expect(takeComposerDraft("s0")).toEqual(reply);
  projectDrafts.clear(key);
});

it("keeps Terminal on J and opens the scoped search with Shift J", async () => {
  const { actions } = await setup(1);
  expect(titles()).toHaveLength(1);
  fireEvent.keyDown(selected(), { key: "Delete" });
  expect(actions.thread).not.toHaveBeenCalled();
  const command = createKeyResolver();
  const chord = (target: HTMLElement) =>
    command({ target, key: "j", ctrlKey: true } as unknown as KeyboardEvent, { lightboxOpen: false });
  expect(chord(document.body)).toEqual({ id: "toggle_terminal" });
  expect(chord(selected())).toEqual({ id: "toggle_terminal" });
  fireEvent.keyDown(selected(), { key: "j", ctrlKey: true });
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.keyDown(document.body, { key: "J", ctrlKey: true, shiftKey: true });
  const input = await screen.findByRole("textbox");
  expect(screen.queryByRole("button", { name: "Global" })).toBeNull();
  fireEvent.click(button("All"));
  expect(button("Global")).toBeTruthy();
  expect(button("Work")).toBeTruthy();
  expect(button("Workspace")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Archived" })).toBeNull();
  fireEvent.click(button("Running"));
  expect(button("Needle in a child")).toBeTruthy();
  fireEvent.change(input, { target: { value: "absent" } });
  expect(screen.getByText("No matching threads.")).toBeTruthy();
  fireEvent.change(input, { target: { value: "needle" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(actions.thread).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(actions.thread.mock.calls[0]?.[0]).toBe("child");
});

it("keeps the current tab when a neighbour fails to open", async () => {
  const { tabs } = await setup(3);
  const status = vi.spyOn(registry, "statusOf").mockReturnValue(IDLE_STATUS);
  fireEvent.keyDown(selected(), { key: "Delete" });
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(titles()).toHaveLength(3);
  expect(readClosed().size).toBe(0);
  status.mockReturnValue(online);
  await act(async () => workspace.setActiveTabId(tabs[1]!.id));
  expect(selected()).toBe(button("Chat Title 1"));
  expect(titles()).toHaveLength(3);
  expect(readClosed().size).toBe(0);
});

it("shows one title on phones, with search and close available from either end", async () => {
  vi.stubGlobal("innerWidth", 320);
  await setup(9);
  expect(titles()).toHaveLength(1);
  fireEvent.click(selected());
  const dialog = within(await screen.findByRole("dialog", { name: "All chats" }));
  const result = dialog.getByRole("button", { name: "Title 2" });
  expect(result.textContent).not.toContain("Alpha in Source");
  expect(result.textContent).not.toContain("Box");
  expect(result.getAttribute("aria-description")).not.toContain("Box");
  expect(result.textContent).not.toContain("Idle");
  expect(result.textContent).toContain(dayTime(1));
  expect(dialog.getByLabelText("Filter").textContent).toBe("Source");
  expect(dialog.getByRole("button", { name: "Source", pressed: true })).toBeTruthy();
  const close = dialog.getByRole("button", { name: "Close tab Title 2" });
  expect(close.parentElement?.className).toContain("focus-visible");
  fireEvent.click(close);
  fireEvent.click(dialog.getByRole("button", { name: "Close search" }));
  search();
  const field = await screen.findByRole("textbox");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(selected()).toBe(button("Chat Title 1")));
  expect(titles()).toHaveLength(1);
});

it("keeps each loose home distinct in the live frame and recovers the project after returning", async () => {
  const { tabs } = await setup(3, false, [], true);
  fireEvent.click(button("Close tab Title 1"));
  for (const [id, title, place] of [
    ["global", "Global", "Chats outside workspaces"],
    ["work", "Work", "Work Chats outside workspaces"],
    ["loose", "Workspace", "Source workspace chats"],
  ] as const) {
    const tab = tabs.find((t) => t.focusedId === id)!;
    await act(async () => {
      workspace.setActiveTabId(tab.id);
    });
    expect(titles()).toHaveLength(id === "loose" ? 3 : 1);
    expect(selected()).toBe(button("Chat " + title));
    expect(screen.getByLabelText("Activity").classList.contains("one-compact")).toBe(true);
    expect(button("New thread in").getAttribute("aria-description")).toBe(place);
  }
  await act(async () => {
    workspace.setActiveTabId(tabs[0]!.id);
  });
  expect(titles()).toHaveLength(3);
  expect(screen.queryByRole("button", { name: "Chat Title 1" })).toBeNull();
});

it("checks the current repo, names no code project and starts drafts in both chat homes without visiting a prior thread", async () => {
  const { actions } = await setup(3, false, [], true);
  const start = vi.fn(() => "draft");
  vi.spyOn(workStartPort, "get").mockReturnValue(start);
  for (const [name, path] of [["Work Chats", "~work"], ["Chats", "~"]]) {
    fireEvent.click(button("New thread in"));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getByRole("menuitemcheckbox", { checked: true }).textContent).toContain("Source");
    expect(menu.queryByRole("menuitemcheckbox", { name: /Alpha/ })).toBeNull();
    fireEvent.click(menu.getByText(name));
    expect(projectStore.getState().projectCwd).toBe(path);
    expect(start).toHaveBeenLastCalledWith(null, path);
  }
  expect(actions.chats).not.toHaveBeenCalled();
  expect(actions.workChats).not.toHaveBeenCalled();
  expect(actions.thread).not.toHaveBeenCalled();
});

it("keeps All chats distinct on phones and seats toasts above the strip when a pane has no anchor", async () => {
  vi.stubGlobal("innerWidth", 390);
  const pane = document.createElement("div");
  const release = registerToastAnchor(pane);
  const { view } = await setup(2);
  expect(strip().getByText("All chats")).toBeTruthy();
  expect(toastAnchor()).toBe(pane);
  const footer = screen.getByRole("navigation", { name: "Open chats" });
  footer.setAttribute("inert", "");
  release?.();
  expect(toastAnchor()).toBeNull();
  footer.removeAttribute("inert");
  expect(toastAnchor()).toBe(footer);
  const close = registerToastAnchor(pane);
  expect(toastAnchor()).toBe(pane);
  close?.();
  expect(toastAnchor()).toBe(footer);
  view.unmount();
  expect(toastAnchor()).toBeNull();
});

it("recovers from malformed window state and closes the last of three toward its left", async () => {
  sessionStorage.setItem("docket.oneDocket.closedChats.v1", "{");
  await setup(3);
  fireEvent.keyDown(selected(), { key: "End" });
  await waitFor(() => expect(selected()).toBe(button("Chat Title 2")));
  fireEvent.keyDown(selected(), { key: "Delete" });
  await waitFor(() => expect(selected()).toBe(button("Chat Title 1")));
  expect(titles()).toHaveLength(2);
});

it("drops Work results when the host turns Work off and restores them when it returns", async () => {
  await setup(1);
  search();
  fireEvent.click(await screen.findByRole("button", { name: "All" }));
  expect(button("Work")).toBeTruthy();
  act(() => setWorkOn("box", false));
  expect(screen.queryByRole("button", { name: "Work" })).toBeNull();
  expect(button("Global")).toBeTruthy();
  act(() => setWorkOn("box", true));
  expect(button("Work")).toBeTruthy();
});

it("fits the actual fractional space even when clientWidth rounds up", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
  const style = document.createElement("style");
  style.textContent = ".od-chat-rail { width: 119.55px }";
  document.head.appendChild(style);
  try {
    await setup(3);
    expect(titles()).toHaveLength(2);
  } finally {
    style.remove();
  }
});

it("uses the host's waiting detail once and keeps a live request ahead of it", async () => {
  const { chatStatus } = await import("./details");
  const waiting = { status: "waiting", statusDetail: "Approve Bash" };
  const status = (meta: object) => chatStatus({ meta } as Parameters<typeof chatStatus>[0]);
  expect(status(waiting)).toMatchObject({ state: "waiting", detail: "Approve Bash" });
  expect(status({ ...waiting, waitingOn: "Read" })?.detail).toBe("Approve Read");
  expect(status({ ...waiting, statusDetail: "Needs you" })?.detail).toBeNull();
});

it("reads an open chat's cleared question as plain Waiting until its status moves", async () => {
  const { chatStatus, details } = await import("./details");
  const chat = (meta: object) => ({ meta, environmentId: "box" }) as Parameters<typeof chatStatus>[0];
  const waiting = { status: "waiting", clearedNeed: { at: 1, own: "waiting" } };
  expect(chatStatus(chat(waiting))).toMatchObject({ state: "queued", word: "Waiting" });
  expect(details(chat(waiting), "")).toContain("Waiting");
  expect(details(chat(waiting), "")).not.toContain("Needs you");
  // The record names another status: the need is a new one.
  expect(chatStatus(chat({ status: "waiting", clearedNeed: { at: 1, own: "error" } }))).toMatchObject({ state: "waiting" });
  expect(chatStatus(chat({ status: "error", clearedNeed: { at: 1, own: "error" } }))?.state).toBe("failed");
});

it("reads a master at rest over a batch at work as running, and falls back when it is done", async () => {
  const { chatStatus, mastersAtWork } = await import("./details");
  const brief = (threads: { status: string }[]) => [
    { hostId: "box", brief: { id: "m", threads: threads.map((t, i) => ({ id: `c${i}`, title: "Lane", host: "box", ...t })) } },
  ];
  // The feed names the host by its link; the chat's ref by its wire id, as a far link's is.
  const chat = (meta: object) =>
    ({ key: "box:m", meta: { id: "m", isMaster: true, ...meta }, environmentId: "box", ref: { host: "env-box", sessionId: "m" } }) as Parameters<typeof chatStatus>[0];
  const status = (meta: object, masters: ReturnType<typeof brief>) => chatStatus(chat(meta), mastersAtWork([chat(meta)], masters as never))?.state;
  expect(status({ status: "watching" }, brief([{ status: "queued" }]))).toBe("working");
  expect(status({ status: "paused" }, brief([{ status: "queued" }]))).toBe("paused");
  expect(status({ status: "watching" }, brief([]))).toBe("watching");
  // The selector a list subscribes with: the same string while its masters read the same, and none for a list of no
  // master, so a feed push re-renders only a list whose master changed.
  const plain = { ...chat({ status: "idle" }), meta: { id: "p", status: "idle" } } as Parameters<typeof chatStatus>[0];
  expect(mastersAtWork([plain], brief([{ status: "running" }]) as never)).toBe("");
  expect(mastersAtWork([chat({ status: "watching" })], brief([{ status: "running" }]) as never)).toBe(
    mastersAtWork([chat({ status: "watching" })], brief([{ status: "queued" }, { status: "done" }]) as never),
  );
});

it("lists a watching master under Running while a thread of its batch idles over live subagents, as the feed pushes it", async () => {
  await setup(1, false, ["Lead"], false, { s0: { isMaster: true, status: "watching" } });
  const lead = sessionStore.get("s0")! as SessionMeta;
  // The main process's fold of a session push: a batch thread at rest whose subagents still work.
  const hosts: MastersByHost = new Map([["box", new Map([["s0", briefOfMeta(lead)]])]]);
  const child = { ...lead, id: "lane", isMaster: false, masterId: "s0", title: "Lane", status: "idle" } as SessionMeta;
  const push = (session: SessionMeta) => {
    foldMasterPush(hosts, "box", { push: "session", session }, Date.now());
    act(() => pushMasters({ hosts: [], ready: true, masters: [{ hostId: "box", brief: hosts.get("box")!.get("s0")! }] }));
  };
  push({ ...child, treeHasLiveWork: true });
  search();
  fireEvent.click(await screen.findByRole("button", { name: "Running" }));
  expect(button("Lead")).toBeTruthy();
  push(child);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Lead" })).toBeNull());
  push({ ...child, landing: true });
  await waitFor(() => expect(button("Lead")).toBeTruthy());
});
