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
import { menuChunk } from "../../../surfaces/chunks";
import { warmMenus } from "../../../chrome/menuRows";
import { tooltipChunk } from "../../../components/ui/tooltip";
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
const line = () => document.querySelector<HTMLElement>(".one-status")!;
const allChats = () => fireEvent.keyDown(document.body, { key: "J", ctrlKey: true, shiftKey: true });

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
  await waitFor(() => expect(line()).toBeTruthy(), { timeout: 4000 });
  return { view, actions, tabs };
}

it("draws one line across the window on every route, with Away and no tab strip", async () => {
  await setup(3);
  expect(line().className).toContain("col-span-full");
  expect(within(line()).getByRole("switch", { name: "Away from computer" })).toBeTruthy();
  expect(screen.queryByRole("navigation", { name: "Open chats" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New thread in" })).toBeNull();
  // Overview covers the pane and the side column; the line stays.
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  await waitFor(() => expect(screen.getByRole("region", { name: "Overview" }).hidden).toBe(false));
  expect(within(line()).getByRole("switch", { name: "Away from computer" })).toBeTruthy();
  // The Overview button no longer says how many run: the line does.
  expect(screen.getByRole("button", { name: "Overview" }).textContent).toBe("Overview");
});

it("lists All chats in Pages on a thread's route and opens the same picker", async () => {
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmMenus();
  await setup(2);
  // The picker mounts once the thread in front has its chat; Pages redraws when it does.
  const { allChatsMounted } = await import("./door");
  await waitFor(() => expect(allChatsMounted()).toBe(true), { timeout: 4000 });
  // The frame offers a menu until the Pages dialog has loaded.
  await waitFor(() => expect(screen.getByRole("button", { name: "Pages" }).getAttribute("aria-haspopup")).toBe("dialog"), { timeout: 4000 });
  fireEvent.click(screen.getByRole("button", { name: "Pages" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open All chats" }, { timeout: 3000 }));
  expect(await screen.findByRole("textbox", { name: "Find a chat" })).toBeTruthy();
});

it("keeps Terminal on J and opens All chats with Shift J", async () => {
  const { actions } = await setup(1);
  const command = createKeyResolver();
  const chord = (target: HTMLElement) =>
    command({ target, key: "j", ctrlKey: true } as unknown as KeyboardEvent, { lightboxOpen: false });
  expect(chord(document.body)).toEqual({ id: "toggle_terminal" });
  expect(chord(line())).toEqual({ id: "toggle_terminal" });
  fireEvent.keyDown(document.body, { key: "j", ctrlKey: true });
  expect(screen.queryByRole("textbox")).toBeNull();
  allChats();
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

it("seats toasts on the line on every route when a pane has no anchor, and gives them back when it has", async () => {
  const pane = document.createElement("div");
  const release = registerToastAnchor(pane);
  const { view } = await setup(2);
  expect(toastAnchor()).toBe(pane);
  release?.();
  await waitFor(() => expect(toastAnchor()).toBe(line()));
  const close = registerToastAnchor(pane);
  expect(toastAnchor()).toBe(pane);
  close?.();
  expect(toastAnchor()).toBe(line());
  // Off a thread too: on Overview the stack sits above the line, never over it.
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  await waitFor(() => expect(screen.getByRole("region", { name: "Overview" }).hidden).toBe(false));
  expect(toastAnchor()).toBe(line());
  view.unmount();
  expect(toastAnchor()).toBeNull();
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
  allChats();
  fireEvent.click(await screen.findByRole("button", { name: "Running" }));
  expect(button("Lead")).toBeTruthy();
  push(child);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Lead" })).toBeNull());
  push({ ...child, landing: true });
  await waitFor(() => expect(button("Lead")).toBeTruthy());
});
