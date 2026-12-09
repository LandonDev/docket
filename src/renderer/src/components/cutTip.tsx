import { cloneElement, useEffect, useRef, useState, type ReactElement, type Ref } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/**
 * Text that may be cut, on one line or at a clamp, whole on hover only while
 * it is cut: the tooltip of a line that fits would say it twice. `children`
 * is the element that cuts, or one that holds it (a `.truncate` or a
 * `line-clamp` inside it is read too).
 *
 * `TruncateTip` (tip.tsx) is the same promise for a handful of lines; this
 * one is for a list. A board draws hundreds of these and scrolls rows in and out, so nothing
 * is measured as a row mounts: one ResizeObserver for every line reads each
 * after the layout that sized it, which forces none of its own, and new
 * words in a line that kept its box are read once, after they paint. The
 * tooltip is always in the tree and off until the line is cut, so a line
 * that starts to cut is never mounted again under the pointer.
 */

const CUTS = ".truncate, [class*='line-clamp']";

/** Whether the element, or a cutting element inside it, shows less than it holds. */
export function isCut(el: HTMLElement): boolean {
  const over = (t: HTMLElement) => t.scrollWidth > t.clientWidth || t.scrollHeight > t.clientHeight + 1;
  if (over(el)) return true;
  for (const inner of el.querySelectorAll<HTMLElement>(CUTS)) if (over(inner)) return true;
  return false;
}

const readers = new WeakMap<Element, () => void>();
let observer: ResizeObserver | null = null;

/** Read `el` after each layout that sizes it; without a ResizeObserver (a test's DOM), once now. */
function watch(el: HTMLElement, read: () => void): () => void {
  if (typeof ResizeObserver === "undefined") {
    read();
    return () => {};
  }
  observer ??= new ResizeObserver((entries) => {
    for (const entry of entries) readers.get(entry.target)?.();
  });
  readers.set(el, read);
  observer.observe(el);
  return () => {
    readers.delete(el);
    observer?.unobserve(el);
  };
}

export function CutTip({
  text,
  focusable = false,
  children,
}: {
  text: string;
  /** While it is cut the line is a tab stop, and focus opens the tooltip: for words that are a row's only
   *  explanation (a failed step with no log), which a keyboard must be able to read whole. */
  focusable?: boolean;
  children: ReactElement<{ ref?: Ref<HTMLElement>; tabIndex?: number }>;
}) {
  const [el, ref] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => (el ? watch(el, () => setCut(isCut(el))) : undefined), [el]);
  // New words in the same box resize nothing: read them once they have painted.
  const drawn = useRef(text);
  useEffect(() => {
    if (!el || drawn.current === text) return;
    drawn.current = text;
    setCut(isCut(el));
  }, [el, text]);
  return (
    <Tooltip disabled={!cut}>
      <TooltipTrigger render={cloneElement(children, focusable && cut ? { ref, tabIndex: 0 } : { ref })} />
      {/* The whole text may hold a word longer than the tip is wide (a link): it breaks inside the tip, never out of it. */}
      <TooltipContent className="max-w-sm">
        <span className="min-w-0 break-words">{text}</span>
      </TooltipContent>
    </Tooltip>
  );
}
