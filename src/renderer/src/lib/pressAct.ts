import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { bareKey } from "./keys";

/**
 * A row that acts on the way down (docs/DESIGN.md "Press"): the pointer's
 * press is the activation, so the move starts some 60 to 120 ms sooner than on
 * release. Only where no other gesture starts from the same press (a Work
 * view's row, Today, Projects, Review, the Chats rows): rows that drag, rename
 * or drop keep the release, and their press is the warm (lib/placeIntent.ts).
 * A primary mouse press with no modifier only: a Control-click on a Mac is a
 * context menu, a touch may become a scroll. The click that follows is the
 * same gesture and is ignored; the keyboard's click (`detail` 0) always acts.
 */
export function actsOnPress(event: Pick<PointerEvent, "button" | "pointerType"> & Parameters<typeof bareKey>[0]): boolean {
  return event.button === 0 && event.pointerType === "mouse" && bareKey(event);
}

/** The two handlers a row spreads on its button: one accepted activation a gesture. `gesture` outlives a render (a
 *  ref's object): the press itself re-renders the row, and the click that follows must still know it was taken. */
export function pressAct<T extends Element>(
  act: (event: ReactMouseEvent<T>) => void,
  gesture: { taken: boolean } = { taken: false },
): {
  onPointerDown: (event: ReactPointerEvent<T>) => void;
  onMouseDown: (event: ReactMouseEvent<T>) => void;
  onClick: (event: ReactMouseEvent<T>) => void;
} {
  return {
    // The press acted already: the mousedown that follows must not take focus from where the act put it (a draft's
    // composer, a view's list).
    onMouseDown(event) {
      if (gesture.taken) event.preventDefault();
    },
    onPointerDown(event) {
      gesture.taken = actsOnPress(event);
      if (gesture.taken) act(event);
    },
    onClick(event) {
      const twin = gesture.taken && event.detail !== 0;
      gesture.taken = false;
      if (!twin) act(event);
    },
  };
}
