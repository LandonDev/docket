// Pages and the frame's menu list Models, and the page lives in this
// feature's slot, so the press crosses here. They list the row only while a
// view is mounted to answer it (`modelTestsMounted`).
import { useSyncExternalStore } from "react";

const doors = new Set<() => void>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export function openModelTests() {
  for (const open of doors) open();
}

export const modelTestsMounted = (): boolean => doors.size > 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a page answers the door now, redrawn when one mounts or goes: Pages draws before the page mounts. */
export const useModelTestsMounted = (): boolean => useSyncExternalStore(subscribe, modelTestsMounted, modelTestsMounted);

export function onModelTestsDoor(open: () => void) {
  doors.add(open);
  tell();
  return () => {
    doors.delete(open);
    tell();
  };
}
