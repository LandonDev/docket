import { useStore } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { perfMark } from "../lib/perfMarks";
import { loadProjectRailOpen, saveProjectRailOpen } from "../lib/appearance";
import { readComputersView, saveComputersView, type ComputersViewId } from "../lib/computersPlace";
import {
  inComputersPlace,
  loadSettingsSection,
  saveSettingsSection,
  type ComputerPageId,
  type SettingsSectionId,
} from "../lib/settings";
import type { InstalledUpdate } from "../lib/updateNotice";
import { choose } from "../lib/workSwitch";

/**
 * The window chrome's own state: which panels and full-screen views are open,
 * which dialogs are up. Written by clicks and
 * shortcuts, so rarely; read by the chrome through selectors, so a change
 * here re-renders the piece that shows it and nothing else.
 *
 * Every reducer returns the same object when it changes nothing, so a
 * repeated click is free and the store fires no listeners for it.
 */
export type WhatsNew = { version: string; markdown?: string };

/** The embedded Aliax pages, reached from the rail's Accounts section. */
export type AliaxPageId = "accounts" | "stats";

/** The project whose Prototypes page is open, on the host that holds it. */
export type PrototypesPlace = { projectId: string; environmentId: string };

export type ShellState = {
  /** The rail is shown. His choice, saved, except while `railFolded`. */
  projectRailOpen: boolean;
  /** The window grew too narrow for the thread beside an open rail, so the rail folded
   *  (lib/railFold.ts): shown closed, his saved choice still open, back with the room. */
  railFolded: boolean;
  searchViewOpen: boolean;
  /** Bumped to move focus into the search view. */
  searchViewFocusToken: number;
  /** The query the search view opens with (Find in project: `type:file `); null keeps its own. */
  searchSeed: string | null;
  inboxViewOpen: boolean;
  /** Work's Outbox (work/outbox), on the Inbox's frame. */
  outboxViewOpen: boolean;
  /** The Computers place (surfaces/ComputersPlace), on the Inbox's frame. */
  computersViewOpen: boolean;
  /** Its view: Overview or Screens (lib/computersPlace.ts), the one he last used kept across launches. */
  computersView: ComputersViewId;
  /** A computer's page in it (surfaces/computers/ComputerDetail.tsx), over its view; null shows the view. */
  computerPage: ComputerPageId | null;
  /** Masters: every live master on every linked host (surfaces/MastersView), on the Inbox's frame. */
  mastersViewOpen: boolean;
  /** Servers: his own machines over SSH (surfaces/servers/ServersPlace), on the Inbox's frame. */
  serversViewOpen: boolean;
  /** Prototypes: every prototype thread of one project and its looks (surfaces/PrototypesView), on the Inbox's frame; null while shut. */
  prototypesView: PrototypesPlace | null;
  /** The page above the Work workspaces that covers the board (Today, the weekly review: work/places), by its id. */
  workPlace: string | null;
  notesViewOpen: boolean;
  /** The Aliax page covering the board, if one is open. */
  accountsPage: AliaxPageId | null;
  settingsOpen: boolean;
  settingsSection: SettingsSectionId;
  updateNotice: InstalledUpdate | null;
  whatsNew: WhatsNew | null;
  filePickerOpen: boolean;
  symbolPickerOpen: boolean;
  /** A folder the catalog does not know yet: the New Workspace dialog shows it. */
  newWorkspacePath: string | null;
  /** The machine that folder is on; this one when null. */
  newWorkspaceEnvironmentId: string | null;
};

export function initialShellState(
  overrides: Partial<ShellState> = {},
): ShellState {
  return {
    projectRailOpen: loadProjectRailOpen(),
    railFolded: false,
    searchViewOpen: false,
    searchViewFocusToken: 0,
    searchSeed: null,
    inboxViewOpen: false,
    outboxViewOpen: false,
    computersViewOpen: false,
    computersView: readComputersView(),
    computerPage: null,
    mastersViewOpen: false,
    serversViewOpen: false,
    prototypesView: null,
    workPlace: null,
    notesViewOpen: false,
    accountsPage: null,
    settingsOpen: false,
    settingsSection: loadSettingsSection(),
    updateNotice: null,
    whatsNew: null,
    filePickerOpen: false,
    symbolPickerOpen: false,
    newWorkspacePath: null,
    newWorkspaceEnvironmentId: null,
    ...overrides,
  };
}

/** `state` itself when every change is already in place. */
export function patch(state: ShellState, changes: Partial<ShellState>): ShellState {
  for (const key of Object.keys(changes) as (keyof ShellState)[]) {
    if (!Object.is(state[key], changes[key])) return { ...state, ...changes };
  }
  return state;
}

const VIEWS_CLOSED = {
  searchViewOpen: false,
  inboxViewOpen: false,
  outboxViewOpen: false,
  computersViewOpen: false,
  mastersViewOpen: false,
  serversViewOpen: false,
  prototypesView: null,
  workPlace: null,
  notesViewOpen: false,
  accountsPage: null,
} as const;

/** The full-screen views go away; whatever is under them shows. */
export function closeViews(state: ShellState): ShellState {
  return patch(state, VIEWS_CLOSED);
}

/** Views and the settings surface go away: the board is back. */
export function closeOverlays(state: ShellState): ShellState {
  return patch(state, { ...VIEWS_CLOSED, settingsOpen: false });
}

/** His press: the rail flips, and a fold is over (pressed open while folded, it stays open). */
export function toggleProjectRail(state: ShellState): ShellState {
  return patch(state, { projectRailOpen: !state.projectRailOpen, railFolded: false });
}

/** The thread fell under its floor beside an open rail: the rail folds, his choice unsaved. */
export function foldRail(state: ShellState): ShellState {
  return state.projectRailOpen ? patch(state, { projectRailOpen: false, railFolded: true }) : state;
}

/** The room came back: a folded rail opens again. One he closed himself stays closed. */
export function unfoldRail(state: ShellState): ShellState {
  return state.railFolded ? patch(state, { projectRailOpen: true, railFolded: false }) : state;
}

export function openFilePicker(state: ShellState): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: true });
}

export function openSymbolPicker(state: ShellState): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, symbolPickerOpen: true });
}

/** Find in project: the search view, seeded with the file filter. */
export function openFilesSearch(state: ShellState): ShellState {
  return { ...openSearchView(state), searchSeed: "type:file " };
}

export function openSearchView(state: ShellState): ShellState {
  return {
    ...state,
    filePickerOpen: false,
    settingsOpen: false,
    inboxViewOpen: false,
    outboxViewOpen: false,
    computersViewOpen: false,
    mastersViewOpen: false,
    serversViewOpen: false,
    prototypesView: null,
    workPlace: null,
    notesViewOpen: false,
    accountsPage: null,
    searchViewOpen: true,
    searchViewFocusToken: state.searchViewFocusToken + 1,
    searchSeed: null,
  };
}

export function openInbox(state: ShellState): ShellState {
  return patch(state, {
    filePickerOpen: false,
    settingsOpen: false,
    searchViewOpen: false,
    notesViewOpen: false,
    outboxViewOpen: false,
    computersViewOpen: false,
    mastersViewOpen: false,
    serversViewOpen: false,
    prototypesView: null,
    workPlace: null,
    accountsPage: null,
    inboxViewOpen: true,
  });
}

/** Work's Outbox covers the board, as the Inbox does. */
export function openOutbox(state: ShellState): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, outboxViewOpen: true });
}

/** The Computers place covers the board, as the Inbox does, in any workspace: on `view`, else the view he last used. */
export function openComputers(state: ShellState, view?: ComputersViewId): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, computersViewOpen: true, computersView: view ?? state.computersView, computerPage: null });
}

/** A computer's page in the Computers place; Back and Escape there return to Overview. */
export function openComputerPage(state: ShellState, page: ComputerPageId): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, computersViewOpen: true, computersView: "overview", computerPage: page });
}

/** Masters covers the board, as the Inbox does, in any workspace. */
export function openMasters(state: ShellState): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, mastersViewOpen: true });
}

/** Servers covers the board, as Masters does, in any workspace. */
export function openServers(state: ShellState): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, serversViewOpen: true });
}

/** A project's Prototypes page covers the board, as Masters does. */
export function openPrototypes(state: ShellState, place: PrototypesPlace): ShellState {
  return patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, prototypesView: place });
}

/** A page above the Work workspaces covers the board, as the Outbox does; null closes it. */
export function openWorkPlace(state: ShellState, id: string | null): ShellState {
  return id === null ? patch(state, { workPlace: null }) : patch(state, { ...VIEWS_CLOSED, filePickerOpen: false, settingsOpen: false, workPlace: id });
}

export function openNotes(state: ShellState): ShellState {
  return patch(state, {
    filePickerOpen: false,
    settingsOpen: false,
    searchViewOpen: false,
    inboxViewOpen: false,
    outboxViewOpen: false,
    computersViewOpen: false,
    mastersViewOpen: false,
    serversViewOpen: false,
    prototypesView: null,
    workPlace: null,
    accountsPage: null,
    notesViewOpen: true,
  });
}

/** One of the Aliax pages covers the board. */
export function openAccountsPage(state: ShellState, page: AliaxPageId): ShellState {
  return patch(state, {
    ...VIEWS_CLOSED,
    filePickerOpen: false,
    settingsOpen: false,
    accountsPage: page,
  });
}

export function openSettings(state: ShellState, section?: SettingsSectionId): ShellState {
  // A computer's page and the Windows VM's live in the Computers place: every old way to them opens it there.
  if (inComputersPlace(section)) return openComputerPage(state, section);
  // Settings › Sync is the Computers place's Sync view now.
  if (section === "sync") return openComputers(state, "sync");
  return patch(state, {
    ...VIEWS_CLOSED,
    filePickerOpen: false,
    settingsOpen: true,
    ...(section ? { settingsSection: section } : {}),
  });
}

/**
 * Back from the rail: the topmost overlay closes, settings first, then
 * search, inbox, notes. The same state when nothing was open, so the caller
 * moves through tab history instead.
 */
export function leaveTopOverlay(state: ShellState): ShellState {
  if (state.settingsOpen) return { ...state, settingsOpen: false };
  if (state.searchViewOpen) return { ...state, searchViewOpen: false };
  if (state.inboxViewOpen) return { ...state, inboxViewOpen: false };
  if (state.outboxViewOpen) return { ...state, outboxViewOpen: false };
  if (state.computersViewOpen) return { ...state, computersViewOpen: false };
  if (state.mastersViewOpen) return { ...state, mastersViewOpen: false };
  if (state.serversViewOpen) return { ...state, serversViewOpen: false };
  if (state.prototypesView) return { ...state, prototypesView: null };
  if (state.workPlace) return { ...state, workPlace: null };
  if (state.notesViewOpen) return { ...state, notesViewOpen: false };
  if (state.accountsPage) return { ...state, accountsPage: null };
  return state;
}

/**
 * Back's first step: the topmost page over a place closes. Today, Projects and
 * Review are places themselves (lib/placeVisits.ts): they stay for Back to walk from.
 */
export function leaveCover(state: ShellState): ShellState {
  return state.workPlace ? state : leaveTopOverlay(state);
}

export const shellStore = createStore<ShellState>()(
  subscribeWithSelector(() => initialShellState()),
);

export function useShell<T>(selector: (state: ShellState) => T): T {
  return useStore(shellStore, selector);
}

/** True while a full-screen view covers the board. */
/** A full view or Settings covers the threads (the board's own inert rule). */
export const threadsCovered = (state: ShellState): boolean => anyViewOpen(state) || state.settingsOpen;

export function anyViewOpen(state: ShellState): boolean {
  return (
    state.searchViewOpen || state.inboxViewOpen || state.outboxViewOpen || state.computersViewOpen || state.mastersViewOpen || state.serversViewOpen || state.prototypesView !== null || state.workPlace !== null || state.notesViewOpen || state.accountsPage !== null
  );
}

// The panel choices survive a relaunch; the rest is per window.
// A fold is not his choice: the saved value is open while folded.
shellStore.subscribe((state) => state.projectRailOpen || state.railFolded, (open) => saveProjectRailOpen(open));
shellStore.subscribe((state) => state.settingsSection, (section) => saveSettingsSection(section));
shellStore.subscribe((state) => state.computersView, (view) => saveComputersView(view));

const update = (reducer: (state: ShellState) => ShellState) =>
  shellStore.setState(reducer);

/** The bound actions: each applies a reducer above to the live store. */
export const shell = {
  closeViews: () => update(closeViews),
  closeOverlays: () => update(closeOverlays),
  toggleProjectRail: () => update(toggleProjectRail),
  foldRail: () => update(foldRail),
  unfoldRail: () => update(unfoldRail),
  openFilePicker: () => update(openFilePicker),
  closeFilePicker: () => update((s) => patch(s, { filePickerOpen: false })),
  openSymbolPicker: () => update(openSymbolPicker),
  closeSymbolPicker: () => update((s) => patch(s, { symbolPickerOpen: false })),
  openFilesSearch: () => update(openFilesSearch),
  openSearchView: () => {
    perfMark("page-switch", "search");
    update(openSearchView);
  },
  closeSearchView: () => update((s) => patch(s, { searchViewOpen: false })),
  openInbox: () => {
    perfMark("page-switch", "inbox");
    update(openInbox);
  },
  closeInbox: () => update((s) => patch(s, { inboxViewOpen: false })),
  openOutbox: () => {
    perfMark("page-switch", "outbox");
    update(openOutbox);
  },
  closeOutbox: () => update((s) => patch(s, { outboxViewOpen: false })),
  openComputers: (view?: ComputersViewId) => {
    perfMark("page-switch", "computers");
    update((s) => openComputers(s, view));
  },
  /** The place's own choice of view. */
  showComputersView: (view: ComputersViewId) => update((s) => patch(s, { computersView: view, computerPage: null })),
  openComputerPage: (page: ComputerPageId) => {
    perfMark("page-switch", "computers");
    update((s) => openComputerPage(s, page));
  },
  /** Back from a computer's page to the view under it. */
  closeComputerPage: () => update((s) => patch(s, { computerPage: null })),
  closeComputers: () => update((s) => patch(s, { computersViewOpen: false })),
  openMasters: () => {
    perfMark("page-switch", "masters");
    update(openMasters);
  },
  closeMasters: () => update((s) => patch(s, { mastersViewOpen: false })),
  openServers: () => {
    perfMark("page-switch", "servers");
    update(openServers);
  },
  closeServers: () => update((s) => patch(s, { serversViewOpen: false })),
  openPrototypes: (place: PrototypesPlace) => {
    perfMark("page-switch", "prototypes");
    update((s) => openPrototypes(s, place));
  },
  closePrototypes: () => update((s) => patch(s, { prototypesView: null })),
  /** The page's key: opens it, or closes it when it is the page on screen. */
  toggleMasters: () => (shellStore.getState().mastersViewOpen ? shell.closeMasters() : shell.openMasters()),
  /** A place's key: opens it, or closes it when it is the page on screen. */
  toggleWorkPlace: (id: string) => shell.openWorkPlace(shellStore.getState().workPlace === id ? null : id),
  /** Opens the page above the Work workspaces with this id (lib/workPlaces.ts), or closes the one open. */
  openWorkPlace: (id: string | null) => {
    if (id) perfMark("page-switch", id);
    // A page he opens is his latest choice: a door still waiting on a host (a restore, a slow file) no longer takes the window.
    choose();
    // Counted (docs/agents/work.md "Screen use") by a recorder loaded off the first paint.
    if (id && id !== shellStore.getState().workPlace) void import("../lib/workScreenUse").then((m) => m.screenOpened("place", id), () => {});
    update((s) => openWorkPlace(s, id));
  },
  openNotes: () => {
    update(openNotes);
  },
  closeNotes: () => update((s) => patch(s, { notesViewOpen: false })),
  openAccountsPage: (page: AliaxPageId) => {
    perfMark("page-switch", page);
    update((s) => openAccountsPage(s, page));
  },
  closeAccountsPage: () => update((s) => patch(s, { accountsPage: null })),
  openSettings: (section?: SettingsSectionId) => {
    perfMark("page-switch", "settings");
    update((s) => openSettings(s, section));
  },
  closeSettings: () => update((s) => patch(s, { settingsOpen: false })),
  selectSettingsSection: (section: SettingsSectionId) =>
    update((s) => patch(s, { settingsSection: section })),
  /** True when a page over a place closed; false means Back and Forward's trail is next. */
  leaveCover: (): boolean => {
    const before = shellStore.getState();
    update(leaveCover);
    return shellStore.getState() !== before;
  },
  /** True when an overlay closed; false means tab history is next. */
  leaveTopOverlay: (): boolean => {
    const before = shellStore.getState();
    update(leaveTopOverlay);
    return shellStore.getState() !== before;
  },
  setUpdateNotice: (notice: InstalledUpdate | null) =>
    update((s) => patch(s, { updateNotice: notice })),
  dismissUpdate: () => update((s) => patch(s, { updateNotice: null })),
  showWhatsNew: (whatsNew: WhatsNew) => update((s) => patch(s, { whatsNew })),
  dismissWhatsNew: () => update((s) => patch(s, { whatsNew: null })),
  setNewWorkspacePath: (path: string | null, environmentId: string | null = null) =>
    update((s) => patch(s, { newWorkspacePath: path, newWorkspaceEnvironmentId: path ? environmentId : null })),
};
