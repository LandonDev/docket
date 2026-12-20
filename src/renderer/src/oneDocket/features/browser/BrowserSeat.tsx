import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BrowserPage } from "@server/shared/browserPane";
import type { BrowserSeatProps } from "../../../lib/browserPanePort";
import { useSplit, NARROW_FOLD } from "../../../surfaces/threads/SplitShell";
import { useSashKeys } from "../../../hooks/useSashKeys";
import { EmptyState } from "../../../surfaces/SurfaceSkeleton";
import { Bone } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/tip";
import { Globe, Maximize2 } from "../../../chrome/icons";
import { loadToast } from "../../../components/ui/toaster";
import { keyHint } from "../../../lib/keys";
import { LEAVE_CHORD } from "../../../lib/video/videoInput";
import { Bar } from "./Bar";
import { addressParts, browserStore, useBrowser, usePages, useSeat } from "./store";

/** While folded, the float's still is taken again this often. */
const FLOAT_STILL_MS = 2_000;

const bridge = (): Window["tcBrowser"] => (typeof window === "undefined" ? undefined : window.tcBrowser);

/** Layers that draw over a live page: a view paints above the window, so the page gives way to its still under them. */
const LAYERS = '[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"],[role="tooltip"],[data-sonner-toast],[data-slot="popover-content"],[data-slot="combobox-content"]';

/** The split's bounds, in percent of the row (SplitShell's own). */
const SPLIT_MIN = 30;
const SPLIT_MAX = 70;
const SPLIT_START = 62;

/**
 * The browser pane beside a thread (look A; docs/agents/browser.md): the page on the left at the split he left it, the
 * thread on the right, never under 360px. With no page open here the thread is drawn as it always was, inside two plain
 * boxes that clip and position nothing, so a thread that never opens a page is unchanged; the thread's own box is the
 * same element throughout, so opening a page never remounts it. Folded, the page is a still in the thread's corner with
 * its one verb; the grow press seats it again. In a row too narrow for both (`NARROW_FOLD`) the page takes the width
 * under the same bar and the thread waits, parked, behind the bar's Thread press. The page itself is main's view, drawn
 * over the rectangle this reports.
 */
export function BrowserSeat({ session, children, narrow: fixed }: BrowserSeatProps & { /** A static render's (ui:preview): it has no width to measure. */ narrow?: boolean }) {
  const threadId = session.id;
  useThreadState(threadId);
  const pages = usePages(threadId);
  const seat = useSeat(threadId);
  const page = pages.find((p) => p.id === seat.page) ?? null;
  const split = useSplit(seat.split);
  const { rootRef, setSplit, setManual } = split;
  // Another thread in the same view: its own split.
  useEffect(() => setSplit(browserStore.seatOf(threadId).split), [threadId, setSplit]);
  useEffect(() => {
    if (!split.dragging && Math.round(split.split) !== seat.split) browserStore.seat(threadId, { split: Math.round(split.split) });
  }, [split.dragging, split.split, seat.split, threadId]);
  const [measured, setNarrow] = useState(false);
  const narrow = fixed ?? measured;
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < NARROW_FOLD));
    ro.observe(el);
    return () => ro.disconnect();
  }, [rootRef]);
  const sashKeys = useSashKeys({
    label: "Resize",
    orientation: "vertical",
    value: split.split,
    min: SPLIT_MIN,
    max: SPLIT_MAX,
    getSpan: () => 100,
    onChange: (next) => {
      setManual(true);
      setSplit(next);
    },
    onReset: () => setSplit(SPLIT_START),
  });
  const shown = seat.open && !seat.float && !!page;
  const floating = seat.open && seat.float && !!page;
  const parked = shown && narrow;
  return (
    <div ref={rootRef} className={`flex min-h-0 min-w-0 flex-1${shown ? " relative" : ""}${floating ? " @container" : ""}`}>
      {shown ? (
        <div data-board className="flex min-h-0 min-w-0 flex-col" style={{ flexBasis: narrow ? "100%" : `${String(split.split)}%`, flexGrow: 0, flexShrink: 1 }}>
          <PagePane threadId={threadId} page={page} pages={pages} narrow={narrow} />
        </div>
      ) : null}
      {shown && !narrow ? (
        <div
          {...sashKeys}
          onPointerDown={split.startDrag}
          className={`relative w-px shrink-0 cursor-col-resize outline-none focus-visible:bg-accent ${split.dragging ? "bg-foreground/12" : "bg-border hover:bg-foreground/7"}`}
        >
          {/* The hairline is the sash; this widens the grab to 8px. */}
          <span className="absolute inset-y-0 -inset-x-1" />
        </div>
      ) : null}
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
        {floating ? <Float threadId={threadId} page={page} /> : null}
      </div>
    </div>
  );
}

let leaveSaid = false;

function PagePane({ threadId, page, pages, narrow }: { threadId: string; page: BrowserPage; pages: BrowserPage[]; narrow: boolean }) {
  const servers = useBrowser((s) => s.servers[threadId]) ?? NO_SERVERS;
  const [editing, setEditing] = useState(false);
  const b = bridge();
  const driver = (to: "owner" | "agent"): void => {
    if (to === "agent") return void b?.handBack(page.id);
    void b?.take(page.id);
    // Said once a launch, as the live browser says it (DESIGN.md); not where the row holds the page alone, since a
    // toast there would lie over the page he has just taken.
    if (leaveSaid || narrow) return;
    leaveSaid = true;
    void loadToast().then((toast) => toast(`Press ${keyHint(LEAVE_CHORD)} to leave the page`));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <Bar
        page={page}
        pages={pages}
        servers={servers}
        editing={editing}
        onEdit={(on) => {
          setEditing(on);
          // the servers as they stand when he opens the field
          if (on) void readState(threadId);
        }}
        onNavigate={(how) => void b?.navigate(page.id, how)}
        onOpen={(port, path) => {
          setEditing(false);
          void openHere(threadId, port, path);
        }}
        onPick={(id) => browserStore.seat(threadId, { page: id })}
        onFold={() => void fold(threadId, page.id)}
        narrow={narrow}
        onClose={() => void b?.close(page.id)}
        onDriver={driver}
      />
      <PageSurface page={page} />
    </div>
  );
}

/**
 * Where the page is drawn: main lays the page's view over this rectangle and follows it. Under a layer (a menu, a
 * dialog, a toast) the page gives way to a still of itself, so nothing hides behind it. A page that did not load is the
 * kit's empty state with Try again.
 */
function PageSurface({ page }: { page: BrowserPage }) {
  const ref = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState<string | null>(null);
  const [covered, setCovered] = useState(false);
  const failed = page.state === "failed";
  const live = !failed && !covered;
  // While he drives and the page holds the keyboard it wears the one focus ring; the view sits 2px inside it.
  const held = useBrowser((s) => s.focused === page.id) && page.driver === "owner" && !failed;
  const id = page.id;
  // The view follows the rectangle: shown while live, hidden under a layer (once its still is drawn) and on unmount.
  useLayoutEffect(() => {
    const b = bridge();
    const el = ref.current;
    if (!b || !el || !live) return;
    const place = (): void => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) void b.show(id, { x: r.left, y: r.top, width: r.width, height: r.height });
    };
    place();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(el);
    window.addEventListener("resize", place);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [id, live]);
  useEffect(() => {
    const b = bridge();
    return () => void b?.hide(id);
  }, [id]);
  useEffect(() => {
    if (failed) void bridge()?.hide(id);
  }, [failed, id]);
  // Any layer over the page's rectangle: the page freezes to its still, and comes back live when the layer goes.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof MutationObserver === "undefined") return;
    let was = false;
    const check = (): void => {
      const r = el.getBoundingClientRect();
      const over = [...document.querySelectorAll<HTMLElement>(LAYERS)].some((l) => {
        if (el.contains(l)) return false;
        const o = l.getBoundingClientRect();
        return o.width > 0 && o.height > 0 && o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top;
      });
      if (over === was) return;
      was = over;
      setCovered(over);
      // no still (the page has not painted): the page steps aside all the same, so the layer is never under it
      if (over) void bridge()?.freeze(id).then((url) => (!was ? undefined : url ? setStill(url) : void bridge()?.hide(id)));
      else setStill(null);
    };
    const mo = new MutationObserver(check);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-open", "data-closed", "style"] });
    return () => mo.disconnect();
  }, [id]);
  return (
    <div data-browser-held={held || undefined} className={`flex min-h-0 flex-1 bg-background${held ? " p-0.5 outline-2 -outline-offset-2 outline-accent" : ""}`}>
    <div ref={ref} data-browser-page={id} className="relative min-h-0 flex-1">
      {covered && still ? <img src={still} alt="" onLoad={() => void bridge()?.hide(id)} className="absolute inset-0 size-full object-cover object-top-left" /> : null}
      {failed ? (
        <div className="absolute inset-0 flex items-center justify-center">
          {page.failedBy === "page" ? (
            <EmptyState title="This page stopped" action={{ label: "Open again", onClick: () => void bridge()?.navigate(id, "reload") }} />
          ) : (
            <EmptyState title={`Can't reach ${addressParts(page.url).host}`} line="The dev server stopped answering." action={{ label: "Try again", onClick: () => void bridge()?.navigate(id, "reload") }} />
          )}
        </div>
      ) : null}
    </div>
    </div>
  );
}

/** Folded: the page as a still in the thread's corner, its title, its one verb and the grow press. */
function Float({ threadId, page }: { threadId: string; page: BrowserPage }) {
  const still = useBrowser((s) => s.stills[page.id] ?? null);
  // A hidden page in its window still gives a still (B0): the float follows the page while the agent works in it.
  useEffect(() => {
    const t = setInterval(() => void bridge()?.freeze(page.id).then((url) => url && browserStore.still(page.id, url)), FLOAT_STILL_MS);
    return () => clearInterval(t);
  }, [page.id]);
  const owner = page.driver === "owner";
  const b = bridge();
  return (
    <div data-slot="browser-float" className="absolute top-3 right-4 z-10 w-72 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-overlay ring-1 ring-border">
      <div className="aspect-[16/10] bg-background">{still ? <img src={still} alt="" className="size-full object-cover object-top-left" /> : <Bone className="size-full" />}</div>
      <div className="flex h-9 items-center gap-1 px-2">
        <Globe className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs">{page.failure ?? (page.title || addressParts(page.url).host)}</span>
        <Tip label="Beside the thread">
          <Button variant="ghost" size="icon-xs" aria-label="Beside the thread" onClick={() => browserStore.seat(threadId, { float: false })}>
            <Maximize2 />
          </Button>
        </Tip>
        <Button variant={owner ? "default" : "secondary"} size="xs" onClick={() => void (owner ? b?.handBack(page.id) : b?.take(page.id).then(() => browserStore.seat(threadId, { float: false })))}>
          {owner ? "Hand back" : "Take over"}
        </Button>
      </div>
    </div>
  );
}

const NO_SERVERS: number[] = [];

/** The float's room: where the row is wide enough, the thread keeps its words clear of the float's corner (its 18rem and
 *  the 1rem it stands off the edge, and a gap); narrower, the float lies over the thread as a layer does. */
const FLOAT_ROOM = "@min-[60rem]:pr-80";

/** The thread's pages and servers as main has them now. */
async function readState(threadId: string): Promise<void> {
  const s = await bridge()?.state(threadId);
  if (!s) return;
  browserStore.setServers(threadId, s.servers, s.refusal);
  browserStore.setPages(threadId, s.pages);
}

/** Read when the thread's view mounts; main's pushes keep the pages after. */
function useThreadState(threadId: string): void {
  useEffect(() => {
    void readState(threadId);
  }, [threadId]);
}

/** Folds the pane to its float: the page's still is taken while it is still shown, since a hidden page gives none. */
async function fold(threadId: string, pageId: string): Promise<void> {
  const still = await bridge()?.freeze(pageId);
  if (still) browserStore.still(pageId, still);
  browserStore.seat(threadId, { float: true });
}

/** His open: a page on one of the thread's servers, seated beside the thread. */
export async function openHere(threadId: string, port: number, path = "/"): Promise<void> {
  const b = bridge();
  if (!b) return;
  const answer = await b.open(threadId, port, path);
  if (!answer.ok) {
    // his words, as the failed page says it; main's reason is the thread's
    void loadToast().then((toast) => toast(`Can't reach localhost:${String(port)}`));
    return;
  }
  browserStore.seat(threadId, { open: true, float: false, page: answer.pageId });
}
