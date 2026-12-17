import { isWebMode } from "../../lib/native";
import { registry } from "../../lib/connection";
import { landingOf, seenNow } from "../../lib/projectLanding";
import { changePlace } from "../../lib/placeScheme";
import { loadArchivedProjects, normalizeProjectPath } from "../../lib/recents";
import { currentCopy } from "../../lib/search/currentCopy";
import { sessionStore } from "../../lib/tcserver/store";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceByPath, workspaceIdOf, workspaceStore, WORK_CHATS } from "../../lib/tcserver/workspaces";
import { returnFor } from "../../lib/workReturn";
import { choose, openWorkView, stillChosen, workSwitch, workViewNow } from "../../lib/workSwitch";
import { shell, type ShellState } from "../../stores/shell";
import { WORK_VIEWS, type WorkViewId } from "../../work/views/registry";
import type { WorkspaceIdentity } from "../identity";
import { hostOf, provisional } from "./host";
import { tabFor } from "./workspaces";
import { pageOf, record, type Place, type Route, type ThreadRef, type Utility, type WorkspaceKey } from "./routes";

export interface Actions {
  onSelectProject(path: string, after?: () => void): void;
  onSelectProjectCard?(projectId: string | null): void;
  onNewChat?(projectId: string | null): void;
  thread(id: string, anchor?: number, choice?: number): Promise<void>;
  chats(): void;
  workChats(): void;
  back(): void;
  newThread(): void;
  activateTab(id: string): void;
}

function online(env: string) {
  return registry.holds(env) && registry.statusOf(env).transport === "open";
}

function environment(ref: ThreadRef, local: string | null) {
  return registry.environmentsSnapshot().find(e => hostOf(e.id, registry.statusOf(e.id), local) === ref.host);
}

export function loadThreadOwner(ref: ThreadRef, local: string | null): Promise<boolean> | null {
  if (sessionStore.metaOf(ref.sessionId) || sessionStore.get(ref.sessionId) || provisional(ref.host)) return null;
  const env = environment(ref, local);
  if (!env || !online(env.id)) return null;
  return sessionStore.ensureMeta(ref.sessionId, env.id).then(
    meta => meta?.environmentId === env.id,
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

type Destination = Exclude<Route, { kind: "overview" }>;
type ThreadRoute = Extract<Route, { kind: "thread" }>;

function checkThread(route: ThreadRoute, local: string | null, identity: WorkspaceIdentity): Failure | null {
  const ref = route.thread;
  const session = sessionStore.metaOf(ref.sessionId) ?? sessionStore.get(ref.sessionId);
  const env = session?.environmentId ?? environment(ref, local)?.id;
  if (!env || hostOf(env, registry.statusOf(env), local) !== ref.host) return missing;
  if (!online(env)) return { reason: "This thread is out of reach.", environmentId: env };
  if (!session || session.archived) return missing;
  const catalog = workspaceStore.getSnapshot();
  const id = workspaceIdOf(session, catalog.projects, catalog.workspaces);
  const target = route.target;
  if (target && (target.host !== ref.host || id !== target.workspaceId ||
      (target.projectId !== undefined && target.projectId !== (session.projectId ?? null)))) return missing;
  if (id && id !== WORK_CHATS) {
    const member = { host: ref.host, workspaceId: id };
    const group = identity.groupFor(member);
    const row = group?.copies.find(w => w.environmentId === env && w.id === id);
    if (!row || (row.kind === "work" && !workSwitch.hosts().has(env))) return missing;
    if (route.workspaceKey && tabFor(identity, member, sessionStore.metaOf(ref.sessionId)?.linkFrom)?.key !== route.workspaceKey) return missing;
  } else if (session.workspaceId || session.projectId || (route.workspaceKey && route.workspaceKey !== (id === WORK_CHATS ? "workChats" : "chats"))) return missing;
  return null;
}

export function openRoute(
  route: Destination,
  actions: Actions,
  local: string | null,
  recall: (key: WorkspaceKey) => Place | undefined,
  snapshot: () => WorkspaceIdentity,
  lateFailure?: (issue: Failure) => void,
): Failure | null {
  if (route.kind === "utility") {
    if (route.utility === "masters" && isWebMode()) return missing;
    if (!workSwitch.anyOn() && ["outbox", "today", "projects", "review"].includes(route.utility)) return missing;
    choose();
    shell.closeOverlays();
    utilities[route.utility]();
    return null;
  }
  if (route.kind === "thread") {
    const issue = checkThread(route, local, snapshot());
    if (!issue) void actions.thread(route.thread.sessionId, route.anchor);
    return issue;
  }
  const key = route.workspaceKey;
  if (key === "chats" || key === "workChats") {
    if (key === "workChats" && !workSwitch.anyOn()) return missing;
    if (key === "workChats") actions.workChats();
    else actions.chats();
    return null;
  }

  // The shell runs a nested changePlace within this same commit. Re-read the
  // leader and home here, after the old picture, before touching the pane.
  const mine = choose();
  const before = workViewNow();
  let deferred = false;
  let issue: Failure | null = null;
  changePlace(key.startsWith("job:") ? "work" : "code", () => {
    if (!stillChosen(mine, before, before?.workspaceId ?? "")) return;
    issue = enter(snapshot());
    if (deferred && issue) lateFailure?.(issue);
  });
  deferred = true;
  return issue;

  function enter(identity: WorkspaceIdentity): Failure | null {
    if (route.kind !== "workspace" && route.kind !== "page" && route.kind !== "chats") return missing;
    if (key === "chats" || key === "workChats") return missing;
    const resolved = identity.moves.get(key) ?? key;
    const group = identity.groups.get(resolved);
    if (!group) return missing;
    const row = group.kind === "job" ? group.home : group.leader;
    if (!row) return { reason: "This job is out of reach.", environmentId: group.copies.length === 1 ? group.copies[0]?.environmentId : undefined };
    const catalog = workspaceStore.getSnapshot();
    const path = normalizeProjectPath(row.path);
    if (loadArchivedProjects().some(item => item.path === path)) return missing;
    const owner = workspaceByPath(catalog.workspaces, path);
    if (!owner || !group.copies.includes(owner)) return missing;
    if (group.kind === "job" && !currentCopy(row, catalog)) return missing;
    if (!group.copies.some(copy => online(copy.environmentId))) {
      return { reason: "This workspace is out of reach.", environmentId: row.environmentId };
    }

    const projectId = route.kind === "workspace" ? route.projectId : undefined;
    if (projectId && !catalog.projects.some(p => p.id === projectId && !p.archived &&
      group.copies.some(w => w.id === p.workspaceId && w.environmentId === p.environmentId))) return missing;
    const saved = route.kind === "workspace" && !projectId ? recall(resolved) : undefined;
    const page = pageOf(route.kind === "page" ? route.page : saved?.page);
    if (route.kind === "page" && (!page || !allowedPage(row, page.view))) return missing;
    if (page && allowedPage(row, page.view)) {
      const task = route.kind === "workspace" && page.view === "tasks" && returnFor(row).places?.tasks;
      if (record(task)) {
        if (typeof task.task === "string") page.task = task.task;
        else delete page.task;
      }
      actions.onSelectProject(path, () => openWorkView({ ...page, workspaceId: row.id, view: WORK_VIEWS[page.view as WorkViewId].id }));
    } else if (projectId) {
      actions.onSelectProject(path, () => actions.onSelectProjectCard?.(projectId));
    } else if (route.kind === "chats") {
      const loose = sessionStore.metas().filter(m => !m.projectId && online(m.environmentId) &&
        group.copies.some(w => w.environmentId === m.environmentId && w.id === workspaceIdOf(m, catalog.projects, catalog.workspaces)));
      const landing = landingOf({ workspacePath: path }, loose, catalog, seenNow());
      if (landing) void actions.thread(landing.id);
      else actions.onSelectProject(path, () => actions.onNewChat?.(null));
    } else {
      // A saved thread may have given way to running or unread work.
      // Only the native rail knows which session should win this press.
      actions.onSelectProject(path);
    }
    return null;
  }
}
