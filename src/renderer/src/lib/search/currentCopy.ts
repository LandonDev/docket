import type { WorkspaceMeta } from "../tcserver/types";
import { workspaceByPath, type WorkspaceCatalog } from "../tcserver/workspaces";

export function currentCopy(selected: WorkspaceMeta, catalog: WorkspaceCatalog) {
  // Work pages and filed threads also look up the workspace by ID alone.
  if (catalog.workspaces.some(w => w.id === selected.id && w.environmentId !== selected.environmentId)) return;
  const w = workspaceByPath(catalog.workspaces, selected.path);
  return catalog.loaded && w && w.id === selected.id && w.environmentId === selected.environmentId &&
    w.kind === selected.kind && w.linkId === selected.linkId && w.sector === selected.sector ? w : undefined;
}
