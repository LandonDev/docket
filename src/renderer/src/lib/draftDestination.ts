import { sameProjectPath } from "./recents";
import type { WorkspaceMeta } from "./tcserver/types";
import type { WorkspaceCatalog } from "./tcserver/workspaces";

/** An explicit null means loose chat. Only a plain folder visit can infer a project. */
export function draftDestination(w: WorkspaceMeta, catalog: WorkspaceCatalog, projectId?: string | null) {
  const matches = catalog.projects.filter(p => !p.archived && p.environmentId === w.environmentId && p.workspaceId === w.id &&
    (projectId === undefined ? sameProjectPath(p.cwd, w.path) : p.id === projectId));
  if (matches.length > 1 || (projectId && !matches.length)) return null;
  const project = matches[0];
  return { environmentId: w.environmentId, workspaceId: w.id, projectId: project?.id ?? null, cwd: project?.cwd ?? w.path };
}

export function linkedDestination(w: WorkspaceMeta, catalog: WorkspaceCatalog, projectId: string | null) {
  let place = draftDestination(w, catalog, projectId);
  if (!place && projectId && w.linkId) {
    // The native folder remembers one project across linked computers.
    // Resolve that selection only through an unambiguous linked project.
    const sources = catalog.projects.filter(p => p.id === projectId && !p.archived &&
      catalog.workspaces.some(other => other.id === p.workspaceId && other.environmentId === p.environmentId && other.linkId === w.linkId));
    const source = sources.length === 1 ? sources[0] : undefined;
    if (!source) return null;
    const twins = catalog.projects.filter(p => !p.archived && p.workspaceId === w.id && p.environmentId === w.environmentId &&
      source.linkId && p.linkId === source.linkId);
    if (twins.length !== 1) return null;
    place = draftDestination(w, catalog, twins[0]!.id);
  }
  return place;
}
