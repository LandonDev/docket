import { createContext, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

/**
 * Whether the pane a subtree belongs to is the one on screen. PaneTree
 * provides it: true for the shown tab, false for a warm (mounted but
 * parked) one. Outside any pane — sidebar, tab strip, dialogs — the
 * default true applies.
 *
 * Every timer and animation-frame loop inside a pane reads this instead of
 * `document.hidden`: a parked pane is not hidden from the browser, so a
 * loop gated only on the document keeps running under the visible tab.
 */
export const PaneVisibilityContext = createContext(true);

export function usePaneVisible(): boolean {
  return useContext(PaneVisibilityContext);
}

/**
 * The rule the loops share: a frame or tick may be scheduled only while
 * the pane is shown and the document is visible. Pure, so it is testable
 * without a DOM.
 */
export function frameLoopAllowed(paneVisible: boolean, documentHidden: boolean): boolean {
  return paneVisible && !documentHidden;
}

function onVisibilityChange(notify: () => void): () => void {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}

/** Whether the document is visible (`visibilitychange`), for a CSS loop that
 *  should rest while the window is hidden. Outside a browser it is visible. */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    onVisibilityChange,
    () => !document.hidden,
    () => true,
  );
}

/** `ask` every `ms` while the document is visible, and once when it comes back into view; nothing while it is hidden.
 *  A view's poll of what changes on its own (the Computers place's Updates and Sync). */
export function useEveryWhileVisible(ask: () => void, ms: number): void {
  const visible = useDocumentVisible();
  const latest = useRef(ask);
  useLayoutEffect(() => {
    latest.current = ask;
  });
  const shown = useRef(visible);
  useEffect(() => {
    if (!visible) {
      shown.current = false;
      return;
    }
    if (!shown.current) latest.current();
    shown.current = true;
    const every = window.setInterval(() => latest.current(), ms);
    return () => window.clearInterval(every);
  }, [visible, ms]);
}
