import { PageAction } from "./pageAction";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { assetHref } from "../lib/nativeWeb";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  htmlRenderPageUrl,
  htmlRenderResult,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderContentHeight,
  readHtmlRenderCopyRequest,
  readHtmlRenderEscape,
  readHtmlRenderLinkRequest,
  readHtmlRenderPictureRequest,
  type HtmlRenderReference,
} from "@shared/htmlRender";
import { Maximize2 } from "../chrome/icons";
import { Button } from "../components/ui/button";
import { reveal } from "../components/ui/reveal";
import { Tip } from "../components/tip";
import { useHtmlRenderTheme } from "../hooks/useHtmlRenderTheme";
import { openHtmlRenderOverlay } from "./htmlRenderOverlayStore";
import { openLightbox } from "../chrome/lightboxStore";
import { copyText } from "../lib/clipboard";
import { LOCAL_ENVIRONMENT_ID } from "../lib/connection/registry";

/**
 * An agent's HTML page inline in the thread (ported from T3 Code): the page
 * itself on the thread's own background, at main's measured height for this
 * width until the page reports its own. The box reserves its height before
 * the page loads, so nothing below it moves.
 */
export const HtmlRenderRow = memo(function HtmlRenderRow({
  reference,
  host,
}: {
  reference: HtmlRenderReference;
  /** The environment the thread lives on; its page is fetched from there. */
  host?: string;
}) {
  // The frame takes the page's measured height at its own width, read before
  // first paint so the reserved box is already the right size.
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (box.clientWidth > 0) setWidth(box.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  // Fonts can wrap a page taller than main measured it; a frame left short
  // would scroll inside the thread and take the reader's scroll.
  const [contentHeight, setContentHeight] = useState<number>();
  const height = htmlRenderFrameHeight(reference, width, contentHeight);
  return (
    <div ref={boxRef} className="group/html-render relative my-1" style={{ height }}>
      <HtmlRenderDocument
        src={assetHref(htmlRenderPageUrl(reference, host))}
        title={reference.title}
        className="block size-full"
        kit={reference.kit !== undefined}
        onContentHeight={setContentHeight}
      />
      <span className={`absolute right-2 top-2 flex ${reveal("html-render")}`}>
        {PageAction && <PageAction reference={reference} host={host} />}
        <Tip label="Open page">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Open page"
            onClick={() => openHtmlRenderOverlay(reference, host)}
            className="bg-background/80 text-muted-foreground hover:bg-background hover:text-foreground"
          >
            <Maximize2 className="size-3.5" />
          </Button>
        </Tip>
      </span>
    </div>
  );
});

/**
 * A sandboxed agent HTML page in the app theme. The page reads the theme from
 * its URL fragment before first paint, then follows changes posted to its
 * bootstrap. The first URL is kept for the frame's lifetime: a new src would
 * reload the page.
 */
export function HtmlRenderDocument(props: {
  readonly src: string;
  readonly title: string;
  readonly className?: string;
  /** Receives the page's content height whenever it changes, so an inline frame can fit it. */
  readonly onContentHeight?: (height: number) => void;
  /** A kit page (the reference carries `kit`): only its own script asks to copy or to open a picture. */
  readonly kit?: boolean;
  /** Escape pressed inside the page, which this document never sees as a key; the viewer closes on it. */
  readonly onEscape?: () => void;
  /** The frame's document has loaded (One Docket's page reader holds its bones until then). */
  readonly onLoad?: () => void;
}) {
  const theme = useHtmlRenderTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => `${props.src.split("#", 1)[0]}${htmlRenderThemeFragment(theme)}`);
  const [loaded, setLoaded] = useState(false);
  const postTheme = () => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), "*");
  };
  useEffect(postTheme, [theme]);
  // The page cannot open windows itself (the window-open handler sends any
  // window to the browser). It asks the frame, which opens the link only
  // while this frame has focus and the reader has just used the app, so a
  // page cannot open links on load.
  useEffect(() => {
    const openLink = (event: MessageEvent) => {
      const frame = frameRef.current;
      const request = readHtmlRenderLinkRequest(event.data);
      if (
        request === undefined ||
        frame === null ||
        event.source !== frame.contentWindow ||
        document.activeElement !== frame ||
        navigator.userActivation?.isActive === false
      ) {
        return;
      }
      window.open(request.url, "_blank", "noopener,noreferrer");
      frame.contentWindow?.postMessage(htmlRenderResult(request.id), "*");
    };
    window.addEventListener("message", openLink);
    return () => window.removeEventListener("message", openLink);
  }, []);
  // A kit page asks to copy a code block or to open its pictures large (pageKit/runtime.ts). Each is done only
  // on his press in this frame, as a link is; a picture is one of the page's own, inlined as data. A free page's
  // own script could ask too, so a page that is no kit page is answered no.
  const { kit } = props;
  useEffect(() => {
    const ask = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (frame === null || event.source !== frame.contentWindow) return;
      const copy = readHtmlRenderCopyRequest(event.data);
      const picture = copy ? undefined : readHtmlRenderPictureRequest(event.data);
      if (!copy && !picture) return;
      const pressed = kit === true && document.activeElement === frame && navigator.userActivation?.isActive !== false;
      const answer = (ok: boolean, id: string | number) =>
        frame.contentWindow?.postMessage(ok ? htmlRenderResult(id) : { jsonrpc: "2.0", id, error: { code: -32000, message: "Not done" } }, "*");
      if (copy) {
        if (!pressed) return answer(false, copy.id);
        void copyText(copy.text).then(() => answer(true, copy.id), () => answer(false, copy.id));
        return;
      }
      if (!picture || !pressed) return picture && answer(false, picture.id);
      const box = frame.getBoundingClientRect();
      const at = picture.rect;
      openLightbox(
        picture.pictures.map((p) => ({ environmentId: LOCAL_ENVIRONMENT_ID, name: p.name, src: p.src })),
        picture.index,
        at ? new DOMRect(box.left + at.x, box.top + at.y, at.width, at.height) : undefined,
      );
      answer(true, picture.id);
    };
    window.addEventListener("message", ask);
    return () => window.removeEventListener("message", ask);
  }, [kit]);
  const { onContentHeight } = props;
  // A page posts its height once per change, so listen from the commit that
  // inserts the frame; a passive effect could run after a fast page's first post.
  useLayoutEffect(() => {
    if (onContentHeight === undefined) return;
    const resize = (event: MessageEvent) => {
      const height = readHtmlRenderContentHeight(event.data);
      if (height !== undefined && event.source === frameRef.current?.contentWindow) {
        onContentHeight(height);
      }
    };
    window.addEventListener("message", resize);
    return () => window.removeEventListener("message", resize);
  }, [onContentHeight]);
  const { onEscape } = props;
  useEffect(() => {
    if (onEscape === undefined) return;
    const escape = (event: MessageEvent) => {
      if (readHtmlRenderEscape(event.data) && event.source === frameRef.current?.contentWindow) onEscape();
    };
    window.addEventListener("message", escape);
    return () => window.removeEventListener("message", escape);
  }, [onEscape]);
  return (
    <iframe
      ref={frameRef}
      src={src}
      title={props.title}
      // Never allow-same-origin: the opaque origin keeps the page out of the app's session.
      sandbox="allow-scripts allow-forms"
      loading="lazy"
      onLoad={() => {
        setLoaded(true);
        props.onLoad?.();
        // Covers a theme change that landed while the page was loading.
        postTheme();
      }}
      className={`border-0 ${props.className ?? ""}`}
      // A frame whose color scheme differs from its document's paints an opaque
      // canvas, so the blank document a frame starts with would flash white in
      // dark mode. Once the page is in, its prefers-color-scheme follows the app.
      style={{ colorScheme: loaded ? theme.appearance : "light" }}
    />
  );
}

// The full-window viewer rides this chunk too (HtmlRenderOverlay.tsx mounts it).
export { HtmlRenderViewer } from "./HtmlRenderViewer";
