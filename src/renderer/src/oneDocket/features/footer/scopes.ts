import type { WorkspaceIdentity, WorkspaceKey } from "../../identity";
import type { WorkspaceMeta, ProjectMeta } from "../../../lib/tcserver/types";
import { workspaceByPath } from "../../../lib/tcserver/workspaces";
import type { WorkspaceRef } from "../../ports";
import { ownerTab } from "../../identity";
import { projectOfRow, type ProjectList } from "@shared/work/workspaceProjects";
import { applied, homeRepo, liveProjects, NO_PROJECT, startOf, type ProjectStart } from "../projects/filing";

export type Owner = {
  environmentId: string;
  workspaceId?: string | null;
  projectId?: string | null;
  scope?: string;
  cwd: string;
  linkFrom?: WorkspaceRef | null;
};

export type Scope = {
  key: WorkspaceKey;
  label: string;
  place: string;
  choice: string;
};

function home(work: boolean): Scope {
  const label = work ? "Work Chats" : "Chats";
  const key = work ? "workChats" : "chats";
  return { key, choice: key, label, place: label + " outside workspaces" };
}

const localKey = (env: string, id: string) => JSON.stringify([env, id]);

/** Which tab a chat belongs to, for All chats: its place, by the tab's own rule (`ownerTab`). */
export function scopeIndex(
  workspaces: readonly WorkspaceMeta[],
  projects: readonly ProjectMeta[],
  identity: WorkspaceIdentity,
  /** A job's saved project list. Once he has applied one, the job's choices are its projects. */
  listOf: (key: JobKey) => ProjectList | null | undefined = () => undefined,
) {
  const global = home(false);
  const work = home(true);
  const filed = new Map(projects.map(p => [localKey(p.environmentId, p.id), p]));
  function scopeOf(row: Owner): Scope | undefined {
    const host = row.environmentId;
    const project = row.projectId && filed.get(localKey(host, row.projectId));
    if (row.projectId && !project) return;
    let workspaceId = project ? project.workspaceId : row.workspaceId;
    if (workspaceId === undefined && row.scope !== "work") {
      const prior = workspaceByPath(workspaces, row.cwd);
      if (prior?.environmentId === host) workspaceId = prior.id;
    }
    if (!workspaceId) return row.scope === "work" ? work : global;
    const member = { host, workspaceId };
    const tab = ownerTab(identity, member, row.linkFrom);
    const group = identity.groupFor(member);
    if (!tab || !group) return;
    const list = tab.job && listOf(tab.job.key);
    // In a tab read by project the tick stands on the thread's project, or on the tab for one filed in none.
    const filedIn = applied(list) && project
      ? projectOfRow(list, identity.wireHost(host), project, group.kind === "job" ? "work" : "code") : undefined;
    const choice = applied(list) ? (filedIn && filedIn.state !== "earlier" ? filedIn.id : tab.key) : group.key;
    return { key: tab.key, choice, label: tab.label, place: tab.label + " workspace chats" };
  }

  return { scopeOf };
}
