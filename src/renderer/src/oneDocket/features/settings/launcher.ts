import { useSyncExternalStore, type ReactElement } from "react";

// The frame registers a lazy panel. General can also show it on narrow
// screens, where Pages replaces the gear. No frame means no search result.
let panel: ReactElement | null = null;
const listeners = new Set<() => void>();
export const workspaceResult = { title: "Manage workspaces", page: "general", path: "General, Window" } as const;

export function registerManager(next: ReactElement) {
  panel = next;
  listeners.forEach((notify) => notify());
  return () => {
    if (panel === next) panel = null;
    listeners.forEach((notify) => notify());
  };
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function useWorkspaceManager() {
  return useSyncExternalStore(subscribe, () => panel);
}
