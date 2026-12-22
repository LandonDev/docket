import type { WorkspaceProject } from "@shared/work/workspaceProjects";
import { loadToast } from "../../../components/ui/toaster";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { choose, stillChosen, workStartPort } from "../../../lib/workSwitch";
import type { JobGroup, WorkspaceIdentity } from "../../identity";
import type { Route } from "../../navigation/routes";
import { applied, bandOf, filer, startOf } from "../projects/filing";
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

/** Whether a project has somewhere to start a thread: a repo, or a LifeOS project to mirror in the workspace. */
export function startable(identity: Identity, job: JobGroup, project: WorkspaceProject): boolean {
  const list = listed(job.key).list;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  return !!list && !!startOf(list, project, projects, workspaces, identity, job.home);
}

const connected = (env: string) => !!registry.link(env)?.connected;

/**
 * Start a thread of a flipped job, in `project` or at the workspace. False where it cannot start here (no shell
 * port, the place out of reach): the caller's own door then runs and reports it.
 */
export function startThread(identity: Identity, job: JobGroup, project?: WorkspaceProject): boolean {
  const start = workStartPort.get();
  const home = job.home;
  if (!start || !home) return false;
  const open = (projectId: string | null, path: string, pin: boolean) => {
    choose();
    const draft = start(projectId, path);
    if (pin) rememberOrigin(draft, job.key);
  };
  const list = listed(job.key).list;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const at = project && list ? startOf(list, project, projects, workspaces, identity, home) : undefined;
  if (!at) {
    if (!connected(home.environmentId)) return false;
    open(null, home.path, false);
    return true;
  }
  if (at.kind === "row") {
    if (!connected(at.environmentId)) return false;
    open(at.projectId, at.path, !(at.environmentId === home.environmentId && at.path === home.path));
    return true;
  }
  if (at.kind === "repo") {
    // The repo's draft files itself in the repo's home project (project/home.ts); the pin keeps it this job's.
    if (!at.repo.copies.some(w => connected(w.environmentId))) return false;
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

/** New thread's words: "New thread in <project>" where `oneDoor` starts in one, else "New thread". */
export function useDoorLabel(identity: Identity, route: Route): string {
  const place = useSyncExternalStore(onPlaces, () => doorPlace(identity, route));
  return place ? `New thread in ${place}` : "New thread";
}

export function oneDoor(identity: Identity, route: Route): boolean {
  const job = flippedJob(identity, "workspaceKey" in route ? route.workspaceKey : undefined);
  if (!job) return false;
  const shown = route.kind === "thread" ? sessionStore.metaOf(route.thread.sessionId) : undefined;
  return startThread(identity, job, projectOf(identity, job, shown));
}
