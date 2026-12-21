import { browserPanePort, setPageFocused } from "../../../lib/browserPanePort";
import { isLightScheme } from "../../../lib/appearance";
import { defineChunk } from "../../../lib/lazyChunk";
import { browserStore } from "./store";
import type { KeyAsk } from "@server/shared/keys";
import { signInNeed } from "../../../lib/threads/signInNeed";

const browser = defineChunk("browserPane", () => import("./BrowserSeat"));
const BrowserSeat = browser.surface("BrowserSeat");

/**
 * One Docket's browser pane (lib/browserPanePort.ts): the seat beside every root thread, a port's Open answered by the
 * pane, and main's pushes taken in. The root binds it at load, so the old app never reads any of it. Absent the bridge
 * (the web build), nothing binds and Open goes to the system browser.
 */
/** An ask that waits on his press: the thread's need until he answers it. */
const waits = (a: KeyAsk): boolean => !a.state || a.state === "waiting";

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
    void browser.load().then(({ openHere }) => openHere(threadId, port));
    return true;
  };
  void b.signInAsks().then((asks) => {
    browserStore.setAsks(asks);
    signInNeed.set(asks.filter(waits).map((x) => x.threadId));
  });
  // Show on the thread's need line: its page beside it, unfolded, the band in view.
  signInNeed.show = (threadId) => {
    const ask = browserStore.get().asks.find((x) => x.threadId === threadId);
    if (!ask) return;
    browserStore.seat(threadId, { open: true, float: false, page: ask.pageId });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-slot="browser-sign-in"] button')?.focus());
  };
  const scheme = (): void => void b.scheme(isLightScheme() ? "light" : "dark");
  scheme();
  const themes = new MutationObserver(scheme);
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const offs = [
    b.onPages((threadId, pages) => browserStore.setPages(threadId, pages)),
    // what a page he holds did that a browser would show him: one toast each
    b.onNotice((pageId, notice) => {
      void browser.load().then(({ noticeToast }) => noticeToast(pageId, notice));
    }),
    // his sign-in card's asks on this computer
    b.onSignInAsks((asks) => {
      // a new ask seats its page beside its thread, unfolded, so the band is in sight
      const had = new Set(browserStore.get().asks.map((x) => x.id));
      for (const x of asks) if (!had.has(x.id) && waits(x)) browserStore.seat(x.threadId, { open: true, float: false, page: x.pageId });
      browserStore.setAsks(asks);
      signInNeed.set(asks.filter(waits).map((x) => x.threadId));
    }),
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
    signInNeed.show = null;
    signInNeed.set([]);
  };
}
