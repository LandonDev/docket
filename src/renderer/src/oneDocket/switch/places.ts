import { changePlace } from "../../lib/placeScheme";
import { choose, openWorkView, stillChosen, workViewNow } from "../../lib/workSwitch";
import { workspaceByPath, workspaceIdOf, workspaceStore } from "../../lib/tcserver/workspaces";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceTabsStore } from "../../stores/workspace";
import type { SessionMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { normalizeProjectPath } from "../../lib/recents";
import { project } from "../../stores/project";
import type { WorkSpot } from "../../lib/workReturn";
import { shell } from "../../stores/shell";

/** Keep the current page in front until the Chats tab and its theme can take its place together.
 * A newer choice can flush this callback before its own commit. */
export function changeChats(frame: boolean, kind: "code" | "work", enter: (choice?: number) => void) {
  const mine = frame ? choose() : undefined;
  changePlace(kind, () => {
    if (mine !== undefined) {
      if (!stillChosen(mine, null, "")) return;
      shell.closeOverlays();
      openWorkView(null);
    } else {
      if (kind === "work") choose();
      shell.closeViews();
      if (kind === "work") openWorkView(null);
    }
    enter(mine);
  });
}

export type RestorePane = (id: string, cwd: string, choice: number, behind: boolean) => void;

/** An explicit link never adds a tab. Reuse the job's own open pane if it has one. */
export function reuseWorkPane(workspace: WorkspaceMeta, restore: RestorePane) {
  const { tabs, activeTabId } = workspaceTabsStore.getState();
  const catalog = workspaceStore.getSnapshot();
  const sessions = new Map(sessionStore.getSnapshot().map((s) => [s.id, s]));
  const owns = (id: string) => {
    const session = sessions.get(id);
    return (
      session &&
      !session.archived &&
      session.environmentId === workspace.environmentId &&
      workspaceIdOf(session, catalog.projects, catalog.workspaces) === workspace.id
    );
  };
  if (tabs.some((tab) => tab.id === activeTabId && owns(tab.focusedId))) return;
  const tab = tabs.find((tab) => owns(tab.focusedId));
  if (tab) restore(tab.focusedId, workspace.path, choose(), true);
}

export function enterWorkPage(path: string, open: () => void, restore: RestorePane) {
  shell.closeOverlays();
  project.enterWorkspace(normalizeProjectPath(path));
  open();
  const workspace = workspaceByPath(workspaceStore.getSnapshot().workspaces, path);
  if (workspace && workViewNow()?.workspaceId === workspace.id) reuseWorkPane(workspace, restore);
}

/** A rail visit can restore both the saved page and the exact thread under it.
 * Take the choice after opening the page, which itself changes the choice. */
export function enterSavedView(
  path: string,
  workspace: WorkspaceMeta,
  spot: WorkSpot,
  landing: Pick<SessionMeta, "id" | "environmentId"> | null,
  restore: RestorePane,
) {
  if (!spot.view) return false;
  project.enterWorkspace(path);
  openWorkView({ workspaceId: workspace.id, view: spot.view, ...(spot.event ? { event: spot.event } : {}) });
  if (landing && landing.id === spot.thread && landing.environmentId === workspace.environmentId) {
    restore(landing.id, path, choose(), true);
  } else {
    reuseWorkPane(workspace, restore);
  }
  return true;
}
