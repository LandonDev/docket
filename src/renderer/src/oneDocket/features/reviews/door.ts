// Pages lists a workspace's Reviews and the page lives in this feature's slot, so the press crosses here with the
// workspace it is for. Pages lists the row only while a page is mounted to answer it (`reviewsMounted`).
import { useSyncExternalStore } from "react";
import type { WorkspaceKey } from "../../ports";

const doors = new Set<(workspace: WorkspaceKey) => void>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export function openReviews(workspace: WorkspaceKey) {
  for (const open of doors) open(workspace);
}

export const reviewsMounted = (): boolean => doors.size > 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a page answers the door now, redrawn when one mounts or goes: Pages draws before the page mounts. */
export const useReviewsMounted = (): boolean => useSyncExternalStore(subscribe, reviewsMounted, reviewsMounted);

export function onReviewsDoor(open: (workspace: WorkspaceKey) => void) {
  doors.add(open);
  tell();
  return () => {
    doors.delete(open);
    tell();
  };
}
