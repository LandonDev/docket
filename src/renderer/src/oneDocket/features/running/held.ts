import { useState, type FocusEvent } from "react";
import { holdOrder, type OrderRow } from "./model";

/**
 * Rows that hold still (model.ts `holdOrder`): the order last drawn is kept in state, and each reading moves a
 * line only past a clear margin, never while the pointer or the keyboard is in the list.
 */

/** Whether a hand is in a list: the pointer over it, or focus inside it. Spread `props` on the list's box. */
export function useHandIn(): { held: boolean; props: { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void; onBlur: (event: FocusEvent<HTMLElement>) => void } } {
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  return {
    held: pointer || focus,
    props: {
      onPointerEnter: () => setPointer(true),
      onPointerLeave: () => setPointer(false),
      onFocus: () => setFocus(true),
      // Focus that moves to another control of the same list has not left it.
      onBlur: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocus(false);
      },
    },
  };
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((key, i) => key === b[i]);

/** `items` in the order to draw them: the order last drawn, moved only as `holdOrder` allows. */
export function useHeldOrder<T>(items: readonly T[], rowOf: (item: T) => OrderRow, wholes: { cores: number; memory: number }, frozen: boolean): T[] {
  const [order, setOrder] = useState<readonly string[]>([]);
  const rows = items.map(rowOf);
  const next = holdOrder(order, rows, wholes, frozen);
  // The order is state derived from the reading: set while rendering, which React takes at once and without a second paint.
  if (!same(next, order)) setOrder(next);
  const byKey = new Map(items.map((item, i) => [rows[i].key, item]));
  return next.flatMap((key) => {
    const item = byKey.get(key);
    return item === undefined ? [] : [item];
  });
}
