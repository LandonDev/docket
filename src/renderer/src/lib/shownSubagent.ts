import { useSyncExternalStore } from "react";
import { subagentPort, type ShownSubagent } from "./subagentPort";
import { PARKED } from "./parked";

/** The subagent a Work root's pane shows in its chat's place (lib/subagentPort.ts), or null. */
export const useShownSubagent = (rootId: string | null): ShownSubagent | null =>
  useSyncExternalStore(subagentPort.subscribe, () => (rootId ? subagentPort.shownOf(rootId) : null));

/**
 * Where a composer's caret goes when its pane asks for it (the focus-composer key): a thread's field that sits under a
 * subagent's view (inert, in a seat marked `data-watching`) hands it to the shown subagent's composer, on screen in the
 * thread's place; any other field keeps it.
 */
export function composerOnScreen(field: HTMLElement | null): HTMLElement | null {
  if (!field?.closest(PARKED)) return field;
  const seat = field.closest("[data-watching]");
  const shown = seat?.querySelector<HTMLElement>("[data-watch-column] [data-composer-input]");
  if (!seat || !shown) return field;
  // Folded away (a narrow pane), the subagent's composer is inert too: the seat unfolds it first and puts the caret there.
  if (shown.closest(PARKED)) {
    seat.dispatchEvent(new Event(UNFOLD_FOR_COMPOSER));
    return null;
  }
  return shown;
}

/** The event a seat showing a subagent hears to unfold its conversation for the focus-composer key (work/canvas/CanvasSeat.tsx),
 *  and a master's page to bring its covered field back (oneDocket/features/master/MasterPage.tsx). */
export const UNFOLD_FOR_COMPOSER = "tc-watch-unfold";

/** The caret put in a thread's field by a press that gave it words. A field its view has covered (a master's page on
 *  another tab of its one pane) is brought back by the view, which then puts the caret in it. */
export function focusComposer(field: HTMLElement | null): void {
  const covered = field?.closest("[data-board-foot][inert]");
  if (covered) covered.dispatchEvent(new Event(UNFOLD_FOR_COMPOSER, { bubbles: true }));
  else field?.focus();
}
