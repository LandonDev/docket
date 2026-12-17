import { draftKeyOf, draftPicks, filedDraft, movedDraftKey, projectDrafts, type DraftPlace } from "../lib/projectDrafts";
import { useMemo } from "react";
import { useStore } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { focusedFileTab, type WorkspaceTab } from "../lib/layout";
import { loadSelectedProject, sameFolder, saveSelectedProject, workspacePathOfSession } from "../lib/projectContext";
import {
  lastProjectPath,
  loadArchivedProjects,
  looksLikeProject,
  normalizeProjectPath,
  rememberProject,
  sameProjectPath,
  type RecentProject,
} from "../lib/recents";
import { linkedWorkspaceIds } from "../lib/linkedRail";
import { sessionWorkCwd, type Session } from "../lib/session";
import { sessionStore, useSessionShells, type SessionShell } from "../lib/tcserver/store";
import {
  useWorkspaceCatalog,
  workspaceByPath,
  workspaceIdOf,
  WORK_CHATS,
  workspaceStore,
  type WorkspaceCatalog,
} from "../lib/tcserver/workspaces";
import { choose, stillChosen } from "../lib/workSwitch";
import type { WorkspaceOwner } from "../lib/inFlight";
import type { ProjectMeta } from "../lib/tcserver/types";
import { enabled as oneDocketEnabled } from "../oneDocket/switch";
import { currentCopy, draftDestination, editorVisit, foreignWorkPane, linkedDestination, localEditor, ownsPane, paneOwner } from "../oneDocket/switch/paneOwnership";
import { planWorkspaceTabClose } from "../lib/workspaceTabGroups";
import { activeSessionOf, useWorkspaceTabs, workspace, workspaceTabsStore } from "./workspace";

/**
 * Where the window is: the workspace folder, the project picked inside it,
 * and the recents that fill the rail. Changes on a project switch, so
 * rarely; the rail and sidebar read it through selectors.
 *
 * The cwds the chrome shows are derived, not stored: `dockCwdOf`,
 * `sidebarCwdOf` and `gitCwdOf` below take the live inputs and return the
 * same answer in a render and in a callback.
 */
export type ProjectState = {
  /** The workspace folder the window is on. */
  projectCwd: string;
  /** Empty visits have no session to identify the chosen computer during catalog changes. */
  selectedWorkspace?: WorkspaceOwner | undefined;
  recents: RecentProject[];
  /** The project picked in this workspace, remembered per folder. */
  selectedProjectId: string | null;
};

export function initialProjectState(
  overrides: Partial<ProjectState> = {},
): ProjectState {
  const projectCwd = overrides.projectCwd ?? lastProjectPath() ?? "~";
  return {
    projectCwd,
    recents: [],
    selectedProjectId: loadSelectedProject(projectCwd, workspaceStore.getSnapshot()),
    ...overrides,
  };
}

/**
 * The window moves to `cwd`. A move to another folder takes that folder's
 * remembered selection; staying put keeps the current one. `state` itself
 * when nothing moves.
 */
export function moveToWorkspace(
  state: ProjectState,
  cwd: string,
  selectedProjectId: string | null,
  recents: RecentProject[] = state.recents,
): ProjectState {
  const moved = cwd !== state.projectCwd;
  const selection = moved ? selectedProjectId : state.selectedProjectId;
  if (!moved && recents === state.recents && selection === state.selectedProjectId) {
    return state;
  }
  return { ...state, projectCwd: cwd, selectedProjectId: selection, recents };
}

export function selectProject(state: ProjectState, projectId: string | null): ProjectState {
  return state.selectedProjectId === projectId ? state : { ...state, selectedProjectId: projectId };
}

export function setRecents(state: ProjectState, recents: RecentProject[]): ProjectState {
  return state.recents === recents ? state : { ...state, recents };
}

// ── derived ─────────────────────────────────────────────────────────────

export function selectedProjectOf(
  state: Pick<ProjectState, "selectedProjectId">,
  projects: ProjectMeta[],
): ProjectMeta | undefined {
  return state.selectedProjectId
    ? projects.find((p) => p.id === state.selectedProjectId && !p.archived)
    : undefined;
}

/** Where a project terminal opens and which dock it lands in: the
 *  selected project's checkout (its worktree), else the workspace root. */
export function dockCwdOf(
  state: Pick<ProjectState, "projectCwd" | "selectedProjectId">,
  projects: ProjectMeta[],
): string {
  return selectedProjectOf(state, projects)?.cwd ?? state.projectCwd;
}

/** The folder the sidebar lists: the focused chat's, else the focused
 *  file's, else the selected project's, else the workspace root. */
export function sidebarCwdOf(
  state: Pick<ProjectState, "projectCwd" | "selectedProjectId">,
  projects: ProjectMeta[],
  active: { cwd: string } | undefined,
  activeTab: WorkspaceTab | undefined,
): string {
  return (
    active?.cwd ??
    (activeTab ? focusedFileTab(activeTab)?.cwd : undefined) ??
    dockCwdOf(state, projects)
  );
}

/** The checkout git commands run in: the focused chat's work tree, else the sidebar's folder. */
export function gitCwdOf(
  active: Parameters<typeof sessionWorkCwd>[0] | undefined,
  sidebarCwd: string,
): string {
  return active ? sessionWorkCwd(active) : sidebarCwd;
}

/** Rail rows: every server workspace, opened-at from the local recents. */
export function railRecentsOf(
  recents: RecentProject[],
  catalog: Pick<WorkspaceCatalog, "loaded" | "workspaces">,
): RecentProject[] {
  if (!catalog.loaded) return recents;
  const hidden = new Set(loadArchivedProjects().map((item) => item.path));
  return catalog.workspaces
    .map((w) => ({
      path: normalizeProjectPath(w.path),
      openedAt:
        recents.find((r) => sameProjectPath(r.path, w.path))?.openedAt ?? w.createdAt,
    }))
    .filter((item) => looksLikeProject(item.path) && !hidden.has(item.path));
}

// ── the store ───────────────────────────────────────────────────────────

export const projectStore = createStore<ProjectState>()(
  subscribeWithSelector(() => initialProjectState()),
);

export function useProject<T>(selector: (state: ProjectState) => T): T {
  return useStore(projectStore, selector);
}

export function useSelectedWorkspaceId(): string | null {
  const projectCwd = useProject((s) => s.projectCwd);
  const selected = useProject(s => s.selectedWorkspace);
  const catalog = useWorkspaceCatalog();
  return visitWorkspace(projectCwd, selected, catalog)?.id ?? null;
}

/** The selected workspace with its copies on other hosts, the link's leader
 *  first (lib/linkedRail.ts); null before the catalog names it. The same
 *  array until the selection or the catalog changes. */
export function useSelectedWorkspaceIds(): string[] | null {
  const id = useSelectedWorkspaceId();
  const { workspaces } = useWorkspaceCatalog();
  return useMemo(() => linkedWorkspaceIds(workspaces, id), [id, workspaces]);
}

export function useRailRecents(): RecentProject[] {
  const recents = useProject((s) => s.recents);
  const catalog = useWorkspaceCatalog();
  return useMemo(
    () => railRecentsOf(recents, catalog),
    [recents, catalog.loaded, catalog.workspaces],
  );
}

/** The dock cwd as of now, for callbacks. */
export function currentDockCwd(): string {
  return dockCwdOf(projectStore.getState(), workspaceStore.getSnapshot().projects);
}

const update = (reducer: (state: ProjectState) => ProjectState) =>
  projectStore.setState(reducer);

/** The selection a move to `cwd` takes: the current one while the window
 *  stays in the folder (a linked copy's path is the same folder), else that
 *  folder's memory. */
const selectionFor = (state: ProjectState, cwd: string) => {
  const catalog = workspaceStore.getSnapshot();
  return cwd === state.projectCwd || sameFolder(cwd, state.projectCwd, catalog)
    ? state.selectedProjectId
    : loadSelectedProject(cwd, catalog);
};

/** Search, Review and window reveals can enter a job before its file or
 * thread resolves. Park the old pane whether or not the visit updates recents. */
export function parkForeignWorkPane(cwd: string) {
  const catalog = workspaceStore.getSnapshot();
  const job = workspaceByPath(catalog.workspaces, cwd);
  if (job?.kind !== "work") return;
  const { activeTab, active } = currentActivePane();
  if (activeTab && (active ? foreignWorkPane(cwd, active, catalog) : !localEditor(activeTab, job, catalog))) {
    workspace.setActiveTabId("");
  }
}

/** Undefined allows the native Chats fallback. Null means the selected
 * computer is unavailable, even if another computer now owns the path. */
export function visitWorkspace(cwd: string, owner: WorkspaceOwner | undefined, catalog: WorkspaceCatalog) {
  const row = workspaceByPath(catalog.workspaces, cwd);
  if (!owner || !oneDocketEnabled()) return row;
  return row && row.environmentId === owner.environmentId && (!owner.id || row.id === owner.id) && currentCopy(row, catalog) ? row : null;
}

export type DraftScope = { projectId?: string | null } | { cwd: string } | DraftPlace;

/** Resolve against the visit at the time of the action. Only the two global
 * chat lists have no workspace (undefined). A missing target refuses the
 * action (null), including an old project that has no local linked copy. */
export function draftTarget(scope: DraftScope, catalog: WorkspaceCatalog, state = projectStore.getState()) {
  if (!oneDocketEnabled()) return "environmentId" in scope ? scope : undefined;
  const { projectCwd, selectedWorkspace, selectedProjectId } = state;
  const row = visitWorkspace(projectCwd, selectedWorkspace, catalog);
  if (!row) {
    if (row === null || looksLikeProject(projectCwd) || "environmentId" in scope ||
        ("projectId" in scope && scope.projectId)) return null;
    return undefined;
  }
  const w = currentCopy(row, catalog);
  if (!w) return null;
  if ("environmentId" in scope) {
    if (scope.workspaceId !== w.id || scope.environmentId !== w.environmentId) return null;
    return draftDestination(w, catalog, scope.projectId);
  }
  if ("cwd" in scope && !sameProjectPath(scope.cwd, w.path)) {
    const projects = catalog.projects.filter(p => p.workspaceId === w.id && p.environmentId === w.environmentId &&
      !p.archived && sameProjectPath(p.cwd, scope.cwd));
    return projects.length === 1 ? draftDestination(w, catalog, projects[0]!.id) : null;
  }
  const id = "projectId" in scope && scope.projectId !== undefined ? scope.projectId : selectedProjectId;
  return linkedDestination(w, catalog, id);
}

function changeWorkspace(cwd: string, remember: boolean, pane?: WorkspaceOwner) {
  const framed = oneDocketEnabled();
  if (framed && pane) workspaceStore.restorePathOwner(cwd, pane);
  else if (framed) parkForeignWorkPane(cwd);
  const row = framed ? pane ?? workspaceByPath(workspaceStore.getSnapshot().workspaces, cwd) : undefined;
  update(s => {
    const next = moveToWorkspace(s, cwd, selectionFor(s, cwd), remember ? rememberProject(cwd) : s.recents);
    if (row?.id === s.selectedWorkspace?.id && row?.environmentId === s.selectedWorkspace?.environmentId) return next;
    // Only an actual move to another copy may release the stale project
    // on an otherwise identical path.
    const replaced = row && s.selectedWorkspace && sameProjectPath(cwd, s.projectCwd);
    return { ...next, ...(replaced && { selectedProjectId: null }),
      selectedWorkspace: row && { ...(row.id && { id: row.id }), environmentId: row.environmentId } };
  });
}

/** The bound actions: each applies a reducer above to the live store. */
export const project = {
  /** Open `cwd` as the window's workspace and bump it to the top of the recents. */
  enterWorkspace: (cwd: string) => changeWorkspace(cwd, true),
  /** Move to `cwd` without touching the recents. */
  setProjectCwd: (cwd: string) => changeWorkspace(cwd, false),
  /** Follow the exact tab with the frame on. The old rail treats linked
   * copies as a single folder (lib/linkedRail.ts). */
  followWorkspace: (cwd: string, pane?: WorkspaceOwner) => {
    const { projectCwd, selectedWorkspace } = projectStore.getState();
    const framed = oneDocketEnabled();
    const same = framed ? sameProjectPath(cwd, projectCwd) : sameFolder(cwd, projectCwd, workspaceStore.getSnapshot());
    const changedOwner = framed && pane && (pane.environmentId !== selectedWorkspace?.environmentId || pane.id !== selectedWorkspace?.id);
    if (!same || changedOwner) changeWorkspace(cwd, true, pane);
  },
  /** A pick of the workspace the window's thread already lives in: nothing
   *  opens, but a header left on another folder follows the thread. True
   *  when the thread was there, so the caller stops. */
  /** The window goes where a thread it shows lives: a thread outside every
   *  workspace to the home, whatever folder it runs in (on the Mac or the
   *  box), so the next New chat drafts there and never in the window's last
   *  folder; any other thread to its workspace. Nothing moves until the
   *  catalog has loaded. */
  followSession: (session: Pick<Session, "cwd" | "projectId" | "workspaceId" | "scope"> & { environmentId?: string }) => {
    const place = project.placeOfSession(session);
    if (place === null) return;
    if (place === "~" || place === WORK_CHATS) {
      if (projectStore.getState().projectCwd !== place) project.setProjectCwd(place);
      return;
    }
    if (looksLikeProject(place)) {
      const owner = oneDocketEnabled() && session.environmentId
        ? paneOwner(place, { ...session, environmentId: session.environmentId }, undefined, workspaceStore.getSnapshot())
        : undefined;
      project.followWorkspace(place, owner);
    }
  },
  /** The rail's place a thread belongs to, as `followSession` would follow it: a workspace's path, the Chats (`~`)
   *  or the Work Chats; null while the catalog has not loaded. Writes nothing. */
  placeOfSession: (session: Pick<Session, "cwd" | "projectId" | "workspaceId" | "scope">): string | null => {
    const catalog = workspaceStore.getSnapshot();
    if (!catalog.loaded) return null;
    const home = workspaceIdOf(session, catalog.projects, catalog.workspaces);
    if (home === null || home === WORK_CHATS) return home ?? "~";
    return normalizeProjectPath(workspacePathOfSession(session, catalog));
  },
  alreadyIn: (threadCwd: string | undefined, cwd: string): boolean => {
    if (!threadCwd || !sameProjectPath(threadCwd, cwd)) return false;
    project.followWorkspace(cwd);
    return true;
  },
  followEditor: (tab: WorkspaceTab) => {
    if (!oneDocketEnabled()) return false;
    const visit = editorVisit(tab, workspaceStore.getSnapshot());
    if (visit === undefined) return false;
    if (visit?.id && visit.environmentId) {
      project.followWorkspace(visit.path, { id: visit.id, environmentId: visit.environmentId });
    } else if (visit?.path === "~" || visit?.path === WORK_CHATS) project.setProjectCwd(visit.path);
    return true;
  },
  /** Pick a project in this workspace; the choice is remembered per folder. */
  selectProject: (projectId: string | null) => {
    const before = projectStore.getState();
    update((s) => selectProject(s, projectId));
    if (projectStore.getState() !== before) {
      saveSelectedProject(before.projectCwd, projectId, workspaceStore.getSnapshot());
    }
  },
  setRecents: (recents: RecentProject[]) => update((s) => setRecents(s, recents)),
};

/** The tab on screen and the session it shows, as React state. */
export function useActivePane(): {
  activeTab: WorkspaceTab | undefined;
  active: SessionShell | undefined;
} {
  const tabs = useWorkspaceTabs((s) => s.tabs);
  const activeTabId = useWorkspaceTabs((s) => s.activeTabId);
  const sessions = useSessionShells();
  return useMemo(
    () => activeSessionOf(tabs, activeTabId, sessions),
    [tabs, activeTabId, sessions],
  );
}

/** Only a folder picked by the user may register a new workspace.
 * A refresh or a late reply must never move a different visit's draft. */
export async function registerDraftFolder(id: string, path: string, computer: string | undefined, mine: number) {
  const source = sessionStore.get(id);
  const catalog = workspaceStore.getSnapshot();
  if (!source || !catalog.loaded || !looksLikeProject(path) || workspaceByPath(catalog.workspaces, path) ||
      (source.workspaceId && sameProjectPath(source.cwd, path)) || !sessionStore.isDraft(id)) return false;
  const host = computer ?? source.environmentId;
  if (!host) return false;
  const current = () => oneDocketEnabled() && stillChosen(mine, null, "") && currentActivePane().active?.id === id;
  if (!current()) return;
  const { createWorkspace } = await import("../lib/tcserver/projects");
  if (!current()) return;
  const row = await createWorkspace(host, path).catch(() => null);
  if (!current()) return;
  const draft = sessionStore.get(id);
  if (!draft || draft.environmentId !== source.environmentId || draft.workspaceId !== source.workspaceId ||
      draft.projectId !== source.projectId || draft.cwd !== source.cwd || !row || row.environmentId !== host ||
      !sameProjectPath(row.path, path) || !currentCopy(row, workspaceStore.getSnapshot())) return false;
  return fileWorkDraft(id, { environmentId: host, workspaceId: row.id, cwd: row.path, projectId: null });
}

/** File a live draft without changing its ID, tab or composer. */
export function fileWorkDraft(sessionId: string, to: DraftPlace): boolean {
  const current = sessionStore.get(sessionId);
  if (!current || !sessionStore.isDraft(sessionId) || sessionStore.metaOf(sessionId)) return false;
  const catalog = workspaceStore.getSnapshot();
  const framed = oneDocketEnabled();
  const destination = catalog.workspaces.find(w => w.id === to.workspaceId && w.environmentId === to.environmentId);
  if (framed) {
    if (to.workspaceId) {
      if (!destination || !currentCopy(destination, catalog)) return false;
      const place = draftDestination(destination, catalog, to.projectId);
      if (!place || (!sameProjectPath(destination.path, to.cwd) && !sameProjectPath(place.cwd, to.cwd))) return false;
    } else if (to.projectId) return false;
    choose();
  }
  const moved = filedDraft(current, to);
  const from = projectDrafts.keyOfDraft(sessionId);
  if (from) {
    const toScope = draftKeyOf(to, workspaceStore.getSnapshot());
    const key = movedDraftKey({ fromKey: from, toScope, id: sessionId, record: k => projectDrafts.get(k), sent: id => !!sessionStore.metaOf(id) });
    projectDrafts.move(from, key);
    if (framed) projectDrafts.put(key, draftPicks(moved));
  }
  // The workspace change checks the pane's owner. Move the draft first
  // so that its tab and caret stay put, even during synchronous updates.
  sessionStore.mutate((prev) => prev.map((s) => (s.id === sessionId ? moved : s)));
  if (to.workspaceId !== current.workspaceId || to.environmentId !== current.environmentId) {
    project.enterWorkspace(normalizeProjectPath(framed && destination ? destination.path : to.cwd));
  }
  if (framed && currentActivePane().active?.id === sessionId) project.selectProject(to.projectId);
  return true;
}

/** The active pane and the two folders the chrome derives from it, as React state. */
export function useProjectCwds(): {
  activeTab: WorkspaceTab | undefined;
  active: SessionShell | undefined;
  sidebarCwd: string;
  gitCwd: string;
} {
  const { activeTab, active } = useActivePane();
  const projectCwd = useProject((s) => s.projectCwd);
  const selectedProjectId = useProject((s) => s.selectedProjectId);
  const { projects } = useWorkspaceCatalog();
  const sidebarCwd = sidebarCwdOf({ projectCwd, selectedProjectId }, projects, active, activeTab);
  return { activeTab, active, sidebarCwd, gitCwd: gitCwdOf(active, sidebarCwd) };
}

/** The tab on screen and the session it shows, as of now, for callbacks. */
export function currentActivePane() {
  const { tabs, activeTabId } = workspaceTabsStore.getState();
  return activeSessionOf(tabs, activeTabId, sessionStore.getSnapshot());
}

/** The folder the sidebar shows, as of now; the render computes the same from live values. */
export function currentSidebarCwd(): string {
  const { activeTab, active } = currentActivePane();
  return sidebarCwdOf(
    projectStore.getState(),
    workspaceStore.getSnapshot().projects,
    active,
    activeTab,
  );
}

/** The checkout git commands run in, as of now. */
export function currentGitCwd(): string {
  return gitCwdOf(currentActivePane().active, currentSidebarCwd());
}

/** Native file tabs have no project key. Only offer neighbours from the
 * selected visit, so closing an empty job's last file parks the window. */
export function planEditorClose(closingTabId: string) {
  const { tabs } = workspaceTabsStore.getState();
  const sessions = sessionStore.getSnapshot();
  const catalog = workspaceStore.getSnapshot();
  const { projectCwd, selectedWorkspace } = projectStore.getState();
  const row = oneDocketEnabled() ? visitWorkspace(projectCwd, selectedWorkspace, catalog) : undefined;
  const local = row === undefined ? tabs : tabs.filter(tab => {
    if (tab.id === closingTabId) return true;
    if (!row) return false;
    const session = sessions.find(s => s.id === tab.focusedId);
    return session ? ownsPane(row, session, catalog, true) : localEditor(tab, row, catalog);
  });
  if (row !== undefined && local.length === 1 && (!row || row.kind === "work")) return { action: "park" } as const;
  return planWorkspaceTabClose({ tabs: local, sessions, closingTabId, scope: "project" });
}

/** Resolve a file for the tab and computer that requested it. A lookup
 * finishing in another folder must not attach to its editor. */
export function fileDestination() {
  const { activeTabId } = workspaceTabsStore.getState();
  const folder = projectStore.getState().projectCwd;
  const read = () => visitWorkspace(folder, projectStore.getState().selectedWorkspace, workspaceStore.getSnapshot());
  const job = read();
  const localCwd = () => {
    const state = projectStore.getState();
    if (!activeTabId && job && (oneDocketEnabled() || state.selectedWorkspace)) {
      return linkedDestination(job, workspaceStore.getSnapshot(), state.selectedProjectId)?.cwd ?? job.path;
    }
    return currentSidebarCwd();
  };
  const cwd = localCwd();
  return {
    cwd,
    parked: !activeTabId,
    job,
    current() {
      if (workspaceTabsStore.getState().activeTabId !== activeTabId ||
          projectStore.getState().projectCwd !== folder || localCwd() !== cwd) return false;
      const now = read();
      return job !== null && now !== null && now?.id === job?.id && now?.environmentId === job?.environmentId;
    },
  };
}
