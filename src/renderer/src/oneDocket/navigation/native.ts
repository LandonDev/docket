import { canOpenDraft, currentCopy, draftDestination, localEditor, ownsPane, threadWorkspace } from "../switch/paneOwnership";
import { enterWorkPage, reuseWorkPane, type RestorePane } from "../switch/places";
import { isWebMode } from "../../lib/native";
import { registry, type EnvironmentStatus } from "../../lib/connection";
import { changePlace } from "../../lib/placeScheme";
import { landingOf, seenNow } from "../../lib/projectLanding";
import { projectDrafts, isDockDraftKey, sessionFromDraft, type DraftPlace } from "../../lib/projectDrafts";
import { loadArchivedProjects, normalizeProjectPath } from "../../lib/recents";
import { sessionStore } from "../../lib/tcserver/store";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceByPath, workspaceStore } from "../../lib/tcserver/workspaces";
import { returnFor } from "../../lib/workReturn";
import { choose, openWorkView, stillChosen, workSwitch, workViewNow } from "../../lib/workSwitch";
import { project } from "../../stores/project";
import { shell, type ShellState } from "../../stores/shell";
import { workspace, workspaceTabsStore } from "../../stores/workspace";
import { hostIdOfLink } from "../../work/shell/actions";
import { WORK_VIEWS, type WorkViewId } from "../../work/views/registry";
import type { Providers } from "../ports";
import { record, pageOf, type Place, type Route, type Utility, type NativeTarget, type WorkspaceRef } from "./routes";

export type RailEntry = { workspace: WorkspaceMeta; after?: () => void };

export interface Actions {
  rail?: RailEntry;
  restore: RestorePane;
  thread(id: string, anchor?: number, choice?: number, owner?: WorkspaceMeta): Promise<void>;
  draft(place: DraftPlace): void;
  chats(): void;
  workChats(): void;
  back(): void;
  newThread(): void;
  activateTab(id: string): void;
}

const pendingHost = (env: string) => JSON.stringify(["pending", env]);

export function hostOf(env: string, status: EnvironmentStatus | undefined, local: string | null) {
  const host = env === "web" ? status?.lastHello?.environmentId : hostIdOfLink(env, status?.lastHello?.environmentId ?? local);
  return host && host !== "local" && host !== "web" ? host : pendingHost(env);
}

export const provisional = (host: string) => host === "local" || host === "web" || host.startsWith('["pending",');

/** A late lookup can only establish ownership. Recheck the chosen host again before opening. */
export function loadThreadOwner(ref: { host: string; sessionId: string }, local: string | null): Promise<boolean> | null {
  if (sessionStore.metaOf(ref.sessionId) || sessionStore.get(ref.sessionId) || provisional(ref.host)) return null;
  const env = registry.environmentsSnapshot().find((e) => hostOf(e.id, registry.statusOf(e.id), local) === ref.host);
  if (!env || registry.statusOf(env.id).transport !== "open") return null;
  return sessionStore.ensureMeta(ref.sessionId, env.id).then(
    (meta) => meta?.environmentId === env.id,
    () => false,
  );
}

export function utilityOf(s: ShellState): Utility | null {
  if (s.settingsOpen) return "settings";
  if (s.searchViewOpen) return "search";
  if (s.inboxViewOpen) return "inbox";
  if (s.outboxViewOpen) return "outbox";
  if (s.computersViewOpen) return "computers";
  if (s.mastersViewOpen) return "masters";
  if (s.notesViewOpen) return "notes";
  return s.workPlace === "today" || s.workPlace === "projects" || s.workPlace === "review" ? s.workPlace : null;
}

const utilities = {
  settings: shell.openSettings,
  search: shell.openSearchView,
  inbox: shell.openInbox,
  outbox: shell.openOutbox,
  computers: shell.openComputers,
  masters: shell.openMasters,
  notes: shell.openNotes,
  today: () => shell.openWorkPlace("today"),
  projects: () => shell.openWorkPlace("projects"),
  review: () => shell.openWorkPlace("review"),
};

export type Failure = { reason: string; environmentId?: string };
const missing = { reason: "This place is no longer available." };
export function allowedPage(w: WorkspaceMeta, view: string) {
  return w.kind === "work" && !!w.sector && workSwitch.hosts().has(w.environmentId) && Object.hasOwn(WORK_VIEWS, view);
}

/** Resolve again at the press. A remembered thread may have been closed, archived or filed elsewhere. */
export function openNative(
  route: Exclude<Route, { kind: "overview" }>,
  actions: Actions,
  local: string | null,
  recall: (ref: WorkspaceRef) => Place | undefined,
  provider?: Providers["catalog"],
  onLateFailure?: (issue: Failure) => void,
): Failure | null {
  const catalog = workspaceStore.getSnapshot();
  const host = (env: string) => hostOf(env, registry.statusOf(env), local);
  // Before hello, a local or web copy has an address scoped to its link.
  // A reconnect can promote only that link, never another copy with the same IDs.
  const matches = (env: string, owner: string) => host(env) === owner || ((env === "local" || env === "web") && owner === pendingHost(env));
  const unavailable = (env: string): Failure | null => {
    const status = registry.statusOf(env);
    if (status.transport === "open") return null;
    const name = registry.environment(env)?.name ?? "This computer";
    return { reason: status.transport === "unauthorized" ? `Sign in to ${name} to continue.` : `${name} is offline.`, environmentId: env };
  };
  if (route.kind === "utility") {
    if (route.utility === "masters" && isWebMode()) return missing;
    if (!workSwitch.anyOn() && ["outbox", "today", "projects", "review"].includes(route.utility)) return missing;
    choose();
    shell.closeOverlays();
    utilities[route.utility]();
    return null;
  }
  if (route.kind === "chats" && route.scope !== "workspace") {
    if (route.scope === "work" && !workSwitch.anyOn()) return missing;
    if (route.scope === "work") actions.workChats();
    else actions.chats();
    return null;
  }
  if (route.kind === "thread") {
    const { sessionId, host: owner } = route.thread;
    const session = sessionStore.metaOf(sessionId) ?? sessionStore.getSnapshot().find((s) => s.id === sessionId);
    if (!session) {
      const env = registry.environmentsSnapshot().find((e) => matches(e.id, owner));
      return env ? (unavailable(env.id) ?? missing) : missing;
    }
    if (!matches(session.environmentId, owner)) return missing;
    const held = unavailable(session.environmentId);
    if (held) return held;
    const copy = threadWorkspace(session, catalog);
    if (copy === null) return { reason: "This thread’s workspace is unavailable on this computer." };
    if (route.target && (!copy || !matches(copy.environmentId, route.target.host) ||
      route.target.workspaceId !== copy.id ||
      (route.target.projectId !== undefined && route.target.projectId !== (session.projectId ?? null)))) return missing;
    void actions.thread(sessionId, route.anchor, undefined, copy);
    return null;
  }

  const w = catalog.workspaces.find((w) => w.id === route.target.workspaceId && matches(w.environmentId, route.target.host));
  // The native path reader must resolve to this exact copy too.
  if (!w) return missing;
  if (workspaceByPath(catalog.workspaces, w.path) !== w) {
    return { reason: "Two computers share this folder path. Open this copy from its computer." };
  }
  const env = w.environmentId;
  const target = { ...route.target, host: host(env) };
  const held = unavailable(env);
  if (held) return { ...held, reason: w.name + " on " + held.reason };
  // The old window can remain visible for a frame while the theme changes.
  // Pin the chosen copy now, but read the landing, draft and permissions only
  // when we can apply them. Never follow a folder to a replacement computer.
  const mine = choose();
  const before = workViewNow();
  let deferred = false;
  let issue: Failure | null = null;
  changePlace(w.kind === "work" ? "work" : "code", () => {
    if (!stillChosen(mine, before, before?.workspaceId ?? "")) return;
    const disconnected = unavailable(env);
    if (disconnected) issue = { ...disconnected, reason: w.name + " on " + disconnected.reason };
    else if (!matches(env, target.host)) issue = missing;
    else issue = landWorkspace(route, actions, w, { ...target, host: host(env) }, recall, provider);
    if (deferred && issue) onLateFailure?.(issue);
  });
  deferred = true;
  return issue;
}

function landWorkspace(
  route: Extract<Route, { kind: "workspace" | "page" | "chats" }>,
  actions: Actions,
  selected: WorkspaceMeta,
  target: NativeTarget,
  recall: (ref: WorkspaceRef) => Place | undefined,
  provider?: Providers["catalog"],
): Failure | null {
  const catalog = workspaceStore.getSnapshot();
  const env = selected.environmentId;
  const w = currentCopy(selected, catalog);
  if (!w) return missing;
  const path = normalizeProjectPath(w.path);
  if (loadArchivedProjects().some(item => item.path === path)) return missing;
  if (provider && !provisional(target.host)) {
    let resolved: unknown;
    try {
      resolved = provider.resolveTarget(target);
    } catch {
      /* The exact native workspace above remains available. */
    }
    if (
      record(resolved) &&
      resolved.status === "ready" &&
      (resolved.environmentId !== env ||
        resolved.workspaceId !== w.id ||
        resolved.host !== target.host ||
        ("projectId" in target && target.projectId != null && resolved.projectId !== target.projectId))
    )
      return missing;
    if (
      record(resolved) &&
      (resolved.status === "missing" || resolved.status === "denied" || resolved.status === "offline" || resolved.status === "choose")
    ) {
      return { reason: typeof resolved.reason === "string" ? resolved.reason : missing.reason, environmentId: env };
    }
  }
  if (w.kind === "work" && !workSwitch.hosts().has(env)) return missing;
  if (actions.rail) {
    // A native Work page supplies its own action. Retry must keep that
    // action bound to the original job, including its computer and sector.
    if (currentCopy(actions.rail.workspace, catalog) !== w) return missing;
    if (actions.rail.after) {
      enterWorkPage(path, actions.rail.after, actions.restore);
      return null;
    }
  }
  const explicit = route.kind === "chats" ? null : route.kind === "workspace" ? route.target.projectId : undefined;
  const liveProject = (id: string) =>
    catalog.projects.some((p) => p.id === id && p.workspaceId === w.id && p.environmentId === env && !p.archived);
  if (explicit && !liveProject(explicit)) return missing;
  const prior = route.kind === "workspace" && explicit === undefined ? recall(target) : undefined;
  const last = prior?.sector === undefined || prior.sector === (w.sector ?? null) ? prior : undefined;
  const saved = w.kind === "work" && route.kind === "workspace" && explicit === undefined ? returnFor(w) : undefined;
  const spot = !last ? saved : undefined;
  const page = pageOf(route.kind === "page" ? route.page : (last?.page ?? spot));
  // Tasks owns its sheet after consuming a link. An empty selection
  // means the user closed the sheet. A direct page request always wins.
  const selection = saved?.places?.tasks;
  if (page?.view === "tasks" && record(selection)) {
    if (typeof selection.task === "string") page.task = selection.task;
    else delete page.task;
  }
  if (route.kind === "page" && (!page || !allowedPage(w, page.view))) return missing;

  const enter = (after: () => void) => {
    shell.closeOverlays();
    project.enterWorkspace(path);
    after();
  };
  const belongs = (s: { environmentId: string; projectId?: string | null; workspaceId?: string | null; cwd: string; archived?: boolean }) =>
    !s.archived &&
    ownsPane(w, s, catalog) &&
    (explicit === undefined || (s.projectId ?? null) === explicit);
  // Keep the previous folder until the thread is ready, including linked copies.
  const openHere = (id: string) => void actions.thread(id, undefined, undefined, w);
  const remembered = last?.threadId ?? spot?.thread;
  const session = remembered && (sessionStore.metaOf(remembered) ?? sessionStore.getSnapshot().find((s) => s.id === remembered));
  // A move into a job that already had a draft keeps a separate record.
  // The native snapshot may drop its tab on relaunch. Recover only that
  // exact unsent record after the transition checks its owner.
  const savedDraft = (() => {
    if (!remembered || session || sessionStore.metaOf(remembered)) return;
    const key = projectDrafts.keyOfDraft(remembered);
    if (!key || isDockDraftKey(key)) return;
    const record = projectDrafts.get(key);
    if (!record || record.id !== remembered || record.workspaceId !== w.id || record.environmentId !== env) return;
    const place = draftDestination(w, catalog, record.projectId ?? null);
    if (place) return { ...record, ...place };
  })();
  const restoreDraft = (behind: boolean) => {
    const draft = savedDraft;
    if (!draft) return false;
    const live = sessionStore.get(draft.id);
    if (live && (!sessionStore.isDraft(draft.id) || !belongs(live))) return false;
    if (!behind) openWorkView(null);
    project.selectProject(draft.projectId);
    if (!sessionStore.isOpen(draft.id)) sessionStore.mutate(prev => [...prev, live ?? sessionFromDraft(draft, null)]);
    actions.restore(draft.id, w.path, choose(), behind);
    return true;
  };
  if (page && allowedPage(w, page.view)) {
    enter(() => {
      openWorkView({ workspaceId: w.id, ...page, view: WORK_VIEWS[page.view as WorkViewId].id });
      // A workspace return restores the saved pane behind its page. A direct
      // page visit can reuse an open tab but never starts a thread or draft.
      if (route.kind === "workspace" && restoreDraft(true)) return;
      const saved = route.kind === "workspace" && session && !session.parentId && belongs(session);
      reuseWorkPane(w, actions.restore, saved ? session.id : undefined);
    });
    return null;
  }
  if (last?.empty && w.kind === "work") {
    enter(() => {
      workspace.setActiveTabId("");
      openWorkView(null);
    });
    return null;
  }
  if (session && belongs(session)) {
    openHere(session.id);
    return null;
  }
  if (savedDraft) {
    enter(() => restoreDraft(false));
    return null;
  }
  const tab = last?.tabId && workspaceTabsStore.getState().tabs.find((tab) => tab.id === last.tabId && tab.focusedId === last.paneId);
  if (tab && localEditor(tab, w, catalog)) {
    enter(() => actions.activateTab(tab.id));
    return null;
  }
  // Rank only sessions that the selected copy owns. A folder by itself
  // cannot identify a computer, including on ordinary unlinked rows.
  const landing = landingOf(
    explicit ? { projectId: explicit } : { workspacePath: w.path },
    sessionStore.metas().filter(belongs),
    catalog,
    seenNow(),
  );
  if (landing) {
    openHere(landing.id);
    return null;
  }

  const place = draftDestination(w, catalog, explicit !== undefined ? explicit : last?.projectId);
  if (!place && explicit === undefined && last?.projectId) {
    // An old project may no longer exist. The workspace itself is
    // still reachable, without silently starting a different chat.
    enter(() => {
      workspace.setActiveTabId("");
      openWorkView(null);
    });
    return null;
  }
  if (!place) return missing;
  if (!canOpenDraft(place, catalog)) {
    return { reason: "This project already has a draft on another computer. Open that copy to continue." };
  }
  enter(() => actions.draft(place));
  return null;
}
