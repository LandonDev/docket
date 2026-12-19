import { threadKey } from "../../navigation/routes";
import { estimatedPercent, finishOf, passPercent, type Finish } from "../activity/progress";
import { reachable, type Item, type Need, type Place } from "../overview/model";

/**
 * The master the status line names: the one whose batch holds the thread in front (itself, or a thread of its batch
 * at any depth, or one still to start), else the first Overview's Running lists. Null with no master at work.
 */
export function lineMaster(places: readonly Place[], front?: string): Item | null {
  const masters = places.flatMap((place) => place.masters);
  if (front) {
    const holds = (item: Item): boolean =>
      item.key === front || item.pending.some((child) => threadKey(child.ref) === front) || item.children.some(holds);
    const own = masters.find(holds);
    if (own) return own;
  }
  return masters[0] ?? null;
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
