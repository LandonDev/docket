import { registry } from "../../lib/connection";
import { sameProjectPath } from "../../lib/recents";
import { focusedFileTab, type WorkspaceTab } from "../../lib/layout";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceByPath, workspaceIdOf, workspaceStore, type WorkspaceCatalog } from "../../lib/tcserver/workspaces";
import { draftKeyOf, projectDrafts, type DraftPlace } from "../../lib/projectDrafts";
import { sessionStore, type SessionShell } from "../../lib/tcserver/store";

type Owner = { environmentId: string; cwd: string; projectId?: string | null; workspaceId?: string | null; scope?: string };

/** An ID on another computer, even under a linked folder, is a different destination. */
export function ownsPane(w: WorkspaceMeta, pane: Owner, catalog: WorkspaceCatalog) {
  if (pane.environmentId !== w.environmentId) return false;
  if (pane.projectId) {
    const project = catalog.projects.find(p => p.id === pane.projectId && p.environmentId === w.environmentId);
    return !!project && !project.archived && project.workspaceId === w.id;
  }
  return workspaceIdOf(pane, catalog.projects, catalog.workspaces) === w.id;
}

/** A Work page can enter a job with no tabs. The previous tab stays mounted,
 * but its composer and its read marks belong to a different workspace. */
export function foreignWorkPane(cwd: string, active: SessionShell | undefined, catalog: WorkspaceCatalog) {
  if (!active) return false;
  const workspace = workspaceByPath(catalog.workspaces, cwd);
  if (workspace?.kind !== "work") return false;
  return workspace.environmentId !== active.environmentId || workspaceIdOf(active, catalog.projects, catalog.workspaces) !== workspace.id;
}

/** A file-only editor has no session ID to establish its workspace. */
export function localEditor(tab: WorkspaceTab, workspace: WorkspaceMeta, catalog: WorkspaceCatalog) {
  const file = focusedFileTab(tab);
  if (!file || !sameProjectPath(file.cwd, workspace.path)) return false;
  if (file.environmentId) return file.environmentId === workspace.environmentId;
  return !catalog.workspaces.some(w => w.environmentId !== workspace.environmentId && sameProjectPath(w.path, workspace.path));
}

/** Path-based native controls can address only the copy that owns that path. */
export function currentCopy(selected: WorkspaceMeta, catalog: WorkspaceCatalog) {
  const w = workspaceByPath(catalog.workspaces, selected.path);
  return catalog.loaded && w && w.id === selected.id && w.environmentId === selected.environmentId &&
    w.kind === selected.kind && w.linkId === selected.linkId && w.sector === selected.sector ? w : undefined;
}

/** An explicit null means loose chat. Only a plain folder visit can infer a project. */
export function draftDestination(w: WorkspaceMeta, catalog: WorkspaceCatalog, projectId?: string | null) {
  const project = catalog.projects.find(p => !p.archived && p.environmentId === w.environmentId && p.workspaceId === w.id &&
    (projectId === undefined ? sameProjectPath(p.cwd, w.path) : p.id === projectId));
  if (projectId && !project) return null;
  return { environmentId: w.environmentId, workspaceId: w.id, projectId: project?.id ?? null, cwd: project?.cwd ?? w.path };
}

/** A shared project key can point at a different computer's unsent draft. */
export function canOpenDraft(place: DraftPlace, catalog: WorkspaceCatalog) {
  const draft = projectDrafts.get(draftKeyOf(place, catalog));
  if (!draft || sessionStore.metaOf(draft.id)) return true;
  const live = sessionStore.get(draft.id);
  return [draft, live].every(s => !s || (s.environmentId === place.environmentId &&
    s.workspaceId === place.workspaceId && (s.projectId ?? null) === place.projectId));
}

/** Bind an async open to its original session owner. A refreshed catalog
 * may replace objects without changing the destination. */
export function threadOwner(id: string, workspace?: WorkspaceMeta) {
  const read = () => sessionStore.metaOf(id) ?? sessionStore.get(id);
  const first = read();
  const env = first?.environmentId;
  const computer = env && registry.statusOf(env).lastHello?.environmentId;
  return () => {
    const session = read();
    if (!env || !session || session.environmentId !== env || session.archived) return false;
    const status = registry.statusOf(env);
    if (status.transport !== "open" || (computer && status.lastHello?.environmentId !== computer)) return false;
    const catalog = workspaceStore.getSnapshot();
    if (!workspace) return true;
    const copy = currentCopy(workspace, catalog);
    return !!copy && ownsPane(copy, session, catalog);
  };
}
