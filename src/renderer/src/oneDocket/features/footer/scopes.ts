import { workspaceKey, type WorkspaceTab } from "../../identity";
import type { WorkspaceMeta, ProjectMeta } from "../../../lib/tcserver/types";
import { workspaceByPath, WORK_CHATS } from "../../../lib/tcserver/workspaces";
import { stripScopeKey } from "../../../lib/threadHeaderModel";
import { refKey } from "../../navigation/routes";
import type { CatalogSnapshot, Route, WorkspaceRef } from "../../ports";

export type Owner = {
  environmentId: string;
  workspaceId?: string | null;
  projectId?: string | null;
  scope?: string;
  cwd: string;
};

export type Scope = {
  key: string;
  label: string;
  place: string;
  route: Route;
  copy?: WorkspaceRef;
  workspaceKey?: WorkspaceTab["key"];
};

function home(work: boolean): Scope {
  const label = work ? "Work Chats" : "Chats";
  return {
    key: stripScopeKey(undefined, work ? WORK_CHATS : null),
    label,
    place: work ? "Work Chats outside workspaces" : "Chats outside workspaces",
    route: { version: 2, kind: "chats", workspaceKey: work ? "workChats" : "chats" },
  };
}

const localKey = (env: string, id: string) => JSON.stringify([env, id]);

/** Use native IDs for opening, even when several copies share one strip. */
export function scopeIndex(
  workspaces: readonly WorkspaceMeta[],
  projects: readonly ProjectMeta[],
  host: (env: string) => string,
  catalog?: CatalogSnapshot,
) {
  const global = home(false);
  const work = home(true);
  const loose = new Map<string, Scope>();
  const filed = new Map<string, Scope>();
  const byCopy = new Map<string, Scope>();
  const groups = new Map(catalog?.workspaces.flatMap((group) => group.copies.map((c) => [refKey(c), group] as const)));
  for (const w of workspaces) {
    const copy = { host: host(w.environmentId), workspaceId: w.id };
    const scope: Scope = {
      key: localKey(w.environmentId, stripScopeKey(undefined, w.id)),
      workspaceKey: workspaceKey(w, copy.host),
      label: w.name,
      place: w.name + " workspace chats",
      copy,
      route: { version: 2, kind: "chats", workspaceKey: workspaceKey(w, copy.host) },
    };
    loose.set(localKey(w.environmentId, w.id), scope);
    byCopy.set(refKey(copy), scope);
  }
  for (const p of projects) {
    const workspace = loose.get(localKey(p.environmentId, p.workspaceId));
    if (!workspace?.copy || !workspace.workspaceKey) continue;
    const copy = workspace.copy;
    filed.set(localKey(p.environmentId, p.id), {
      key: p.linkId ? stripScopeKey(p, null) : localKey(p.environmentId, stripScopeKey(p, null)),
      label: p.name,
      place: p.name + " in " + workspace.label,
      route: { version: 2, kind: "workspace", workspaceKey: workspace.workspaceKey, projectId: p.id },
      copy,
    });
  }
  function scopeOf(row: Owner) {
    if (row.projectId) return filed.get(localKey(row.environmentId, row.projectId));
    if (row.workspaceId) return loose.get(localKey(row.environmentId, row.workspaceId));
    if (row.scope === "work") return work;
    // Only rows from before workspace IDs may take their scope from a folder.
    if (row.workspaceId === undefined) {
      const w = workspaceByPath(workspaces, row.cwd);
      if (w) return loose.get(localKey(row.environmentId, w.id));
    }
    return global;
  }

  function choices(active: Scope, workOn: boolean) {
    const result = workOn ? [global, work] : [global];
    if (!active.copy) return result;
    const key = refKey(active.copy);
    const group = groups.get(key);
    const job = group?.job && byCopy.get(refKey(group.job));
    if (job && workOn) result.push(job);
    const here = byCopy.get(key);
    if (here && here !== job) result.push(here);
    for (const p of projects) {
      if (p.archived) continue;
      const scope = filed.get(localKey(p.environmentId, p.id));
      if (scope?.copy && refKey(scope.copy) === key) result.push(scope);
    }
    return result;
  }

  return { scopeOf, choices };
}
