import { useSyncExternalStore } from "react";
import type { FramePorts } from "../../ports";
import type { CatalogSnapshot } from "../catalog/types";

// SearchView lives beside the frame. Share its existing catalog, never connect a second one.
// Only catalog changes should restart a search, not every frame render or activity push.
let frame: FramePorts | null = null;
let unsubscribe: (() => void) | undefined;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};
const read = () => frame?.catalog?.getSnapshot() as CatalogSnapshot | undefined;
export function useSearchCatalog() {
  return useSyncExternalStore(subscribe, read, read);
}
export const searchFrame = () => frame;

export function publishSearchFrame(next: FramePorts | null) {
  const previous = frame?.catalog;
  frame = next;
  if (previous === next?.catalog) return;
  unsubscribe?.();
  unsubscribe = next?.catalog?.subscribe(notifyCatalog);
  notifyCatalog();
}

function notifyCatalog() {
  for (const notify of listeners) notify();
}

/** A named link keeps its owner, including on a cold open. Hostless links
 * still use the native opener and its provisional launch record. */
export function openHostLink(sessionId: string, host: string, anchor?: number) {
  if (!host || !frame) return false;
  frame.openThread({ sessionId, host }, anchor);
  return true;
}

export function projectPickerHost(requested: string | undefined, active: string, unified: boolean) {
  return requested ?? (unified ? active : undefined);
}

export function unavailable(message = "This result is no longer available. Search again.") {
  void import("../../../components/ui/toaster")
    .then((m) => m.loadToast())
    .then((toast) => toast.error(message));
}
