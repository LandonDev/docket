// Pages lists Asks and the page lives in this feature's slot, so the press crosses here. Pages lists the row only
// while a page is mounted to answer it (`asksMounted`).
import { useSyncExternalStore } from "react";

const doors = new Set<() => void>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export function openAsks() {
  for (const open of doors) open();
}

export const asksMounted = (): boolean => doors.size > 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a page answers the door now, redrawn when one mounts or goes: Pages draws before the page mounts. */
export const useAsksMounted = (): boolean => useSyncExternalStore(subscribe, asksMounted, asksMounted);

export function onAsksDoor(open: () => void) {
  doors.add(open);
  tell();
  return () => {
    doors.delete(open);
    tell();
  };
}
