import { useEffect } from "react";
import { modKey } from "../../../lib/keys";

// Leave the unshifted native commands and shortcuts inside editors alone.
export function doorKey(e: KeyboardEvent, key: "p" | "j") {
  if (!modKey(e) || !e.shiftKey || e.altKey || e.isComposing || e.defaultPrevented || e.repeat) return false;
  if (e.key.toLowerCase() !== key) return false;
  if (e.target instanceof Element && e.target.closest("[data-editor-keys],.monaco-editor,.xterm")) return false;
  return !document.querySelector('[role="dialog"]:not([hidden]),[role="alertdialog"],[role="menu"],dialog[open]');
}

export function usePagesKey(open: () => void) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!doorKey(event, "p")) return;
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [open]);
}
