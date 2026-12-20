import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { htmlRenderPageUrl } from "@shared/htmlRender";
import { HTML_RENDER_COLUMN_WIDTH } from "@shared/htmlRenderReference";
import { Modal, useModalClose } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { assetHref } from "../../../lib/nativeWeb";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { HtmlRenderDocument } from "../../../surfaces/HtmlRenderFrame";

/**
 * A page's room (docs/agents/resources.md "Reading a page"): the column it was drawn for, the dialog's 20px inset round
 * it, on the page's own ground. The reader and a tile draw it the same way, the tile small. The page itself is
 * the stored file as it is, in the same sandboxed frame as everywhere else.
 */
export const PAGE_COLUMN = HTML_RENDER_COLUMN_WIDTH;
export const PAGE_INSET = 20;
/** The room's width: the column and its inset on each side. */
export const PAGE_ROOM = PAGE_COLUMN + 2 * PAGE_INSET;
/** A page whose frame has not loaded by now is out of reach (a computer that is away, a page that is gone). */
export const REACH_WAIT_MS = 15_000;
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
      <PageBody key={page.environmentId + page.sessionId + page.pageId} page={page} />
    </Modal>
  );
}

function PageBody({ page }: { page: PageShown }) {
  const close = useModalClose();
  const room = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // null: the frame fills the room. Every page starts so, which gives a page sized to the window the whole room to
  // measure, and one no taller than the room stays so. A number: the page is taller, the frame takes its height and
  // the dialog's one scroller scrolls it.
  const [tall, setTall] = useState<number | null>(null);
  const [reach, setReach] = useState<"loading" | "shown" | "gone">("loading");
  const step = useRef(0);
  useEffect(() => {
    if (reach !== "loading") return;
    const timer = setTimeout(() => setReach("gone"), REACH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [reach]);
  const fit = (reported: number) => {
    setReach("shown");
    const r = room.current;
    const now = box.current?.clientHeight ?? 0;
    if (!r) return;
    // The room's height less its own padding: what the frame fills while it is not tall.
    const space = (r.parentElement?.clientHeight ?? 0) - (r.offsetHeight - (box.current?.offsetHeight ?? 0));
    const want = Math.min(MAX_PAGE_HEIGHT, Math.ceil(reported));
    const grew = want - now;
    // A page whose height follows its frame's (min-height:100vh and a margin) reports the frame plus the same step
    // each time it grows: it stops at the first repeat, one step past the room.
    const follows = grew > 1 && step.current > 1 && Math.abs(grew - step.current) <= 1;
    step.current = grew;
    if (!follows) setTall(want > space ? want : null);
  };
  return (
    <div ref={room} data-page-room="" className="relative flex flex-1 flex-col pt-4 pb-5" style={{ paddingInline: PAGE_INSET }}>
      <div ref={box} className={tall === null ? "flex-1" : undefined} style={{ height: tall ?? undefined, opacity: reach === "shown" ? 1 : 0 }}>
        <HtmlRenderDocument
          src={assetHref(htmlRenderPageUrl({ sessionId: page.sessionId, pageId: page.pageId }, page.environmentId))}
          title={page.title}
          kit={page.kit}
          className="block size-full"
          onLoad={() => setReach("shown")}
          onContentHeight={fit}
          onEscape={() => (close ? close(closePage) : closePage())}
        />
      </div>
      {reach === "shown" ? null : (
        <div className="absolute inset-x-5 top-4">
          {reach === "loading" ? (
            <Bones label="Loading">
              <AgentMarkdown text={"A first paragraph of the page, long enough to wrap onto a second line of the dialog.\n\n## A section\n\nMore words."} />
            </Bones>
          ) : (
            <p className="text-[13px] text-muted-foreground">This page is out of reach.</p>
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
