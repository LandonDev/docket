import { changePlace } from "../../lib/placeScheme";
import { choose, openWorkView, stillChosen } from "../../lib/workSwitch";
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

/** Entering a saved Work page needs no intermediate thread or starter draft. */
export function enterSavedView(path: string, workspaceId: string, spot: WorkSpot) {
  if (!spot.view) return false;
  project.enterWorkspace(path);
  openWorkView({ workspaceId, view: spot.view, ...(spot.event ? { event: spot.event } : {}) });
  return true;
}
