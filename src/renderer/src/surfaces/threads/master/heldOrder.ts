import { useEffect, useRef, useState } from "react";

/**
 * The order the board draws its Working rows in while he sorts them by
 * finish (boardModel.ts `workingOrder`), held still where a re-order would
 * get in his way. His own press on the sort (`choice`) takes the new order
 * at once. An order that changed because a time moved is taken a moment
 * later (`ORDER_SETTLE_MS` after the last change, so a burst of moved times
 * is one re-order and the list does not churn), and never while a press is
 * down, a pointer's or a key's: no row leaves from under his pointer or his
 * keyboard mid-press, nor while a menu of his stands open. While a board
 * has only just opened (`ORDER_OPEN_MS`), or holds no row yet, the order is
 * still arriving with the rows' times and is taken as it comes, so a board
 * opened with a kept sort never paints in the board's own order first. Times that keep moving are taken `ORDER_MAX_WAIT_MS`
 * after the first of them at the latest, and a press that never lifts (a
 * key held down) holds an order `ORDER_PRESS_MAX_MS` at most.
 */

export const ORDER_SETTLE_MS = 400;
export const ORDER_MAX_WAIT_MS = 2_000;
export const ORDER_PRESS_MAX_MS = 10_000;
/** How long after a board opens an order is taken as it arrives. */
export const ORDER_OPEN_MS = 1_000;
/** How soon a re-order held for a press looks again. */
const ORDER_PRESS_MS = 120;

const same = (a: readonly string[] | null, b: readonly string[] | null): boolean => a === b || (!!a && !!b && a.length === b.length && a.every((key, i) => key === b[i]));

/** Presses that are down in this window: pointers and keys. One set of listeners, kept while a sorted board is shown. */
const down = { pointers: 0, keys: new Set<string>(), users: 0 };
const pointerDown = (): void => void down.pointers++;
const pointerUp = (): void => void (down.pointers = Math.max(0, down.pointers - 1));
const keyDown = (e: KeyboardEvent): void => void down.keys.add(e.code);
const keyUp = (e: KeyboardEvent): void => void down.keys.delete(e.code);
const allUp = (): void => {
  down.pointers = 0;
  down.keys.clear();
};
function watchPresses(): () => void {
  if (down.users++ === 0) {
    window.addEventListener("pointerdown", pointerDown, true);
    window.addEventListener("pointerup", pointerUp, true);
    window.addEventListener("pointercancel", pointerUp, true);
    window.addEventListener("keydown", keyDown, true);
    window.addEventListener("keyup", keyUp, true);
    // A press that ends in another window never says so here.
    window.addEventListener("blur", allUp);
  }
  return () => {
    if (--down.users > 0) return;
    window.removeEventListener("pointerdown", pointerDown, true);
    window.removeEventListener("pointerup", pointerUp, true);
    window.removeEventListener("pointercancel", pointerUp, true);
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    window.removeEventListener("blur", allUp);
    allUp();
  };
}
/** Whether a press is in progress: a pointer or a key is down, or a menu of his stands open (a re-order would take its row from under it). */
export const pressing = (): boolean => down.pointers > 0 || down.keys.size > 0 || (typeof document !== "undefined" && !!document.querySelector('[role="menu"]'));

const empty = (order: readonly string[] | null): boolean => !order || order.length === 0;

export function useHeldOrder(want: readonly string[] | null, choice: string): readonly string[] | null {
  const [held, setHeld] = useState(() => ({ choice, order: want, at: Date.now() }));
  // The rows' times are still arriving (a board that has only just opened, or one that held no row yet): the order
  // they give is the one the board opens in. His own press is not an opening: what moves after it waits the settle.
  const opening = held.choice === choice && (empty(held.order) || Date.now() - held.at < ORDER_OPEN_MS) && !pressing();
  // His own press, or another board: the order he asked for, at once.
  if (held.choice !== choice) setHeld({ choice, order: want, at: 0 });
  else if (opening && !same(held.order, want)) setHeld({ ...held, order: want });
  const shown = held.choice !== choice || opening ? want : held.order;
  const moved = !same(shown, want);
  // When the order first differed from the one shown: later changes do not put the wait off past its cap.
  const since = useRef<number | null>(null);
  // From the board's first paint, whatever its order: a key held before he turns a sort on still holds a re-order.
  useEffect(() => watchPresses(), []);
  useEffect(() => {
    if (!moved) {
      since.current = null;
      return;
    }
    if (since.current === null) since.current = Date.now();
    const first = since.current;
    let timer: ReturnType<typeof setTimeout>;
    const take = (): void => {
      if (pressing() && Date.now() - first < ORDER_PRESS_MAX_MS) {
        timer = setTimeout(take, ORDER_PRESS_MS);
        return;
      }
      since.current = null;
      setHeld((was) => ({ ...was, choice, order: want }));
    };
    timer = setTimeout(take, Math.max(0, Math.min(ORDER_SETTLE_MS, first + ORDER_MAX_WAIT_MS - Date.now())));
    return () => clearTimeout(timer);
  }, [moved, want, choice]);
  return shown;
}
