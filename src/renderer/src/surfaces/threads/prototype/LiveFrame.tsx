import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import type { LookSize } from "@shared/designSystem";
import { LOOK_SCROLL_CHANNEL, LOOK_SCROLL_TO_CHANNEL, LOOK_WHAT_CHANNEL, WHAT_MAX, scrollAtOf, type ScrollAt } from "@shared/lookPage";
import { cn } from "../../../lib/cn";

/**
 * A look's own page, running, at one of the design system's sizes
 * (docs/agents/prototype-threads.md "Live looks"). The page is a `<webview>`
 * guest that main lets attach only on a ticket for this exact address
 * (src/main/lookLive.ts: a thread's dev server on this computer, in a
 * session of its own that reaches that port and nothing else).
 *
 * The page is laid out at the size's own pixels and drawn as large as its
 * place allows and never larger than itself, so a 1280px page reads as
 * 1280px wide however small its place is. The place is a size container:
 * the frame takes its shape from it in CSS, and the page its scale from the
 * frame once measured.
 *
 * It says how it fares (`onState`): loading, ready, or off with why, which
 * the caller answers with the look's picture. Through `ref` a caller moves
 * its scroll with another look's and asks what stands at a point.
 * `children` lie over the page (a note's pins).
 */

export type LiveState = { kind: "loading" } | { kind: "ready" } | { kind: "off"; why: string };

export type LiveApi = {
  /** Scroll as far along as another look is. */
  scrollTo: (at: ScrollAt) => void;
  /** What the page says stands at a point of its frame, as fractions; "" when it cannot say. */
  whatAt: (x: number, y: number) => Promise<string>;
  reload: () => void;
};

type Scheme = "light" | "dark";
type Bridge = NonNullable<Window["tcLook"]>;
type GuestEl = HTMLElement & { getWebContentsId?(): number; send?(channel: string, ...args: unknown[]): void };

/** Where the bridge and the guest come from: the window's own, unless a preview or a test stands in (`opens`: where a look's address opens there). */
export type LiveHost = { bridge: () => Bridge | undefined; make: (doc: Document, src: string) => GuestEl; opens?: (url: string) => string | null };
const OWN_HOST: LiveHost = { bridge: () => window.tcLook, make: (doc) => doc.createElement("webview") as GuestEl };
let host: LiveHost = OWN_HOST;
/** Preview and test seam: a stand-in for the bridge and the guest element; null puts the window's own back. */
export function setLiveHost(next: LiveHost | null): void {
  host = next ?? OWN_HOST;
}

/** Whether this window can draw a look live at all (a browser has no guest). */
export const liveHere = (): boolean => !!host.bridge();

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/**
 * The address a look's frame asks its ticket for, or null when it cannot run
 * in a frame here: `opens` is where the look opens on this computer
 * (lib/looks.ts `lookOpenUrl`), and the frame holds a thread's dev server on
 * this computer's loopback and nothing else (src/main/lookLive.ts). Any
 * other address keeps Open live in the browser.
 */
export function liveAddress(url: string | undefined, opens: string | null): string | null {
  const at = host.opens && url ? host.opens(url) : opens;
  return at && LOOPBACK.test(at) && liveHere() ? at : null;
}

export const LIVE_OFF = "Not running live here";
const WHAT_WAIT_MS = 400;
/** How long a page may take to load before the look falls back to its picture, with Try again. */
export const LIVE_LOAD_MS = 20_000;
/** Chromium's code for a load another navigation replaced: no failure. */
const ERR_ABORTED = -3;

export function LiveFrame({
  src,
  thread,
  scheme,
  size,
  title,
  onState,
  onScroll,
  onScale,
  ref,
  className,
  children,
}: {
  /** The look's address on this computer, its theme's query in it. */
  src: string;
  /** The look's thread: the page runs only at that thread's own dev server. */
  thread: string;
  scheme: Scheme;
  size: Pick<LookSize, "width" | "height">;
  title: string;
  onState: (state: LiveState) => void;
  onScroll?: (at: ScrollAt) => void;
  /** How large the page is drawn once measured: 1 is its own pixels. */
  onScale?: (scale: number) => void;
  ref?: Ref<LiveApi>;
  className?: string;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const guest = useRef<{ el: GuestEl; id: number | null } | null>(null);
  const asks = useRef(new Map<number, (what: string) => void>());
  const nextAsk = useRef(1);
  const [attempt, setAttempt] = useState(0);
  const [scale, setScale] = useState<number | null>(null);
  const latest = useRef({ onState, onScroll, onScale, scheme });
  useLayoutEffect(() => {
    latest.current = { onState, onScroll, onScale, scheme };
  });

  useImperativeHandle(
    ref,
    () => ({
      scrollTo: (at) => guest.current?.el.send?.(LOOK_SCROLL_TO_CHANNEL, at),
      whatAt: (x, y) =>
        new Promise<string>((resolve) => {
          const el = guest.current?.el;
          if (!el?.send) return resolve("");
          const id = nextAsk.current++;
          const done = (what: string): void => {
            asks.current.delete(id);
            resolve(what);
          };
          asks.current.set(id, done);
          window.setTimeout(() => done(""), WHAT_WAIT_MS);
          el.send(LOOK_WHAT_CHANNEL, id, x, y);
        }),
      reload: () => setAttempt((n) => n + 1),
    }),
    [],
  );

  // The page's scale is the frame's drawn width over the size's own, read before paint and on every resize.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = (): void => {
      const width = el.getBoundingClientRect().width;
      if (!(width > 0)) return;
      const next = Math.min(1, width / size.width);
      setScale(next);
      latest.current.onScale?.(next);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [size.width]);

  useEffect(() => {
    const place = mount.current;
    const bridge = host.bridge();
    if (!place) return;
    if (!bridge) {
      latest.current.onState({ kind: "off", why: LIVE_OFF });
      return;
    }
    let live = true;
    let el: GuestEl | null = null;
    let loaded = false;
    const asked = latest.current.scheme;
    const off = (): void => {
      if (live) latest.current.onState({ kind: "off", why: LIVE_OFF });
    };
    latest.current.onState({ kind: "loading" });
    // A page that never finishes loading is no look: past the wait it is its picture, with Try again.
    const deadline = window.setTimeout(() => {
      if (!loaded) off();
    }, LIVE_LOAD_MS);
    // The ticket first: main attaches no guest its page did not ask for, for this exact address and session.
    void bridge.ticket(src, asked, thread).then(
      (ticket) => {
        if (!live) return;
        if (!ticket.ok) return latest.current.onState({ kind: "off", why: ticket.error });
        const made = host.make(place.ownerDocument, ticket.src);
        el = made;
        made.setAttribute("partition", ticket.partition);
        made.setAttribute("src", ticket.src);
        made.setAttribute("aria-label", title);
        // A guest's own box is a flex row round its page: as a block it keeps Chromium's 150px height.
        made.className = "flex size-full";
        const entry = { el: made, id: null as number | null };
        guest.current = entry;
        made.addEventListener("dom-ready", () => {
          entry.id = made.getWebContentsId?.() ?? null;
          // The theme by this guest's own id: the one he switched to while the page was on its way, and the one it
          // asked for, which main set at attach by the order of the attaches alone.
          if (entry.id != null) void bridge.scheme(entry.id, latest.current.scheme);
        });
        made.addEventListener("did-finish-load", () => {
          loaded = true;
          if (live) latest.current.onState({ kind: "ready" });
        });
        made.addEventListener("did-fail-load", (event) => {
          const failed = event as Event & { errorCode?: number; isMainFrame?: boolean };
          if (failed.isMainFrame !== false && failed.errorCode !== ERR_ABORTED) off();
        });
        // Its process died, main refused the attach, or main closed it because its server's row ended.
        for (const gone of ["render-process-gone", "destroyed", "close"]) made.addEventListener(gone, off);
        made.addEventListener("ipc-message", (event) => {
          const message = event as Event & { channel?: string; args?: unknown[] };
          if (message.channel === LOOK_SCROLL_CHANNEL) {
            const at = scrollAtOf(message.args?.[0]);
            if (at) latest.current.onScroll?.(at);
          } else if (message.channel === LOOK_WHAT_CHANNEL) {
            const [id, what] = message.args ?? [];
            if (typeof id === "number") asks.current.get(id)?.(typeof what === "string" ? what.slice(0, WHAT_MAX) : "");
          }
        });
        place.append(made);
      },
      off,
    );
    return () => {
      live = false;
      window.clearTimeout(deadline);
      if (guest.current?.el === el) guest.current = null;
      el?.remove();
    };
  }, [src, thread, title, attempt]);

  // The theme alone moves without a load: the page's own media query answers.
  useEffect(() => {
    const id = guest.current?.id;
    if (id != null) void host.bridge()?.scheme(id, scheme);
  }, [scheme]);

  const ratio = size.width / size.height;
  // The frame's shape is CSS's: as wide as its place, as tall as its place, or the size's own width, whichever is
  // least. The page inside is laid out at the size's own pixels and scaled to the frame; until the frame is measured
  // (a still render) it fills it.
  return (
    <div
      ref={box}
      data-live-frame
      className={cn("relative overflow-hidden", className)}
      style={{ aspectRatio: String(ratio), width: `min(100cqw, calc(var(--frame-h, 100cqh) * ${ratio}), ${size.width}px)` }}
    >
      <div
        ref={mount}
        className={scale === null ? "absolute inset-0" : "absolute top-0 left-0 origin-top-left"}
        style={scale === null ? undefined : { width: size.width, height: size.height, transform: `scale(${scale})` }}
      />
      {children}
    </div>
  );
}
