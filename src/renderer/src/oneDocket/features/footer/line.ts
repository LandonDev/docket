import type { WorkspaceKey } from "../../identity";
import { estimatedPercent, finishOf, passPercent, type Finish } from "../activity/progress";
import { reachable, type Item, type Need, type Place } from "../overview/model";

/**
 * The master the status line names: the first at work, in Overview's Running order, whose card is not on screen.
 * `shown` is what the screen already lists: "all" on Overview, where every master is a block, else the tab in front,
 * whose masters the side column draws. Null with none left: a fact is never said twice.
 */
export function lineMaster(places: readonly Place[], shown: WorkspaceKey | "all" | null): Item | null {
  if (shown === "all") return null;
  return places.find((place) => place.space.key !== shown && place.masters.length)?.masters[0] ?? null;
}

/** The tab a thread is listed under, as Overview files it: its own, or its master's. */
export function spaceOf(items: readonly Item[], key: string): WorkspaceKey | null {
  for (const item of items) {
    if (item.key === key) return item.space.key;
    const below = spaceOf(item.children, key);
    if (below) return below;
  }
  return null;
}

/** A master's progress as the line says it: its count, its percent and its finish, each the one reading the side
 *  column and Overview print (activity/progress.tsx). No percent and no finish while its computer is out of reach. */
export function masterProgress(item: Item, now: number): { count: string; percent: number | null; finish: Finish | null } {
  const live = reachable(item);
  return {
    count: item.count,
    percent: passPercent(estimatedPercent(item.row, live), item.pass),
    finish: finishOf(item.row, live, now),
  };
}

/** The first thing that needs him, in Overview's order: what a press of the line's Needs you opens. */
export const firstNeed = (needs: readonly Need[]) => needs[0]?.item.row.ref ?? null;
