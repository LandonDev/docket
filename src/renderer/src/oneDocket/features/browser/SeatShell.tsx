import { useEffect, useRef, useState } from "react";
import type { BrowserSeatProps } from "../../../lib/browserPanePort";
import { defineChunk } from "../../../lib/lazyChunk";
import { SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";
import { browserStore, usePages, useSeat } from "./store";

/** Under this shell width a seated browser pane takes the full width (matching SplitShell `NARROW_FOLD`). */
const NARROW_FOLD = 680;
/** Room kept clear of a floating browser preview on wide rows (matching BrowserSeat `FLOAT_ROOM`). */
const FLOAT_ROOM = "@min-[60rem]:pr-80";

export const browserPaneChunk = defineChunk("browserPane", () => import("./BrowserSeat"));
const BrowserPaneSplit = browserPaneChunk.surface("BrowserPaneSplit", <SurfaceSkeleton kind="pane" label="Loading browser" />);
const BrowserFloat = browserPaneChunk.surface("BrowserFloat");

/**
 * Synchronous outer shell for One Docket's browser pane.
 * Renders `{children}` immediately inside the exact two-div structure used by `BrowserSeat`
 * without fetching the `browserPane` chunk until a page is actually open on this thread:
 * - Zero blanking and zero chunk fetch at boot when no browser page is open.
 * - Opening a page mounts `BrowserPaneSplit` / `BrowserFloat` as a sibling, so `{children}`
 *   never unmounts or loses focus/scroll state.
 * - A failed `browserPane` chunk stays isolated to the browser pane and never hides `{children}`.
 */
export function SeatShell({ session, children }: BrowserSeatProps) {
  const threadId = session.id;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const b = typeof window === "undefined" ? undefined : window.tcBrowser;
    if (!b) return;
    void b.state(threadId).then((s) => {
      if (!s) return;
      browserStore.setServers(threadId, s.servers, s.refusal);
      browserStore.setPages(threadId, s.pages);
    }).catch(() => {});
  }, [threadId]);
  const pages = usePages(threadId);
  const seat = useSeat(threadId);
  const page = pages.find((p) => p.id === seat.page) ?? null;
  const shown = seat.open && !seat.float && !!page;
  const floating = seat.open && seat.float && !!page;
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!shown || !el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < NARROW_FOLD));
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown]);
  const parked = shown && narrow;
  return (
    <div ref={rootRef} className={`flex min-h-0 min-w-0 flex-1${shown ? " relative" : ""}${floating ? " @container" : ""}`}>
      {shown && page ? <BrowserPaneSplit threadId={threadId} page={page} pages={pages} narrow={narrow} rootRef={rootRef} /> : null}
      <div
        data-browser-thread
        inert={parked || undefined}
        className={
          parked
            ? "invisible absolute inset-y-0 right-0 flex w-90 flex-col"
            : shown
              ? "relative flex min-h-0 min-w-90 flex-1 flex-col overflow-hidden"
              : `flex min-h-0 min-w-0 flex-1 flex-col${floating ? ` relative ${FLOAT_ROOM}` : ""}`
        }
      >
        {children}
        {floating && page ? <BrowserFloat threadId={threadId} page={page} /> : null}
      </div>
    </div>
  );
}
