/**
 * The Projects place, the tracker (docs/agents/work-tracker.md): every job's projects on one page above the Work
 * workspaces, one lazy chunk (`work-place-projects`, work/places/registry.ts), never in the first paint.
 */
export { Head, View } from "./TrackerPage";
/** The overview read ahead of a visit, for the Projects row's hover or press. Not `warm`: the places' registry calls a
 *  module's `warm` on every intent, and wiring that is the row's own change. */
export { warmOverview } from "./data";
