import type { Desk } from "./desk";
import type { EndFiles } from "./ends";

/** The things being dragged out of a pane, for whichever pane they are over: one drag for the window. */
export interface DragNow {
  desk: Desk;
  files: EndFiles;
  from: readonly string[];
}
let now: DragNow | null = null;
export const dragNow = (): DragNow | null => now;
export const setDragNow = (next: DragNow | null): void => void (now = next);
