import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import type { BrowserPage } from "@server/shared/browserPane";
import type { BrowserSeatProps } from "../../../lib/browserPanePort";
import { defineChunk } from "../../../lib/lazyChunk";
import { SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";
import { browserStore, usePages, useSeat } from "./store";

/** Under this shell width a seated browser pane takes the full width (matching SplitShell `NARROW_FOLD`). */
const NARROW_FOLD = 680;
/** The float's room: where the row is wide enough, the thread keeps its words clear of the float's corner (its 18rem and
 *  the 1rem it stands off the edge, and a gap); narrower, the float lies over the thread as a layer does. */
const FLOAT_ROOM = "@min-[60rem]:pr-80";

export type BrowserPaneSplitProps = {
  threadId: string;
  page: BrowserPage;
  pages: BrowserPage[];
  narrow: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
};

export type BrowserFloatProps = {
  threadId: string;
  page: BrowserPage;
};

export const browserPaneChunk = defineChunk("browserPane", () => import("./BrowserSeat"));
const LazyBrowserPaneSplit = browserPaneChunk.surface("BrowserPaneSplit", <SurfaceSkeleton kind="pane" label="Loading browser" />);
const LazyBrowserFloat = browserPaneChunk.surface("BrowserFloat");

/**
 * The browser pane beside a thread (look A; docs/agents/browser.md): the page on the left at the split he left it, the
 * thread on the right, never under 360px. With no page open here the thread is drawn as it always was, inside two plain
 * boxes that clip and position nothing, so a thread that never opens a page is unchanged; the thread's own box is the
 * same element throughout, so opening a page never remounts it. Folded, the page is a still in the thread's corner with
 * its one verb; the grow press seats it again. In a row too narrow for both (`NARROW_FOLD`) the page takes the width
 * under the same bar and the thread waits, parked, behind the bar's Thread press. The page itself is main's view, drawn
 * over the rectangle this reports.
 *
 * The shell stays synchronous so every thread paints on Frame 1 with zero chunk fetch at boot, mounting the lazy split
 * or float pane as a sibling only once a page is open on this thread. A failed chunk stays isolated to the browser pane
 * and never hides the thread.
 */
export function SeatShell({
  session,
  children,
  narrow: fixed,
  Pane = LazyBrowserPaneSplit,
  Float = LazyBrowserFloat,
}: BrowserSeatProps & {
  /** A static render's (ui:preview): it has no width to measure. */
  narrow?: boolean;
  /** Direct pane/float overrides for synchronous preview/tests (`BrowserSeat`). */
  Pane?: ComponentType<BrowserPaneSplitProps>;
  Float?: ComponentType<BrowserFloatProps>;
}) {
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
  const [measured, setNarrow] = useState(false);
  const narrow = fixed ?? measured;
  useLayoutEffect(() => {
    if (fixed !== undefined) return;
    const el = rootRef.current;
    if (!el) return;
    const width = el.getBoundingClientRect().width;
    if (width > 0) setNarrow(width < NARROW_FOLD);
  }, [fixed, shown]);
  useEffect(() => {
    if (fixed !== undefined) return;
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < NARROW_FOLD));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fixed]);
  const parked = shown && narrow;
  return (
    <div ref={rootRef} className={`flex min-h-0 min-w-0 flex-1${shown ? " relative" : ""}${floating ? " @container" : ""}`}>
      {shown && page ? <Pane threadId={threadId} page={page} pages={pages} narrow={narrow} rootRef={rootRef} /> : null}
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
        {floating && page ? <Float threadId={threadId} page={page} /> : null}
      </div>
    </div>
  );
}
