import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BrowserNotice, BrowserPage } from "@server/shared/browserPane";
import type { BrowserSeatProps } from "../../../lib/browserPanePort";
import { useSplit, NARROW_FOLD } from "../../../surfaces/threads/SplitShell";
import { useSashKeys } from "../../../hooks/useSashKeys";
import { EmptyState } from "../../../surfaces/SurfaceSkeleton";
import { Bone } from "../../../components/bones";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Tip, TruncateTip } from "../../../components/tip";
import { Globe, Maximize2, X } from "../../../chrome/icons";
import { workErrorWords } from "../../../lib/workErrorWords";
import { loadToast } from "../../../components/ui/toaster";
import { keyHint, modKey } from "../../../lib/keys";
import { LEAVE_CHORD } from "../../../lib/video/videoInput";
import { Bar, failureWords, NeedsLine } from "./Bar";
import { SignInAsk } from "./SignInAsk";
import { addressParts, browserStore, useBrowser, usePageAsk, usePages, useSeat } from "./store";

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
/** Lazy split pane + sash rendered by SeatShell only when a browser page is seated beside the thread. */
export function BrowserPaneSplit({
  threadId,
  page,
  pages,
  narrow,
  rootRef,
}: {
  threadId: string;
  page: BrowserPage;
  pages: BrowserPage[];
  narrow: boolean;
  rootRef: React.RefObject<HTMLDivElement | null>;
}) {
  const seat = useSeat(threadId);
  const split = useSplit(seat.split);
  const { setSplit, setManual } = split;
  useLayoutEffect(() => {
    split.rootRef.current = rootRef.current;
  });
  useEffect(() => setSplit(browserStore.seatOf(threadId).split), [threadId, setSplit]);
  useEffect(() => {
    if (!split.dragging && Math.round(split.split) !== seat.split) browserStore.seat(threadId, { split: Math.round(split.split) });
  }, [split.dragging, split.split, seat.split, threadId]);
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
  return (
    <>
      <div data-board className="flex min-h-0 min-w-0 flex-col" style={{ flexBasis: narrow ? "100%" : `${String(split.split)}%`, flexGrow: 0, flexShrink: 1 }}>
        <PagePane threadId={threadId} page={page} pages={pages} narrow={narrow} />
      </div>
      {!narrow ? (
        <div
          {...sashKeys}
          onPointerDown={split.startDrag}
          className={`relative w-px shrink-0 cursor-col-resize outline-none focus-visible:bg-accent ${split.dragging ? "bg-foreground/12" : "bg-border hover:bg-foreground/7"}`}
        >
          {/* The hairline is the sash; this widens the grab to 8px. */}
          <span className="absolute inset-y-0 -inset-x-1" />
        </div>
      ) : null}
    </>
  );
}

/** Lazy floating corner preview rendered by SeatShell only when a browser page is folded to its float. */
export function BrowserFloat({ threadId, page }: { threadId: string; page: BrowserPage }) {
  return <Float threadId={threadId} page={page} />;
}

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
const SEAT_TAKE_TIMEOUT_MS = 10_000;
const SEAT_ERROR_MS = 120_000;

function seatDriverError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (/\btimed out\b|^timeout\b/i.test(raw)) return "The page did not answer. Try again";
  const worded = workErrorWords(err, { host: "this computer" });
  return worded ? worded.replace(/\.$/, "") : "Try again";
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function usePageDriver(page: BrowserPage, opts: { onTook?: () => void; toastOnError?: boolean } = {}) {
  const [busy, setBusy] = useState<"take" | "back" | null>(null);
  const [error, setError] = useState<{ to: "owner" | "agent"; reason: string } | null>(null);
  const pressingFor = useRef<string | null>(null);
  const mounted = useRef(true);
  const activePageId = useRef(page.id);
  activePageId.current = page.id;
  const errTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTookRef = useRef(opts.onTook);
  onTookRef.current = opts.onTook;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (errTimer.current) {
        clearTimeout(errTimer.current);
        errTimer.current = null;
      }
    };
  }, []);

  const clearError = (): void => {
    if (errTimer.current) {
      clearTimeout(errTimer.current);
      errTimer.current = null;
    }
    setError(null);
  };

  useEffect(() => {
    clearError();
    if (pressingFor.current !== page.id) setBusy(null);
  }, [page.id, page.driver]);

  const setTimedError = (to: "owner" | "agent", reason: string): void => {
    if (!mounted.current) return;
    if (errTimer.current) clearTimeout(errTimer.current);
    setError({ to, reason });
    errTimer.current = setTimeout(() => {
      errTimer.current = null;
      if (mounted.current) setError(null);
    }, SEAT_ERROR_MS);
  };

  const run = (to: "owner" | "agent"): void => {
    const b = bridge();
    const targetId = page.id;
    const pageName = page.title || addressParts(page.url).host;
    if (!b || pressingFor.current === targetId) return;
    pressingFor.current = targetId;
    setBusy(to === "owner" ? "take" : "back");
    clearError();
    const deadlineAt = Date.now() + SEAT_TAKE_TIMEOUT_MS;
    const timeoutMsg = "timed out";
    const attempt = async (): Promise<void> => {
      const fn = () => (to === "owner" ? b.take(targetId) : b.handBack(targetId));
      try {
        await withTimeout(fn(), Math.max(250, deadlineAt - Date.now()), timeoutMsg);
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        // Retry once internally only on fast transient IPC errors inside the shared 10 s deadline; never retry refusals or timeouts.
        if (/another window|only the window that took|closed|not control|timed out|did not answer/i.test(msg)) throw firstErr;
        if (Date.now() + 250 >= deadlineAt) throw firstErr;
        await new Promise((r) => setTimeout(r, 200));
        const left = deadlineAt - Date.now();
        if (left <= 0) throw firstErr;
        await withTimeout(fn(), left, timeoutMsg);
      }
    };
    void attempt()
      .then(() => {
        if (!mounted.current || activePageId.current !== targetId) return;
        if (to === "owner") onTookRef.current?.();
      })
      .catch((err: unknown) => {
        if (!mounted.current || activePageId.current !== targetId) return;
        const reason = seatDriverError(err);
        if (opts.toastOnError) {
          const title = to === "owner" ? "Couldn't take over" : "Couldn't hand it back";
          const description = pageName ? `${pageName}: ${reason}` : reason;
          void loadToast().then((toast) => toast.error(title, { description }));
        } else {
          setTimedError(to, reason);
        }
      })
      .finally(() => {
        if (pressingFor.current === targetId) pressingFor.current = null;
        if (mounted.current && activePageId.current === targetId) setBusy(null);
      });
  };

  return { busy, error, clearError, run };
}

function PagePane({ threadId, page, pages, narrow }: { threadId: string; page: BrowserPage; pages: BrowserPage[]; narrow: boolean }) {
  const servers = useBrowser((s) => s.servers[threadId]) ?? NO_SERVERS;
  const [editing, setEditing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const ask = usePageAsk(page.id);
  const b = bridge();
  // Cmd+L (Ctrl+L off the Mac) takes the address, as every browser's does: pressed in this page (main plays it to the
  // window) or in this pane.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key.toLowerCase() !== "l" || e.shiftKey || e.altKey || !modKey(e)) return;
      const here = browserStore.get().focused === page.id || (root.current?.contains(document.activeElement) ?? false);
      if (!here) return;
      e.preventDefault();
      setEditing(true);
      void readState(threadId);
    };
    document.body.addEventListener("keydown", onKey);
    return () => document.body.removeEventListener("keydown", onKey);
  }, [page.id, threadId]);
  const { busy: driverBusy, error: driverError, clearError: clearDriverError, run: driver } = usePageDriver(page, {
    onTook: () => {
      // Said once a launch, as the live browser says it (DESIGN.md); not where the row holds the page alone, since a
      // toast there would lie over the page he has just taken.
      if (leaveSaid || narrow) return;
      leaveSaid = true;
      void loadToast().then((toast) => toast(`Press ${keyHint(LEAVE_CHORD)} to leave the page`));
    },
  });
  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col bg-background">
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
        onGo={async (text, newPage) => {
          const why = await goHere(threadId, newPage ? null : page.id, text);
          if (why === null) setEditing(false);
          return why;
        }}
        onReveal={(path) => void b?.reveal(page.id, path)}
        onPick={(id) => browserStore.seat(threadId, { page: id })}
        onFold={() => void fold(threadId, page.id)}
        narrow={narrow}
        onClose={() => void b?.close(page.id)}
        onDriver={driver}
        driverBusy={driverBusy}
      />
      {driverError ? (
        <div data-slot="browser-driver-error" role="status" className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-3 text-xs">
          <span className="shrink-0 text-muted-foreground">{driverError.to === "owner" ? "Couldn't take over:" : "Couldn't hand it back:"}</span>
          <TruncateTip text={driverError.reason}>
            <span className="min-w-0 flex-1 truncate text-foreground">{driverError.reason}</span>
          </TruncateTip>
          <Tip label="Dismiss">
            <Button variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Dismiss" onClick={clearDriverError}>
              <X className="size-3.5" />
            </Button>
          </Tip>
        </div>
      ) : null}
      {ask ? (
        <SignInAsk key={ask.id} ask={ask} onAnswer={(answer) => b?.answerSignIn(ask.id, answer) ?? Promise.resolve("refused")} />
      ) : page.needs && page.driver === "agent" ? (
        <NeedsLine needs={page.needs} />
      ) : null}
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
          <FailedPage page={page} />
        </div>
      ) : null}
    </div>
    </div>
  );
}

/** A page that did not load, in his words, with the one press that can help: again, or his own browser. */
function FailedPage({ page }: { page: BrowserPage }) {
  const words = failureWords(page);
  const b = bridge();
  const action =
    words.action === "outside"
      ? { label: "Open in your browser", onClick: () => void b?.external(page.id) }
      : words.action
        ? { label: words.action === "open again" ? "Open again" : "Try again", onClick: () => void b?.navigate(page.id, "reload") }
        : undefined;
  return <EmptyState title={words.title} {...(words.line ? { line: words.line } : {})} {...(action ? { action } : {})} />;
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
  const { busy: driverBusy, run: driver } = usePageDriver(page, {
    onTook: () => browserStore.seat(threadId, { float: false }),
    toastOnError: true,
  });
  return (
    <div data-slot="browser-float" className="absolute top-3 right-4 z-10 w-72 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-overlay ring-1 ring-border">
      <div className="aspect-[16/10] bg-background">{still ? <img src={still} alt="" className="size-full object-cover object-top-left" /> : <Bone className="size-full" />}</div>
      <div className="flex h-9 items-center gap-1 px-2">
        <Globe className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs">{page.state === "failed" ? failureWords(page).title : page.title || addressParts(page.url).host}</span>
        <Tip label="Beside the thread">
          <Button variant="ghost" size="icon-xs" aria-label="Beside the thread" onClick={() => browserStore.seat(threadId, { float: false })}>
            <Maximize2 />
          </Button>
        </Tip>
        <Button variant={owner ? "default" : "secondary"} size="xs" disabled={!!driverBusy} onClick={() => driver(owner ? "agent" : "owner")}>
          <BusyLabel busy={!!driverBusy} label={owner ? "Hand back" : "Take over"} />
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

/** His address or words from the bar: the page in view goes there, or a new page opens beside the thread. Why not, or null. */
export async function goHere(threadId: string, pageId: string | null, text: string): Promise<string | null> {
  const b = bridge();
  if (!b) return null;
  const answer = await b.go(threadId, pageId, text);
  if (!answer.ok) return answer.error;
  browserStore.seat(threadId, { open: true, float: false, page: answer.pageId });
  return null;
}

/**
 * What a page he holds did that a browser would show him, one toast each: a dialog and how it was answered, a file
 * that landed (Show in folder) or was refused (why). Never while the thread drives: those go to the thread.
 */
export function noticeToast(pageId: string, notice: BrowserNotice): void {
  const page = Object.values(browserStore.get().pages)
    .flat()
    .find((p) => p.id === pageId);
  if (page?.driver !== "owner") return;
  void loadToast().then((toast) => {
    if (notice.kind === "dialog") return void toast(`The page asked: “${notice.message}”, answered ${notice.answer}`);
    if (notice.state === "saved" && notice.path) {
      const path = notice.path;
      return void toast(`Saved ${notice.name}`, { action: { label: "Show in folder", onClick: () => void bridge()?.reveal(pageId, path) } });
    }
    toast(`${notice.name} wasn't saved`, notice.why ? { description: notice.why } : {});
  });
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
