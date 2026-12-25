import { useEffect, type RefObject } from "react";
import { chordKey } from "../../../lib/keys";

/** What he types in: a file that opens on its own does not take it from him. */
export const TYPED_IN = "textarea, input, [contenteditable='true']";

/** A focus this long after his last press or shortcut is a file's own doing. */
const HIS_MS = 400;

/**
 * Keeps the caret where he types while a file opens beside the page. A sheet's editor takes the focus as it loads, a
 * second or more after the file opened, and what he types next would land in a cell. A focus that goes from a field
 * of the page into the file with no press and no shortcut of his behind it goes back, his selection with it. His own
 * press in the file, and Tab, move it as ever.
 */
export function useCaretKept(page: RefObject<HTMLElement | null>, beside: boolean): void {
  useEffect(() => {
    if (!beside) return undefined;
    let his = -Infinity;
    let left: { field: HTMLElement; range: Range | null } | null = null;
    const press = (): void => void (his = performance.now());
    const key = (e: KeyboardEvent): void => {
      if (e.key === "Tab" || chordKey(e)) press();
    };
    const out = (e: FocusEvent): void => {
      const field = e.target;
      if (!(field instanceof HTMLElement) || !field.matches(TYPED_IN) || !page.current?.contains(field)) return;
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      left = { field, range: range && field.contains(range.startContainer) ? range.cloneRange() : null };
    };
    const into = (e: FocusEvent): void => {
      const was = left;
      left = null;
      if (!was || e.relatedTarget !== was.field || performance.now() - his < HIS_MS) return;
      if (!(e.target instanceof HTMLElement) || !e.target.closest("[data-canvas-pane]")) return;
      // Once the file is done with the focus it took: before the next key, whatever it set after.
      queueMicrotask(() => {
        if (!was.field.isConnected || was.field.closest("[inert]")) return;
        was.field.focus({ preventScroll: true });
        if (!was.range) return;
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(was.range);
      });
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("focusout", out, true);
    document.addEventListener("focusin", into, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("focusout", out, true);
      document.removeEventListener("focusin", into, true);
    };
  }, [page, beside]);
}
