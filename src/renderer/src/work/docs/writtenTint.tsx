import { useEffect, useRef, useState } from "react";
import type { CanvasItem } from "@shared/work";
import { WRITTEN } from "../../lib/ease";
import { rejoinGlide } from "../watch/follow";
import { useFollowedPlace, useItemTouches } from "../watch/live";
import type { Touch } from "../watch/touches";

/**
 * An agent's write, marked in a document (docs/DESIGN.md "Presence"): the top-level block a write landed in (the touch's
 * `where.block`, the first block that changed: a hint, history keeps the author) is tinted `add-bg-soft` at once, holds
 * `WRITTEN.holdMs` and fades over `WRITTEN.fadeMs`. The tint is a layer over the block, laid under the scroller's flow
 * from an anchor at the text's top, so the editor's own DOM is never touched and the tint scrolls with the words. A
 * subagent's view that follows the writer brings the block into view (left where it is when it is in view already). A
 * touch that names no block, or one the document no longer has, marks nothing: the pane shows the item.
 */

/** The editor, as far as this reads it: its top-level blocks in order, and the element it draws them in. */
export interface BlockEditor {
  document: readonly { id: string }[];
  domElement?: HTMLElement | null;
  /** Each change the editor takes (the write's own frames among them). Returns its off. */
  onChange?(listener: () => void): (() => void) | void;
}

/** The element of the document's `index`th top-level block, or null. */
export function blockElement(editor: BlockEditor | null, index: number | undefined): HTMLElement | null {
  if (!editor || index === undefined || index < 0) return null;
  const id = editor.document[index]?.id;
  return id ? (editor.domElement?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`) ?? null) : null;
}

/** Whether the element shows whole in its scroller. */
function inView(el: HTMLElement): boolean {
  const scroller = el.closest<HTMLElement>("[data-doc-scroller]");
  if (!scroller) return true;
  const box = el.getBoundingClientRect();
  const port = scroller.getBoundingClientRect();
  return box.top >= port.top && box.bottom <= port.bottom;
}

interface Tint {
  id: number;
  top: number;
  left: number;
  width: number;
  height: number;
  /** the hold has ended: the tint fades */
  fading: boolean;
}

/** The tint layer for an item's document: rendered before the editor, at the text's top. */
export function WrittenTints({ env, item, editor }: { env: string; item: Pick<CanvasItem, "id" | "sessionId">; editor: BlockEditor | null }) {
  const anchor = useRef<HTMLDivElement | null>(null);
  const [tints, setTints] = useState<readonly Tint[]>([]);
  const next = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);
  const later = (ms: number, run: () => void): void => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, ms);
    timers.current.add(timer);
  };

  const scrollTo = (touch: Touch): void => {
    const el = blockElement(editor, touch.where?.block);
    if (el && !inView(el)) el.scrollIntoView({ block: "center", behavior: rejoinGlide().duration ? "smooth" : "instant" });
  };
  // A write's mark is laid once the editor has taken the change it names (its frames may come after the touch), or after
  // `WRITTEN.waitMs` on the text as it stands; a following view's scroll goes with it.
  const waiting = useRef(new Map<Touch, { scroll: boolean }>());
  const lay = (touch: Touch): void => {
    const was = waiting.current.get(touch);
    if (!was) return;
    waiting.current.delete(touch);
    if (was.scroll) scrollTo(touch);
    const el = blockElement(editor, touch.where?.block);
    const at = anchor.current?.getBoundingClientRect();
    if (!el || !at) return;
    const box = el.getBoundingClientRect();
    const id = next.current++;
    setTints((prev) => [...prev, { id, top: box.top - at.top, left: box.left - at.left, width: box.width, height: box.height, fading: false }]);
    later(WRITTEN.holdMs, () => setTints((prev) => prev.map((t) => (t.id === id ? { ...t, fading: true } : t))));
    later(WRITTEN.holdMs + WRITTEN.fadeMs, () => setTints((prev) => prev.filter((t) => t.id !== id)));
  };
  const layRef = useRef(lay);
  useEffect(() => {
    layRef.current = lay;
  });
  useEffect(() => {
    const off = editor?.onChange?.(() => {
      for (const touch of [...waiting.current.keys()]) layRef.current(touch);
    });
    return typeof off === "function" ? off : undefined;
  }, [editor]);
  // Only a write tints: a suggestion is the item's review marks' to show, and names no block.
  useItemTouches(env, item, (touch: Touch) => {
    if (touch.effect !== "write" || touch.where?.block === undefined) return;
    waiting.current.set(touch, { scroll: false });
    later(WRITTEN.waitMs, () => layRef.current(touch));
  });
  useFollowedPlace(env, item, (touch) => {
    const was = waiting.current.get(touch);
    if (was) was.scroll = true;
    else scrollTo(touch);
  });

  return (
    <div ref={anchor} data-written-tints aria-hidden className="pointer-events-none relative h-0">
      {tints.map((t) => (
        <span
          key={t.id}
          data-written={t.fading ? "fading" : "on"}
          className={`absolute z-1 rounded-sm transition-opacity duration-(--dur-written-fade) ease-(--ease-out) motion-reduce:transition-none ${t.fading ? "opacity-0" : "opacity-100"} bg-(--add-bg-soft)`}
          style={{ top: t.top, left: t.left, width: t.width, height: t.height }}
        />
      ))}
    </div>
  );
}
