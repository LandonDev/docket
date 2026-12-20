import { useEffect, useState, useSyncExternalStore } from "react";
import { htmlRenderPageUrl } from "@shared/htmlRender";
import { HTML_RENDER_COLUMN_WIDTH, HTML_RENDER_MIN_HEIGHT } from "@shared/htmlRenderReference";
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
/** A page that never says its height is not waited for longer than this: its frame fills the reader. */
const SIZE_WAIT_MS = 4000;
/** The room held while a page loads: its bones' height. */
const LOADING_HEIGHT = 160;
/** Taller than any page; it bounds a page whose height follows its frame's. */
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
      // width is the room's (PAGE_ROOM; page.test.tsx holds the two equal); the height is the page's, to the window's.
      className="bg-background sm:max-w-[min(808px,calc(100%-2rem))]"
      data-page-reader=""
    >
      <PageBody key={page.environmentId + page.sessionId + page.pageId} page={page} />
    </Modal>
  );
}

function PageBody({ page }: { page: PageShown }) {
  const close = useModalClose();
  // The page's own height, so the dialog fits a short page and its one scroller scrolls a long one; "fill" (most of
  // the window) for a page that never says.
  const [height, setHeight] = useState<number | "fill" | null>(null);
  useEffect(() => {
    if (height !== null) return;
    const timer = setTimeout(() => setHeight("fill"), SIZE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [height]);
  const fill = height === "fill";
  return (
    <div data-page-room="" className="relative pt-4 pb-5" style={{ paddingInline: PAGE_INSET }}>
      <div className={fill ? "h-[70vh]" : undefined} style={fill ? undefined : { height: height ?? LOADING_HEIGHT, opacity: height === null ? 0 : 1 }}>
        <HtmlRenderDocument
          src={assetHref(htmlRenderPageUrl({ sessionId: page.sessionId, pageId: page.pageId }, page.environmentId))}
          title={page.title}
          kit={page.kit}
          className="block size-full"
          onContentHeight={(next) => setHeight(Math.min(MAX_PAGE_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.ceil(next))))}
          onEscape={() => (close ? close(closePage) : closePage())}
        />
      </div>
      {height === null ? (
        <div className="absolute inset-x-5 top-4">
          <Bones label="Loading">
            <AgentMarkdown text={"A first paragraph of the page, long enough to wrap onto a second line of the dialog.\n\n## A section\n\nMore words."} />
          </Bones>
        </div>
      ) : null}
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
