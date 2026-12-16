import { changePlace } from "../../lib/placeScheme";
import { choose, openWorkView, stillChosen } from "../../lib/workSwitch";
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

/** Today, search and native history supply the destination. The job's default
 * thread, page and draft must not open on the way there. */
export function enterWorkPage(path: string, open: () => void) {
  shell.closeOverlays();
  project.enterWorkspace(normalizeProjectPath(path));
  open();
}

/** A rail visit can restore both the saved page and the exact thread under it.
 * Take the choice after opening the page, which itself changes the choice. */
export function enterSavedView(
  path: string,
  workspace: Pick<WorkspaceMeta, "id" | "environmentId">,
  spot: WorkSpot,
  landing: Pick<SessionMeta, "id" | "environmentId"> | null,
  restore: (id: string, cwd: string, choice: number, behind: boolean) => void,
) {
  if (!spot.view) return false;
  project.enterWorkspace(path);
  openWorkView({ workspaceId: workspace.id, view: spot.view, ...(spot.event ? { event: spot.event } : {}) });
  if (landing && landing.id === spot.thread && landing.environmentId === workspace.environmentId) {
    restore(landing.id, path, choose(), true);
  }
  return true;
}
