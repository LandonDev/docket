// Pages lists a workspace's Reviews and the page lives in this feature's slot, so the press crosses here with the
// workspace it is for. Pages lists the row only while a page is mounted to answer it (`reviewsMounted`).
import type { WorkspaceKey } from "../../ports";

const doors = new Set<(workspace: WorkspaceKey) => void>();

export function openReviews(workspace: WorkspaceKey) {
  for (const open of doors) open(workspace);
}

export const reviewsMounted = (): boolean => doors.size > 0;

export function onReviewsDoor(open: (workspace: WorkspaceKey) => void) {
  doors.add(open);
  return () => void doors.delete(open);
}
