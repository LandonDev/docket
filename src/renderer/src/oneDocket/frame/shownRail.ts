import type { WorkspaceKey } from "../identity";

// The top row's workspaces as he sees them, in their order, for a list outside the frame that must read the same
// (features/project/PlaceControl.tsx). A workspace he put away is not in it. Null until the frame has drawn.
let keys: readonly WorkspaceKey[] | null = null;
let text: string | null = null;
const listeners = new Set<() => void>();

export const shownRail = {
  get: () => keys,
  set(next: string) {
    if (next === text) return;
    text = next;
    keys = next ? next.split("\n") as WorkspaceKey[] : [];
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
