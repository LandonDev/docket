/**
 * A press while a change of place dissolves (lib/placeScheme.ts `changePlace`).
 * A view transition takes pointer input from the page: a click during one
 * reaches `<html>`, so for its 240 ms a press was lost. Here any press ends the
 * dissolve at once (the hit test is the page's again right after the skip), and
 * a press on a navigation row (`[data-nav]`, a rail row) is passed on to it:
 * its own activation, once, the keyboard's path (`click()`), so no pointer
 * event is made up and no drag is armed. Off the first paint: loaded with the
 * first dissolve.
 */

import { actsOnPress } from "./pressAct";

type Skippable = { skipTransition(): void; finished: Promise<void> };

/** Hear presses for as long as `running()` holds: the first ends the dissolve. */
export function pressThrough(transition: Skippable, running: () => boolean): void {
  if (!running()) return;
  const onDown = (event: PointerEvent): void => {
    off();
    if (!running()) return;
    transition.skipTransition();
    // Only the press a row would act on: a primary mouse press with no modifier (a Control-click is a context menu).
    if (!actsOnPress(event)) return;
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-nav]");
    if (!row) return;
    event.preventDefault();
    row.click();
  };
  const off = (): void => window.removeEventListener("pointerdown", onDown, true);
  window.addEventListener("pointerdown", onDown, true);
  transition.finished.then(off, off);
}
