import { type RefObject, useLayoutEffect, useRef } from "react";
import { DUR, SPRING_LAYOUT_CSS } from "./ease";
import { reducedMotion } from "./motion";

/**
 * A box whose content grows or shrinks glides to its new height instead of
 * stepping: the open tool table when rows land (transcript/ActionGroup.tsx),
 * a streaming code block when a line lands (surfaces/CodeBlock.tsx).
 *
 * `layout` is the layout spring the table's fold lives in; `base` is the
 * short ease a code block grows on. The box clips what lies past its drawn
 * height, so content is cut while it glides, never overlaid.
 */
export type GlideCurve = "layout" | "base";

const CURVES: Record<GlideCurve, { transition: string; ms: number }> = {
  layout: { transition: "height var(--dur-layout) var(--ease-layout)", ms: SPRING_LAYOUT_CSS.ms },
  base: { transition: "height var(--dur-base) var(--ease-out)", ms: DUR.base * 1000 },
};

/** Past the curve's time a glide ends on its own, transitionend or not. */
const END_SLACK_MS = 50;

type Glide = { end: () => void };

const glides = new WeakMap<HTMLElement, Glide>();

/** Whether a glide is under way on the box. */
export function isGliding(box: HTMLElement): boolean {
  return glides.has(box);
}

/** Ends the box's glide at once: its natural height shows. */
export function stopGlide(box: HTMLElement): void {
  glides.get(box)?.end();
}

/**
 * Makes the styles just written the ones a transition starts from. It asks
 * for a computed value no layout feeds, so the browser resolves style alone:
 * `void el.offsetHeight` did the same and laid the page out to do it.
 */
export function commitStyle(el: HTMLElement): void {
  void getComputedStyle(el).transitionProperty;
}

/**
 * Glides `box` from `before` (the height it was drawn at before its content
 * changed) to its natural height now. Mid-glide the drawn height is the
 * animated one, so a change that lands while it glides retargets from where
 * the box is on screen: `before` itself when the caller says it is the
 * height `shown` (an observer's last report), else a read of the box.
 * Nothing moves under reduced motion, for a box with no layout (a hidden
 * pane) or for a change under a pixel. Returns the natural height.
 *
 * One layout read is left, the natural height: the new content has to be
 * laid out before the frame paints for the glide to know where it ends.
 */
export function glideHeight(box: HTMLElement, curve: GlideCurve, before: number | null, shown = false): number {
  const from = before === null || (isGliding(box) && !shown) ? box.getBoundingClientRect().height : before;
  stopGlide(box);
  const to = box.offsetHeight;
  if (Math.abs(to - from) < 1 || !box.isConnected || box.offsetParent === null || prefersReducedMotion()) return to;
  const { transition, ms } = CURVES[curve];
  box.style.transition = "none";
  box.style.height = `${from}px`;
  commitStyle(box);
  box.style.transition = transition;
  box.style.height = `${to}px`;
  box.dataset.heightGlide = "";
  const onEnd = (event: TransitionEvent): void => {
    // A row's own transitions bubble up to the box; only its height ends it.
    if (event.target === box && event.propertyName === "height") end();
  };
  const timer = setTimeout(() => end(), ms + END_SLACK_MS);
  const end = (): void => {
    clearTimeout(timer);
    box.removeEventListener("transitionend", onEnd);
    box.style.transition = "";
    box.style.height = "";
    delete box.dataset.heightGlide;
    glides.delete(box);
  };
  box.addEventListener("transitionend", onEnd);
  glides.set(box, { end });
  return to;
}

/**
 * Whether this page's ResizeObserver reports: true from the first report any
 * glide box gets. Until then (the first box of a launch, a test's observer
 * that never fires) the hook reads the box as it used to.
 */
let reports = false;

/**
 * Glides `boxRef`'s box whenever `key` changes, never on the first run, so
 * nothing moves at mount. The height it glides from is the one the box was
 * last laid out at, which a ResizeObserver reports after every layout that
 * changed it: at mount, for growth the key does not name (a row's body
 * opening) and frame by frame through a glide, so a retarget starts from
 * the height on screen. The hook reads no layout of its own for it.
 * `enabled` turning false ends a glide at once. `hold` names what else may
 * change the box in the same commit with motion of its own (a fold opening,
 * a table's entry): a commit that changes it glides nothing.
 */
export function useHeightGlide(
  boxRef: RefObject<HTMLElement | null>,
  key: string | number,
  { enabled, curve, hold = "" }: { enabled: boolean; curve: GlideCurve; hold?: string },
): void {
  const drawn = useRef<number | null>(null);
  const lastKey = useRef(key);
  const lastHold = useRef(hold);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (!reports) drawn.current = box.offsetHeight;
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      reports = true;
      drawn.current = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
      stopGlide(box);
    };
  }, [boxRef]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const held = lastHold.current !== hold;
    lastHold.current = hold;
    if (!enabled || held) stopGlide(box);
    if (lastKey.current === key) return;
    lastKey.current = key;
    // An observer that reports keeps `drawn` itself: the height on screen now, the new one after the next layout.
    if (enabled && !held) {
      const to = glideHeight(box, curve, drawn.current, reports);
      if (!reports) drawn.current = to;
    } else if (!reports) drawn.current = box.offsetHeight;
  }, [boxRef, key, enabled, curve, hold]);
}

function prefersReducedMotion(): boolean {
  return reducedMotion();
}
