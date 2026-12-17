import { focusedFileTab } from "../lib/layout";
import { currentCopy, localEditor, threadWorkspace } from "../oneDocket/switch/workPane";
import { enabled as oneDocketEnabled } from "../oneDocket/switch";
import { createStore } from "zustand/vanilla";
import {
  beginStep,
  canStep,
  emptyPlaceVisits,
  endStep,
  prunePlaceVisits,
  recordPlace,
  TOP_PAGES,
  viewPlace,
  type Place,
  type PlaceVisits,
} from "../lib/placeVisits";
import { changePlace, placeKind } from "../lib/placeScheme";
import { normalizeProjectPath } from "../lib/recents";
import { sessionStore } from "../lib/tcserver/store";
import { workspaceByPath, workspaceStore } from "../lib/tcserver/workspaces";
import { choose, openWorkView, stillChosen, workEnterPort, workSwitch, workViewNow } from "../lib/workSwitch";
import { project, projectStore, visitWorkspace } from "./project";
import { anyViewOpen, shell, shellStore } from "./shell";
import { workspace as panes, workspaceTabsStore } from "./workspace";
import { placeStepsStore } from "./placeSteps";
import { afterWrites, teardownAll, type Teardown } from "./subscriptions";

/**
 * The window's Back and Forward (lib/placeVisits.ts): what is on screen is
 * read off the stores, recorded after each committed choice
 * (`installPlaceVisits`, loaded right after boot from stores/subscriptions.ts, off the first paint), and a step lands on its
 * place through the `restore` App hands it, the doors his presses use.
 */
export const placeVisitsStore = createStore<PlaceVisits>()(() => emptyPlaceVisits());

/** The place on screen: a top page, else a Work view, else the tab or the workspace itself. Null under a page that is no place. */
export function placeNow(): Place | null {
  const shell = shellStore.getState();
  if (shell.settingsOpen || shell.searchViewOpen || shell.inboxViewOpen || shell.outboxViewOpen || shell.computersViewOpen || shell.mastersViewOpen || shell.prototypesView || shell.notesViewOpen || shell.accountsPage) return null;
  if (shell.workPlace) return TOP_PAGES.has(shell.workPlace) && workSwitch.anyOn() ? { kind: "page", page: shell.workPlace } : null;
  const view = workViewNow();
  const { selectedWorkspace, projectCwd } = projectStore.getState();
  const job = visitWorkspace(projectCwd, selectedWorkspace, workspaceStore.getSnapshot());
  // A way in that names Docs turns into Files at once (work/shell/WorkViewPage.tsx): Files is the place.
  if (view) {
    if (view.view === "docs") return null;
    const owner = oneDocketEnabled() && job && job.id === view.workspaceId ? { environmentId: job.environmentId, sector: job.sector ?? null } : {};
    return { kind: "view", view: viewPlace(view), ...owner };
  }
  const { activeTabId } = workspaceTabsStore.getState();
  if (activeTabId) return { kind: "tab", tabId: activeTabId };
  return job?.kind === "work" ? { kind: "workspace", workspaceId: job.id, environmentId: job.environmentId } : null;
}

function emptyJob(place: Extract<Place, { kind: "workspace" }>) {
  const catalog = workspaceStore.getSnapshot();
  const { workspaces } = catalog;
  const job = workspaces.find(w => w.kind === "work" && w.id === place.workspaceId && w.environmentId === place.environmentId);
  if (job && oneDocketEnabled()) return currentCopy(job, catalog);
  return job && workspaceByPath(workspaces, job.path) === job ? job : undefined;
}

function viewWorkspace(place: Extract<Place, { kind: "view" }>) {
  const catalog = workspaceStore.getSnapshot();
  const job = catalog.workspaces.find(entry => entry.id === place.view.workspaceId &&
    (place.environmentId === undefined || entry.environmentId === place.environmentId) &&
    (place.sector === undefined || (entry.sector ?? null) === place.sector));
  return job && oneDocketEnabled() ? currentCopy(job, catalog) : job;
}

/** Whether an entry is gone for good: its tab closed, its workspace removed. */
function placeKept(place: Place): boolean {
  if (place.kind === "tab") return workspaceTabsStore.getState().tabs.some((tab) => tab.id === place.tabId);
  if (place.kind === "workspace") return !workspaceStore.getSnapshot().loaded || !!emptyJob(place);
  if (place.kind === "view") {
    const catalog = workspaceStore.getSnapshot();
    return !catalog.loaded || !!viewWorkspace(place);
  }
  return true;
}

/** Whether a step may land on an entry now: kept, and for Work's places, Work on. */
export function placeAlive(place: Place): boolean {
  if (place.kind === "tab" && oneDocketEnabled()) {
    const tab = workspaceTabsStore.getState().tabs.find(t => t.id === place.tabId);
    if (!tab) return false;
    const catalog = workspaceStore.getSnapshot();
    const session = sessionStore.get(tab.focusedId);
    if (session) return threadWorkspace(session, catalog) !== null;
    const file = focusedFileTab(tab);
    return !file?.environmentId || catalog.workspaces.some(w => currentCopy(w, catalog) && localEditor(tab, w, catalog));
  }
  if (place.kind === "workspace") return workSwitch.hosts().has(place.environmentId) && !!emptyJob(place);
  return placeKept(place) && (place.kind === "tab" || workSwitch.anyOn());
}

const set = (next: PlaceVisits): void => {
  if (next !== placeVisitsStore.getState()) placeVisitsStore.setState(next, true);
};
// The first paint's buttons read whether there is somewhere to go (stores/placeSteps.ts).
placeVisitsStore.subscribe((next) => placeStepsStore.setState({ canBack: canStep(next, "back"), canForward: canStep(next, "forward") }));

/** A new sheet is a selection inside the current Tasks visit. Keep
 * Back pointing to that sheet without adding another step. */
export function selectTaskVisit(workspaceId: string, task: string | undefined) {
  const visits = placeVisitsStore.getState();
  const here = visits.entries[visits.cursor];
  if (visits.restoring || here?.kind !== "view" || here.view.view !== "tasks" ||
      here.view.workspaceId !== workspaceId || here.view.task === task || !viewWorkspace(here)) return;
  const entries = visits.entries.slice();
  const view = { ...here.view };
  if (task) view.task = task;
  else delete view.task;
  entries[visits.cursor] = { ...here, view };
  set({ ...visits, entries });
}

let tokens = 0;

export const placeVisits = {
  /** The place on screen joins the trail, unless a step is under way. */
  record: (): void => set(recordPlace(placeVisitsStore.getState(), placeNow())),
  /** Closed tabs and removed workspaces leave the trail. */
  prune: (): void => set(prunePlaceVisits(placeVisitsStore.getState(), placeKept)),
  /**
   * Step back or forward: `restore` makes the place's writes and answers whether
   * it landed. Answers false at once when there is nowhere to go. Whatever is on
   * screen once the step ends is recorded, so a press made during it keeps its entry.
   */
  async step(direction: "back" | "forward", restore: (place: Place) => boolean | Promise<boolean>): Promise<boolean> {
    const token = ++tokens;
    const begun = beginStep(placeVisitsStore.getState(), direction, placeAlive, token);
    if (!begun) return false;
    set(begun.visits);
    let landed = false;
    try {
      landed = await restore(begun.place);
    } catch {
      landed = false;
    }
    set(endStep(placeVisitsStore.getState(), token, landed));
    if (!placeVisitsStore.getState().restoring) placeVisits.record();
    return landed;
  },
  /** Test seam. */
  reset(): void {
    placeVisitsStore.setState(emptyPlaceVisits(), true);
  },
};

/**
 * Land on a place through the doors his presses use, inside one change of place
 * (lib/placeScheme.ts `changePlace`): a tab by `activateTab` (App's, which leaves
 * any view and page), a top page by `shell.openWorkPlace`, a view by entering its
 * workspace as its rail row does (`workEnterPort`) and opening the view on its
 * thing. Answers once the writes ran, which a dissolve can hold past this task;
 * false when the place went in the meantime, or he chose somewhere else first
 * (`choose`): his press keeps the window.
 */
export function restorePlace(place: Place, activateTab: (tabId: string) => void): Promise<boolean> {
  const mine = choose();
  return new Promise((resolve) => {
    const land = (write: () => void | boolean) => (): void => {
      let landed = false;
      try {
        if (stillChosen(mine, null, "") && placeAlive(place)) {
          landed = write() !== false;
        }
      } finally {
        resolve(landed);
      }
    };
    if (!placeAlive(place)) return resolve(false);
    const catalog = workspaceStore.getSnapshot();
    if (place.kind === "tab") {
      const tab = workspaceTabsStore.getState().tabs.find((entry) => entry.id === place.tabId);
      const session = tab ? sessionStore.get(tab.focusedId) : undefined;
      const at = session ? project.placeOfSession(session) : null;
      changePlace(at === null ? null : placeKind(at, catalog), land(() => {
        // A tab activation follows its exact copy. Do not report success
        // for a thread the native path reader cannot currently show.
        if (session && oneDocketEnabled() && threadWorkspace(session, workspaceStore.getSnapshot()) === null) return false;
        activateTab(place.tabId);
      }));
      return;
    }
    if (place.kind === "page") {
      changePlace(null, land(() => shell.openWorkPlace(place.page)));
      return;
    }
    if (place.kind === "workspace") {
      const job = emptyJob(place);
      if (!job) return resolve(false);
      changePlace("work", land(() => {
        // Resolve again after a delayed change. A tab opened since this visit
        // (including one in this job) must stay parked until chosen.
        shell.closeOverlays();
        project.enterWorkspace(normalizeProjectPath(emptyJob(place)!.path));
        panes.setActiveTabId("");
        openWorkView(null);
      }));
      return;
    }
    const workspace = viewWorkspace(place);
    if (!workspace) return resolve(false);
    const path = normalizeProjectPath(workspace.path);
    const owner = { workspaceId: workspace.id, environmentId: workspace.environmentId, sector: workspace.sector ?? null };
    changePlace(placeKind(path, catalog), land(() => {
      // Nested entries run inside this changePlace commit. Only the page
      // callback proves the entry was accepted. A refusal must keep Forward.
      let opened = false;
      const open = (): void => {
        shell.closeOverlays();
        openWorkView({ ...place.view });
        // Retry runs after the failed step has ended. Select the original
        // entry before the recorder can append a visit and discard Forward.
        const visits = placeVisitsStore.getState();
        if (!visits.restoring) {
          const cursor = visits.entries.indexOf(place);
          if (cursor >= 0) set({ ...visits, cursor });
        }
        opened = true;
      };
      const enter = workEnterPort.get();
      if (enter) enter(path, open, owner);
      else {
        project.enterWorkspace(path);
        open();
      }
      return opened;
    }));
  });
}

/** Back: a page over a place closes first; then the place before; with none, the top page closes. */
export function goBack(restore: (place: Place) => boolean | Promise<boolean>): void {
  if (shell.leaveCover()) return;
  if (canStep(placeVisitsStore.getState(), "back")) void placeVisits.step("back", restore);
  else shell.leaveTopOverlay();
}

/** Forward: the place after; with none, the pages over the threads close, as they always have. */
export function goForward(restore: (place: Place) => boolean | Promise<boolean>): void {
  if (canStep(placeVisitsStore.getState(), "forward")) void placeVisits.step("forward", restore);
  else shell.closeOverlays();
}


/**
 * Back and Forward's recorder: once a callback's writes settle, gone entries
 * leave and the place on screen is recorded, one entry a committed choice. A
 * step's own writes record nothing.
 */
export function installPlaceVisits(): Teardown {
  const settle = afterWrites(() => {
    placeVisits.prune();
    placeVisits.record();
  });
  settle();
  return teardownAll([
    workspaceTabsStore.subscribe(
      (s) => [s.tabs, s.activeTabId] as const,
      settle,
      { equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1] },
    ),
    projectStore.subscribe((s) => s.projectCwd, settle),
    shellStore.subscribe((s) => (anyViewOpen(s) || s.settingsOpen ? `cover ${s.workPlace ?? ""}` : ""), settle),
    workSwitch.subscribe(settle),
    workspaceStore.subscribe(settle),
  ]);
}
