import type { SearchCatalog } from "../../../lib/search/scope";
import type { ProjectMeta } from "../../../lib/tcserver/types";
import type { WorkspaceIdentity } from "../../identity";
import { folderName } from "../project/folders";

type Repo = NonNullable<SearchCatalog["repos"]>[number];
type Project = SearchCatalog["projects"][number];
type Copy = Project["copies"][number];

function folder(root: string, cwd: string) {
  const clean = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");
  const base = clean(root);
  const path = clean(cwd);
  if (path === base) return "";
  if (!path.startsWith(base + "/")) return;
  const relative = path.slice(base.length + 1);
  if (!relative.split("/").includes("..")) return relative;
}

// Keep all copies for file search. The destination list holds each repo once and
// each other folder once, on one reachable copy, leader first as in the workspace.
export function searchScope(identity: WorkspaceIdentity, projects: readonly ProjectMeta[], online: (env: string) => boolean) {
  const repos: Repo[] = [];
  const grouped: Project[] = [];
  const destinations: { repos: Repo[]; projects: Project[] } = { repos: [], projects: [] };
  const byMember = new Map<string, ProjectMeta[]>();
  const member = (env: string, id: string) => JSON.stringify([env, id]);
  for (const project of projects) {
    if (project.archived) continue;
    const key = member(project.environmentId, project.workspaceId);
    const rows = byMember.get(key) ?? [];
    rows.push(project);
    byMember.set(key, rows);
  }
  for (const group of identity.groups.values()) {
    if (group.kind !== "code") continue;
    const copies = group.copies.map(({ environmentId, id, path }) => ({
      host: identity.wireHost(environmentId), workspaceId: id, environmentId, path,
      name: group.label, state: online(environmentId) ? "online" : "offline",
    }));
    const repo = { key: [group.key], label: group.label, copies };
    repos.push(repo);
    const groups = new Map<string, Copy[]>();
    for (const copy of copies) {
      const { host, environmentId, workspaceId, state } = copy;
      for (const { name, cwd, id, linkId } of byMember.get(member(environmentId, workspaceId)) ?? []) {
        const relative = folder(copy.path, cwd);
        // A worktree outside the checkout needs an explicit link.
        const key = JSON.stringify(linkId ? [group.key, "link", linkId] : relative !== undefined
          ? [group.key, "folder", relative] : [group.key, "native", host, id]);
        const rows = groups.get(key) ?? [];
        rows.push({ host, workspaceId, environmentId, projectId: id, name, cwd, archived: false, state });
        groups.set(key, rows);
      }
    }
    for (const [key, rows] of groups) {
      const project = { key: [key], kind: "code", label: rows[0].name, copies: rows };
      grouped.push(project);
      const target = rows.find(row => row.state === "online");
      // A project at the repo's own folder is the repo: only another folder is a place of its own, by its folder's name.
      if (!target || copies.some(c => c.environmentId === target.environmentId && c.workspaceId === target.workspaceId &&
          folder(c.path, target.cwd) === "")) continue;
      const name = folderName(target.cwd);
      destinations.projects.push({ ...project, label: name, copies: [{ ...target, name }] });
    }
    const target = copies.find(copy => copy.state === "online");
    if (target) destinations.repos.push({ ...repo, copies: [target] });
  }
  return { repos, projects: grouped, destinations };
}
