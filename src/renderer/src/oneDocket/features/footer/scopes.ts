import type { WorkspaceIdentity, WorkspaceKey } from "../../identity";
import type { WorkspaceMeta, ProjectMeta } from "../../../lib/tcserver/types";
import { workspaceByPath } from "../../../lib/tcserver/workspaces";
import type { WorkspaceRef } from "../../ports";
import { ownerTab } from "../../identity";
import { ONE_WORDS } from "../../words";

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
  const label = work ? ONE_WORDS.chats : "Chats";
  const key = work ? "workChats" : "chats";
  return { key, choice: key, label, place: work ? label : label + " outside workspaces" };
}

const localKey = (env: string, id: string) => JSON.stringify([env, id]);

/** Which tab a chat belongs to, for All chats: its place, by the tab's own rule (`ownerTab`). */
export function scopeIndex(
  workspaces: readonly WorkspaceMeta[],
  projects: readonly ProjectMeta[],
  identity: WorkspaceIdentity,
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
    return { key: tab.key, choice: group.key, label: tab.label, place: tab.label + " workspace chats" };
  }

  return { scopeOf };
}
