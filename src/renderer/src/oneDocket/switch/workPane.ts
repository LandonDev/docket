import { sameProjectPath } from "../../lib/recents";
import { focusedFileTab, type WorkspaceTab } from "../../lib/layout";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceByPath, workspaceIdOf, type WorkspaceCatalog } from "../../lib/tcserver/workspaces";
import type { SessionShell } from "../../lib/tcserver/store";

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
