import type { CanvasItem, CanvasKind } from "@shared/work";
import { dwell, type WorkingThing } from "@shared/work/working";

/**
 * A subagent's view of its thread's pane (docs/agents/work-subagent-file.md "The view"), as rules with no React: which
 * of the pane's tabs it lists, which it shows while it follows the subagent and after he takes over, and its own fold.
 * All of it lives apart from the thread's saved tab and fold (canvas/store.ts `setWatch`), so Back finds the thread's
 * view as he left it.
 */

/** One tab of the view: a thing of the subagent's record, with the pane's item when it has one. */
export interface WatchEntry {
  ref: string;
  kind: CanvasKind;
  item: CanvasItem | null;
}

/** The view's own state, one per pane, for the subagent it shows. */
export interface WatchState {
  child: string;
  /** Following is the resting state: the pane shows where the subagent is. */
  following: boolean;
  /** The ref the pane shows while following, as dwell last answered; null before the first. */
  followed: string | null;
  /** The ref he chose once he left. */
  picked: string | null;
  /** The conversation is folded away and the file takes the pane. */
  folded: boolean;
}

/** The record's things as tabs: those with an item in the pane's order, then the rest in the record's. */
export function watchEntries(things: readonly WorkingThing[], items: readonly CanvasItem[]): WatchEntry[] {
  const at = (entry: WatchEntry): number => (entry.item ? items.indexOf(entry.item) : items.length);
  return things
    .map((thing) => ({ ref: thing.ref, kind: thing.kind, item: items.find((item) => item.id === thing.item) ?? null }))
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => at(a.entry) - at(b.entry) || a.order - b.order)
    .map(({ entry }) => entry);
}

/** A subagent just opened: following, and folded on its file where the pane is too narrow for both (`NARROW_FOLD`). */
export const startWatch = (child: string, narrow: boolean, hasFile: boolean): WatchState => ({ child, following: true, followed: null, picked: null, folded: narrow && hasFile });

/**
 * The ref the pane shows now, and when to ask again. Following, the newest thing, held by dwell while the shown one
 * was written in the last five seconds; left, what he chose while it is still listed.
 */
export function watchShown(state: WatchState, things: readonly WorkingThing[], lastWriteAt: (ref: string) => number | null, now: number): { show: string | null; wait: number | null } {
  if (!state.following && state.picked && things.some((thing) => thing.ref === state.picked)) return { show: state.picked, wait: null };
  return dwell(state.followed, things, state.followed ? lastWriteAt(state.followed) : null, now);
}

/** What the pane showed is what following holds next time (dwell's `shown`). */
export const settled = (state: WatchState, show: string | null): WatchState => (state.following && show !== state.followed ? { ...state, followed: show } : state);

/** He scrolled, clicked or typed in the file: the view stays where he put it. */
export const leave = (state: WatchState, shown: string | null): WatchState => (state.following ? { ...state, following: false, picked: shown } : state);

/** Follow, or a press on the tab the subagent is on: the pane goes back to where the subagent is. */
export const rejoin = (state: WatchState): WatchState => (state.following ? state : { ...state, following: true, picked: null, followed: null });

/** A press on a tab: the subagent's own (the newest thing) rejoins, any other leaves Follow on it. */
export function pick(state: WatchState, ref: string, things: readonly WorkingThing[]): WatchState {
  if (ref === things[0]?.ref) return rejoin(state);
  return { ...state, following: false, picked: ref };
}

/** The conversation toggle in the view: its own fold, never the thread's. With no file there is nothing to fold. */
export const fold = (state: WatchState, folded: boolean, hasFile: boolean): WatchState => ({ ...state, folded: folded && hasFile });
