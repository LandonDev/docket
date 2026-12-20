import { browserPanePort, setPageFocused } from "../../../lib/browserPanePort";
import { isLightScheme } from "../../../lib/appearance";
import { BrowserSeat, noticeToast, openHere } from "./BrowserSeat";
import { browserStore } from "./store";

/**
 * One Docket's browser pane (lib/browserPanePort.ts): the seat beside every root thread, a port's Open answered by the
 * pane, and main's pushes taken in. The root binds it at load, so the old app never reads any of it. Absent the bridge
 * (the web build), nothing binds and Open goes to the system browser.
 */
export function bindBrowserPane(): () => void {
  const b = typeof window === "undefined" ? undefined : window.tcBrowser;
  if (!b) return () => {};
  // First: main offers no page and no tool until a One Docket window has said its pane is here.
  void b.bind();
  browserPanePort.Seat = BrowserSeat;
  // Where pages cannot open (an instance with a DevTools port), a port's Open stays the system browser's.
  void b.state("none").then((s) => s && browserStore.setServers("none", [], s.refusal));
  browserPanePort.openPort = (threadId, port) => {
    if (browserStore.get().refusal) return false;
    void openHere(threadId, port);
    return true;
  };
  const scheme = (): void => void b.scheme(isLightScheme() ? "light" : "dark");
  scheme();
  const themes = new MutationObserver(scheme);
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const offs = [
    b.onPages((threadId, pages) => browserStore.setPages(threadId, pages)),
    // what a page he holds did that a browser would show him: one toast each
    b.onNotice(noticeToast),
    // a thread opened a page: its pane opens beside it, on that page
    b.onOpened((threadId, pageId) => browserStore.seat(threadId, { open: true, page: pageId })),
    b.onFocus((pageId, focused, left) => {
      setPageFocused(focused);
      browserStore.focus(pageId, focused);
      // ⌃⌥ in the page: the keyboard lands on Hand back, one Return from giving the page back
      if (left) document.querySelector<HTMLElement>("[data-browser-verb]")?.focus();
    }),
    // a key of Docket's pressed in a page, played to the window as the page did not hear it
    b.onKey((init) => document.body.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true, composed: true }))),
  ];
  return () => {
    themes.disconnect();
    for (const off of offs) off();
    browserPanePort.Seat = null;
    browserPanePort.openPort = null;
  };
}
