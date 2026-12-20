import { useSyncExternalStore } from "react";

/**
 * The door of "Your ways", his playbook page (docs/agents/master-playbook.md "His page in the window"). The page is
 * One Docket's (oneDocket/features/playbook); Pages and Settings' one row open it through here, so the old layout
 * imports none of it. A row that opens it is drawn only while a page is mounted to answer; the page mounts after
 * Pages has drawn, so a row listens (`useYourWaysMounted`).
 */
type Open = (workspaceKey: string | null) => void;
const doors = new Set<Open>();
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach((listener) => listener());

/** Opens the page on the workspace in front; null for the part every workspace reads alone. */
export function openYourWays(workspaceKey: string | null = null): void {
  for (const open of [...doors]) open(workspaceKey);
}

export const yourWaysMounted = (): boolean => doors.size > 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a page answers the door now, redrawn when one mounts or goes. */
export const useYourWaysMounted = (): boolean => useSyncExternalStore(subscribe, yourWaysMounted, yourWaysMounted);

/** Returns its off. */
export function onYourWaysDoor(open: Open): () => void {
  doors.add(open);
  tell();
  return () => {
    doors.delete(open);
    tell();
  };
}
