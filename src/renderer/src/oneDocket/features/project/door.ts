import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { loadToast } from "../../../components/ui/toaster";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceByPath, workspaceStore, type WorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { choose, stillChosen, workStartPort } from "../../../lib/workSwitch";
import type { CodeGroup, JobGroup, WorkspaceIdentity } from "../../identity";
import type { Route } from "../../navigation/routes";
import { applied, bandOf, filer, startOf, type ProjectStart } from "../projects/filing";
import { useSyncExternalStore } from "react";
import { listed, subscribe as onProjects } from "../projects/store";
import { readOneKind, subscribeOneKind } from "./oneKind";
import { rememberOrigin } from "./draftOrigin";

// New thread in a flipped workspace (docs/agents/one-docket.md): one door, no kind asked. A thread in a
// project starts in the project's repo, or with none for a project that has no repo; any other starts at the
// workspace. The job's home stamps its kind at birth (one-kind-of-thread.md).

type Identity = Pick<WorkspaceIdentity, "tabs" | "groups" | "groupFor" | "wireHost">;
type Thread = { environmentId: string; projectId?: string | null };

/** A job's live project a thread is filed in, by the job's applied list. None for a thread in no project. */
export function projectOf(identity: Identity, job: JobGroup, thread: Thread | null | undefined): WorkspaceProject | undefined {
  const list = listed(job.key).list;
  if (!thread || !applied(list)) return;
  const project = filer(list, workspaceStore.getSnapshot().projects, identity)(thread);
  return project && bandOf(project.state) !== "earlier" ? project : undefined;
}

/** The job of a flipped workspace's tab, or none: then New thread is today's door. */
export function flippedJob(identity: Pick<WorkspaceIdentity, "tabs">, key: string | undefined): JobGroup | undefined {
  const job = key ? identity.tabs.find(tab => tab.key === key)?.job : undefined;
  return job && readOneKind(job.key) ? job : undefined;
}

/** Where a press starts a thread: a project, a repo of a workspace read by repo, or with none the workspace itself. */
type Place = WorkspaceProject | CodeGroup;
type Catalog = Pick<WorkspaceCatalog, "projects" | "workspaces">;

const startIn = (identity: Identity, list: ProjectList | null | undefined, place: Place | undefined, { projects, workspaces }: Catalog, home: JobGroup["home"]): ProjectStart | undefined =>
  !place ? undefined : "copies" in place ? { kind: "repo", repo: place } : list ? startOf(list, place, projects, workspaces, identity, home) : undefined;

/** The computers a start can run on: one in reach is enough. None for a repo whose folder opens another workspace. */
function hostsOf(at: ProjectStart | undefined, home: NonNullable<JobGroup["home"]>, { workspaces }: Catalog): string[] {
  if (at?.kind !== "repo") return [at?.kind === "row" ? at.environmentId : home.environmentId];
  const { copies, leader } = at.repo;
  const opened = workspaceByPath(workspaces, leader.path);
  return copies.some(copy => copy.id === opened?.id && copy.environmentId === opened.environmentId) ? copies.map(copy => copy.environmentId) : [];
}

/**
 * Whether `startThread` can start a thread there now: the place has somewhere to start, on a computer in reach. A
 * heading's + and its menu's New thread are drawn on this one answer, from what the column holds.
 */
export function startable(
  identity: Identity, job: JobGroup, place: Place | undefined,
  held: Catalog & { list: ProjectList | null | undefined; reaches(environmentId: string): boolean },
): boolean {
  const at = startIn(identity, held.list, place, held, job.home);
  return !!job.home && (!place || !!at) && hostsOf(at, job.home, held).some(held.reaches);
}

const connected = (env: string) => !!registry.link(env)?.connected;

/**
 * Start a thread of a job, in `place` or at the workspace. False where it cannot start here (no shell
 * port, the place out of reach): the caller's own door then runs and reports it.
 */
export function startThread(identity: Identity, job: JobGroup, place?: Place): boolean {
  const start = workStartPort.get();
  const home = job.home;
  if (!start || !home) return false;
  const open = (projectId: string | null, path: string, pin: boolean) => {
    choose();
    const draft = start(projectId, path);
    if (pin) rememberOrigin(draft, job.key);
  };
  const catalog = workspaceStore.getSnapshot();
  const at = startIn(identity, listed(job.key).list, place, catalog, home);
  if (!hostsOf(at, home, catalog).some(connected)) return false;
  if (!at) {
    open(null, home.path, false);
    return true;
  }
  if (at.kind === "row") {
    open(at.projectId, at.path, !(at.environmentId === home.environmentId && at.path === home.path));
    return true;
  }
  if (at.kind === "repo") {
    // The repo's draft files itself in the repo's home project (project/home.ts); the pin keeps it this job's.
    open(null, at.repo.leader.path, true);
    return true;
  }
  const link = registry.link(home.environmentId);
  if (!link?.connected) return false;
  const asked = choose();
  void link.request<{ id: string }>("work.project.open", { workspaceId: home.id, lifeosProjectId: at.lifeosProjectId, name: at.name })
    .then(async mirror => {
      await workspaceStore.refresh(link);
      // He went elsewhere while the mirror was made: his later choice stands.
      if (stillChosen(asked, null, home.id)) open(mirror.id, home.path, false);
    })
    .catch(error => void loadToast().then(toast => toast(dialogErrorWords(error, at.name) || "Couldn’t start a thread in " + at.name)));
  return true;
}

/** The window's New thread in a flipped workspace: in the project of the thread on screen. False when not flipped. */
/** Where New thread starts, for its tip and name: the shown thread's project in a flipped workspace, else none. */
export function doorPlace(identity: Identity, route: Route): string | undefined {
  const job = flippedJob(identity, "workspaceKey" in route ? route.workspaceKey : undefined);
  if (!job) return;
  const shown = route.kind === "thread" ? sessionStore.metaOf(route.thread.sessionId) : undefined;
  return projectOf(identity, job, shown)?.name;
}

// His limit moves the door too: switched on, or read back as stored, the name falls to plain "New thread" at once.
const onPlaces = (listener: () => void) => {
  const a = onProjects(listener);
  const b = workspaceStore.subscribe(listener);
  const c = subscribeOneKind(listener);
  return () => { a(); b(); c(); };
};

/** New thread's words: "New thread in <project>" where it starts in one, else "New thread". */
export const doorWords = (place?: string) => (place ? `New thread in ${place}` : "New thread");

/** The window's own New thread, in the words of where `oneDoor` starts. */
export function useDoorLabel(identity: Identity, route: Route): string {
  return doorWords(useSyncExternalStore(onPlaces, () => doorPlace(identity, route)));
}

export function oneDoor(identity: Identity, route: Route): boolean {
  const job = flippedJob(identity, "workspaceKey" in route ? route.workspaceKey : undefined);
  if (!job) return false;
  const shown = route.kind === "thread" ? sessionStore.metaOf(route.thread.sessionId) : undefined;
  return startThread(identity, job, projectOf(identity, job, shown));
}
