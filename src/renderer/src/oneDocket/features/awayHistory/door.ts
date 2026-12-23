// Pages lists Away history and the view lives in this feature's slot, so the
// press crosses here. Pages lists the row only while a view is mounted to
// answer it (`awayHistoryMounted`).
import { useSyncExternalStore } from "react";

const doors = new Set<() => void>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export function openAwayHistory() {
  for (const open of doors) open();
}

export const awayHistoryMounted = (): boolean => doors.size > 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a page answers the door now, redrawn when one mounts or goes: Pages draws before the page mounts. */
export const useAwayHistoryMounted = (): boolean => useSyncExternalStore(subscribe, awayHistoryMounted, awayHistoryMounted);

export function onAwayHistoryDoor(open: () => void) {
  doors.add(open);
  tell();
  return () => {
    doors.delete(open);
    tell();
  };
}
