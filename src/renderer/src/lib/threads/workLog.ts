import { useSyncExternalStore } from "react";
import { stampChoice } from "../appearanceStamps";

/**
 * Whether One Docket's master page shows the Work log (docs/agents/one-docket.md "The master page"): his one choice for
 * every master, kept in this window's storage and in the appearance record that follows him to every computer
 * (shared/appearanceSync.ts `workLog`; lib/appearanceSync.ts writes a newer one here and says so as a `storage` event).
 * Shown until he hides it. Classic's board keeps its own per-master Updates choice (boardView.ts) and never reads this.
 */

export const WORK_LOG_KEY = "docket.workLog";

function read(): boolean {
  try {
    return localStorage.getItem(WORK_LOG_KEY) !== "false";
  } catch {
    return true;
  }
}

let shown = read();
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Another window's choice, or the record's newer one (a storage event with no key is a cleared store).
function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== WORK_LOG_KEY) return;
  const next = read();
  if (next === shown) return;
  shown = next;
  tell();
}

// Heard while no page is drawn too, so the next page draws the newest choice.
if (typeof window !== "undefined") window.addEventListener("storage", onStorage);

export const workLogShown = (): boolean => shown;

/** His choice: kept, stamped for the record, and drawn in every page that reads it. */
export function setWorkLogShown(next: boolean): void {
  if (next === shown) return;
  shown = next;
  try {
    localStorage.setItem(WORK_LOG_KEY, String(next));
  } catch {
    // A full or closed store: the choice holds for this run.
  }
  stampChoice("workLog");
  tell();
}

export function useWorkLogShown(): boolean {
  return useSyncExternalStore(subscribe, workLogShown);
}

/** Test seam: read the store again. */
export function resetWorkLog(): void {
  shown = read();
  tell();
}
