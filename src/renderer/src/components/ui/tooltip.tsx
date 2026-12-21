import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { Children, cloneElement, createContext, Fragment, isValidElement, useContext, useId, useLayoutEffect, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { defineChunk } from "@renderer/lib/lazyChunk";
import { useKept } from "@renderer/lib/keptValue";
import { SCROLL_QUIET_MS, TOOLTIP } from "@renderer/lib/ease";
import { QUIET_ATTR } from "@renderer/lib/scrollActivity";
import type * as Primitive from "./tooltip-primitive";
import { Kbd, KbdGroup } from "./kbd";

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
 * landing on one, loads the primitive and wakes that tooltip, then the rest
 * a few at a time in later tasks (`wake`), after which every tooltip is the
 * real one: one task swapping a whole board's took 55 ms. (The idle slot
 * after the first thread opens only loads the code; the swap waits for a
 * pointer or a focus.) The swap mounts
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
 *
 * Awake, a plain Tooltip (triggers, one content of text, tags and key caps,
 * `disabled` at most) builds no root of its own while a `TooltipHost` is
 * mounted (first in App.tsx's tree): its trigger opens the host's one
 * shared root with the content's props as its payload, so a window of rail
 * rows holds one floating stack, not one per row. The trigger keeps its focus, its delay
 * and its provider's delay group; the label renders under the host, which
 * is why it must read no context (the pop-out's container rides in the
 * payload). Any other Tooltip keeps a root of its own, as does every
 * Tooltip with no host (a test, a preview).
 */
export const tooltipChunk = defineChunk("tooltip", () => import("./tooltip-primitive"));

/** Who hears a `TooltipHost` mount or leave. */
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

/** A tooltip's wake, one per Tooltip (and per trigger outside one): its
 *  parts swap together, in one commit, when it wakes. */
type Cell = { awake: boolean; listeners: Set<() => void> };
/** The cold and woken tooltips mounted now, by the `data-tip-id` they give their triggers. */
const cells = new Map<string, Cell>();
/** The host's own, woken with the first tooltip a person reaches. */
const HOST = "tooltip-host";
/** Tooltips a pointer or a focus reached, woken first. */
const wanted = new Set<string>();
/** Whether the next swap takes every cold tooltip at once (`warmTooltips`). */
let everything = false;
let queued = false;
let waitingFocus = false;
/** How many cold tooltips the next background slice wakes, sized from the last one's time. */
let slice = 16;
const SLICE_MS = 6;

/** Wakes cold tooltips: the ones a person reached (and the host) first, then
 *  the rest a slice per task, each slice sized to stay well under a frame, so
 *  no one task swaps a whole page of them. Nothing swaps while a scroller
 *  scrolls under a still pointer (`data-scroll-quiet`): the run waits for it to
 *  rest. A focused trigger swapped in a slice is focused again at once; while
 *  a control inside a trigger, or an open dialog or menu, has the focus the
 *  run waits for it to leave, so a rename in progress keeps its text and a
 *  closing dialog finds its opener; while a pointer is pressed it waits for
 *  the release. The wait after the focus leaves is a macrotask, not a
 *  microtask: the browser clears the focus before it places the next one, so
 *  a microtask would swap while nothing is focused and unmount the trigger a
 *  Tab was landing on. A task later, `wake` sees where the focus landed and
 *  carries it across. */
function wake(): void {
  queued = false;
  const mod = tooltipChunk.loaded();
  if (!mod) return;
  if (pressed) {
    heldWake = true;
    return;
  }
  const focus = focusNow();
  if (focus.kind === "held") {
    if (waitingFocus) return;
    waitingFocus = true;
    document.addEventListener(
      "focusout",
      () => {
        waitingFocus = false;
        later(0);
      },
      { once: true },
    );
    return;
  }
  if (document.querySelector(`[${QUIET_ATTR}]`)) {
    later(SCROLL_QUIET_MS);
    return;
  }
  const cold = [...cells].filter(([, cell]) => !cell.awake);
  let group: Cell[];
  if (everything || !published) {
    // The first swap takes what was reached and the host; `warmTooltips` takes everything.
    group = cold.filter(([id]) => everything || id === HOST || wanted.has(id)).map(([, cell]) => cell);
  } else if (wanted.size > 0) {
    group = cold.filter(([id]) => wanted.has(id)).map(([, cell]) => cell);
  } else {
    group = cold.slice(0, slice).map(([, cell]) => cell);
  }
  const background = !everything && wanted.size === 0 && published !== null;
  everything = false;
  wanted.clear();
  const commit = (): void => {
    published = mod;
    for (const cell of group) {
      cell.awake = true;
      for (const listener of cell.listeners) listener();
    }
  };
  const needsSync = !background || focus.kind === "trigger";
  const started = performance.now();
  if (needsSync) flushSync(commit);
  else commit();
  if (background && group.length > 0 && needsSync) {
    const ms = performance.now() - started;
    slice = Math.max(4, Math.min(64, Math.round((group.length * SLICE_MS) / Math.max(ms, 0.5))));
  }
  if (focus.kind === "trigger") {
    for (const el of document.querySelectorAll<HTMLElement>(`[${TIP_ID}]`)) {
      if (el.getAttribute(TIP_ID) !== focus.id) continue;
      if (el !== document.activeElement) el.focus({ preventScroll: true });
      break;
    }
  }
  if ([...cells.values()].some((cell) => !cell.awake)) later(0);
}

function later(ms: number): void {
  if (queued) return;
  queued = true;
  setTimeout(wake, ms);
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

/** Test seam: forget the published primitive, any press and any wait; the tooltips mounted now are cold again. */
export function resetTooltips(): void {
  published = null;
  pressed = false;
  heldWake = false;
  everything = false;
  wanted.clear();
  for (const cell of cells.values()) cell.awake = false;
}

/** Loads the primitive and wakes every cold tooltip on screen at once. */
export function warmTooltips(): void {
  everything = true;
  if (tooltipChunk.loaded()) wake();
  else tooltipChunk.load().then(wake, () => {});
}

/** A pointer entering a cold trigger, or focus landing on one, wakes its
 *  tooltip a macrotask later, never in its own task: a press that came with
 *  the enter (a touch, a pen, a click's focus) is seen first, and the swap
 *  waits for its release. The other tooltips follow in slices. */
function warmSoon(id: string): void {
  if (cells.get(id)?.awake) return;
  wanted.add(id);
  setTimeout(() => {
    if (tooltipChunk.loaded()) wake();
    else tooltipChunk.load().then(wake, () => {});
  }, 0);
}
/** Whether a `TooltipHost` is mounted. */
let host = false;
const hosted = (): boolean => host;
function notify(): void {
  for (const listener of listeners) listener();
}

/** The primitive the tooltips render with: set by `wake` alone, so a cold
 *  tooltip re-rendering after the chunk loaded does not swap on its own. */
let published: typeof Primitive | null = null;

/** The primitive a tooltip renders with: its cell's, under `id`, once that
 *  cell woke. A tooltip mounted after the first swap mounts awake. A part
 *  that is not `own` (a trigger inside a Tooltip) takes its Tooltip's and
 *  keeps no cell. */
function usePrimitive(id: string, own = true): typeof Primitive | null {
  const [store] = useState(() => {
    const cell: Cell = { awake: published !== null, listeners: new Set() };
    return {
      subscribe(listener: () => void): () => void {
        if (!own) return () => {};
        cells.set(id, cell);
        cell.listeners.add(listener);
        // Mounted cold while a wake ran: the next slice takes it.
        if (published && !cell.awake) later(0);
        return () => {
          cell.listeners.delete(listener);
          if (cell.listeners.size === 0 && cells.get(id) === cell) cells.delete(id);
        };
      },
      read: (): typeof Primitive | null => (own && cell.awake ? published : null),
    };
  });
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}

function TooltipProvider({ delay = TOOLTIP_DELAY, closeDelay = TOOLTIP_CLOSE_DELAY, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay} {...props} />;
}

/** The id a Tooltip gives its trigger. It lives in the Tooltip, which the
 *  swap keeps; the trigger under it is mounted again. */
const TipId = createContext<string | null>(null);
/** The primitive a Tooltip's parts render with: the Tooltip's own, so they swap with it. */
const TipPrimitive = createContext<typeof Primitive | null>(null);

/** A plain Tooltip's part in the shared root: its label's props and whether it opens. */
type Shared = { payload: Primitive.SharedTip; disabled?: boolean };
const SharedOf = createContext<Shared | null>(null);

/** The shared root, once, first in the app's tree: every plain Tooltip opens this root rather than one of its own. */
export function TooltipHost() {
  const P = usePrimitive(HOST);
  // Marked in its render too, so the Tooltips after it in the tree mount shared at the first paint rather than
  // with roots of their own dropped a moment later, which would mount each trigger again.
  useState(() => (host = true));
  useLayoutEffect(() => {
    host = true;
    notify();
    return () => {
      host = false;
      notify();
    };
  }, []);
  return P ? <P.SharedTooltip /> : null;
}

/** Whether a label reads nothing from where it is: text, tags, key caps. A component may read a context the host
 *  is not under, so a label holding one keeps a root of its own. */
function plain(node: ReactNode): boolean {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") return true;
  if (Array.isArray(node)) return node.every(plain);
  if (!isValidElement(node)) return false;
  const { type } = node;
  if (typeof type !== "string" && type !== Fragment && type !== Kbd && type !== KbdGroup) return false;
  return plain((node.props as { children?: ReactNode }).children);
}

/** A Tooltip's part in the shared root, or null when it needs a root of its own: a prop beyond `disabled`, a
 *  payload function, a child other than its triggers and one content, or a label that is not `plain`. */
function sharedOf(props: TooltipPrimitive.Root.Props<unknown>, container: HTMLElement | null): Shared | null {
  const { children, disabled, ...rest } = props;
  if (Object.keys(rest).length > 0 || typeof children === "function") return null;
  let content: Primitive.SharedTip | null = null;
  for (const child of Children.toArray(children as ReactNode)) {
    if (!isValidElement(child)) return null;
    if (child.type === TooltipTrigger) continue;
    if (child.type !== TooltipContent || content || !plain((child.props as Primitive.SharedTip).children)) return null;
    content = { container, ...(child.props as Primitive.SharedTip) };
  }
  return content ? { payload: content, disabled } : null;
}

function samePlainNode(a: ReactNode, b: ReactNode): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => samePlainNode(item, b[i]));
  }
  if (!isValidElement(a) || !isValidElement(b)) return false;
  if (a.type !== b.type || a.key !== b.key) return false;
  const pa = a.props as Record<string, unknown>;
  const pb = b.props as Record<string, unknown>;
  const keys = Object.keys(pa);
  if (keys.length !== Object.keys(pb).length) return false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(pb, key)) return false;
    if (key === "children") {
      if (!samePlainNode(pa.children as ReactNode, pb.children as ReactNode)) return false;
    } else if (!Object.is(pa[key], pb[key])) return false;
  }
  return true;
}

function sameShared(a: Shared | null, b: Shared | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.disabled !== b.disabled) return false;
  const pa = a.payload as Record<string, unknown>;
  const pb = b.payload as Record<string, unknown>;
  const keys = Object.keys(pa);
  if (keys.length !== Object.keys(pb).length) return false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(pb, key)) return false;
    if (key === "children") {
      if (!samePlainNode(pa.children as ReactNode, pb.children as ReactNode)) return false;
    } else if (!Object.is(pa[key], pb[key])) return false;
  }
  return true;
}

function Tooltip<Payload>(props: TooltipPrimitive.Root.Props<Payload>) {
  const id = useId();
  const P = usePrimitive(id);
  const shares = useSyncExternalStore(subscribe, hosted, hosted);
  const container = useContext(TooltipContainer);
  const shared = useKept(P && shares ? sharedOf(props as TooltipPrimitive.Root.Props<unknown>, container) : null, sameShared);
  // Cold, or shared, its children are the triggers alone (a payload function is the primitive's to call).
  return (
    <TipId.Provider value={id}>
      <TipPrimitive.Provider value={P}>
        <SharedOf.Provider value={shared}>{P && !shared ? <P.Tooltip {...props} /> : (props.children as ReactNode)}</SharedOf.Provider>
      </TipPrimitive.Provider>
    </TipId.Provider>
  );
}

type ColdTrigger = { render?: unknown; children?: ReactNode; className?: string };
type Warmable = { onPointerEnter?: (event: unknown) => void; onFocus?: (event: unknown) => void; children?: ReactNode };

function TooltipTrigger<Payload>(props: TooltipPrimitive.Trigger.Props<Payload>) {
  // A trigger outside a Tooltip (one on a handle) names itself and wakes on its own.
  const own = useId();
  const inside = useContext(TipId);
  const id = inside ?? own;
  const mine = usePrimitive(own, inside === null);
  const theirs = useContext(TipPrimitive);
  const P = inside === null ? mine : theirs;
  const shared = useContext(SharedOf);
  if (P && shared) {
    const trigger = props as TooltipPrimitive.Trigger.Props<Primitive.SharedTip>;
    return <P.TooltipTrigger {...trigger} handle={P.sharedTip} payload={shared.payload} disabled={trigger.disabled ?? shared.disabled} data-tip-id={id} />;
  }
  if (P) return <P.TooltipTrigger {...props} data-tip-id={id} />;
  const { render, children, className } = props as ColdTrigger;
  const warmMe = () => warmSoon(id);
  const warm = { onPointerEnter: warmMe, onFocus: warmMe, [TIP_ID]: id };
  if (isValidElement(render)) {
    const element = render as ReactElement<Warmable>;
    const { onPointerEnter, onFocus } = element.props;
    return cloneElement(
      element,
      {
        onPointerEnter: (event: unknown) => {
          onPointerEnter?.(event);
          warmMe();
        },
        onFocus: (event: unknown) => {
          onFocus?.(event);
          warmMe();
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
  const P = useContext(TipPrimitive);
  const container = useContext(TooltipContainer);
  // A shared Tooltip's label is drawn by the host, from the trigger's payload.
  const shared = useContext(SharedOf);
  return P && !shared ? <P.TooltipContent container={container} {...props} /> : null;
}

function TooltipArrow(props: TooltipPrimitive.Arrow.Props) {
  const P = useContext(TipPrimitive);
  return P ? <P.TooltipArrow {...props} /> : null;
}

export { Tooltip, TooltipArrow, TooltipTrigger, TooltipContent, TooltipProvider };
