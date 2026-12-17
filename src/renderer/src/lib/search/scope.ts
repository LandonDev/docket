import { capsMay } from "../linkMay";
import type { SearchHit } from "@shared/work/search";
import type { ProjectHit } from "../appSearch";
import type { EnvironmentStatus } from "../connection/types";
import { fuzzyMatch } from "../fuzzy";
import type { ProjectPair } from "../projectPairs";
import type { WorkspaceMeta } from "../tcserver/types";

export type NativeTarget = { host: string; workspaceId: string; projectId?: string | null };
type Copy = { host: string; workspaceId: string; environmentId: string; name: string; state: string; reason?: string };
type Group<T> = { key: readonly unknown[]; label: string; archived?: boolean; copies: readonly T[] };
type Project = Group<Copy & { projectId: string; cwd: string; archived: boolean }> & { kind: string };
export type SearchCatalog = {
  repos?: readonly Group<Copy & { path: string }>[];
  projects: readonly Project[];
  nativeProjects?: readonly Project[];
};

export function permitted(status: EnvironmentStatus | undefined, work = false) {
  return status?.transport === "open" && !!status.lastHello && capsMay(status.lastHello, work ? "work.search.query" : "session.search");
}

export type SearchLocation = { environmentId?: string; workspaceId?: string; projectId?: string | null };
export type WorkResult = { kind: "work"; id: string; host: string; hit: SearchHit; workspace: WorkspaceMeta };
export type ProjectResult = ProjectHit & { target: NativeTarget };

// Use only the catalog's validated groups. A local project can share its
// parent's cwd, so picking a checkout by longest path alone is unsafe.
export function checkoutPairs(catalog: SearchCatalog | undefined, location: SearchLocation, cwd: string): ProjectPair[] {
  if (!catalog || !location.workspaceId) return [];
  const { environmentId, workspaceId, projectId } = location;
  const here = (copy: { environmentId: string; workspaceId: string }) =>
    copy.environmentId === environmentId && copy.workspaceId === workspaceId;
  const repo = catalog.repos?.find((r) => !r.archived && r.copies.some(here));
  if (!repo) return [];
  const row = projectId
    ? (catalog.nativeProjects ?? catalog.projects).find(
        (p) =>
          p.kind === "code" && !p.archived && p.copies.some((c) => here(c) && c.projectId === projectId && !c.archived && c.cwd === cwd),
      )
    : repo.copies.some((c) => here(c) && c.path === cwd)
      ? repo
      : undefined;
  if (!row) return [];
  const members = row.copies
    .filter((c) => !c.reason && !("archived" in c && c.archived) && c.state === "online")
    .map((c) => ({ environmentId: c.environmentId, cwd: "cwd" in c ? c.cwd : c.path, name: c.name }));
  return members.some((c) => c.environmentId === environmentId && c.cwd === cwd)
    ? [{ id: JSON.stringify(row.key), name: row.label, members }]
    : [];
}

export function projectResults(catalog: SearchCatalog | undefined, host: string, text: string): ProjectResult[] {
  if (!catalog) return [];
  const hits: ProjectResult[] = [];
  const add = (target: NativeTarget, path: string, name: string) => {
    const match = text ? fuzzyMatch(text, name) : null;
    if (text && !match) return;
    hits.push({
      kind: "project",
      id: JSON.stringify(["project", target.host, target.workspaceId, target.projectId]),
      target,
      host,
      path,
      name,
      score: match?.score ?? 0,
      positions: match?.positions ?? [],
    });
  };
  for (const row of catalog.repos ?? []) {
    if (row.archived) continue;
    for (const c of row.copies)
      if (c.environmentId === host && c.state === "online") add({ host: c.host, workspaceId: c.workspaceId }, c.path, c.name);
  }
  for (const row of catalog.nativeProjects ?? catalog.projects) {
    if (row.archived || row.kind !== "code") continue;
    for (const c of row.copies)
      if (c.environmentId === host && c.state === "online" && !c.archived)
        add({ host: c.host, workspaceId: c.workspaceId, projectId: c.projectId }, c.cwd, c.name);
  }
  return hits;
}
