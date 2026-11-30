/**
 * The Projects place, the tracker (docs/agents/work-tracker.md): every job's projects on one page above the Work
 * workspaces, one lazy chunk (`work-place-projects`, work/places/registry.ts), never in the first paint.
 */
export { Head, View } from "./TrackerPage";
import { warmOverview } from "./data";

export { warmOverview };

/**
 * A hover or focus on the rail's Projects row reads the overview ahead (kept by its own rules), so a first visit opens
 * on rows in place of the host's 300 ms answer. Nothing is read at idle: every Work host answers it, and he may never
 * open the page this launch.
 */
export function warm(why: "intent" | "idle"): void {
  if (why !== "intent") return;
  void warmOverview().catch(() => {});
}
