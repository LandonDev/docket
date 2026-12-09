import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { cloneElement, createContext, isValidElement, useContext, useId, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { defineChunk } from "@renderer/lib/lazyChunk";
import { TOOLTIP } from "@renderer/lib/ease";
import type * as Primitive from "./tooltip-primitive";

/** The hover delay before a label opens, and the grace after the pointer
 *  leaves during which a neighbour's label moves instead of reopening
 *  (`TOOLTIP` in lib/ease.ts). A Popover opened on hover reads these rather
 *  than writing a number. */
export const TOOLTIP_DELAY = TOOLTIP.delay;
export const TOOLTIP_CLOSE_DELAY = TOOLTIP.closeDelay;

/**
 * Tooltips open after a short delay, from the trigger, as one dark label.
 * Each Tooltip carries its own delay; a TooltipProvider around a toolbar
 * makes neighbours share one so the label moves instead of reopening.
 * Never a Tooltip beside a title=.
 *
 * The Base UI primitive and its floating stack (about 150 kB) stay out of
 * the first paint: until the tooltips wake, a Tooltip is its trigger alone,
 * rendered as the same element. A pointer entering a trigger, or focus
 * landing on one, loads the primitive and wakes them, after which every
 * tooltip is the real one. (The idle slot after the first thread opens only
 * loads the code; the swap waits for a pointer or a focus.) The swap mounts
 * each trigger again: a trigger that holds the focus is focused again at
 * once, under the same `data-tip-id`, so the ring stays and Base UI opens its
 * label; focus inside a trigger (a rename field in a row) or in an open
 * dialog or menu holds the swap until it leaves, and focus anywhere else
 * (the composer) is not touched by it, so it holds nothing.
 *
 * The provider is never cold: it is Base UI's own from the first paint (a
 * context and a delay group, no floating stack), because a swap there would
 * remount everything it holds. A pane's More opened by its first press went
 * with its header's provider when the tooltips woke (J43).
 */
export const tooltipChunk = defineChunk("tooltip", () => import("./tooltip-primitive"));

const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** What holds the focus, as the swap sees it: nothing it mounts again (no
 *  focus, or focus outside every trigger, such as the composer: the swap
 *  remounts only what sits inside a trigger), a trigger itself (the swap
 *  hands the focus to its new element), or a hold: a control inside a
 *  trigger (a rename field), which the swap would pull from under the
 *  keyboard, or an open dialog or menu, which gives the focus back on close
 *  to the element that opened it, perhaps a cold trigger the swap would
 *  have replaced. */
function focusNow(): { kind: "none" } | { kind: "trigger"; id: string } | { kind: "held" } {
  const active = typeof document === "undefined" ? null : document.activeElement;
  if (!active || active === document.body) return { kind: "none" };
  const id = active.getAttribute(TIP_ID);
  if (id) return { kind: "trigger", id };
  return active.closest(HOLDS) ? { kind: "held" } : { kind: "none" };
}

/** Where a focus holds the swap: inside a trigger, or in a popup that hands the focus back when it closes. */
const HOLDS = "[data-tip-id], [role=dialog], [role=alertdialog], [role=menu]";

/** The attribute that names a trigger across the swap: the cold element and
 *  the real one carry the same id, its Tooltip's. */
const TIP_ID = "data-tip-id";

/** Whether a pointer is pressed: a swap now would replace the trigger under
 *  its click (the mousedown on the old node, the click on nothing). The mark
 *  clears a macrotask after the release, once the click has dispatched. */
let pressed = false;
let presses = 0;
/** A wake that came while pressed, run at the release. */
let heldWake = false;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    () => {
      pressed = true;
      presses++;
    },
    true,
  );
  const release = () => {
    const at = presses;
    setTimeout(() => {
      if (at !== presses) return;
      pressed = false;
      if (!heldWake) return;
      heldWake = false;
      wake();
    }, 0);
  };
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
}

/** Wakes every cold tooltip on screen. A focused trigger swaps at once and
 *  its new element takes the focus; while a control inside a trigger, or an
 *  open dialog or menu, has the focus the swap waits for it to leave, so a
 *  rename in progress keeps its text and a closing dialog finds its opener; while a pointer is pressed it waits for the release. The wait after
 *  the focus leaves is a macrotask, not a microtask: the browser clears the
 *  focus before it places the next one, so a microtask would swap while
 *  nothing is focused and unmount the trigger a Tab was landing on. A task
 *  later, `wake` sees where the focus landed and carries it across. */
function wake(): void {
  if (published) return;
  if (pressed) {
    heldWake = true;
    return;
  }
  const focus = focusNow();
  if (focus.kind === "held") {
    document.addEventListener("focusout", () => setTimeout(wake, 0), { once: true });
    return;
  }
  const publish = () => {
    published = tooltipChunk.loaded();
    for (const listener of listeners) listener();
  };
  if (focus.kind === "none") {
    publish();
    return;
  }
  flushSync(publish);
  for (const el of document.querySelectorAll<HTMLElement>(`[${TIP_ID}]`)) {
    if (el.getAttribute(TIP_ID) !== focus.id) continue;
    if (el !== document.activeElement) el.focus({ preventScroll: true });
    break;
  }
}

/** The element a trigger is now: itself while it is in the document, else
 *  the one the swap mounted in its place under the same `data-tip-id`. A
 *  control kept to be given the focus back later (a menu's opener, taken at
 *  the press while the menu's code loads) is read through this, since the
 *  tooltips may wake between the press and the close. */
export function liveTrigger(el: HTMLElement | null): HTMLElement | null {
  if (!el || el.isConnected) return el;
  const id = el.getAttribute(TIP_ID);
  if (!id) return el;
  return el.ownerDocument.querySelector<HTMLElement>(`[${TIP_ID}="${CSS.escape(id)}"]`) ?? el;
}

/** Test seam: forget the published primitive and any press. */
export function resetTooltips(): void {
  published = null;
  pressed = false;
  heldWake = false;
}

/** Loads the primitive and wakes every cold tooltip on screen. */
export function warmTooltips(): void {
  if (published) return;
  if (tooltipChunk.loaded()) wake();
  else tooltipChunk.load().then(wake, () => {});
}

/** A pointer entering a cold trigger, or focus landing on one, warms them a
 *  macrotask later, never in its own task: a press that came with the enter
 *  (a touch, a pen, a click's focus) is seen first, and the swap waits for
 *  its release. */
function warmSoon(): void {
  if (published) return;
  setTimeout(warmTooltips, 0);
}
/** The primitive the tooltips render with: set by `wake` alone, so a cold
 *  tooltip re-rendering after the chunk loaded does not swap on its own. */
let published: typeof Primitive | null = null;
const read = (): typeof Primitive | null => published;
function usePrimitive(): typeof Primitive | null {
  return useSyncExternalStore(subscribe, read, read);
}

function TooltipProvider({ delay = TOOLTIP_DELAY, closeDelay = TOOLTIP_CLOSE_DELAY, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay} {...props} />;
}

/** The id a Tooltip gives its trigger. It lives in the Tooltip, which the
 *  swap keeps; the trigger under it is mounted again. */
const TipId = createContext<string | null>(null);

function Tooltip<Payload>(props: TooltipPrimitive.Root.Props<Payload>) {
  const P = usePrimitive();
  const id = useId();
  // Cold, its children are the trigger alone (a payload function is the primitive's to call).
  return <TipId.Provider value={id}>{P ? <P.Tooltip {...props} /> : (props.children as ReactNode)}</TipId.Provider>;
}

type ColdTrigger = { render?: unknown; children?: ReactNode; className?: string };
type Warmable = { onPointerEnter?: (event: unknown) => void; onFocus?: (event: unknown) => void; children?: ReactNode };

function TooltipTrigger<Payload>(props: TooltipPrimitive.Trigger.Props<Payload>) {
  const P = usePrimitive();
  // A trigger outside a Tooltip (one on a handle) names itself.
  const own = useId();
  const id = useContext(TipId) ?? own;
  if (P) return <P.TooltipTrigger {...props} data-tip-id={id} />;
  const { render, children, className } = props as ColdTrigger;
  const warm = { onPointerEnter: warmSoon, onFocus: warmSoon, [TIP_ID]: id };
  if (isValidElement(render)) {
    const element = render as ReactElement<Warmable>;
    const { onPointerEnter, onFocus } = element.props;
    return cloneElement(
      element,
      {
        onPointerEnter: (event: unknown) => {
          onPointerEnter?.(event);
          warmSoon();
        },
        onFocus: (event: unknown) => {
          onFocus?.(event);
          warmSoon();
        },
        [TIP_ID]: id,
      } as Warmable,
      children ?? element.props.children,
    );
  }
  if (typeof render === "function") {
    return (render as (props: Record<string, unknown>, state: { open: boolean }) => ReactElement)({ ...warm, children, className }, { open: false });
  }
  return (
    <button type="button" data-slot="tooltip-trigger" className={className} {...warm}>
      {children}
    </button>
  );
}

/** Where a tooltip's label mounts when its trigger is in another window (the pop-out): that window's body. */
const TooltipContainer = createContext<HTMLElement | null>(null);
export const TooltipContainerProvider = TooltipContainer.Provider;

function TooltipContent(props: Parameters<typeof Primitive.TooltipContent>[0]) {
  const P = usePrimitive();
  const container = useContext(TooltipContainer);
  return P ? <P.TooltipContent container={container} {...props} /> : null;
}

function TooltipArrow(props: TooltipPrimitive.Arrow.Props) {
  const P = usePrimitive();
  return P ? <P.TooltipArrow {...props} /> : null;
}

export { Tooltip, TooltipArrow, TooltipTrigger, TooltipContent, TooltipProvider };
