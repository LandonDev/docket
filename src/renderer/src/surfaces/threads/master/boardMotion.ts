import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BOARD_LIVE, DUR, EASE_OUT_CSS, WRITTEN } from "../../../lib/ease";
import { reducedMotion } from "../../../lib/motion";

/**
 * Motion on the master board when something changes while he looks
 * (docs/LAYOUT.md "Master", "Motion"): a change catches his eye and the
 * board feels live, and nothing else ever moves.
 *
 * The gate is `liveChange`: a change may move only when it arrived by
 * itself, on a board that has stood a moment, in a window he can see and
 * has been looking at. So nothing moves at a board's first paint (he opens
 * it many times a day), for a change he made himself (a press, a key, a
 * scroll: answered in the same frame), or for what arrived while the window
 * was hidden (the "You last looked" rule says that, and it is not replayed
 * as forty animations).
 *
 * The ingredients are the app's own (lib/ease.ts, index.css): transform and
 * opacity alone; the one entrance (a fade up 4px over `--dur-base` on
 * `--ease-out`); a fade over `--dur-fast` for a line or a time that changed
 * in place; rows that move, on `--dur-slow` and `--ease-in-out`, by a
 * transition on the transform that already places them (MasterView's
 * BoardList), so a second change retargets the first. The arrival mark is
 * the one thing longer than 300 ms: a wash of the row's own hover fill that
 * holds and fades on `WRITTEN`'s times (1.6 s, then 0.6 s), because its job
 * is to be found a second after the change, by an eye that was elsewhere.
 * Reduced motion keeps the fades and the mark and drops every movement.
 *
 * Every animation here is finite and ends by itself, and the mark's layer
 * is removed when its fade ends or is cut: nothing runs when nothing
 * changed, and no animation is left on a node that is gone.
 */

const gate = { openedAt: 0, shownAt: 0, inputAt: 0, users: 0, asks: 0 };
const now = (): number => performance.now();
/** The marks that are fading, each with its animation: one that is replaced, or whose row has left the page, is cut. */
const marks = new Map<HTMLElement, Animation>();
const sweep = (): void => {
  for (const [mark, fade] of marks) if (!mark.isConnected) fade.cancel();
};
// A scroll is his too (a drag of the scrollbar is no pointer press on the page), and it is what takes a windowed row,
// and a mark on it, off the page.
const input = (e?: Event): void => {
  gate.inputAt = now();
  if (e?.type === "scroll") sweep();
};
const shown = (): void => {
  if (!document.hidden) gate.shownAt = now();
};
const INPUTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

/** A board is on screen: its changes may move once it has stood `BOARD_LIVE.openMs`. One set of listeners for every board. */
export function useBoardMotion(): void {
  useEffect(() => {
    gate.openedAt = now();
    if (gate.users++ === 0) {
      for (const type of INPUTS) window.addEventListener(type, input, { capture: true, passive: true });
      document.addEventListener("visibilitychange", shown);
      window.addEventListener("focus", shown);
    }
    return () => {
      if (--gate.users > 0) return;
      for (const type of INPUTS) window.removeEventListener(type, input, { capture: true });
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("focus", shown);
    };
  }, []);
}

/**
 * A request of his own that the host answers later (Mark seen): what its answer changes is his own act, however long
 * the answer took, so nothing moves while it is out, nor for `BOARD_LIVE.inputMs` after it.
 */
export function ownRequest<T>(asked: Promise<T>): Promise<T> {
  gate.asks++;
  const answered = (): void => {
    gate.asks--;
    input();
  };
  asked.then(answered, answered);
  return asked;
}

/** Whether a change that has just arrived may move: it is no act of his, the board has stood a moment, and he has been looking. */
export function liveChange(): boolean {
  if (gate.users === 0 || gate.asks > 0 || typeof document === "undefined" || document.hidden) return false;
  const at = now();
  return at - gate.openedAt >= BOARD_LIVE.openMs && at - gate.shownAt >= BOARD_LIVE.catchUpMs && at - gate.inputAt >= BOARD_LIVE.inputMs;
}

/** Whether rows may travel now: a live change, and movement not cut (lib/motion.ts). */
export const liveMove = (): boolean => liveChange() && !reducedMotion();

const can = (el: Element | null | undefined): el is HTMLElement => !!el && typeof (el as HTMLElement).animate === "function";

/** A line or a time that changed in place: the new words fade in over `--dur-fast`. */
export function fadeIn(el: Element | null | undefined): void {
  if (!can(el) || !liveChange()) return;
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.fast * 1000, easing: EASE_OUT_CSS });
}

/** The one entrance, for what has just arrived: a fade up 4px over `--dur-base`; reduced, the fade alone. `after`: ms
 *  it waits, unseen, before it starts (a row whose place the list's travel is still opening). */
export function riseIn(el: Element | null | undefined, after = 0): void {
  if (!can(el) || !liveChange()) return;
  const from = reducedMotion() ? { opacity: 0 } : { opacity: 0, transform: `translateY(${BOARD_LIVE.risePx}px)` };
  const to = reducedMotion() ? { opacity: 1 } : { opacity: 1, transform: "translateY(0px)" };
  el.animate([from, to], { duration: DUR.base * 1000, easing: EASE_OUT_CSS, ...(after > 0 ? { delay: after, fill: "backwards" as const } : {}) });
}

/** The arrival mark's layer: a row's own hover fill, over the head's band edge to edge. */
const MARK_CLASS = "pointer-events-none absolute inset-0 bg-foreground/5";

/**
 * The arrival mark: a soft wash of the row's own fill that stands, then fades by itself, so his eye finds what
 * arrived a second later. No glow, no colour, no badge. The host element must be positioned; one mark at a time.
 */
export function arrive(el: Element | null | undefined): void {
  if (!can(el) || !liveChange()) return;
  sweep();
  const worn = el.querySelector<HTMLElement>(":scope > [data-arrival]");
  if (worn) marks.get(worn)?.cancel();
  worn?.remove();
  const mark = document.createElement("span");
  mark.setAttribute("aria-hidden", "true");
  mark.setAttribute("data-arrival", "");
  mark.className = MARK_CLASS;
  el.append(mark);
  const total = WRITTEN.holdMs + WRITTEN.fadeMs;
  const fade = mark.animate([{ opacity: 1 }, { opacity: 1, offset: WRITTEN.holdMs / total }, { opacity: 0 }], { duration: total });
  marks.set(mark, fade);
  const done = (): void => {
    marks.delete(mark);
    mark.remove();
  };
  fade.onfinish = done;
  fade.oncancel = done;
}

/**
 * A line or a time that changes in place fades its new words in (`fadeIn`): the ref of the element that holds them.
 * `value` is the words as he reads them, so a time that moved within its minute, or a tick that changes no word, is
 * no change; nothing at its first paint. `parts`: the ref is the line's box and only these parts of it changed (a
 * status and its age, not the count and the fact beside them).
 */
export function useLiveFade(value: string, parts?: string): (el: HTMLElement | null) => void {
  const ref = useRef<HTMLElement | null>(null);
  const was = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (was.current !== null && was.current !== value) {
      if (parts) ref.current?.querySelectorAll(parts).forEach(fadeIn);
      else fadeIn(ref.current);
    }
    was.current = value;
  }, [value, parts]);
  return useCallback((el: HTMLElement | null) => void (ref.current = el), []);
}

/** What the list tells of an item for its entrance: its key, and whether it is a row that comes in on the entrance. */
export type Entering = { key: string; move: boolean };

/**
 * The list's part of the motion (MasterView's BoardList). `moving`: rows are placed by a transform, and while this is
 * true that transform has a transition, so a row whose place changed travels to it and its neighbours close the gap
 * as one motion (a row keeps its node across a move: the list is keyed by item); a second change retargets the
 * first. It is true for one transition's length after the list's order changed by itself, never for a change he
 * made, at first paint or while catching up, nor under reduced motion. `entered`: after such a change, the items
 * that are new to the list come in on the one entrance. They wear no mark: a new update of the master's arrives in
 * the head, which wears it, and what joins the list then is the update the head held, seen there already. A new row
 * is placed at once where the rows that stood there are still travelling out, so its entrance runs on their clock: it
 * stays unseen until the travel has opened its place, then rises in, and never shows over them or the rule under
 * them; with nothing travelling it comes in at once. A page of
 * rows read at once (more than `BOARD_LIVE.bulk` new items of any kind) is no arrival: it comes in still and nothing
 * under it glides. A scroll of his while rows travel ends the travel: the rest snap, and a heading that sticks or
 * lets go under the scroll never flies.
 */
export function useListMotion(order: string, holder: { current: HTMLElement | null }, entering: () => readonly Entering[]): boolean {
  const [moving, setMoving] = useState(() => ({ order, keys: new Set(order.split("\n")), until: 0 }));
  if (moving.order !== order) {
    const keys = new Set(order.split("\n"));
    let fresh = 0;
    for (const key of keys) if (!moving.keys.has(key)) fresh++;
    setMoving({ order, keys, until: fresh <= BOARD_LIVE.bulk && liveMove() ? now() + DUR.slow * 1000 : 0 });
  }
  const until = moving.order === order ? moving.until : 0;
  useEffect(() => {
    if (!until) return;
    const end = (): void => setMoving((was) => (was.until === until ? { ...was, until: 0 } : was));
    const timer = setTimeout(end, Math.max(0, until - now()) + BOARD_LIVE.risePx * 10);
    const el = holder.current;
    el?.addEventListener("scroll", end, { passive: true, once: true });
    return () => {
      clearTimeout(timer);
      el?.removeEventListener("scroll", end);
    };
  }, [until, holder]);
  const known = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    const items = entering();
    const was = known.current;
    known.current = new Set(items.map((item) => item.key));
    if (!was || !liveChange()) return;
    const fresh = items.filter((item) => !was.has(item.key));
    if (fresh.length === 0 || fresh.length > BOARD_LIVE.bulk) return;
    // Its place is open when the travel ends.
    const opens = until > 0 ? Math.max(0, until - now()) : 0;
    for (const item of fresh) {
      if (!item.move) continue;
      const el = holder.current?.querySelector(`[data-item-key="${CSS.escape(item.key)}"]`)?.firstElementChild;
      riseIn(el, opens);
    }
    // `order` names the list: the items are read as they stand when it changes.
  }, [order, holder, entering, until]);
  return until > 0;
}

/** Test seam: the gate as a board that has stood, in a window he has watched, with no input of his; or as no board at all. */
export function settleBoardMotionForTest(live: boolean): void {
  gate.users = live ? Math.max(1, gate.users) : 0;
  gate.asks = 0;
  gate.openedAt = gate.shownAt = gate.inputAt = live ? -1e9 : 0;
}
