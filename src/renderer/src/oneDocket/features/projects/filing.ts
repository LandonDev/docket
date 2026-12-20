import { projectOfRow, type ProjectList, type WorkspaceProject } from "@shared/work/workspaceProjects";
import type { CodeGroup, WorkspaceIdentity } from "../../identity";

// How the window reads a workspace's saved project list (docs/agents/work-projects.md "Workspace projects on the
// job home"): which project a thread is of, where a project stands in the column, and which repo's image leads it.

/** The workspace's own section and choice: threads filed in no project. */
export const NO_PROJECT = "No project";

/**
 * Where a project stands in the side column: with the live ones, on the one quiet line under them, under Show
 * finished, or out of the column. The host's list says active, done, archived and earlier. Paused and backlog are
 * LifeOS's words, read here so a list that carries them needs no change in the window.
 */
export type Band = "live" | "paused" | "finished" | "earlier";
export function bandOf(state: string): Band {
  if (state === "active") return "live";
  if (state === "paused" || state === "backlog") return "paused";
  return state === "earlier" ? "earlier" : "finished";
}

/** He has applied a list for the workspace: until then its column reads by repo, as before. */
export const applied = (list: ProjectList | null | undefined): list is ProjectList =>
  !!list?.projects.some(project => project.state !== "earlier");

/** The projects he can start a thread in, in the list's order. */
export const liveProjects = (list: ProjectList) => list.projects.filter(project => bandOf(project.state) === "live");

type Groups = Pick<WorkspaceIdentity, "groups" | "groupFor" | "wireHost">;

/** A project's home repo as this window knows it: by its link, else the home's own row. None for a project with no code. */
export function homeRepo(identity: Groups, list: ProjectList, homeLinkId: string | null): CodeGroup | undefined {
  if (!homeLinkId) return;
  const linked = identity.groups.get(`code:${homeLinkId}`);
  if (linked?.kind === "code") return linked;
  const repo = list.repos.find(each => each.homeLinkId === homeLinkId);
  const own = repo?.workspaceId ? identity.groupFor({ host: list.host, workspaceId: repo.workspaceId }) : undefined;
  return own?.kind === "code" ? own : undefined;
}

export type ProjectRow = {
  id: string;
  environmentId: string;
  workspaceId: string;
  linkId?: string | null;
  lifeosProjectId?: string | null;
};

/**
 * The project of a thread, by the row it is filed in (`projectOfRow`). A row in the job's own workspace is a
 * LifeOS mirror; one in a repo is a code row. A thread with no row sits at the workspace.
 */
export function filer(list: ProjectList, rows: readonly ProjectRow[], identity: Groups) {
  const byId = new Map(rows.map(row => [JSON.stringify([row.environmentId, row.id]), row]));
  const found = new Map<ProjectRow, WorkspaceProject | undefined>();
  return (thread: { environmentId: string; projectId?: string | null }): WorkspaceProject | undefined => {
    const row = thread.projectId ? byId.get(JSON.stringify([thread.environmentId, thread.projectId])) : undefined;
    if (!row) return;
    if (!found.has(row)) {
      const host = identity.wireHost(row.environmentId);
      const kind = identity.groupFor({ host, workspaceId: row.workspaceId })?.kind === "job" ? "work" : "code";
      found.set(row, projectOfRow(list, host, row, kind));
    }
    return found.get(row);
  };
}

export type Filing = { list: ProjectList; of: ReturnType<typeof filer> };
