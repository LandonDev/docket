import type { SearchCatalog } from "../../../lib/search/scope";
import type { ProjectMeta } from "../../../lib/tcserver/types";
import type { WorkspaceIdentity } from "../../identity";

// SearchView needs the native path of each checkout. Only the workspace
// identity and a matching project stamp may put two paths in one search.
export function searchScope(identity: WorkspaceIdentity, projects: readonly ProjectMeta[], online: (env: string) => boolean): SearchCatalog {
  const repos: NonNullable<SearchCatalog["repos"]>[number][] = [];
  const groups = new Map<string, SearchCatalog["projects"][number]["copies"][number][]>();
  for (const group of identity.groups.values()) {
    if (group.kind !== "code") continue;
    const copies = group.copies.map(({ environmentId, id, path }) => ({
      host: identity.wireHost(environmentId), workspaceId: id, environmentId, path,
      name: group.label, state: online(environmentId) ? "online" : "offline",
    }));
    repos.push({ key: [group.key], label: group.label, copies });
  }
  for (const project of projects) {
    if (project.archived) continue;
    const { environmentId, workspaceId, name, cwd, id, linkId } = project;
    const host = identity.wireHost(environmentId);
    const group = identity.groupFor({ host, workspaceId });
    if (group?.kind !== "code") continue;
    const key = JSON.stringify(linkId ? [group.key, linkId] : [group.key, host, id]);
    const rows = groups.get(key) ?? [];
    rows.push({ host, workspaceId, environmentId, projectId: id, name, cwd, archived: false,
      state: online(environmentId) ? "online" : "offline" });
    groups.set(key, rows);
  }
  return {
    repos,
    projects: [...groups].map(([key, copies]) => ({ key: [key], kind: "code", label: copies[0].name, copies })),
  };
}
