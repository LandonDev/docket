import { useSyncExternalStore } from "react";
import { stampChoice } from "../appearanceStamps";

/**
 * Whether a master's run plan stands open or as its one line (surfaces/threads/master/runPlan/): his one choice for
 * every master, kept in this window's storage and in the appearance record that follows him to every computer
 * (shared/appearanceSync.ts `runPlan`), as the Work log's is (workLog.ts). Null until he first opens or folds one:
 * the plan's own state sets how it stands till then, and never after.
 */

export const PLAN_FOLD_KEY = "docket.runPlanOpen";

function read(): boolean | null {
  try {
    const kept = localStorage.getItem(PLAN_FOLD_KEY);
    return kept === "true" ? true : kept === "false" ? false : null;
  } catch {
    return null;
  }
}

let open = read();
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
  if (event.key !== null && event.key !== PLAN_FOLD_KEY) return;
  const next = read();
  if (next === open) return;
  open = next;
  tell();
}

// Heard while no plan is drawn too, so the next one draws the newest choice.
if (typeof window !== "undefined") window.addEventListener("storage", onStorage);

export const planOpen = (): boolean | null => open;

/** His choice: kept, stamped for the record, and drawn on every master's page that shows a plan. */
export function setPlanOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  try {
    localStorage.setItem(PLAN_FOLD_KEY, String(next));
  } catch {
    // A full or closed store: the choice holds for this run.
  }
  stampChoice("runPlan");
  tell();
}

export function usePlanOpen(): boolean | null {
  return useSyncExternalStore(subscribe, planOpen);
}

/** Test seam: read the store again. */
export function resetPlanFold(): void {
  open = read();
  tell();
}
