import type { SearchCatalog } from "../../../lib/search/scope";
import type { ProjectMeta } from "../../../lib/tcserver/types";
import type { WorkspaceIdentity } from "../../identity";
import { atRepoRoot, folderName } from "../project/folders";

type Repo = NonNullable<SearchCatalog["repos"]>[number];
type Project = SearchCatalog["projects"][number];
type Copy = Project["copies"][number];

// Where a project sits under a checkout, to pair one folder across copies. Which project is the repo
// itself is not asked here: that is `atRepoRoot`, the menu's rule.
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
    const roots = new Set<string>();
    const places: Project[] = [];
    for (const copy of copies) {
      const { host, environmentId, workspaceId, state } = copy;
      for (const meta of byMember.get(member(environmentId, workspaceId)) ?? []) {
        const { name, cwd, id, linkId } = meta;
        if (atRepoRoot(meta, copy)) roots.add(member(environmentId, id));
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
      if (!target || roots.has(member(target.environmentId, target.projectId))) continue;
      places.push({ ...project, label: folderName(target.cwd), copies: [target] });
    }
    // Two folders of one name are told apart by their project's, as in the repo's menu.
    for (const place of places) {
      const twin = places.filter(other => other.label === place.label).length > 1;
      const name = twin ? `${place.label} (${place.copies[0].name})` : place.label;
      destinations.projects.push({ ...place, label: name, copies: [{ ...place.copies[0], name }] });
    }
    const target = copies.find(copy => copy.state === "online");
    if (target) destinations.repos.push({ ...repo, copies: [target] });
  }
  return { repos, projects: grouped, destinations };
}
