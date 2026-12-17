import { useSyncExternalStore } from "react";

// The frame owns the dialog. General also opens from Pages on narrow screens,
// where the frame hides the gear. Keep the feature chunk out of native Settings.
let open: (() => void) | null = null;
const listeners = new Set<() => void>();

export function registerManager(show: () => void) {
  open = show;
  listeners.forEach((notify) => notify());
  return () => {
    if (open === show) open = null;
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
  return useSyncExternalStore(subscribe, () => open);
}
