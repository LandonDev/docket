import { useSyncExternalStore, type ReactElement } from "react";

// The frame registers a lazy panel. General can also show it on narrow
// screens, where Pages replaces the gear. No frame means no search result.
let panel: ReactElement | null = null;
let expanded = false;
const listeners = new Set<() => void>();
export const workspaceResult = { title: "Manage workspaces", page: "general", path: "General, Window", act: "manage-workspaces" } as const;

export function registerManager(next: ReactElement) {
  panel = next;
  listeners.forEach((notify) => notify());
  return () => {
    if (panel === next) {
      panel = null;
      expanded = false;
    }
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

// The search view unmounts General before it opens the chosen result.
export function showWorkspaceManager(show: boolean) {
  if (!panel) return;
  expanded = show;
  listeners.forEach((notify) => notify());
}

export function useManagerExpanded() {
  return useSyncExternalStore(subscribe, () => expanded);
}
