// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registry } from "./connection";
import { leafIds, newFileTab, newTab, newTerminalFile, openEditorTabBeside, openTerminalTab, splitPane, type WorkspaceTab } from "./layout";
import { draftPicks, projectDrafts, projectDraftsStore } from "./projectDrafts";
import { newDefaultSession, type Session } from "./session";
import { installStallRecorder } from "./stallRecorder";
import { sessionStore, type Link } from "./tcserver/store";
import { titleThread } from "./windowTitle";
import type { WorkspaceSnapshot } from "./workspaceSnapshot";
import { bootstrapWorkspace } from "../stores/bootstrap";
import { installProjectDraftWriter } from "../stores/subscriptions";
import { workspaceTabsStore } from "../stores/workspace";

/**
 * What the window's tabs name, as its own counter of unasked names takes it (tcserver/unaskedNames.ts, installed as
 * the app installs it): an unsent new chat, in any pane, is no thread anywhere, and a pane of files or terminals is
 * none either. A tab whose thread nothing asked for still counts.
 */
const saved = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("./sessionStore", async (original) => ({
  ...(await original<typeof import("./sessionStore")>()),
  loadWorkspaceSnapshot: async () => saved.snapshot,
}));
// A launch paints from its snapshot. A reload asks each host for its whole archive when a tab's id is new to it, so all are asked for.
vi.mock("./tcserver/launchSnapshotHydrate", async (original) => ({
  ...(await original<typeof import("./tcserver/launchSnapshotHydrate")>()),
  paintsFromLaunch: () => true,
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const live = { id: "live", projectId: "p1", provider: "claude", model: "claude-sonnet-5-5", title: "Build", cwd: "/repo", status: "idle", threadType: "chat", permission: "edits", createdAt: 1, updatedAt: 1 };
const link: Link = {
  environmentId: "local",
  profile: "local",
  connected: true,
  request: <T>(method: string, params?: unknown) =>
    Promise.resolve((method === "session.list" ? ((params as { archived?: boolean } | undefined)?.archived ? [] : [live]) : method === "session.events" ? [] : null) as T),
  onPush: () => () => {},
  onOpen: () => () => {},
  onClose: () => () => {},
};

let lines: string[];
let off: (() => void)[];
beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStore.reset();
  projectDraftsStore.setState({ records: {} });
  lines = [];
  vi.spyOn(registry, "primary").mockReturnValue({
    environmentId: "local",
    request: async (method: string, params: { line: string }) => (method === "stall.report" ? lines.push(params.line) : null),
  } as unknown as ReturnType<typeof registry.primary>);
  sessionStore.attach(link);
  await vi.advanceTimersByTimeAsync(1_000);
  off = [installStallRecorder()];
});
afterEach(() => {
  for (const stop of off) stop();
  sessionStore.reset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Every pane of every tab read by its id, as the window's title and the footer's list of chats read them. */
function readTabs(): void {
  for (const tab of workspaceTabsStore.getState().tabs) {
    titleThread(tab, [], sessionStore.metaOf.bind(sessionStore));
    for (const id of leafIds(tab.layout)) sessionStore.metaOf(id);
  }
}
/** The counts the line gave, once `ms` have passed. */
async function counted(ms = HOUR + MINUTE): Promise<number[]> {
  await vi.advanceTimersByTimeAsync(ms);
  return lines.splice(0).flatMap((line) => line.match(/^unasked-names n=(\d+)/)?.[1] ?? []).map(Number);
}
const show = (tabs: WorkspaceTab[], activeTabId = tabs[0]?.id ?? ""): void => workspaceTabsStore.setState({ tabs, activeTabId });
const beside = (first: string, second: string): WorkspaceTab => {
  const tab = newTab(first);
  return { ...tab, layout: splitPane(tab.layout, first, "right", second) };
};
const chat = (over: Partial<Session> = {}): Session => ({ ...newDefaultSession("local", "~"), ...over });
/** A chat started from an issue: its own tab and title, and no remembered draft. */
const standalone = (): Session => chat({ title: "#12 Fix the login", cwd: "/repo", projectId: "p1" });
const put = (...sessions: Session[]): void => sessionStore.mutate((prev) => [...prev, ...sessions]);

it("counts no unsent chat on screen: none in a project, in a split's second half, with no record; nor once its tab closed", async () => {
  const loose = chat();
  const first = chat();
  const second = standalone();
  put(loose, first, second);
  projectDrafts.put("loose:~", { ...draftPicks(loose), segments: [], attachments: [] });
  const tabs = [newTab(loose.id), beside(first.id, second.id)];
  show(tabs);
  readTabs();
  expect(await counted()).toEqual([]);

  // Its composer reads the chat once more as it unmounts, when the tab and the open list hold it no longer.
  show([]);
  sessionStore.mutate([]);
  projectDraftsStore.setState({ records: {} });
  for (const { id } of [loose, first, second]) sessionStore.metaOf(id);
  expect(await counted()).toEqual([]);
  sessionStore.metaOf("nobody-asked-yet");
  expect(await counted()).toEqual([1]);
});

it("counts no pane of files or terminals, one closed before the look included, and still a tab's thread nothing asked for", async () => {
  const plain = chat();
  put(plain);
  const files = openEditorTabBeside(newTab(plain.id), newFileTab("/repo/a.ts", "/repo"));
  const terminal = openTerminalTab(newTab(plain.id), newTerminalFile("/repo"));
  show([files, terminal]);
  readTabs();
  show([newTab(plain.id)]);
  expect(await counted()).toEqual([]);

  show([newTab(plain.id), newTab("archived-since"), beside(plain.id, "archived-too")]);
  readTabs();
  expect(await counted()).toEqual([2]);
});

it("counts nothing of a window opened again, its unsent chats behind the tab in front, and still a thread nothing asked for", async () => {
  const front = chat({ id: "front" });
  const parked = standalone();
  const noTitle = chat();
  const second = standalone();
  const blank = chat({ projectId: "p2", cwd: "/two" });
  projectDrafts.put("loose:~", { ...draftPicks(noTitle), segments: [{ text: "half a thought" }], attachments: [] });
  const stub = (session: Session, persisted: boolean) => ({ ...session, persisted });
  const tabs = [
    newTab("front"),
    openEditorTabBeside(newTab(parked.id), newFileTab("/repo/a.ts", "/repo")),
    newTab(noTitle.id),
    beside("live", second.id),
    beside("live", blank.id),
  ];
  saved.snapshot = {
    tabs,
    sessions: [...[front, parked, noTitle, second, blank].map((s) => stub(s, false)), stub(chat({ id: "live", title: "Build" }), true)],
    activeTabId: tabs[0]!.id,
    projectCwd: "/repo",
    projectTerminals: [],
  } satisfies Partial<WorkspaceSnapshot> as unknown;
  const { loadResumedWorkspace } = await import("./appLifecycle");
  bootstrapWorkspace({ windowTransfer: null, resumed: await loadResumedWorkspace(), history: [], historyCwd: null, installedUpdate: null });
  off.push(installProjectDraftWriter());

  expect(workspaceTabsStore.getState().tabs.flatMap((tab) => leafIds(tab.layout))).toEqual(expect.arrayContaining([parked.id, "live", second.id]));
  readTabs();
  for (const { id } of Object.values(projectDraftsStore.getState().records)) sessionStore.metaOf(id);
  expect(await counted()).toEqual([]);
  sessionStore.metaOf("nobody-asked");
  expect(await counted()).toEqual([1]);
});
