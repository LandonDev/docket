import { useSyncExternalStore } from "react";

export const ENABLED_KEY = "docket.oneDocket.enabled.v1";
const listeners = new Set<() => void>();
let disabledHere = false;

export function enabled(): boolean {
  try {
    return !disabledHere && globalThis.localStorage?.getItem(ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

function changed() {
  for (const notify of listeners) notify();
}

function storage(event: StorageEvent) {
  if (event.key === ENABLED_KEY || event.key === null) {
    disabledHere = false;
    changed();
  }
}

export function subscribe(notify: () => void) {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", storage);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", storage);
  };
}

/** A failed write must still let this window escape a broken frame. */
export function setEnabled(next: boolean): boolean {
  let saved = false;
  try {
    localStorage.setItem(ENABLED_KEY, String(next));
    saved = localStorage.getItem(ENABLED_KEY) === String(next);
  } catch {
    /* profile storage unavailable */
  }
  disabledHere = !saved;
  changed();
  return saved;
}

export function useOneDocket() {
  return useSyncExternalStore(subscribe, enabled, () => false);
}
