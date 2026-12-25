import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { FsPage } from "@shared/contract-fsgit";
import type { HtmlPageAnswer, HtmlPageEvent, HtmlPagePlace } from "@shared/htmlPage";
import { confirmAction } from "../chrome/confirmQueue";
import { Bones } from "../components/bones";
import { Button } from "../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { filePagePart } from "../lib/fs";
import { openUrl } from "../lib/native";
import { workErrorWords } from "../lib/workErrorWords";

/**
 * An HTML file as the page it is, live and whole (docs/agents/work-files.md "An HTML file is its live page"). The page
 * is a `<webview>` guest that main fences and lets attach only on an address this window asked for (src/main/htmlPage.ts):
 * it shares nothing with the app, and lies in the window's own stacking order, so menus and dialogs stand over it.
 *
 * Nothing runs until the view is first on screen: a tab open behind another starts no page. From then on it lives as a
 * browser's tab does, through a look at Source and back. It draws again when `draft` or `version` changes, at once on
 * screen, else when he comes back to it, and Chromium keeps the scroll place.
 */

type Bridge = NonNullable<Window["tcPage"]>;
type Guest = HTMLElement & { reload(): void; loadURL(url: string): Promise<void>; getURL(): string };

/** What lets a view read a page, from the computer the file lies on. */
export type PageGrant = FsPage & { host: string };

/** Whether this window can draw a live page at all (a browser has no guest). */
export const livePagesHere = (): boolean => !!window.tcPage;

export type LivePageApi = {
  /** The file's own page again, from any page it led to. */
  reload(): void;
  /** The file in his own browser; only for one on this computer. */
  openInBrowser(): void;
};

type State = { is: "loading" } | { is: "ready" } | { is: "off"; why: string };

/** A page whose scripts wait on the web shows what it has by then, as a browser does. */
const SHOW_AFTER_MS = 800;
/** Chromium's code for a load another one replaced: no failure. */
const ERR_ABORTED = -3;

export function LivePage({
  name,
  file,
  place,
  grant,
  draft = null,
  version = 0,
  shown = true,
  onSource,
  ref,
}: {
  name: string;
  /** which file it is, whatever computer it is on: the same file finds what its page stored */
  file: string;
  place: HtmlPagePlace;
  /** asked as the view opens; null where the file may not be read */
  grant: () => Promise<PageGrant | null>;
  /** his unsaved text, drawn in the file's place; null where the file is what he sees */
  draft?: string | null;
  /** changes when the file does */
  version?: string | number;
  /** false while Source covers it */
  shown?: boolean;
  /** the way to the source where no switch stands over the page */
  onSource?: () => void;
  ref?: Ref<LivePageApi>;
}) {
  const [mount, setMount] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState<State>({ is: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onScreen = useOnScreen(mount) && shown;
  const [begun, setBegun] = useState(false);
  if (onScreen && !begun) setBegun(true);
  const view = useRef<{ el: Guest; id: string; src: string } | null>(null);
  const drawn = useRef<{ draft: string | null; version: string | number } | null>(null);
  const latest = useRef({ grant, draft, version });
  useLayoutEffect(() => {
    latest.current = { grant, draft, version };
  });

  useEffect(() => {
    const bridge = window.tcPage;
    if (!begun || !mount || !bridge) return;
    let live = true;
    let id: string | null = null;
    let el: Guest | null = null;
    let timer = 0;
    // A page whose computer forgot it (it restarted) is asked for once more before it is called unreadable.
    let ready = false;
    let failed = false;
    const off = (why = ""): void => {
      failed = true;
      if (live) setState({ is: "off", why });
    };
    const show = (): void => {
      if (failed) return;
      ready = true;
      if (live) setState({ is: "ready" });
    };
    setState({ is: "loading" });
    const now = latest.current;
    const open = async (): Promise<void> => {
      const page = await now.grant();
      if (!live) return;
      if (!page) return off();
      const got: HtmlPageAnswer = await bridge.open({ host: page.host, token: page.token, path: page.path, web: page.web, file, place }, now.draft);
      if (!got.ok) return off();
      id = got.id;
      if (!live) return void bridge.close(id);
      drawn.current = { draft: now.draft, version: now.version };
      stop = hear(bridge, id, mount, page.host, page.token, () => (ready ? setAttempt((n) => n + 1) : off()));
      const made = mount.ownerDocument.createElement("webview") as Guest;
      el = made;
      made.setAttribute("partition", got.partition);
      // New windows reach main's handler, which opens none and sends a link out to his browser.
      made.setAttribute("allowpopups", "");
      made.setAttribute("src", got.src);
      made.setAttribute("aria-label", name);
      // A guest's own box is a flex row round its page: as a block it keeps Chromium's 150px height.
      made.className = "flex size-full";
      made.addEventListener("dom-ready", show);
      made.addEventListener("load-commit", (event) => {
        if ((event as Event & { isMainFrame?: boolean }).isMainFrame) timer = window.setTimeout(show, SHOW_AFTER_MS);
      });
      made.addEventListener("did-fail-load", (event) => {
        const why = event as Event & { errorCode?: number; isMainFrame?: boolean };
        if (why.isMainFrame !== false && why.errorCode !== ERR_ABORTED && !ready) off();
      });
      made.addEventListener("render-process-gone", () => off("It stopped running."));
      // Main refused the attach, or closed it.
      for (const gone of ["close", "destroyed"]) made.addEventListener(gone, () => off());
      // A press in the page is a press in its pane: the pane takes the window's focus mark, as from any editor.
      made.addEventListener("focus", () => mount.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
      view.current = { el: made, id: got.id, src: got.src };
      mount.append(made);
    };
    let stop: () => void = () => undefined;
    void open().catch((error: unknown) => off(workErrorWords(error)));
    return () => {
      live = false;
      window.clearTimeout(timer);
      stop();
      if (view.current?.el === el) view.current = null;
      el?.remove();
      if (id) void bridge.close(id);
    };
  }, [begun, mount, attempt, file, place, name]);

  // His newer text, or the file's, drawn when it can be seen.
  useEffect(() => {
    const now = view.current;
    const was = drawn.current;
    if (!onScreen || !now || !was || (was.draft === draft && was.version === version)) return;
    drawn.current = { draft, version };
    void window.tcPage?.draft(now.id, draft).then(() => {
      if (view.current === now) again(now);
    });
  }, [onScreen, draft, version, state]);

  useImperativeHandle(
    ref,
    () => ({
      reload: () => (view.current && state.is === "ready" ? again(view.current) : setAttempt((n) => n + 1)),
      openInBrowser: () => void (view.current && window.tcPage?.browser(view.current.id)),
    }),
    [state.is],
  );

  useClearOfDrags(mount);

  return (
    // The page's own ground is a browser's, white in both themes: one that names no colour was drawn for it.
    <div data-live-page={state.is} className="relative size-full min-h-0 overflow-hidden bg-(--paper)">
      <div ref={setMount} className={state.is === "ready" ? "absolute inset-0" : "invisible absolute inset-0"} />
      {state.is === "loading" ? <PageLoading /> : null}
      {state.is === "off" ? (
        <div className="absolute inset-0 bg-background">
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyTitle>This page could not be read</EmptyTitle>
              {state.why ? <EmptyDescription>{state.why}</EmptyDescription> : null}
            </EmptyHeader>
            {onSource ? (
              <EmptyContent>
                <Button variant="secondary" size="sm" onClick={onSource}>
                  Source
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        </div>
      ) : null}
    </div>
  );
}

/** Draws the file's own page again. From a page it led to it goes back; on its own, the reload keeps the scroll place. */
function again({ el, src }: { el: Guest; src: string }): void {
  const own = (url: string): string => url.replace(/[?#].*$/, "");
  if (own(el.getURL()) === own(src)) el.reload();
  else void el.loadURL(src).catch(() => undefined);
}

/** What main says of one view: a key of the app's played here, a link out of a page with no web, a part of a far file. */
function hear(bridge: Bridge, id: string, mount: HTMLElement, host: string, token: string, lost: () => void): () => void {
  return bridge.onEvent((of, event: HtmlPageEvent) => {
    if (of !== id) return;
    if (event.is === "key") mount.dispatchEvent(new KeyboardEvent("keydown", { ...event.key, bubbles: true, cancelable: true }));
    else if (event.is === "read")
      void filePagePart(host, token, event.at, event.offset, event.length).then(
        (part) => void bridge.part(event.read, part),
        () => void bridge.part(event.read, false),
      );
    else if (event.is === "link")
      void confirmAction({ title: "Open this link in your browser?", body: event.url, action: "Open" }).then((yes) => (yes ? openUrl(event.url) : undefined));
    else lost();
  });
}

/** Whether any of an element is on screen; where the window cannot say, it is. */
function useOnScreen(el: Element | null): boolean {
  const [on, setOn] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((seen) => setOn(seen.at(-1)!.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return on;
}

/** A guest takes every pointer event over it: while a press that began outside is held (a sash, a dragged tab) it lets them by. */
function useClearOfDrags(mount: HTMLElement | null): void {
  useEffect(() => {
    if (!mount) return;
    const doc = mount.ownerDocument;
    const clear = (on: boolean) => () => void (mount.style.pointerEvents = on ? "none" : "");
    const start = clear(true);
    const end = clear(false);
    const moved = (event: PointerEvent): void => {
      if (event.buttons === 0) end();
    };
    doc.addEventListener("pointerdown", start, true);
    doc.addEventListener("pointermove", moved, true);
    for (const name of ["pointerup", "dragend", "drop"]) doc.addEventListener(name, end, true);
    return () => {
      doc.removeEventListener("pointerdown", start, true);
      doc.removeEventListener("pointermove", moved, true);
      for (const name of ["pointerup", "dragend", "drop"]) doc.removeEventListener(name, end, true);
    };
  }, [mount]);
}

const SAMPLE = [
  "The first part covers what was planned for the spring term and what took place instead, with the dates moved and the rooms that changed hands.",
  "The second part sets out who led each event and how many came to it, so the next term can keep what worked.",
];

/** A page on its way: a heading and two paragraphs, on the paper the page comes in on. */
function PageLoading() {
  return (
    <Bones label="Loading the page" on="paper" className="absolute inset-0">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 pt-12 text-(--paper-ink)">
        <p className="text-2xl font-semibold">Summary of the season</p>
        {SAMPLE.map((words) => (
          <p key={words} className="text-sm leading-6">
            {words}
          </p>
        ))}
      </div>
    </Bones>
  );
}
