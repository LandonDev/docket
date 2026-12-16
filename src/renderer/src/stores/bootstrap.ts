import { enabled as oneDocketEnabled } from "../oneDocket/switch";
import { registry } from "../lib/connection";
import { historyStore } from "../lib/historyStore";
import type { ResumedWorkspace } from "../lib/inFlight";
import { focusedFileTab, newTab, type WorkspaceTab } from "../lib/layout";
import type { ProjectTerminalDock } from "../lib/projectTerminal";
import {
  lastProjectPath,
  loadRecents,
  looksLikeProject,
  rememberProject,
  type RecentProject,
} from "../lib/recents";
import { newDefaultSession, type Session } from "../lib/session";
import type { SessionSummary } from "../lib/sessionStore";
import { sessionStore } from "../lib/tcserver/store";
import { workspaceStore } from "../lib/tcserver/workspaces";
import type { InstalledUpdate } from "../lib/updateNotice";
import type { WindowTransferPayload } from "../lib/windowTransfer";
import { contextForCwd, loadSelectedProject, sameFolder } from "../lib/projectContext";
import { draftKeyOf, draftPicks, projectDrafts, sessionFromDraft } from "../lib/projectDrafts";
import { editorsStore, initialEditorsState } from "./editors";
import { focusStore, initialFocusState } from "./focus";
import { projectStore } from "./project";
import { shell } from "./shell";
import { initialTerminalsState, terminalsStore } from "./terminals";
import { initialWorkspaceTabsState, workspaceTabsStore } from "./workspace";

/** What the boot loader found: a window transfer, a resumed workspace, or neither. */
export type BootInput = {
  windowTransfer: WindowTransferPayload | null;
  resumed: ResumedWorkspace | null;
  history: SessionSummary[];
  historyCwd: string | null;
  installedUpdate: InstalledUpdate | null;
};

/** The first render's workspace, decided once before React mounts. */
export type BootWorkspace = {
  projectCwd: string;
  recents: RecentProject[];
  tabs: WorkspaceTab[];
  projectTerminals: ProjectTerminalDock[];
  activeTabId: string;
  /** The composer takes focus when the active tab is a chat we know. */
  composerFocused: boolean;
  dirtyFileIds: string[];
};

/** A blank chat in the last project, for a window with nothing to restore. */
export type BootSeed = { session: Session; tab: WorkspaceTab };

export function newBootSeed(cwd: string = lastProjectPath() ?? "~"): BootSeed {
  // The window opens on its project's remembered draft (lib/projectDrafts.ts),
  // else a new one on this machine, which becomes that draft.
  const catalog = workspaceStore.getSnapshot();
  const ctx = contextForCwd({ ...catalog, cwd, preferProjectId: loadSelectedProject(cwd, catalog) });
  const environmentId = registry.primary().environmentId;
  const key = draftKeyOf({ ...ctx, environmentId }, catalog);
  const record = projectDrafts.get(key);
  // A folder the catalog does not know (yet) is no workspace: the seed is the
  // home's draft, at the home, never a loose chat in the window's last folder.
  const seedCwd = ctx.projectId || ctx.workspaceId ? cwd : "~";
  const session =
    record && !sessionStore.metaOf(record.id)
      ? sessionFromDraft(record, null)
      : newDefaultSession(environmentId, seedCwd, ctx.projectId ? ctx : { workspaceId: ctx.workspaceId });
  if (session.id !== record?.id) projectDrafts.put(key, { ...draftPicks(session), segments: [], attachments: [] });
  return { session, tab: newTab(session.id) };
}

/**
 * A transfer outranks a resume, which outranks the seed. The sessions
 * to seed the store with come back alongside the workspace so the caller
 * decides whether the store still needs them.
 */
export function planBoot(
  input: Omit<BootInput, "installedUpdate">,
  seed: BootSeed | (() => BootSeed),
  recents: RecentProject[] = loadRecents(),
): BootWorkspace & { sessions: Session[] } {
  const { windowTransfer, resumed } = input;
  // A seed can write a draft. Do not ask for one while a saved window
  // already owns the tabs, especially before its computer has answered.
  function initial() {
    const { session, tab } = typeof seed === "function" ? seed() : seed;
    return { sessions: [session], tabs: [tab], activeTabId: tab.id, projectCwd: session.cwd };
  }
  const layout = windowTransfer ?? resumed ?? initial();
  const composerFocused = windowTransfer
    ? true
    : resumed
      ? resumedComposerFocused(resumed)
      : false;
  return {
    projectCwd: layout.projectCwd,
    recents,
    sessions: layout.sessions,
    tabs: layout.tabs,
    projectTerminals:
      windowTransfer?.projectTerminals ?? resumed?.projectTerminals ?? [],
    activeTabId: layout.activeTabId,
    composerFocused,
    dirtyFileIds: windowTransfer?.dirtyFileIds ?? [],
  };
}

function resumedComposerFocused(resumed: ResumedWorkspace): boolean {
  const tab = resumed.tabs.find((entry) => entry.id === resumed.activeTabId);
  return (
    !!tab && resumed.sessions.some((session) => session.id === tab.focusedId)
  );
}

/**
 * Called from `main.tsx` before the first render: fills the session and
 * history stores when they are still empty, notes the installed update, and
 * returns the workspace App mounts with. Session and history stores that
 * already hold state (a second mount in the same page) keep it; the project,
 * workspace, terminals, editors and focus stores take the boot's placement
 * either way.
 */
export function bootstrapWorkspace(input: BootInput): BootWorkspace {
  const recents =
    input.resumed?.projectCwd && looksLikeProject(input.resumed.projectCwd)
      ? rememberProject(input.resumed.projectCwd)
      : loadRecents();
  const { sessions, ...workspace } = planBoot(input, newBootSeed, recents);
  if (sessionStore.getSnapshot().length === 0) sessionStore.mutate(sessions);
  if (historyStore.get().length === 0 && input.history.length > 0) {
    historyStore.set(input.history);
  }
  shell.setUpdateNotice(input.installedUpdate);
  // A saved editor and a project-only thread can restore before the
  // computer's catalog. Never infer their owner from another host's row.
  let selectedWorkspace: ResumedWorkspace["selectedWorkspace"];
  if (oneDocketEnabled() && input.resumed && !input.windowTransfer && workspace.projectCwd !== "~") {
    const saved = input.resumed.selectedWorkspace;
    const tab = workspace.tabs.find(t => t.id === workspace.activeTabId);
    const active = sessions.find(s => s.id === tab?.focusedId);
    const computer = active?.environmentId ?? (tab && focusedFileTab(tab)?.environmentId);
    const catalog = workspaceStore.getSnapshot();
    const project = active?.projectId ? catalog.projects.find(p =>
      p.id === active.projectId && p.environmentId === computer) : undefined;
    const id = project?.workspaceId ?? active?.workspaceId ?? (saved?.environmentId === computer ? saved?.id : undefined);
    if (!workspace.activeTabId) selectedWorkspace = saved;
    else if (computer && (id || active?.projectId || !active)) {
      selectedWorkspace = { environmentId: computer, ...(id && { id }) };
      const row = catalog.workspaces.find(w => w.id === id && w.environmentId === computer);
      // Older layouts could leave a linked folder on its other path.
      if (row?.linkId && sameFolder(row.path, workspace.projectCwd, catalog)) workspace.projectCwd = row.path;
    } else if (!computer) selectedWorkspace = saved;
    if (selectedWorkspace) workspaceStore.restorePathOwner(workspace.projectCwd, selectedWorkspace);
  }
  projectStore.setState({
    projectCwd: workspace.projectCwd,
    selectedWorkspace,
    recents: workspace.recents,
    selectedProjectId: loadSelectedProject(workspace.projectCwd, workspaceStore.getSnapshot()),
  });
  workspaceTabsStore.setState(
    initialWorkspaceTabsState(workspace.tabs, workspace.activeTabId),
    true,
  );
  terminalsStore.setState(initialTerminalsState(workspace.projectTerminals), true);
  editorsStore.setState(initialEditorsState(workspace.dirtyFileIds), true);
  focusStore.setState(initialFocusState(workspace.composerFocused), true);
  return workspace;
}
