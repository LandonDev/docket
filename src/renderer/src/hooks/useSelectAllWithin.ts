import { useEffect } from "react";
import { modKey } from "../lib/keys";

/**
 * Select all, kept to one pane of read-only words. The window's own Select All does not work there: the page's body
 * is `user-select: none`, so the browser's command paints every selectable word in the window as selected (a
 * field's placeholder too) and then copies nothing, its selection holding no text. While `root` holds his place (his
 * last press was in it, or the focus is on a control inside it), the platform's select-all chord (`modKey` and A)
 * selects its contents and nothing else, and that selection copies. A field keeps its own select all, and a press
 * anywhere else gives the key back to the window. A `root` inside a dialog holds his place while the focus is
 * anywhere in that dialog: a modal keeps the focus on itself or its close button, never on the words.
 */
export function useSelectAllWithin(root: HTMLElement | null): void {
  useEffect(() => {
    if (!root) return;
    let pressedInside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedInside = event.target instanceof Node && root.contains(event.target);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key.toLowerCase() !== "a" || !modKey(event) || event.altKey || event.shiftKey) return;
      const at = document.activeElement;
      if (at instanceof HTMLElement && (at.isContentEditable || at.matches("input, textarea, select"))) return;
      // The focus on a control says where he is (in root, or in the dialog root is the words of); with the focus on
      // nothing, his last press does.
      const here = at && at !== document.body ? root.contains(at) || !!root.closest('[role="dialog"]')?.contains(at) : pressedInside;
      if (!here) return;
      event.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(root);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [root]);
}
