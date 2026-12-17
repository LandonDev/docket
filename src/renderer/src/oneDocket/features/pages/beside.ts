import { useEffect, useSyncExternalStore } from "react";
import { useShownSubagent } from "../../../lib/shownSubagent";
import { focusSignal } from "../../../lib/tcserver/commands";
import { threadsCovered, useShell } from "../../../stores/shell";
import { frameCovered, onCoverChange } from "../../../lib/paneCover";
import type { OpenWorkView } from "../../../lib/workSwitch";
import type { WorkspaceTab } from "../../../lib/layout";

type Split = { page: OpenWorkView; tab: string; thread: string };
let split: Split | null = null;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSplit() {
  return useSyncExternalStore(subscribe, () => split);
}

export function showBeside(next: Split | null) {
  split = next;
  for (const notify of listeners) notify();
}

// Only the current, single-pane tab can share space with its own Work page.
// Never reveal the parked editor or a split's other workspace.
export function besideTab(choice: Split | null, page: OpenWorkView | null, tab?: WorkspaceTab) {
  return (
    !!choice &&
    choice.page === page &&
    choice.tab === tab?.id &&
    choice.thread === tab.focusedId &&
    tab.layout.type === "leaf" &&
    tab.layout.id === choice.thread
  );
}

// The native pane yields its focus signal to the Work view. Only the frame
// knows when both are visible. Hand attention back as soon as the split ends.
export function BesideFocus({ thread }: { thread: { id: string; environmentId: string } }) {
  const frame = useSyncExternalStore(onCoverChange, frameCovered);
  const covered = useShell(threadsCovered);
  const { id, environmentId } = useShownSubagent(thread.id) ?? thread;
  useEffect(() => {
    if (frame || covered) return;
    focusSignal.pane(environmentId, id);
    return () => focusSignal.left(id);
  }, [frame, covered, environmentId, id]);
  return null;
}
