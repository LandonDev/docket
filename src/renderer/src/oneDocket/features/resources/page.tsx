import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { htmlRenderPageUrl } from "@shared/htmlRender";
import { HTML_RENDER_COLUMN_WIDTH } from "@shared/htmlRenderReference";
import { Modal, useModalClose } from "../../../chrome/Modal";
import { Bone, Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { assetHref } from "../../../lib/nativeWeb";
import { HtmlRenderDocument } from "../../../surfaces/HtmlRenderFrame";

/**
 * A page's room (docs/agents/resources.md "Reading a page"): the column it was drawn for, the dialog's 20px inset round
 * it, on the page's own ground. The reader and a tile draw it the same way, the tile small. The page itself is
 * the stored file as it is, in the same sandboxed frame as everywhere else.
 */
export const PAGE_COLUMN = HTML_RENDER_COLUMN_WIDTH;
export const PAGE_INSET = 20;
/** The room's padding over and under the page, under the dialog's head and over its foot. */
const PAGE_TOP = 16;
const PAGE_BOTTOM = 20;
/** The room's width: the column and its inset on each side. */
export const PAGE_ROOM = PAGE_COLUMN + 2 * PAGE_INSET;
/** A frame that has not loaded by now cannot be reached. */
export const REACH_WAIT_MS = 15_000;
/**
 * A page's bootstrap reports its size before the frame's load (at DOMContentLoaded and at load): a frame that has
 * loaded with no report by now holds no page, only the protocol's words for one that is gone or on a computer that
 * is away (main/assets.ts).
 */
export const ANSWER_WAIT_MS = 1_000;
/** A height reported this soon after the reader's own resize of the frame answers that resize. */
const FOLLOW_MS = 200;
/** Taller than any page: no frame grows past it. */
const MAX_PAGE_HEIGHT = 40_000;

export type PageShown = {
  environmentId: string;
  sessionId: string;
  pageId: string;
  title: string;
  /** Who made it and when, said once under the title. */
  made: string;
  kit: boolean;
};

let shown: PageShown | null = null;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((f) => f());
const subscribe = (f: () => void): (() => void) => (listeners.add(f), () => void listeners.delete(f));

export function showPage(next: PageShown): void {
  shown = next;
  emit();
}
function closePage(): void {
  shown = null;
  emit();
}

/** A page made for him, read in the app's large dialog. Mounted once by the Resources screen. */
export function PageReader() {
  const page = useSyncExternalStore(subscribe, () => shown);
  const [attempt, setAttempt] = useState(0);
  if (!page) return null;
  return (
    <Modal
      onClose={closePage}
      title={page.title}
      description={page.made}
      size="lg"
      // The page paints the app's background, so the dialog is that ground too: the page has no edge of its own. The
      // width is the room's (PAGE_ROOM; page.dom.test.tsx holds the two equal); the height is the window's, as the
      // markdown reader's, so the dialog never moves while a page loads or grows.
      className="h-[calc(100vh-4rem)] bg-background sm:max-w-[min(808px,calc(100%-2rem))]"
      data-page-reader=""
    >
      <PageBody key={`${page.environmentId}/${page.sessionId}/${page.pageId}/${attempt}`} page={page} retry={() => setAttempt((n) => n + 1)} />
    </Modal>
  );
}

function PageBody({ page, retry }: { page: PageShown; retry: () => void }) {
  const close = useModalClose();
  const room = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // null: the frame fills the room. Every page starts so, which gives a page sized to the window the whole room to
  // measure, and one no taller than the room stays so. A number: the page is taller, the frame takes its height and
  // the dialog's one scroller scrolls it.
  const [tall, setTall] = useState<number | null>(null);
  const held = useRef<number | null>(null);
  const resizedAt = useRef(-Infinity);
  const last = useRef<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reach, setReach] = useState<"loading" | "shown" | "gone">("loading");
  useEffect(() => {
    if (reach !== "loading") return;
    const timer = setTimeout(() => setReach("gone"), loaded ? ANSWER_WAIT_MS : REACH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [reach, loaded]);
  // The frame for a page `want` tall: the dialog's scroller less the room's padding is what it fills while not tall.
  const size = useCallback((want: number) => {
    const scroller = room.current?.parentElement;
    if (!scroller) return;
    const space = scroller.clientHeight - PAGE_TOP - PAGE_BOTTOM;
    const next = want > space ? want : null;
    if (next === held.current) return;
    held.current = next;
    resizedAt.current = Date.now();
    setTall(next);
  }, []);
  // A page reports before the dialog has its height, and the window can change it: the room sizes the page again.
  useEffect(() => {
    const scroller = room.current?.parentElement;
    if (!scroller) return;
    const watch = new ResizeObserver(() => last.current !== null && size(last.current));
    watch.observe(scroller);
    return () => watch.disconnect();
  }, [size]);
  const fit = (reported: number) => {
    setReach("shown");
    const want = Math.min(MAX_PAGE_HEIGHT, Math.ceil(reported));
    // A page whose height follows its frame's (min-height:100vh and a margin, or 120vh) answers each resize at once
    // with a taller height: it stops there, one step past the room. A page that grows later is growing.
    if (want - (box.current?.clientHeight ?? 0) > 1 && Date.now() - resizedAt.current < FOLLOW_MS) return;
    last.current = want;
    size(want);
  };
  return (
    <div ref={room} data-page-room="" className="relative flex flex-1 flex-col" style={{ padding: `${PAGE_TOP}px ${PAGE_INSET}px ${PAGE_BOTTOM}px` }}>
      <div ref={box} className={tall === null ? "flex-1" : undefined} style={{ height: tall ?? undefined, opacity: reach === "shown" ? 1 : 0 }}>
        <HtmlRenderDocument
          src={assetHref(htmlRenderPageUrl({ sessionId: page.sessionId, pageId: page.pageId }, page.environmentId))}
          title={page.title}
          kit={page.kit}
          className="block size-full"
          onLoad={() => setLoaded(true)}
          onContentHeight={fit}
          onEscape={() => (close ? close(closePage) : closePage())}
        />
      </div>
      {reach === "shown" ? null : (
        <div className="absolute inset-x-5 top-4 bottom-5 flex flex-col">
          {reach === "loading" ? (
            <Bones label="Loading the page" fill>
              <Bone className="w-full flex-1 rounded-lg" />
            </Bones>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <p role="alert" className="text-[13px] text-muted-foreground">This page cannot be reached right now.</p>
              <Button size="sm" variant="secondary" onClick={retry}>Retry</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A page in a tile: the reader's room drawn small, so the page keeps the same margin at any tile's width. */
export function PageThumb({ environmentId, sessionId, pageId, title, width }: Pick<PageShown, "environmentId" | "sessionId" | "pageId" | "title"> & { width: number }) {
  return (
    <div
      data-page-thumb=""
      className="absolute start-0 top-0 origin-top-left bg-background"
      style={{ width: PAGE_ROOM, height: (PAGE_ROOM * 10) / 16, padding: PAGE_INSET, transform: `scale(${width / PAGE_ROOM})` }}
    >
      <HtmlRenderDocument src={assetHref(htmlRenderPageUrl({ sessionId, pageId }, environmentId))} title={title} className="block size-full" />
    </div>
  );
}
