import type { CodeGroup, JobKey, WorkspaceIdentity, WorkspaceKey, WorkspaceTab } from "../../identity";
import type { WorkspaceMeta, ProjectMeta } from "../../../lib/tcserver/types";
import { workspaceByPath } from "../../../lib/tcserver/workspaces";
import type { Route, WorkspaceRef } from "../../ports";
import { ownerTab } from "../../identity";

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
export type Choice = {
  jobKey?: JobKey;
  key: string;
  label: string;
  description?: string;
  /** The repo a choice starts in, inside a tab of several projects. */
  project?: CodeGroup;
  route: Extract<Route, { kind: "workspace" | "chats" }>;
};

function home(work: boolean) {
  const label = work ? "Work Chats" : "Chats";
  const key = work ? "workChats" : "chats";
  return {
    key, choice: key, label, place: label + " outside workspaces",
    route: { version: 2, kind: "chats", workspaceKey: key },
  } as const;
}

const localKey = (env: string, id: string) => JSON.stringify([env, id]);

const projectKey = (code: WorkspaceKey, p: ProjectMeta) =>
  JSON.stringify([code, p.linkId || localKey(p.environmentId, p.id)]);

/** All open panes in a tab share a strip. Only a new draft needs a
 * particular repo or project, and the shell still picks its copy. */
export function scopeIndex(
  workspaces: readonly WorkspaceMeta[],
  projects: readonly ProjectMeta[],
  identity: WorkspaceIdentity,
) {
  const global = home(false);
  const work = home(true);
  const filed = new Map(projects.map(p => [localKey(p.environmentId, p.id), p]));
  const tabs = new Map<WorkspaceKey, WorkspaceTab>(identity.tabs.map(tab => [tab.key, tab]));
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
    const choice = project && group.kind === "code" ? projectKey(group.key, project) : group.key;
    return { key: tab.key, choice, label: tab.label, place: tab.label + " workspace chats" };
  }

  function choices(active: Scope, workOn: boolean): Choice[] {
    const tab = tabs.get(active.key);
    const result: Choice[] = [];
    if (tab) {
      result.push({
        key: tab.key, label: tab.label,
        route: { version: 2, kind: "chats", workspaceKey: tab.key },
      });
      const several = !!tab.job || tab.code.length > 1;
      for (const code of tab.code) {
        const seen = new Set<string>();
        for (const p of projects) {
          if (p.archived || identity.groupFor({ host: p.environmentId, workspaceId: p.workspaceId }) !== code) continue;
          const key = projectKey(code.key, p);
          if (seen.has(key)) continue;
          seen.add(key);
          result.push({
            key, jobKey: tab.job?.key, project: several ? code : undefined, label: p.name, description: tab.job && p.name !== code.label ? code.label : undefined,
            route: { version: 2, kind: "workspace", workspaceKey: code.key, projectId: p.id },
          });
        }
        // A repo without a project still has its own loose draft.
        if (tab.job && !seen.size) result.push({
          key: code.key, jobKey: tab.job.key, project: code, label: code.label,
          route: { version: 2, kind: "chats", workspaceKey: code.key },
        });
      }
    }
    result.push(global);
    if (workOn) result.push(work);
    return result;
  }

  return { scopeOf, choices };
}
