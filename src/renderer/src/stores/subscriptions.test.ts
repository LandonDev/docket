import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaf, newFileTab, newTab, newTerminalFile, type WorkspaceTab } from "../lib/layout";
import { loadSelectedProject, saveSelectedProject } from "../lib/projectContext";
import { newSession, type Session } from "../lib/session";
import { installHostMarks, markSessionSeen, pruneLastSeen } from "../lib/sessionSeen";
import { listSessionsByProject, saveWorkspaceSnapshot } from "../lib/sessionStore";
import { withDockOpen } from "../lib/projectTerminal";
import { environment, environmentStore } from "./environment";
import { focus, focusStore, initialFocusState } from "./focus";
import { initialShellState, shell, shellStore } from "./shell";
import { createWorkspace } from "../lib/tcserver/projects";
import { sessionStore } from "../lib/tcserver/store";
import type { ProjectMeta, SessionMeta, WorkspaceCatalog } from "../lib/tcserver/types";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { PARK_MS } from "../lib/warmTabs";
import { migrateWorkspaces } from "../lib/workspaceMigration";
import { forgetHarnessSession, refreshHarnessCatalogs } from "../lib/harness";
import { nativeModelId, resetHarnessModelOverlays, setHarnessModels } from "../lib/models";
import { pickerModelId } from "../lib/tcserver/store";
import { agentModelsFor } from "../lib/tcserver/catalog";
import { CATALOG } from "../../../shared/catalog";
import { lastProjectPath } from "../lib/recents";
import { registry } from "../lib/connection";
import { invoke } from "../lib/native";
import { initialProjectState, project, projectStore } from "./project";
import {
  installActiveSessionSync,
  installReadMarks,
  keepDraftPane,
  installAutosave,
  installBootTasks,
  installHistoryRefresh,
  installLayoutSync,
  installIdleSweep,
  installWarmSet,
  installSubscriptions,
  installTerminalIsolation,
  installVisitSettling,
  installProjectDraftWriter,
  installDraftTabSweep,
  installIdleSweep as installSweep,
  skipForgetSessionIds,
} from "./subscriptions";
import { projectDrafts } from "../lib/projectDrafts";
import { initialTerminalsState, terminals, terminalsStore } from "./terminals";
import { initialWorkspaceTabsState, workspace, workspaceTabsStore } from "./workspace";
import { workspaceActions } from "./workspaceActions";
import { rebaseToWorkspace } from "../lib/projectContext";
import { copiesOf } from "../lib/projectHostChoice";
import { filterTabsForProjectId, workspaceTabCwd } from "../lib/workspaceTabGroups";
import { looksLikeProject, normalizeProjectPath } from "../lib/recents";
import { planThreadDelete } from "../lib/threadDelete";

vi.mock("../lib/harness", () => ({
  forgetHarnessSession: vi.fn(() => Promise.resolve()),
  isLiveHarness: (harness: string) => harness === "claude",
  probeHarnessAvailability: vi.fn(() => Promise.resolve()),
  refreshHarnessCatalogs: vi.fn(() => Promise.resolve()),
}));
vi.mock("../lib/models", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/models")>();
  // The bare stand-ins model the shape: "old" normalizes to "new" (same
  // native model), "unknown" is not in the catalog, so it falls back to the
  // default. Every other id goes through the real resolver.
  const standIns = new Set(["old", "new", "unknown", "default", "kept"]);
  const isReal = (id: string) => !standIns.has(id);
  return {
    ...actual,
    resolveModel: (harness: string, model: string) =>
      isReal(model)
        ? actual.resolveModel(harness as "claude", model)
        : { id: model === "old" ? "new" : model === "unknown" ? "default" : model },
    nativeModelId: (model: { id: string } | string) => {
      const id = typeof model === "string" ? model : model.id;
      if (isReal(id)) return actual.nativeModelId(model as never);
      return id === "old" || id === "new" ? "native" : id;
    },
    mergeModelSettings: (_resolved: unknown, settings?: Record<string, string>) => settings ?? {},
  };
});
vi.mock("../lib/native", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("../lib/appLifecycle", () => ({ isAppQuitting: () => false }));
vi.mock("../lib/sessionStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/sessionStore")>()),
  saveWorkspaceSnapshot: vi.fn(() => Promise.resolve()),
  listSessionsByProject: vi.fn(() => Promise.resolve([])),
  subscribeSessionHistory: vi.fn(() => () => {}),
}));
vi.mock("../lib/sessionSeen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/sessionSeen")>()),
  markSessionSeen: vi.fn(),
  pruneLastSeen: vi.fn(),
  installHostMarks: vi.fn(() => () => {}),
}));
vi.mock("../lib/workspaceMigration", () => ({ migrateWorkspaces: vi.fn(() => Promise.resolve()) }));
vi.mock("../lib/tcserver/projects", () => ({
  createWorkspace: vi.fn(() => Promise.resolve({})),
}));
vi.mock("../lib/projectContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/projectContext")>()),
  loadSelectedProject: vi.fn(() => null),
  saveSelectedProject: vi.fn(),
}));
vi.mock("../lib/recents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/recents")>()),
  loadArchivedProjects: vi.fn(() => []),
  rememberProject: vi.fn(() => []),
  lastProjectPath: vi.fn((): string | null => "/repo"),
}));

function tab(id: string, over: Partial<WorkspaceTab> = {}): WorkspaceTab {
  return { ...newTab(`s-${id}`), id, ...over };
}

function session(id: string, over: Partial<Session> = {}): Session {
  return { ...newSession("local", "claude", "/repo"), id, ...over };
}

function meta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    environmentId: "local",
    id: "s-a",
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: null,
    planPath: null,
    provider: "claude",
    model: "claude-sonnet-5-5",
    reasoning: "medium",
    agentType: "implementer",
    title: "claude",
    cwd: "/repo",
    status: "idle",
    archived: false,
    pinned: false,
    permission: "edits",
    fast: false,
    ultrafast: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    createdAt: 1,
    updatedAt: 7,
    ...over,
  } as SessionMeta;
}

function projectMeta(id: string, over: Partial<ProjectMeta> = {}): ProjectMeta {
  return {
    environmentId: "local",
    id,
    workspaceId: "w1",
    name: id,
    cwd: "/repo",
    mode: "root",
    archived: false,
    ...over,
  } as ProjectMeta;
}

function catalog(over: Partial<WorkspaceCatalog> = {}): WorkspaceCatalog {
  return {
    workspaces: [],
    projects: [],
    icons: new Map(),
    defaults: new Map(),
    defaultsErrors: new Map(),
    loaded: true,
    ...over,
  } as WorkspaceCatalog;
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const microtasks = () => Promise.resolve().then(() => Promise.resolve());

function setTabs(tabs: WorkspaceTab[], activeTabId = tabs[0]?.id ?? "") {
  workspaceTabsStore.setState(initialWorkspaceTabsState(tabs, activeTabId), true);
}

let teardown: (() => void) | null = null;

beforeEach(() => {
  sessionStore.reset();
  workspaceStore.reset();
  projectStore.setState(initialProjectState({ projectCwd: "/repo" }), true);
  terminalsStore.setState(initialTerminalsState(), true);
  focusStore.setState(initialFocusState(), true);
  shellStore.setState(initialShellState(), true);
  environment.reset();
  setTabs([]);
  skipForgetSessionIds.clear();
  vi.clearAllMocks();
  vi.mocked(loadSelectedProject).mockImplementation(() => null);
  vi.spyOn(registry, "primary").mockReturnValue({
    environmentId: "local", connected: true, profile: "local",
    request: () => Promise.resolve(null),
    onPush: () => () => {}, onOpen: () => () => {}, onClose: () => () => {},
  } as unknown as ReturnType<typeof registry.primary>);
});

afterEach(() => {
  teardown?.();
  teardown = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const visits = () => workspaceTabsStore.getState().visits;

describe("installVisitSettling", () => {
  it("records visits once the callback's writes have settled", async () => {
    setTabs([tab("a"), tab("b"), tab("c")], "a");
    teardown = installVisitSettling();
    expect(workspaceTabsStore.getState().visits.current).toBe("a");
    workspace.setActiveTabId("b");
    expect(workspaceTabsStore.getState().visits.current).toBe("a");
    await microtasks();
    expect(visits()).toEqual({ back: ["a"], forward: [], current: "b" });
  });

  it("treats a close and the activation that follows as one step", async () => {
    setTabs([tab("a"), tab("b"), tab("c")], "a");
    teardown = installVisitSettling();
    workspace.setActiveTabId("c");
    await microtasks();
    workspace.setTabs((tabs) => tabs.filter((t) => t.id !== "c"));
    workspace.setActiveTabId("b");
    await microtasks();
    expect(visits()).toEqual({ back: ["a"], forward: [], current: "b" });
  });

  it("does not record a step taken from the trail", async () => {
    setTabs([tab("a"), tab("b")], "a");
    teardown = installVisitSettling();
    workspace.setActiveTabId("b");
    await microtasks();
    expect(workspace.visitBack()).toBe("a");
    workspace.setActiveTabId("a");
    await microtasks();
    expect(visits()).toEqual({ back: [], forward: ["b"], current: "a" });
    expect(workspaceTabsStore.getState().visitFromHistory).toBe(false);
  });
});

describe("installTerminalIsolation", () => {
  it("moves terminals out of file panes at install and after a write", async () => {
    const file = newFileTab("/repo/a.ts");
    const terminal = newTerminalFile("/repo", "zsh");
    const mixed = (id: string) =>
      tab(id, { editorPanes: [{ id: `e-${id}`, files: [file, terminal], activeFileId: file.id }] });
    setTabs([mixed("a")]);
    teardown = installTerminalIsolation();
    expect(workspaceTabsStore.getState().tabs[0].editorPanes[0].files).toEqual([file]);
    workspace.setTabs((tabs) => [...tabs, mixed("b")]);
    await microtasks();
    const b = workspaceTabsStore.getState().tabs[1];
    expect(b.editorPanes[0].files).toEqual([file]);
    expect(b.terminalPanes.flatMap((pane) => pane.files)).toEqual([terminal]);
  });

  it("leaves a clean tab list alone", async () => {
    setTabs([tab("a")]);
    teardown = installTerminalIsolation();
    const before = workspaceTabsStore.getState();
    workspace.setTabs((tabs) => tabs);
    await microtasks();
    expect(workspaceTabsStore.getState()).toBe(before);
  });
});

describe("installWarmSet", () => {
  it("mounts the active tab on activation and unmounts parked tabs outside the warm set after PARK_MS", () => {
    vi.useFakeTimers();
    setTabs([tab("a"), tab("b"), tab("c"), tab("d")]);
    teardown = installWarmSet();
    expect(workspaceTabsStore.getState().mountedTabIds).toEqual(["a"]);
    for (const id of ["b", "c", "d"]) {
      workspace.setActiveTabId(id);
      workspace.settleVisits();
    }
    expect(workspaceTabsStore.getState().mountedTabIds).toEqual(["a", "b", "c", "d"]);
    vi.advanceTimersByTime(PARK_MS - 1);
    expect(workspaceTabsStore.getState().mountedTabIds).toEqual(["a", "b", "c", "d"]);
    vi.advanceTimersByTime(1);
    expect(workspaceTabsStore.getState().mountedTabIds).toEqual(["b", "c", "d"]);
    vi.useRealTimers();
  });

  it("drops a closed tab from the mounted set and tears down its timer", () => {
    vi.useFakeTimers();
    setTabs([tab("a"), tab("b")]);
    teardown = installWarmSet();
    workspace.setActiveTabId("b");
    workspace.settleVisits();
    workspace.setTabs((tabs) => tabs.filter((t) => t.id !== "a"));
    expect(workspaceTabsStore.getState().mountedTabIds).toEqual(["b"]);
    teardown();
    teardown = null;
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

describe("installIdleSweep", () => {
  it("drops hidden idle sessions one task later, never inside the store's notification", async () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a"), session("s-hidden")]);
    teardown = installIdleSweep();
    expect(sessionStore.getSnapshot()).toHaveLength(2);
    await microtasks();
    expect(sessionStore.getSnapshot()).toHaveLength(2);
    await flush();
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-a"]);
    expect(forgetHarnessSession).toHaveBeenCalledWith("claude", "s-hidden");
  });

  it("keeps busy and shielded sessions, and sweeps again when the tabs change", async () => {
    setTabs([tab("a"), tab("b")]);
    sessionStore.mutate([
      session("s-a"),
      session("s-b"),
      session("s-busy", { busy: true }),
      session("s-held"),
    ]);
    skipForgetSessionIds.add("s-held");
    teardown = installIdleSweep();
    await flush();
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-a", "s-b", "s-busy", "s-held"]);
    expect(forgetHarnessSession).not.toHaveBeenCalled();
    skipForgetSessionIds.clear();
    workspace.setTabs((tabs) => tabs.filter((t) => t.id !== "b"));
    await flush();
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-a", "s-busy"]);
  });

  it("keeps a hidden thread that finished unseen, with no setting to ask", async () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a"), session("s-done", { busy: true })]);
    teardown = installIdleSweep();
    await flush();
    sessionStore.mutate((prev) => prev.map((s) => (s.id === "s-done" ? { ...s, busy: false } : s)));
    await flush();
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-a", "s-done"]);
    expect(forgetHarnessSession).not.toHaveBeenCalledWith("claude", "s-done");
  });

  it("leaves a chat a dock shows: it is on screen with no tab of its own", async () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a"), session("s-docked")]);
    sessionStore.showApart("s-docked", true);
    teardown = installIdleSweep();
    await flush();
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-a", "s-docked"]);
    expect(forgetHarnessSession).not.toHaveBeenCalled();
    // The dock closed: the next change sweeps it as any hidden idle chat.
    sessionStore.showApart("s-docked", false);
    sessionStore.mutate((prev) => [...prev]);
    await flush();
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-a"]);
  });

  it("stops sweeping after teardown", async () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    teardown = installIdleSweep();
    await flush();
    teardown();
    teardown = null;
    sessionStore.mutate((prev) => [...prev, session("s-late")]);
    await flush();
    expect(sessionStore.getSnapshot()).toHaveLength(2);
  });
});

describe("installActiveSessionSync", () => {
  it("selects the active pane's project and marks it seen", () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a", { projectId: "p1" })]);
    sessionStore.adopt(meta({ id: "s-a", projectId: "p1", updatedAt: 7 }));
    vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue(
      catalog({ projects: [projectMeta("p1")] }),
    );
    teardown = installActiveSessionSync();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 7);
    expect(migrateWorkspaces).toHaveBeenCalledTimes(1);
    expect(createWorkspace).toHaveBeenCalledWith("local", "/repo");
  });

  it("never makes a local workspace for a window on another host", async () => {
    vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue(catalog());
    environmentStore.setState({ currentId: "env_box" });
    projectStore.setState({ projectCwd: "/srv/agents/work/repo" });
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a", { cwd: "/srv/agents/work/repo" })]);
    teardown = installActiveSessionSync();
    expect(createWorkspace).not.toHaveBeenCalled();
    // Back on this machine, the window's own folder gets its workspace.
    environmentStore.setState({ currentId: "local" });
    projectStore.setState({ projectCwd: "/repo" });
    await flush();
    expect(createWorkspace).toHaveBeenCalledWith("local", "/repo");
  });

  it("sends no host read mark under a cover, then marks the latest update on return", async () => {
    const { focusSignal } = await import("../lib/tcserver/commands");
    const { coverFrame } = await import("../oneDocket/switch/cover");
    vi.spyOn(focusSignal, "attended").mockReturnValue("s-a");
    vi.spyOn(focusSignal, "shown").mockReturnValue("s-a");
    const request = vi.fn(async (_method: string, _params: unknown, _options?: unknown) => undefined);
    vi.spyOn(registry, "link").mockReturnValue({ ...registry.primary(), connected: true, request } as never);
    vi.useFakeTimers();
    const reveal = coverFrame(() => {});
    try {
      setTabs([tab("a")]);
      sessionStore.mutate([session("s-a")]);
      sessionStore.adopt(meta({ updatedAt: 7, readAt: 1 }));
      teardown = installReadMarks();
      sessionStore.adopt(meta({ updatedAt: 8, readAt: 1 }));
      await vi.advanceTimersByTimeAsync(5500);
      expect(request).not.toHaveBeenCalled();
      reveal();
      await vi.advanceTimersByTimeAsync(5500);
      expect(request).toHaveBeenCalledWith("session.markRead", { items: [{sessionId:"s-a", at:8}] }, {retry:false});
    } finally {
      reveal();
      vi.useRealTimers();
    }
  });

  it.each(["tasks", "files", "scheduling", "search", "reveal"])("keeps a parked thread unread through %s, switch-off and reactivation until selected", async view => {
    const { focusSignal } = await import("../lib/tcserver/commands");
    const { enterWorkPage } = await import("../oneDocket/switch/places");
    const { setEnabled } = await import("../oneDocket/switch");
    const { openWorkView, setWorkOn } = await import("../lib/workSwitch");
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v) });
    setEnabled(true);
    setWorkOn("local", true);
    workspaceStore.hydrate([{ environmentId: "local", workspaces: [{ id: "job", kind: "work", path: "/job", name: "Operations" }], projects: [] }]);
    const request = vi.fn(async (_method: string, _params: unknown, _options?: unknown) => undefined);
    vi.spyOn(registry, "link").mockReturnValue({ ...registry.primary(), connected: true, request } as never);
    setTabs([tab("a")]);
    project.setProjectCwd("/repo");
    sessionStore.mutate([session("s-a")]);
    sessionStore.adopt(meta({ updatedAt: 7, readAt: 7 }));
    focusSignal.pane("local", "s-a");
    await microtasks();
    vi.useFakeTimers();
    const offLocal = installActiveSessionSync();
    const offHost = installReadMarks();
    try {
      const { choose, stillChosen } = await import("../lib/workSwitch");
      const open = () => openWorkView({ workspaceId: "job", view: view === "search" ? "files" : view });
      let pending: number | undefined;
      if (view === "reveal") {
        const { revealInWindow } = await import("../lib/revealPort");
        await revealInWindow({ target: { view: "tasks", workspaceId: "job" }, workspace: { id: "job", path: "/job" } }, vi.fn());
      } else if (view === "search") {
        // A direct Files hit enters the job before its host opens the file.
        project.enterWorkspace("/job");
        pending = choose();
      } else enterWorkPage("/job", () => {
        if (view === "tasks") open();
        else pending = choose();
      }, vi.fn());
      await microtasks();
      if (pending !== undefined) {
        expect.soft(workspaceTabsStore.getState().activeTabId).toBe("");
        expect(stillChosen(pending, null, "job")).toBe(true);
        open();
      }
      request.mockClear();
      sessionStore.adopt(meta({ updatedAt: 18, readAt: 7 }));
      openWorkView(null);
      await microtasks();
      shell.openSettings();
      setEnabled(false);
      shell.closeOverlays();
      focusSignal.window(false);
      await microtasks();
      focusSignal.window(true);
      await vi.advanceTimersByTimeAsync(5500);
      expect.soft(markSessionSeen).not.toHaveBeenCalledWith("s-a", 18);
      expect.soft(request.mock.calls.filter(([method]) => method === "session.markRead")).toEqual([]);
      expect.soft(focusSignal.shown()).toBeNull();
      setEnabled(true);
      await vi.advanceTimersByTimeAsync(5500);
      expect(projectStore.getState().selectedWorkspace).toEqual({ environmentId: "local", id: "job" });
      expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 18);
      expect(request.mock.calls.filter(([method]) => method === "session.markRead")).toEqual([]);
      expect.soft(workspaceTabsStore.getState().activeTabId).toBe("");
      project.setProjectCwd("/repo");
      workspace.setActiveTabId("a");
      focusSignal.pane("local", "s-a");
      await vi.advanceTimersByTimeAsync(5500);
      expect(markSessionSeen).toHaveBeenCalledWith("s-a", 18);
      expect(request).toHaveBeenCalledWith("session.markRead", { items: [{ sessionId: "s-a", at: 18 }] }, { retry: false });
    } finally {
      offLocal();
      offHost();
      focusSignal.left("s-a");
      await microtasks();
      setWorkOn("local", false);
      vi.useRealTimers();
    }
  });

  it("keeps the previous workspace unread after a page closes in an empty job", async () => {
    const { openWorkView } = await import("../lib/workSwitch");
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "docket.oneDocket.enabled.v1" ? "true" : null, setItem: vi.fn() });
    workspaceStore.hydrate([{ environmentId: "local", workspaces: [{ id: "job", kind: "work", path: "/job", name: "Operations" }], projects: [] }]);
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    project.setProjectCwd("/job");
    openWorkView({workspaceId: "job", view: "tasks"});
    teardown = installActiveSessionSync();
    sessionStore.adopt(meta({updatedAt: 17}));
    await flush();
    openWorkView(null);
    await flush();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 17);
    project.setProjectCwd("/repo");
    await flush();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 17);
    workspace.setActiveTabId("a");
    await flush();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 17);
    const { focusSignal } = await import("../lib/tcserver/commands");
    focusSignal.pane("local", "s-a");
    await flush();
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 17);
    focusSignal.left("s-a");
    await flush();
  });

  it("freezes eligible roots and children for Mark all read and leaves the master's batch alone", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "docket.oneDocket.enabled.v1" ? "true" : null, setItem: vi.fn() });
    const request = vi.fn(async (_method: string, _params: unknown, _options?: unknown) => undefined);
    vi.spyOn(registry, "link").mockReturnValue({ ...registry.primary(), connected: true, request } as never);
    for (const row of [
      { id: "root", updatedAt: 12 },
      { id: "child", parentId: "root", updatedAt: 33 },
      { id: "master", isMaster: true, updatedAt: 55 },
      { id: "batch", masterId: "master" },
      { id: "nested", parentId: "batch" },
      { id: "old", archived: true },
    ]) sessionStore.adopt(meta({ ...row, readAt: 0 }));
    teardown = installReadMarks();
    const marks = vi.mocked(installHostMarks).mock.calls[0][0];
    marks.read(["root", "child", "master", "batch", "nested", "old"], 20);
    sessionStore.adopt(meta({ id: "root", updatedAt: 100, readAt: 0 }));
    await (marks as import("../lib/readMarks").ReadMarks).flushNow();
    expect(request).toHaveBeenCalledWith("session.markRead", { items: expect.arrayContaining([
      { sessionId: "root", at: 12 }, { sessionId: "child", at: 33 }, { sessionId: "master", at: 55 },
    ]) }, { retry: false });
    expect((request.mock.calls[0][1] as { items: unknown[] }).items).toHaveLength(3);
  });

  it("records only the visible, attended full thread and never a later update behind a preview", async () => {
    const { focusSignal } = await import("../lib/tcserver/commands");
    const { coverFrame } = await import("../oneDocket/switch/cover");
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "docket.oneDocket.enabled.v1" ? "true" : null, setItem: vi.fn() });
    const request = vi.fn(async (_method: string, _params: unknown, _opts?: unknown) => undefined);
    const reads = () => request.mock.calls.filter(([method]) => method === "session.markRead");
    vi.spyOn(registry, "link").mockReturnValue({ ...registry.primary(), connected: true, request } as never);
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    sessionStore.adopt(meta({ updatedAt: 7, readAt: 1, unreadVersion: 0 }));
    focusSignal.window(false);
    focusSignal.pane("local", "s-a");
    await microtasks();
    vi.useFakeTimers();
    const offLocal = installActiveSessionSync();
    const offHost = installReadMarks();
    let reveal = () => {};
    try {
      await vi.advanceTimersByTimeAsync(5000);
      focusSignal.visible(false);
      focusSignal.window(true);
      await vi.advanceTimersByTimeAsync(5000);
      expect(markSessionSeen).not.toHaveBeenCalled();
      expect(reads()).toEqual([]);
      focusSignal.visible(true);
      await microtasks();
      expect(markSessionSeen).toHaveBeenCalledWith("s-a", 7);
      reveal = coverFrame(() => {});
      sessionStore.adopt(meta({ updatedAt: 18, readAt: 1, unreadVersion: 0 }));
      await vi.advanceTimersByTimeAsync(5000);
      expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 18);
      expect(reads()).toEqual([
        ["session.markRead", { items: [{ sessionId: "s-a", at: 7, unreadVersion: 0 }] }, { retry: false }],
      ]);
    } finally {
      offLocal();
      offHost();
      reveal();
      focusSignal.left("s-a");
      focusSignal.visible(true);
      focusSignal.window(true);
      await microtasks();
      vi.useRealTimers();
    }
  });

  it("parks host focus while retaining the native panel and Work command target", async () => {
    const { focusSignal } = await import("../lib/tcserver/commands");
    const { coverFrame, consumeCoveredCommand } = await import("../oneDocket/switch/cover");
    const { rightPanel } = await import("../lib/rightPanel");
    const { codeCommandRefused } = await import("../lib/nativeMenuState");
    setTabs([tab("a")]);
    sessionStore.mutate([{ ...session("s-a"), scope: "work" }]);
    sessionStore.adopt(meta({ id: "s-a", scope: "work" }));
    focusSignal.pane("local", "s-a");
    rightPanel.visible("s-a", true);
    await microtasks();
    teardown = installReadMarks();
    const reveal = coverFrame(() => {});
    try {
      await microtasks();
      expect(focusSignal.attended()).toBeNull();
      expect(focusSignal.shown()).toBeNull();
      expect(codeCommandRefused("new_terminal_tab")).toBe(true);
      expect(consumeCoveredCommand("toggle_panel")).toBe(false);
      expect(rightPanel.focused()).toBe("s-a");
      reveal();
      await microtasks();
      expect(focusSignal.shown()).toBe("s-a");
    } finally {
      reveal();
      rightPanel.visible("s-a", false);
      focusSignal.left("s-a");
      await microtasks();
    }
  });

  it("does not mark A on the host or locally when a covered update is followed by a visit to B", async () => {
    const { focusSignal } = await import("../lib/tcserver/commands");
    const { coverFrame } = await import("../oneDocket/switch/cover");
    const request = vi.fn(async (_method: string, _params: unknown, _options?: unknown) => undefined);
    vi.spyOn(registry, "link").mockReturnValue({ ...registry.primary(), connected: true, request } as never);
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([session("s-a"), session("s-b")]);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7, readAt: 7 }));
    sessionStore.adopt(meta({ id: "s-b", updatedAt: 10, readAt: 1 }));
    focusSignal.pane("local", "s-a");
    await microtasks();
    vi.useFakeTimers();
    const offLocal = installActiveSessionSync();
    const offHost = installReadMarks();
    const reveal = coverFrame(() => {});
    try {
      sessionStore.adopt(meta({ id: "s-a", updatedAt: 9, readAt: 7 }));
      workspace.setActiveTabId("b");
      focusSignal.pane("local", "s-b");
      expect(focusSignal.attended()).toBe("s-a");
      reveal();
      await vi.advanceTimersByTimeAsync(5500);
      expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 9);
      expect(markSessionSeen).toHaveBeenCalledWith("s-b", 10);
      expect(request.mock.calls.filter(([method]) => method === "session.markRead")).toEqual([
        ["session.markRead", { items: [{ sessionId: "s-b", at: 10 }] }, { retry: false }],
      ]);
    } finally {
      offHost();
      offLocal();
      reveal();
      vi.useRealTimers();
      focusSignal.left("s-b");
      await microtasks();
    }
  });

  it("ignores incoming updates while the frame covers a thread and marks it on return", async () => {
    const { coverFrame, consumeCoveredCommand } = await import("../oneDocket/switch/cover");
    const reveal = vi.fn();
    const close = coverFrame(reveal);
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    teardown = installActiveSessionSync();
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7 }));
    await flush();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 7);
    expect(consumeCoveredCommand("back_tab")).toBe(false);
    expect(consumeCoveredCommand("zoom_in")).toBe(false);
    expect(consumeCoveredCommand("full_screen")).toBe(false);
    expect(consumeCoveredCommand("away_work")).toBe(false);
    expect(reveal).not.toHaveBeenCalled();
    expect(consumeCoveredCommand("close_tab")).toBe(true);
    expect(consumeCoveredCommand("toggle_terminal")).toBe(false);
    for (const command of ["print","export","save_word","share"] as const) expect(consumeCoveredCommand(command)).toBe(false);
    expect(reveal).toHaveBeenCalledTimes(6);
    close();
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 7);
    expect(consumeCoveredCommand("close_tab")).toBe(false);
  });

  it("a thread under a Work view is not marked seen until the view leaves", async () => {
    const { openWorkView } = await import("../lib/workSwitch");
    openWorkView({ workspaceId: "w", view: "tasks" });
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7 }));
    teardown = installActiveSessionSync();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 7);
    openWorkView(null);
    await flush();
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 7);
  });

  it("a thread under a page above the jobs (Today) is not marked seen until the page leaves", async () => {
    const { shell } = await import("./shell");
    shell.openWorkPlace("today");
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7 }));
    teardown = installActiveSessionSync();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 7);
    shell.openWorkPlace(null);
    await flush();
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 7);
  });

  it("a thread under the Outbox is not marked seen until the Outbox leaves", async () => {
    const { shell } = await import("./shell");
    shell.openOutbox();
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7 }));
    teardown = installActiveSessionSync();
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 7);
    shell.closeViews();
    await flush();
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 7);
  });

  it("a switch before the throttle flushes marks the thread leaving at its latest update", async () => {
    vi.useFakeTimers();
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([session("s-a"), session("s-b")]);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7 }));
    sessionStore.adopt(meta({ id: "s-b", updatedAt: 1 }));
    teardown = installActiveSessionSync();
    expect(markSessionSeen).toHaveBeenLastCalledWith("s-a", 7);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 9, status: "idle" }));
    await microtasks();
    workspace.setActiveTabId("b");
    await microtasks();
    expect(markSessionSeen).toHaveBeenCalledWith("s-a", 9);
    expect(markSessionSeen).toHaveBeenLastCalledWith("s-b", 1);
    // The pending timer never marks again, and never the thread that left.
    vi.mocked(markSessionSeen).mockClear();
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 11 }));
    vi.advanceTimersByTime(1000);
    expect(markSessionSeen).not.toHaveBeenCalledWith("s-a", 11);
    vi.useRealTimers();
  });

  it("re-marks the streaming active thread at most once a second, and only when it moved", () => {
    vi.useFakeTimers();
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 7 }));
    teardown = installActiveSessionSync();
    expect(markSessionSeen).toHaveBeenCalledTimes(1);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 8 }));
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 9 }));
    expect(markSessionSeen).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(markSessionSeen).toHaveBeenCalledTimes(2);
    expect(markSessionSeen).toHaveBeenLastCalledWith("s-a", 9);
    sessionStore.adopt(meta({ id: "s-a", updatedAt: 9, title: "renamed" }));
    vi.advanceTimersByTime(1000);
    expect(markSessionSeen).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("leaves a fresh loose draft's selection alone", () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    projectStore.setState(
      initialProjectState({ projectCwd: "/repo", selectedProjectId: "p1" }),
      true,
    );
    teardown = installActiveSessionSync();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
  });

  it("follows the active tab after the writes settle", async () => {
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([session("s-a", { projectId: "p1" }), session("s-b", { projectId: "p2" })]);
    teardown = installActiveSessionSync();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
    workspace.setActiveTabId("b");
    expect(projectStore.getState().selectedProjectId).toBe("p1");
    await microtasks();
    expect(projectStore.getState().selectedProjectId).toBe("p2");
  });

  it("a folder move that lands on another project's thread selects that thread's project", async () => {
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([session("s-a", { projectId: "p1" }), session("s-b", { projectId: "p2" })]);
    teardown = installActiveSessionSync();
    project.enterWorkspace("/other");
    workspace.setActiveTabId("b");
    await microtasks();
    expect(projectStore.getState().projectCwd).toBe("/other");
    expect(projectStore.getState().selectedProjectId).toBe("p2");
    // Remembered for the folder the window is on now.
    expect(saveSelectedProject).toHaveBeenLastCalledWith("/other", "p2", expect.anything());
  });

  it("a folder move with the same thread on screen keeps the folder's remembered project", async () => {
    vi.mocked(loadSelectedProject).mockImplementation((cwd) => (cwd === "/other" ? "p9" : null));
    setTabs([tab("a")], "a");
    sessionStore.mutate([session("s-a", { projectId: "p1" })]);
    teardown = installActiveSessionSync();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
    project.enterWorkspace("/other");
    await microtasks();
    expect(projectStore.getState().selectedProjectId).toBe("p9");
  });

  it("a thread of a linked copy on another path selects its own project after the move", async () => {
    vi.mocked(loadSelectedProject).mockImplementation((cwd) =>
      cwd === "/srv/agents/work/repo" ? "p-box-other" : null,
    );
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([
      session("s-a", { projectId: "p-mac", cwd: "/repo" }),
      session("s-b", { projectId: "p-box", cwd: "/srv/agents/work/repo" }),
    ]);
    teardown = installActiveSessionSync();
    expect(projectStore.getState().selectedProjectId).toBe("p-mac");
    workspace.setActiveTabId("b");
    project.enterWorkspace("/srv/agents/work/repo");
    await microtasks();
    expect(projectStore.getState().selectedProjectId).toBe("p-box");
    workspace.setActiveTabId("a");
    project.enterWorkspace("/repo");
    await microtasks();
    expect(projectStore.getState().selectedProjectId).toBe("p-mac");
  });

  it("activating a box-copy tab of a linked project keeps the folder and the strip", async () => {
    const MAC = "/Users/l/IdeaProjects/temp-code";
    const BOX = "/srv/agents/work/temp-code";
    const actual = await vi.importActual<typeof import("../lib/projectContext")>("../lib/projectContext");
    vi.mocked(loadSelectedProject).mockImplementation(actual.loadSelectedProject);
    vi.mocked(saveSelectedProject).mockImplementation(actual.saveSelectedProject);
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, String(v)),
      removeItem: (k: string) => void data.delete(k),
    });
    try {
      const ws = (id: string, environmentId: string, path: string) =>
        ({ id, environmentId, path, name: "temp-code", git: true, linkId: "wl_1", createdAt: 1 });
      const linked = catalog({
        workspaces: [ws("wM", "local", MAC), ws("wB", "env_box", BOX)] as never,
        projects: [
          projectMeta("pM", { workspaceId: "wM", cwd: MAC, linkId: "pl_1" }),
          projectMeta("pB", { environmentId: "env_box", workspaceId: "wB", cwd: BOX, linkId: "pl_1" }),
          projectMeta("pWt", { environmentId: "env_box", workspaceId: "wB", cwd: `${BOX}/.claude/worktrees/auth` }),
        ],
      });
      vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue(linked);
      // What each folder remembered before the link: the box path a worktree project.
      data.set("docket.tc.selectedProject", JSON.stringify({ [MAC]: "pM", [BOX]: "pWt" }));
      sessionStore.mutate([
        session("sM", { projectId: "pM", cwd: MAC }),
        session("sB", { environmentId: "env_box", projectId: "pB", cwd: BOX }),
      ]);
      setTabs([{ ...newTab("sM"), id: "a" }, { ...newTab("sB"), id: "b" }], "a");
      projectStore.setState(initialProjectState({ projectCwd: MAC, selectedProjectId: "pM" }), true);
      teardown = installActiveSessionSync();
      // App.tsx activateTab in the deck layout.
      const activateTab = (id: string) => {
        workspaceActions.activateTab(id);
        const t = workspaceTabsStore.getState().tabs.find((entry) => entry.id === id)!;
        const cwd = workspaceTabCwd(t, rebaseToWorkspace(sessionStore.getSnapshot(), linked));
        if (cwd && looksLikeProject(cwd)) project.followWorkspace(normalizeProjectPath(cwd));
      };
      const deck = () => {
        const selected = linked.projects.find((p) => p.id === projectStore.getState().selectedProjectId)!;
        const scope = new Set([selected.id, ...copiesOf(linked.projects, selected.linkId).map((p) => p.id)]);
        return filterTabsForProjectId(workspaceTabsStore.getState().tabs, sessionStore.getSnapshot(), scope).map((t) => t.id);
      };
      const recents = projectStore.getState().recents;

      activateTab("b");
      await microtasks();
      expect(projectStore.getState().projectCwd).toBe(MAC);
      expect(projectStore.getState().recents).toBe(recents);
      expect(projectStore.getState().selectedProjectId).toBe("pB");
      expect(deck()).toEqual(["a", "b"]);
      // The box path's own entry was never read into the window or rewritten.
      expect(JSON.parse(data.get("docket.tc.selectedProject")!)).toEqual({ [MAC]: "pB", [BOX]: "pWt" });

      activateTab("a");
      await microtasks();
      expect(projectStore.getState().projectCwd).toBe(MAC);
      expect(projectStore.getState().selectedProjectId).toBe("pM");
      expect(deck()).toEqual(["a", "b"]);
    } finally {
      vi.mocked(saveSelectedProject).mockImplementation(() => {});
    }
  });

  it("the activation a Delete makes keeps the window's folder and project, even after the removal landed first", async () => {
    // Another project's tab sits right before the deleted thread's.
    const before = {
      tabs: [tab("b"), tab("a1"), tab("a2")],
      sessions: [
        session("s-b", { projectId: "p2", cwd: "/other" }),
        session("s-a1", { projectId: "p1", cwd: "/repo" }),
        session("s-a2", { projectId: "p1", cwd: "/repo" }),
      ],
      activeTabId: "a1",
    };
    setTabs(before.tabs, "a1");
    sessionStore.mutate(before.sessions);
    projectStore.setState(initialProjectState({ projectCwd: "/repo", selectedProjectId: "p1" }), true);
    teardown = installActiveSessionSync();
    // The host's session-removed push lands before the delete's answer.
    sessionStore.mutate((prev) => prev.filter((s) => s.id !== "s-a1"));
    const plan = planThreadDelete({
      ...before,
      sessionId: "s-a1",
      projectKey: "p1",
      neighbourId: "s-a2",
      createReplacement: () => session("fresh", { projectId: "p1" }),
    });
    workspace.setTabs(plan.tabs);
    workspaceActions.activateTab(plan.activeTabId);
    const t = workspaceTabsStore.getState().tabs.find((entry) => entry.id === plan.activeTabId)!;
    const cwd = workspaceTabCwd(t, sessionStore.getSnapshot());
    if (cwd && looksLikeProject(cwd)) project.followWorkspace(normalizeProjectPath(cwd));
    await microtasks();
    expect(plan.activeTabId).toBe("a2");
    expect(projectStore.getState().projectCwd).toBe("/repo");
    expect(projectStore.getState().selectedProjectId).toBe("p1");
  });

  it("drops a selection whose project was archived", async () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a", { projectId: "p1" })]);
    const snapshot = vi.spyOn(workspaceStore, "getSnapshot");
    snapshot.mockReturnValue(catalog({ projects: [projectMeta("p1")] }));
    teardown = installActiveSessionSync();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
    snapshot.mockReturnValue(catalog({ projects: [projectMeta("p1", { archived: true })] }));
    projectStore.setState((s) => ({ ...s, recents: [] }));
    await microtasks();
    expect(projectStore.getState().selectedProjectId).toBeNull();
  });

  it("stops following after teardown", async () => {
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([session("s-a", { projectId: "p1" }), session("s-b", { projectId: "p2" })]);
    teardown = installActiveSessionSync();
    teardown();
    teardown = null;
    workspace.setActiveTabId("b");
    await microtasks();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
  });
});

describe("installBootTasks", () => {
  it("prunes the seen map to the threads every settled host has (listed, or mirrored), and not while a host has neither or the list is empty", async () => {
    const listed = vi.spyOn(sessionStore, "settledEnvironments").mockResolvedValue(new Set(["local"]));
    const environments = vi.spyOn(registry, "environments").mockReturnValue([{ id: "local" }, { id: "env_box" }] as never);
    sessionStore.adopt(meta({ id: "s-a" }));
    sessionStore.adopt(meta({ id: "s-b", environmentId: "env_box" }));
    teardown = installBootTasks();
    await flush();
    // the box has neither listed nor a mirror: its threads are not known, so nothing is pruned
    expect(pruneLastSeen).not.toHaveBeenCalled();
    teardown();
    // the box is settled (its list landed, or the mirror painted it): every host's ids are known
    listed.mockResolvedValue(new Set(["local", "env_box"]));
    teardown = installBootTasks();
    await flush();
    expect(pruneLastSeen).toHaveBeenCalledWith(new Set(["s-a", "s-b"]));
    teardown();
    vi.spyOn(sessionStore, "metas").mockReturnValue([]);
    vi.mocked(pruneLastSeen).mockClear();
    teardown = installBootTasks();
    await flush();
    expect(pruneLastSeen).not.toHaveBeenCalled();
    environments.mockRestore();
  });

  it("starts a first launch empty, wherever it was launched from, and re-resolves live models", async () => {
    vi.mocked(lastProjectPath).mockReturnValue(null);
    vi.mocked(invoke).mockResolvedValue("/home/me/code");
    vi.mocked(createWorkspace).mockClear();
    const before = projectStore.getState().projectCwd;
    sessionStore.mutate([
      session("s-a", { cwd: "~", model: "old" }),
      session("s-b", { model: "kept" }),
      session("s-c", { model: "unknown" }),
    ]);
    teardown = installBootTasks();
    await flush();
    expect(invoke).not.toHaveBeenCalledWith("default_cwd");
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(projectStore.getState().projectCwd).toBe(before);
    expect(refreshHarnessCatalogs).toHaveBeenCalledWith(["claude"]);
    const [a, b, c] = sessionStore.getSnapshot();
    expect(a.cwd).toBe("~");
    expect(a.model).toBe("new");
    expect(b.cwd).toBe("/repo");
    expect(b.model).toBe("kept");
    // A model the catalog does not list is never swapped for the default.
    expect(c.model).toBe("unknown");
  });

  it("moves a thread hydrated before the live catalog onto the live id, and leaves an absent model alone", async () => {
    vi.mocked(invoke).mockResolvedValue("/home/me/code");
    // Hydrated before the catalog landed: the built-in picker id.
    resetHarnessModelOverlays();
    const stale = pickerModelId("claude", "claude-fable-5-1");
    expect(stale).toBe("claude:fable-5.1");
    sessionStore.mutate([
      session("s-a", { model: stale }),
      session("s-b", { model: "claude:claude-opus-4-1" }),
    ]);
    // The catalog lands (refreshHarnessCatalogs is mocked, so overlay it here).
    setHarnessModels("claude", agentModelsFor(CATALOG.claude), CATALOG.claude.defaultModel);
    try {
      teardown = installBootTasks();
      await flush();
      const [a, b] = sessionStore.getSnapshot();
      expect(a.model).toBe("claude:claude-fable-5-1");
      expect(nativeModelId(a.model)).toBe("claude-fable-5-1");
      // Not in the live catalog: never swapped for the default.
      expect(b.model).toBe("claude:claude-opus-4-1");
    } finally {
      resetHarnessModelOverlays();
    }
  });

  it("leaves a remembered folder alone and ignores late answers after teardown", async () => {
    vi.mocked(invoke).mockResolvedValue("/home/me/code");
    sessionStore.mutate([session("s-a", { cwd: "~", model: "old" })]);
    teardown = installBootTasks();
    teardown();
    teardown = null;
    await flush();
    expect(invoke).not.toHaveBeenCalledWith("default_cwd");
    expect(projectStore.getState().projectCwd).toBe("/repo");
    expect(sessionStore.getSnapshot()[0].model).toBe("old");
  });
});

describe("installSubscriptions", () => {
  it("wires every reaction and its teardown detaches them all", async () => {
    setTabs([tab("a"), tab("b")], "a");
    sessionStore.mutate([session("s-a", { projectId: "p1" }), session("s-b", { projectId: "p2" })]);
    teardown = installSubscriptions();
    expect(projectStore.getState().selectedProjectId).toBe("p1");
    workspace.setActiveTabId("b");
    await flush();
    expect(projectStore.getState().selectedProjectId).toBe("p2");
    expect(workspaceTabsStore.getState().visits.current).toBe("b");
    teardown();
    teardown = null;
    workspace.setActiveTabId("a");
    sessionStore.mutate((prev) => [...prev, session("s-stray")]);
    await flush();
    expect(projectStore.getState().selectedProjectId).toBe("p2");
    expect(workspaceTabsStore.getState().visits.current).toBe("b");
    expect(sessionStore.getSnapshot()).toHaveLength(3);
  });
});

describe("installAutosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves the layout a beat after the stores change, once per burst", () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    teardown = installAutosave();
    vi.advanceTimersByTime(300);
    expect(saveWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    workspace.setTabs((tabs) => [...tabs, tab("b")]);
    workspace.setActiveTabId("b");
    terminals.openTerminal("/repo", newTerminalFile("/repo", "zsh"));
    vi.advanceTimersByTime(300);
    expect(saveWorkspaceSnapshot).toHaveBeenCalledTimes(2);
    const snapshot = vi.mocked(saveWorkspaceSnapshot).mock.calls[1][0] as {
      activeTabId: string;
      projectTerminals?: unknown[];
    };
    expect(snapshot.activeTabId).toBe("b");
    expect(snapshot.projectTerminals).toHaveLength(1);
  });

  it("ignores a streamed turn and stops after teardown", () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a")]);
    teardown = installAutosave();
    vi.advanceTimersByTime(300);
    sessionStore.mutate((prev) => prev.map((s) => ({ ...s, blocks: [...s.blocks] })));
    vi.advanceTimersByTime(300);
    expect(saveWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    teardown();
    teardown = null;
    workspace.setTabs((tabs) => [...tabs, tab("b")]);
    vi.advanceTimersByTime(300);
    expect(saveWorkspaceSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe("installHistoryRefresh", () => {
  it("loads the sidebar folder's history when the folder changes", async () => {
    setTabs([tab("a")]);
    sessionStore.mutate([session("s-a", { cwd: "/repo" })]);
    teardown = installHistoryRefresh();
    expect(listSessionsByProject).toHaveBeenCalledWith("/repo");
    workspace.setTabs((tabs) => tabs);
    await microtasks();
    expect(listSessionsByProject).toHaveBeenCalledTimes(1);
    sessionStore.mutate([session("s-a", { cwd: "/other" })]);
    await microtasks();
    expect(listSessionsByProject).toHaveBeenLastCalledWith("/other");
    // The file index walks the whole tree; a folder change alone never asks for it.
    expect(invoke).not.toHaveBeenCalledWith("list_project_files", expect.anything());
  });
});

describe("installLayoutSync", () => {
  it("drops the dock's focus once its dock is not on screen", async () => {
    terminals.openTerminal("/repo", newTerminalFile("/repo", "zsh"));
    focus.enterProjectTerminal();
    teardown = installLayoutSync();
    expect(focusStore.getState().projectTerminalFocused).toBe(true);
    terminals.updateDock("/repo", (dock) => withDockOpen(dock, false));
    await microtasks();
    expect(focusStore.getState().projectTerminalFocused).toBe(false);
  });

  it("a dock that is closed never holds focus", () => {
    terminals.openTerminal("/repo", newTerminalFile("/repo", "zsh"));
    terminals.updateDock("/repo", (dock) => withDockOpen(dock, false));
    focus.enterProjectTerminal();
    teardown = installLayoutSync();
    expect(focusStore.getState().projectTerminalFocused).toBe(false);
  });
});

describe("installProjectDraftWriter", () => {
  it("copies a remembered draft's model, type and host changes into its record", async () => {
    projectDrafts.reload();
    const draft = session("d1", { projectId: "p1", workspaceId: "w1", cwd: "/repo" });
    sessionStore.mutate([draft]);
    projectDrafts.put("p1", { ...draftPicksOf(draft), segments: [{ text: "keep me" }], attachments: [] });
    teardown = installProjectDraftWriter();

    sessionStore.mutate((prev) =>
      prev.map((s) =>
        s.id === "d1"
          ? { ...s, harness: "codex", model: "gpt-6.1-sol", threadType: "planning", environmentId: "env_box", projectId: "p-box" }
          : s,
      ),
    );
    await microtasks();
    expect(projectDrafts.get("p1")).toMatchObject({
      harness: "codex",
      model: "gpt-6.1-sol",
      threadType: "planning",
      environmentId: "env_box",
      projectId: "p-box",
      segments: [{ text: "keep me" }],
    });
  });

  it("a store flush that leaves the draft's session the same object reads and writes nothing", async () => {
    projectDrafts.reload();
    const draft = session("d1", { projectId: "p1", workspaceId: "w1", cwd: "/repo" });
    sessionStore.mutate([draft, session("other")]);
    projectDrafts.put("p1", { ...draftPicksOf(draft), segments: [{ text: "keep me" }], attachments: [] });
    teardown = installProjectDraftWriter();
    await microtasks();
    const put = vi.spyOn(projectDrafts, "put");
    const stringify = vi.spyOn(JSON, "stringify");
    // Another thread moves; the draft's session stays the object it was.
    sessionStore.mutate((prev) => prev.map((s) => (s.id === "other" ? { ...s, title: "moved" } : s)));
    await microtasks();
    const reads = stringify.mock.calls.length;
    stringify.mockRestore();
    expect(put).not.toHaveBeenCalled();
    expect(reads).toBe(0);
    put.mockRestore();
  });

  it("leaves a session with no record alone", async () => {
    projectDrafts.reload();
    sessionStore.mutate([session("loose-1")]);
    teardown = installProjectDraftWriter();
    await microtasks();
    expect(projectDrafts.keyOfDraft("loose-1")).toBeNull();
  });
});

function draftPicksOf(s: Session) {
  return {
    id: s.id,
    environmentId: s.environmentId,
    projectId: s.projectId ?? null,
    workspaceId: s.workspaceId ?? null,
    cwd: s.cwd,
    harness: s.harness,
    model: s.model,
    modelSettings: s.modelSettings,
    runtimeMode: s.runtimeMode,
    threadType: s.threadType ?? "chat",
    threadRules: null,
  };
}

describe("installDraftTabSweep", () => {
  it("allows reuse of an empty host pane while keeping standalone drafts", () => {
    sessionStore.mutate([session("blank-host"), session("standalone")]);
    sessionStore.adopt(meta({ id: "blank-host" }));
    expect(keepDraftPane("blank-host")).toBe(false);
    expect(keepDraftPane("standalone")).toBe(true);
  });

  it("still drops a completely untouched starter tab with the frame enabled", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "docket.oneDocket.enabled.v1" ? "true" : null, setItem: vi.fn() });
    try {
      projectDrafts.reload();
      const draft = session("draft", { projectId: "p1" });
      sessionStore.mutate([draft]);
      projectDrafts.put("p1", { ...draftPicksOf(draft), threadType: "chat", segments: [], attachments: [] });
      setTabs([tab("a", { layout: leaf("draft"), focusedId: "draft" }), tab("b")], "a");
      teardown = installDraftTabSweep();
      workspace.setActiveTabId("b");
      await microtasks();
      expect(workspaceTabsStore.getState().tabs.map(t => t.id)).toEqual(["b"]);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(["a", "b"])("defers starter cleanup while parked until the next real tab is %s", async (next) => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "docket.oneDocket.enabled.v1" ? "true" : null, setItem: vi.fn() });
    projectDrafts.reload();
    const draft = session("s-a", { projectId: "p1" });
    sessionStore.mutate([draft]);
    projectDrafts.put("p1", { ...draftPicksOf(draft), threadType: "chat", segments: [], attachments: [] });
    setTabs([tab("a"), tab("b")], "a");
    teardown = installDraftTabSweep();
    workspace.setActiveTabId("");
    await microtasks();
    expect(workspaceTabsStore.getState().tabs.map(t => t.id)).toEqual(["a", "b"]);
    workspace.setActiveTabId(next);
    await microtasks();
    expect(workspaceTabsStore.getState().tabs.map(t => t.id)).toEqual(next === "a" ? ["a", "b"] : ["b"]);
  });

  it("keeps the draft pane for Shelf Back and leaves the native record intact after switch-off", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "docket.oneDocket.enabled.v1" ? "true" : null, setItem: vi.fn() });
    projectDrafts.reload();
    const draft = session("draft", { projectId: "p1" });
    sessionStore.mutate([draft]);
    projectDrafts.put("p1", { ...draftPicksOf(draft), segments: [{ text: "unsent" }], attachments: [] });
    setTabs([tab("a", { layout: leaf("draft"), focusedId: "draft" }), tab("b")], "a");
    teardown = installDraftTabSweep();
    workspace.setActiveTabId("b");
    await microtasks();
    expect(workspaceTabsStore.getState().tabs.map(t => t.id)).toEqual(["a", "b"]);
    vi.unstubAllGlobals();
    workspace.setActiveTabId("a");
    await microtasks();
    workspace.setActiveTabId("b");
    await microtasks();
    expect(workspaceTabsStore.getState().tabs.map(t => t.id)).toEqual(["b"]);
    expect(projectDrafts.get("p1")?.segments).toEqual([{ text: "unsent" }]);
  });

  it("switching projects twice and back leaves no extra tab and no extra session", async () => {
    projectDrafts.reload();
    const thread = session("s-b", { projectId: "p2" });
    const draft = session("d1", { projectId: "p1" });
    sessionStore.mutate([draft, thread]);
    sessionStore.adopt(meta({ id: "s-b", projectId: "p2" }));
    projectDrafts.put("p1", { ...draftPicksOf(draft), segments: [{ text: "half typed" }], attachments: [] });
    setTabs([tab("a", { layout: leaf("d1"), focusedId: "d1" }), tab("b", { layout: leaf("s-b"), focusedId: "s-b" })], "a");
    teardown = (() => {
      const offs = [installDraftTabSweep(), installSweep()];
      return () => offs.forEach((off) => off());
    })();

    workspace.setActiveTabId("b");
    await microtasks();
    await flush();
    expect(workspaceTabsStore.getState().tabs.map((t) => t.id)).toEqual(["b"]);
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-b"]);
    expect(projectDrafts.get("p1")!.segments).toEqual([{ text: "half typed" }]);

    // Back to p1: its draft comes back in one tab, the same id; away again, gone again.
    sessionStore.mutate((prev) => [...prev, draft]);
    workspaceTabsStore.setState((s) => ({ ...s, tabs: [...s.tabs, tab("a2", { layout: leaf("d1"), focusedId: "d1" })] }));
    workspace.setActiveTabId("a2");
    await microtasks();
    workspace.setActiveTabId("b");
    await microtasks();
    await flush();
    expect(workspaceTabsStore.getState().tabs.map((t) => t.id)).toEqual(["b"]);
    expect(sessionStore.getSnapshot().map((s) => s.id)).toEqual(["s-b"]);
  });

  it("leaves a sent draft's tab alone", async () => {
    projectDrafts.reload();
    const draft = session("d1", { projectId: "p1", blocks: [{ id: "u", role: "user", text: "hi" }] as Session["blocks"] });
    sessionStore.mutate([draft]);
    projectDrafts.put("p1", { ...draftPicksOf(draft), segments: [], attachments: [] });
    setTabs([tab("a", { layout: leaf("d1"), focusedId: "d1" }), tab("b")], "a");
    teardown = installDraftTabSweep();
    workspace.setActiveTabId("b");
    await microtasks();
    expect(workspaceTabsStore.getState().tabs.map((t) => t.id)).toEqual(["a", "b"]);
  });
});
