import { useEffect, useSyncExternalStore } from "react";
import { useShownSubagent } from "../../../lib/shownSubagent";
import { focusSignal } from "../../../lib/tcserver/commands";
import { threadsCovered, useShell } from "../../../stores/shell";
import { frameCovered, onCoverChange } from "../../../lib/paneCover";
import type { OpenWorkView } from "../../../lib/workSwitch";
import { leafIds, type WorkspaceTab } from "../../../lib/layout";
import type { JobKey } from "../../identity";

const storageKey = (job: JobKey) => "docket.beside." + job;
export function prefersBeside(job: JobKey) {
  try { return localStorage.getItem(storageKey(job)) !== "page"; }
  catch { return true; }
}
export function rememberBeside(job: JobKey, enabled: boolean) {
  try { localStorage.setItem(storageKey(job), enabled ? "split" : "page"); }
  catch { /* The current split still works without persistence. */ }
}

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

// AppShell already keeps the current pane live under a Work view. Locate
// only that leaf, never another editor or a second copy of the composer.
export function pageSpace(id: string) {
  const leaves = Array.from(document.querySelectorAll<HTMLElement>(".one-window .app-shell [data-pane-id]"))
    .filter(node => node.dataset.paneId === id);
  const pane = leaves.length === 1 ? leaves[0].closest<HTMLElement>(".tab-parked") : null;
  const body = pane?.parentElement;
  if (!body || !pane || pane.querySelectorAll("[data-pane-id]").length !== 1) return;
  return { body, pane };
}

export function sharePage({ body, pane }: NonNullable<ReturnType<typeof pageSpace>>) {
  const parked = pane.dataset.parked;
  body.dataset.pageSpace = "split";
  pane.dataset.besidePage = "";
  delete pane.dataset.parked;
  return () => {
    delete body.dataset.pageSpace;
    delete pane.dataset.besidePage;
    // React may already have returned this tab to the foreground.
    if (parked !== undefined && pane.classList.contains("tab-parked")) pane.dataset.parked = parked;
  };
}

// The main header already names the one thread beside a diff. Keep the
// native pane headings for two threads, child panes and ordinary editors.
export function markReview(tab: WorkspaceTab) {
  if (tab.editorPanes.length !== 1 || tab.terminalPanes?.length) return;
  const editor = tab.editorPanes[0]!;
  if (!editor.files.some(f => f.id === editor.activeFileId && f.review)) return;
  const leaves = leafIds(tab.layout);
  if (leaves.length !== 2 || !leaves.includes(editor.id)) return;
  const id = leaves.find(leaf => leaf !== editor.id);
  const node = [...document.querySelectorAll<HTMLElement>(".one-window [data-pane-id]")].find(n =>
    n.dataset.paneId === id && !n.closest(".tab-parked"));
  const heading = node?.closest(".one-window")?.querySelector<HTMLElement>("[data-project-heading]");
  if (!node || heading?.dataset.projectHeading !== id) return;
  node.dataset.projectReview = "";
  return () => { delete node.dataset.projectReview; };
}
