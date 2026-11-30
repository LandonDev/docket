import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useFollowedPlace } from "../watch/live";
import { renderDetail } from "./renderWords";
import type { Bbox } from "@shared/contract-work-pdf";
import type { DeckShape, DeckSlide, DeckView, SlideChange } from "@shared/contract-work-slides";
import { KEYNOTE_EXPORT } from "@shared/work/slideFormats";
import { formatKeyOf } from "work-kit/format/keys";
import { ChevronDown } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Button } from "../../components/ui/button";
import { Bone, Bones } from "../../components/bones";
import { Spinner } from "../../components/ui/spinner";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../components/ui/tabs";
import { dayTime } from "../../lib/duration";
import { bareKey, chordKey, modKey } from "../../lib/keys";
import { IS_MAC } from "../../lib/platform";
import { useLinkMay } from "../../lib/linkMay";
import { sayError } from "../canvas/frame";
import { itemJournal } from "../canvas/drafts";
import { registerFlush } from "../canvas/flush";
import { useSaving } from "../canvas/useCalm";
import type { CanvasBodyProps, CanvasShell, ReviewAdapter } from "../canvas/kind";
import { OpenFailed, progressWords } from "../canvas/FetchState";
import { BAR_NARROW } from "../canvas/KindBar";
import { pdfjsEngine, type PdfDoc, type PdfEngine } from "../pdf/engine";
import { boxStyle } from "../pdf/layout";
import { deckStoreOf, linkDeckHost, slideKeyOf, openDeck, showHostOf, useDeck, useDeckView, useRender, type DeckHost, type DeckStore, type StageZoom } from "./deck";
import { pictureIn, useFilePictures } from "./filePictures";
import { DeckRow, keyAct, officeTheme, targetOf, type Target } from "./edit/DeckRow";
import { FormatSheet, SHEET_BESIDE, SHEET_WIDTH } from "./edit/FormatSheet";
import { bringMedia, mediaOf, type MediaSize } from "./edit/Insert";
import { HistoryButton } from "./edit/History";
import { cellAt, cellShape, modelOf, typesIn, type Sel } from "./edit/model";
import { unitFor } from "./edit/drag";
import { Manipulate, movable, turnable, type ManipulateHandle, type Movable } from "./edit/Manipulate";
import { CONFLICT_WORD, HandSession, SHAPE_GONE, unsavedOf, type HandState, type Mark, type Start } from "./edit/session";
import { Prompt, TypingBox } from "./edit/TypingBox";
import { NotesField, notesCut } from "./edit/NotesField";
import { useTellAgain } from "./tellAgain";
import { askAnchor, groundOf, HANDLE, inkOn, HANDLE_EDGE, hit, KIND_WORDS, pickable, ROTATE_HANDLE, selectionOf, shapeLabel, textFrameOf, type Quad } from "./geometry";
import { SectionName } from "./edit/SectionName";
import { newSlideAfter, sayWaits, type NameAsk } from "./edit/slides";
import { Picture } from "./Picture";
import { Sorter } from "./Sorter";
import { Strip, type PictureOf, type SlideHand } from "./Strip";
import { InPowerPointRow, present, presentKey, PresentButton, type PresentAsk } from "./Present";
import { useOpenShow } from "./openShow";
import { askPreview, PreviewOpener } from "./preview/ask";
import { DeckPreviewLayer } from "./preview/DeckPreview";
import { NoticeLine, useSlideFileActions } from "./slideFileActions";
import { Clicker, useClickerShow } from "./show/Clicker";
import { computerOf, InPowerPoint, openInPowerPoint, useInPowerPoint, usePowerPointOn } from "./powerpoint";
import { forgetWithItems } from "../canvas/gone";
import { DeckFind, useDeckMatches } from "./DeckFind";
import { copyShape, duplicateShape, heldShape, IN_FIELD, pasteShape } from "./edit/clipboard";
import type { DeckMatch } from "./find";
import { notesShown } from "./notesText";

export { freePage } from "./Picture";

/**
 * The slides kind (docs/agents/work-slides.md; the approved page is
 * .temp-code/prototypes/work-workspaces-2/slides.html, "Filmstrip and
 * stage"): a strip of the deck's slides in the proposed order, the current
 * one on the stage with its notes under it. A slide is a picture of the
 * deck as LibreOffice draws it, so it keeps the deck's own look in both
 * themes; a tint TempCode lays on it takes the theme the picture is in.
 * An agent's revision is changes by slide, stepped from the bar.
 */

export type SlidesState = undefined;

export interface SlidesDeps {
  host?: DeckHost;
  engine?: PdfEngine;
  /** A preview's or a test's fixed size: jsdom lays nothing out. */
  width?: number;
  height?: number;
  /** A preview's: the shape picked on the stage when it mounts. */
  picked?: number;
  /** A preview's: the typing box open on a shape when the stage mounts, with words selected, on a ground jsdom cannot read. */
  typing?: { shape: number; sel?: Sel; ground?: string };
  /** A preview's: how wide the format row and its controls are, which jsdom cannot measure. */
  rowMeasure?: (el: HTMLElement) => number;
  /** A test's: how big a picture he adds is, which jsdom cannot read. */
  mediaSize?: MediaSize;
  /** A preview's: a shape being dragged by this much (EMU) when the stage mounts. */
  dragging?: { shape: number; dx: number; dy: number };
}

const hosts = new Map<string, DeckHost>();
// A closed item's host goes with it.
forgetWithItems(hosts);
function hostFor(env: string, itemId: string): DeckHost {
  const key = `${env}\n${itemId}`;
  let host = hosts.get(key);
  if (!host) {
    host = linkDeckHost(env, itemId);
    hosts.set(key, host);
  }
  return host;
}

/** His hand on a deck, one per item and host while the window lives: the body, the row and the bar share it. */
const hands = new WeakMap<DeckHost, Map<string, HandSession>>();
function handOf(itemId: string, host: DeckHost, store: DeckStore): HandSession {
  let items = hands.get(host);
  if (!items) hands.set(host, (items = new Map()));
  let session = items.get(itemId);
  if (!session) items.set(itemId, (session = new HandSession(host, store)));
  return session;
}

export const STRIP = 140;

/** A view's pages by slide, kept for each render it names (the newest eight), so a render still on screen is drawn with its own. */
function remember(at: Map<string, Map<string, number>>, view: DeckView): void {
  for (const which of ["file", "proposed"] as const) {
    const rev = view.renders[which]?.rev;
    if (!rev || at.has(rev)) continue;
    at.set(rev, new Map(view.slides.filter((s) => s.from === which).map((s) => [s.key, s.page])));
    if (at.size > 8) at.delete(at.keys().next().value!);
  }
}
/** His lengths: inches where the paper is Letter, centimetres elsewhere (edit/drag.ts `unitFor`). */
const UNIT = unitFor(typeof navigator === "undefined" ? "en-US" : navigator.language);
export { THUMB } from "./Strip";
/** The stage's width before the pane is measured. */
export const STAGE_FIRST = 760;
/** Under this the canvas itself is too narrow for a strip beside the stage: the strip becomes a row under it. */
export const NARROW = 400;
/** The zooms the stage offers besides Fit, as shares of the slide's own size (100%: an inch is 96 CSS pixels, as PowerPoint's 100% is). */
export const ZOOMS = [0.5, 0.75, 1, 1.5, 2] as const;
/** EMU in a CSS pixel at 96 to the inch. */
const EMU_PX = 9525;

/**
 * The stage's width. Fit: the room the pane gives it, and short enough that the notes start on screen. A zoom: the
 * slide at that share of its own size (`emuWidth`), the stage scrolling where it is wider than the pane.
 */
export function stageWidth(width: number, height: number, aspect: number, zoom: StageZoom = "fit", emuWidth = 12_192_000): number {
  if (zoom !== "fit") return Math.round((emuWidth / EMU_PX) * zoom);
  const room = Math.max(0, width - 32);
  const tall = height > 0 ? Math.max(200, (height - 150) * aspect) : room;
  return Math.floor(Math.min(room, tall));
}

/** A zoom in his words. */
export const zoomWords = (zoom: StageZoom): string => (zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`);

/** The change a slide's place on the stage belongs to, as the stepper counts them. */
export function changeIndex(view: DeckView, key: string | null): number {
  const slide = view.slides.find((s) => s.key === key);
  return slide?.change ? view.changes.findIndex((c) => c.id === slide.change) : -1;
}

export { renderDetail } from "./renderWords";

/** The slide to show for a change: where it lands, else the place it leaves. */
export function slideOfChange(view: DeckView, change: SlideChange): DeckSlide | undefined {
  const all = view.slides.filter((s) => s.change === change.id);
  return all.find((s) => s.tint !== "del") ?? all[0];
}

/** A deck can be presented when the host has a picture of the file. */
export const canPresent = (view: DeckView | null): view is DeckView => !!view && !!view.renders.file && !view.renderError;

/** The host's word for a deck whose file is not where the item says (view.ts `pathOf`, `ItemFileError` 'missing'). */
export const MISSING = / is not where it was\.$/;

/** Show in Files: the folder the deck was in, as a page tab of the workspace's Files, then Files. */
async function showFolderOf(env: string, workspaceId: string, source: { host: string; path: string }): Promise<void> {
  const cut = Math.max(source.path.lastIndexOf("/"), source.path.lastIndexOf("\\"));
  const folder = cut > 0 ? source.path.slice(0, cut) : source.path.slice(0, cut + 1) || "/";
  const name = folder.slice(Math.max(folder.lastIndexOf("/"), folder.lastIndexOf("\\")) + 1) || folder;
  const { openInFiles } = await import("../files/openFrom");
  await openInFiles({ id: workspaceId, environmentId: env }, { page: { at: { at: "file", host: source.host, path: folder }, name } }).catch((e: unknown) => sayError(e, "Couldn't show it in Files"));
}

/** Starts a show of the deck's file: from its first slide, or from the slide on the stage when that slide is in the file. */
export function startPresenting(host: DeckHost, store: DeckStore, ask: PresentAsk, engine?: PdfEngine): void {
  const { view, current } = store.get();
  if (!canPresent(view)) return;
  const here = view.slides.find((s) => s.key === current);
  present((show) =>
    show.startShow({
      host: showHostOf(host),
      title: view.name.replace(/\.(pptx|ppt|ppsx|pps|odp|key)$/i, ""),
      from: ask.from === "here" && here ? here.id : "start",
      mode: ask.mode,
      ...(ask.display !== undefined ? { display: ask.display } : {}),
      ...(engine ? { engine } : {}),
    }),
  );
}

export function Body(props: CanvasBodyProps<SlidesState> & SlidesDeps) {
  const host = props.host ?? hostFor(props.env, props.item.id);
  const store = deckStoreOf(props.item.id);
  useDeckView(host, store);
  // A subagent's view that follows the writer picks the slide its touch names in the strip (work/watch/live.ts).
  useFollowedPlace(props.env, props.item, (touch) => {
    const key = slideKeyOf(store.get().view, touch.where?.slide);
    if (key) store.set({ current: key });
  });
  // At phone width, a show of this deck running on another of his devices makes the item its clicker.
  const show = useClickerShow(host.remote);
  // A read key may watch the show; its presses need operate (the host's rule).
  const mayPress = useLinkMay(props.env, "work.slides.show.press");
  // The Present menu ends with "In PowerPoint" where the deck's computer can present it.
  const inPowerPoint = useInPowerPoint(useDeck(store).view, props.source, props.env);
  if (show && host.remote) return <Clicker live={show} remote={host.remote} mayPress={mayPress} />;
  // Preview (preview/DeckPreview.tsx) is a state of the item over the deck, which stays mounted under it.
  return (
    <InPowerPointRow.Provider value={inPowerPoint}>
      <DeckPreviewLayer env={props.env} itemId={props.item.id} shell={props.shell}>
        <SlidesBody {...props} host={host} store={store} engine={props.engine ?? pdfjsEngine} />
      </DeckPreviewLayer>
    </InPowerPointRow.Provider>
  );
}

export function SlidesBody({
  item,
  source,
  env,
  shell,
  host,
  store,
  engine,
  width: fixedWidth,
  height: fixedHeight,
  picked: firstPicked,
  typing: firstTyping,
  rowMeasure,
  mediaSize,
  dragging: firstDrag,
}: CanvasBodyProps<SlidesState> & Omit<SlidesDeps, "host" | "engine"> & { host: DeckHost; store: DeckStore; engine: PdfEngine }) {
  const { view, error, current, side, look, sheet, sheetTab, zoom, find } = useDeck(store);
  useOpenShow(env, item.id, canPresent(view) && !error, () => startPresenting(host, store, { from: "start", mode: "full" }, engine));
  const session = handOf(item.id, host, store);
  const hand = useSyncExternalStore(session.subscribe, session.get, session.get);
  // A box open when the tab closes, or the item leaves, commits; a tab's close waits for it, and stays open when the
  // words did not go in (canvas/flush.ts).
  // A box's words the host never wrote are kept on this computer and offered when the deck opens again (canvas/drafts.ts).
  useEffect(() => session.journalTo(itemJournal(env, item)), [session]);
  useEffect(() => void (view && session.lookForDrafts()), [session, view]);
  useEffect(() => {
    const off = registerFlush(item.id, () => session.flush());
    return () => {
      off();
      void session.commit();
    };
  }, [session, item.id]);
  // A render whose bytes moved on mid-read asks for the view again, whose new revision reads afresh.
  const refresh = useCallback(() => void openDeck(host, store), [host, store]);
  // The file's slides are pictured slide by slide, kept across his edits and a tab shown again (filePictures.ts); the
  // proposed deck's render is read whole.
  const { pictures: filePictures, state: fileState } = useFilePictures(host, item.id, engine, view, refresh);
  const proposedRender = useRender(host, "proposed", view?.renders.proposed ?? null, engine, refresh);
  const proposedDoc = proposedRender.doc;
  // The host's own word first; else a render this window could not read.
  const renderError = view?.renderError ?? fileState.error ?? proposedRender.error ?? undefined;
  const box = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: fixedWidth ?? 0, height: fixedHeight ?? 0 });
  const [tone, setTone] = useState<"dark" | "light">("light");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || fixedWidth) return;
    const read = (): void => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fixedWidth, view !== null, side]);

  const run = useCallback((work: Promise<DeckView>, fallback: string): Promise<void> => work.then((next) => store.view(next), (e: unknown) => sayError(e, fallback)), [store]);
  const select = useCallback((key: string) => store.set({ current: key }), [store]);
  // The failure stays, Retry spinning, until this read answers: the deck clears it (`store.view`), a failure says its cause.
  const retry = useCallback((): Promise<void> => openDeck(host, store), [host, store]);
  // A picture this window could not read is read again on Retry, the strip and the text diffs staying drawn meanwhile;
  // a deck the host has no picture of (its own word) has nothing here to read again.
  // Retry reads again only the render that failed, so the slides of the other never blank.
  const fileFailed = fileState.error !== null;
  const proposedFailed = proposedRender.error !== null;
  const readFailed = !view?.renderError && (fileFailed || proposedFailed);
  const retryFile = useCallback(() => filePictures.retry(store.get().view), [filePictures, store]);
  const retryProposed = proposedRender.retry;
  const retryRender = useMemo(
    () =>
      readFailed
        ? () => {
            if (fileFailed) retryFile();
            if (proposedFailed) retryProposed();
          }
        : undefined,
    [readFailed, fileFailed, proposedFailed, retryFile, retryProposed],
  );
  // The review is bound to the changes he is shown: their revision goes with every press, single or all, and with no
  // revision (a host that sends none) no verdict is offered. Where the host has a picture of them, he decides on the
  // stage: the verbs are held while the proposed render loads or is replaced, and until the stage has painted the slide
  // on screen from it; a failed paint holds them until its Retry paints. With no picture (LibreOffice out of reach) the
  // outline and the text diffs are the review, on the changes' revision.
  const reviewRev = view?.changesRev ?? view?.renders.proposed?.rev;
  const pictured = !!view && !view.renderError && !!view.renders.proposed;
  const shownSlide = view ? (view.slides.find((s) => s.key === current) ?? view.slides[0]) : undefined;
  const shownDoc = shownSlide && !view?.renderError ? (shownSlide.from === "proposed" ? proposedDoc : pictureIn(fileState.shown, shownSlide).doc) : null;
  // A paint counts only for the stage mounted now. Each mount of the stage takes a token of its own and says when it
  // comes and goes: another slide (A, then B, then A again), PowerPoint and back, a failed open, any remount. The approval
  // leaves with its stage, and a paint from a stage already gone never counts, so the verdicts never open on a blank stage.
  const live = useRef(new Set<number>());
  const [stageOn, setStageOn] = useState<number | null>(null);
  const [painted, setPainted] = useState<{ key: string; doc: PdfDoc; stage: number } | null>(null);
  const stageCame = useCallback((token: number) => {
    live.current.add(token);
    setStageOn(token);
  }, []);
  const stageWent = useCallback((token: number) => {
    live.current.delete(token);
    setStageOn((on) => (on === token ? null : on));
    setPainted((p) => (p?.stage === token ? null : p));
  }, []);
  const bound = pictured && proposedDoc !== null && proposedRender.rev === view?.renders.proposed?.rev;
  const seen = !!shownSlide && !!shownDoc && painted?.key === shownSlide.key && painted.doc === shownDoc && stageOn !== null && painted.stage === stageOn;
  const held = !reviewRev || (pictured && !(bound && seen));
  const target = view && look === "slide" ? targetOf(view, shownSlide, hand, session) : null;
  // The shape his hand may change from the row and the sheet: picked on the stage, on a slide no suggestion changes.
  const pickedShape = look === "slide" && shownSlide && hand.picked?.slideKey === shownSlide.key && session.slideRefusal(shownSlide) === null ? shownSlide.shapes.find((s) => s.id === hand.picked!.shapeId) : undefined;
  const picked = shownSlide && pickedShape ? { slide: shownSlide, shape: pickedShape } : null;
  // A shape picked on a slide a suggestion changes: the sheet says why it offers nothing for it.
  const pickRefused = look === "slide" && shownSlide && hand.picked?.slideKey === shownSlide.key ? session.slideRefusal(shownSlide) || null : null;
  const slideSize = view?.size ?? { width: 12_192_000, height: 6_858_000 };
  const reload = useCallback(() => void session.reload(), [session]);
  // Words over a shape another save took away: the box cannot be drawn, so they go to his clipboard, and then the box.
  // A copy that fails says so, and the words stay for another try.
  const copyDraft = useCallback(() => {
    const copied = navigator.clipboard?.writeText(session.draftWords()) ?? Promise.reject(new Error("There is no clipboard here."));
    void copied.then(
      () => session.drop(),
      (e: unknown) => sayError(e, "Couldn't copy your words"),
    );
  }, [session]);
  // Each render's pages by slide, as the view that came with it had them: until a new render has opened, the one on
  // screen is drawn with its own pages, so a slide moved, added or taken out never shows another slide's picture.
  const pagesAt = useRef(new Map<string, Map<string, number>>());
  if (view) remember(pagesAt.current, view);
  const fileShown = fileState.shown;
  const proposedRev = proposedRender.rev;
  const pictureOf = useCallback<PictureOf>(
    (slide) => {
      if (slide.from === "file") return pictureIn(fileShown, slide);
      const doc = proposedDoc;
      const pages = pagesAt.current.get(proposedRev ?? "");
      if (!doc || !pages) return { doc, page: slide.page };
      const page = pages.get(slide.key);
      return page === undefined ? { doc: null, page: slide.page } : { doc, page };
    },
    [fileShown, proposedDoc, proposedRev],
  );
  const [naming, setNaming] = useState<NameAsk | null>(null);
  const editable = !!view?.hand;
  const slideHand = useMemo<SlideHand | null>(() => (editable ? { session, store, askName: setNaming } : null), [editable, session, store]);
  useFeeds(shell, view, error, renderError, current, side, select, host, run, retryRender, reviewRev, held, store, hand, session, reload, copyDraft);
  const file = useSlideFileActions({ env, item, shell, refresh: retry, view: error ? null : view });
  // The match find holds: its slide is on the stage and its shape outlined there.
  const found = useDeckMatches(view, find).current;
  // ⌘C and ⌘V (and Edit → Copy and Paste) with the keyboard in the deck and not in a field: the picked shape is held for
  // a paste in this window, its words on the clipboard; a paste lays it on the slide on the stage (edit/clipboard.ts).
  useEffect(() => {
    if (!root) return;
    const mine = (): boolean => {
      const at = document.activeElement;
      return !!at && root.contains(at) && !at.closest(IN_FIELD);
    };
    const onCopy = (event: ClipboardEvent): void => {
      const { view: now, look: seen } = store.get();
      const on = session.get().picked;
      const slide = on && seen === "slide" ? now?.slides.find((s) => s.key === on.slideKey) : undefined;
      const shape = slide?.shapes.find((s) => s.id === on!.shapeId);
      if (!mine() || !slide || !shape || session.get().box) return;
      event.preventDefault();
      copyShape(event.clipboardData, { env, itemId: item.id, host, slideId: slide.id, slideKey: slide.key, shapeId: shape.id, box: shape.own?.box ?? null }, shape);
    };
    // The shape this window copied, else a picture on the clipboard (a screenshot, an image copied in a browser), which
    // goes on the slide as Insert → Picture… puts one.
    const onPaste = (event: ClipboardEvent): void => {
      const { view: now, current: key, look: seen } = store.get();
      const clip = heldShape(event.clipboardData);
      const picture = clip ? undefined : Array.from(event.clipboardData?.files ?? []).find((f) => mediaOf(f) === "picture");
      if (!mine() || !now?.hand || (!clip && !picture) || seen !== "slide") return;
      event.preventDefault();
      const slide = now.slides.find((s) => s.key === key) ?? now.slides[0];
      const why = slide ? session.slideRefusal(slide) : null;
      if (why) return void sayError(new Error(why), why);
      if (!slide) return;
      const size = now.size ?? { width: 12_192_000, height: 6_858_000 };
      if (clip) void pasteShape(clip, { env, itemId: item.id, host, session, store, slide, size });
      else if (picture) void bringMedia({ file: picture, what: "picture", slide, size, host, store, session, measure: mediaSize });
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, [root, store, session, env, item.id, host, mediaSize]);

  // A deck the host could not open is the centred failure with its reason and Retry, no bones; a Keynote file he must
  // export first has nothing to try again, and one moved or taken away offers its folder in Files, which Retry cannot bring back.
  if (error) {
    const gone = MISSING.test(error) && item.source.at === "file" && item.workspaceId ? { workspaceId: item.workspaceId, source: item.source } : null;
    return <OpenFailed kind="slides" why={error} onRetry={error === KEYNOTE_EXPORT || gone ? undefined : retry} instead={gone ? { label: "Show in Files", run: () => showFolderOf(env, gone.workspaceId, gone.source) } : undefined} />;
  }
  if (!view) return <DeckSkeleton row={source.at === "file"} />;
  if (side === "powerpoint") return <InPowerPoint itemId={item.id} on={computerOf(source, env)} onRetry={() => openInPowerPoint(item.id, source, env, { again: true })} />;

  const revOf = (doc: PdfDoc): string | null => (filePictures.holds(doc) ? fileState.rev : doc === proposedDoc ? proposedRender.rev : null);
  const shown = view.slides.find((s) => s.key === current) ?? view.slides[0];
  const narrow = size.width > 0 && size.width < NARROW;
  // The Format sheet beside the stage where the canvas has room, else under the slide in the notes' place.
  const sheetOpen = sheet && look === "slide" && !!view.hand;
  const beside = sheetOpen && size.width >= SHEET_BESIDE;
  const formatSheet = sheetOpen ? (
    <FormatSheet
      slide={shown}
      shape={picked?.shape}
      refusal={pickRefused}
      theme={officeTheme(view)}
      unit={UNIT}
      session={session}
      docked={!beside}
      boundary={root}
      tab={sheetTab}
      onTab={(tab) => store.set({ sheetTab: tab })}
      edits={view.changes.find((c) => c.id === shown?.change)?.edits ?? NO_EDITS}
      onClose={() => store.set({ sheet: false })}
    />
  ) : null;
  const presentFrom = (ask: PresentAsk): void => {
    void session.commit();
    startPresenting(host, store, ask, engine);
  };
  // Escape in find gives the keyboard to what he found, as the document's chooses the words: the shape picked, the
  // notes' words chosen in their field; else the slide.
  const foundClosed = (match: DeckMatch | null): void => {
    const main = root?.querySelector<HTMLElement>("[data-slides-main]");
    const button = match?.shape != null ? main?.querySelector<HTMLElement>(`[data-shape="${match.shape}"]`) : null;
    if (match?.shape != null && button) {
      session.pick(match.slideKey, match.shape);
      button.focus({ preventScroll: true });
      return;
    }
    const notes = match && match.shape === null ? main?.querySelector<HTMLElement>("[data-slide-notes-field], [data-slide-notes] p") : null;
    if (notes) {
      notes.focus({ preventScroll: true });
      if (notes instanceof HTMLTextAreaElement) notes.setSelectionRange(match!.at, match!.at + match!.length);
      return;
    }
    main?.querySelector<HTMLElement>("[data-slides-shapes]")?.focus({ preventScroll: true });
  };
  const findBar = find.open ? <DeckFind store={store} view={view} find={find} end={beside ? SHEET_WIDTH : 0} onClose={foundClosed} /> : null;
  return (
    <div
      ref={setRoot}
      data-slides
      data-editor-keys={view.hand ? "slides" : "read"}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      style={fixedHeight ? { height: fixedHeight } : undefined}
      onKeyDown={(event) => {
        // The keys that start a show, while the keyboard is in the deck (PowerPoint's own, and a clicker's F5); in the
        // typing box ⌘↩ is the box's, and a show started from it takes his words first.
        // A field's keys are its own: F5 or ⌘↩ typed in the notes, a box or a sheet's field never starts the show.
        const inField = !!(event.target as Element).closest?.(IN_FIELD);
        const ask = canPresent(view) && !inField ? presentKey(event) : null;
        if (ask) {
          event.preventDefault();
          presentFrom(ask);
          return;
        }
        if (!view.hand || inField) return;
        // His own edits to the file: the platform's undo and redo keys.
        const z = event.key.toLowerCase() === "z";
        if (modKey(event) && !event.altKey && (z || (!IS_MAC && event.key.toLowerCase() === "y" && !event.shiftKey))) {
          event.preventDefault();
          const dir = z && !event.shiftKey ? "undo" : "redo";
          // With the box open (the keyboard on the row) they are the box's own.
          if (hand.box) session[dir]();
          else if (view.hand[dir]) void session.step(dir);
          return;
        }
        // PowerPoint's New Slide: after the slide on the stage, in its layout (Insert → New slide's own rule).
        if (modKey(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "m") {
          event.preventDefault();
          if (!sayWaits(view)) newSlideAfter(view, shown, session, store);
          return;
        }
        // PowerPoint's Duplicate on the picked shape (Split Right gives ⌘D up here: lib/appCommands.ts `editorHeld`).
        if (modKey(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "d") {
          event.preventDefault();
          const on = hand.picked && look === "slide" ? view.slides.find((s) => s.key === hand.picked!.slideKey) : undefined;
          const why = on ? session.slideRefusal(on) : null;
          if (why) sayError(new Error(why), why);
          else if (picked && !hand.box) void duplicateShape(session, store, picked.slide, picked.shape);
          return;
        }
        // The row's keys, on the picked shape.
        const key = formatKeyOf(event.nativeEvent, "slides", { mac: IS_MAC, editorKeys: true });
        if (key && keyAct(key, target, session)) event.preventDefault();
      }}
    >
      {file.dialog}
      {view.hand ? (
        <DeckRow
          view={view}
          target={target}
          slide={shown}
          picked={picked}
          hand={hand}
          session={session}
          host={host}
          store={store}
          engine={engine}
          size={slideSize}
          look={look}
          sheet={sheet}
          narrow={size.width > 0 && size.width < 420}
          tone={tone}
          boundary={root}
          onPresent={canPresent(view) ? presentFrom : undefined}
          measure={rowMeasure}
          mediaSize={mediaSize}
        />
      ) : null}
      {file.notice && !renderError ? (
        <NoticeLine
          notice={file.notice}
          // A read-only deck's one press beside its words: Present ends this line, and the bar holds no row of its own for it.
          // The stage's zoom before it where the line has room for both whole.
          end={
            view.readOnly ? (
              <span className="flex items-center gap-1">
                {look === "slide" && size.width >= BAR_NARROW ? <ZoomMenu zoom={zoom} onZoom={(next) => store.set({ zoom: next })} /> : null}
                {canPresent(view) ? (
                  <PreviewOpener.Provider value={() => askPreview(item.id)}>
                    <PresentButton onPresent={presentFrom} />
                  </PreviewOpener.Provider>
                ) : null}
              </span>
            ) : null
          }
        />
      ) : null}
      {look === "sorter" ? (
        <div ref={box} className="relative flex min-h-0 min-w-0 flex-1">
          {findBar}
          <Sorter view={view} current={shown?.key ?? null} width={size.width} pictureOf={pictureOf} pictures={!view.renderError} hand={slideHand} onOpen={(key) => store.set({ current: key, look: "slide" })} />
        </div>
      ) : (
        <div ref={box} className={`relative flex min-h-0 min-w-0 flex-1 ${narrow ? "flex-col-reverse" : ""}`}>
          {findBar}
          <Strip view={view} current={shown?.key ?? null} narrow={narrow} pictureOf={pictureOf} pictures={!view.renderError} hand={slideHand} onPick={select} />
          {shown ? (
            <Main
              key={shown.key}
              view={view}
              slide={shown}
              doc={view.renderError ? null : pictureOf(shown).doc}
              page={pictureOf(shown).page}
              onMount={stageCame}
              onUnmount={stageWent}
              onPainted={(doc, stage) => {
                if (live.current.has(stage)) setPainted({ key: shown.key, doc, stage });
                session.painted(shown.key, revOf(doc));
              }}
              onPaintFailed={(stage) => {
                setPainted((p) => (p?.stage === stage ? null : p));
                session.paintFailed(shown.key);
              }}
              onTone={setTone}
              width={narrow ? size.width : size.width - STRIP - (beside ? SHEET_WIDTH : 0)}
              height={narrow ? size.height - 96 : size.height}
              itemTitle={item.title}
              source={source}
              shell={shell}
              picked={firstPicked}
              typing={firstTyping}
              dragging={firstDrag}
              session={session}
              hand={hand}
              target={target}
              tone={tone}
              zoom={zoom}
              found={found?.slideKey === shown.key ? found : null}
              // A picture or a video dropped on the slide goes on it, where he let it go.
              onMedia={
                view.hand && session.slideRefusal(shown) === null
                  ? (file, what, at) => void bringMedia({ file, what, slide: shown, size: slideSize, host, store, session, measure: mediaSize, at })
                  : undefined
              }
              under={beside ? null : formatSheet}
            />
          ) : null}
          {beside ? formatSheet : null}
        </div>
      )}
      {naming ? <SectionName ask={naming} session={session} onClose={() => setNaming(null)} /> : null}
    </div>
  );
}

/** What the body tells the pane: the mode, the stepper by slide, the line after a direct write, a deck it cannot draw. */
function useFeeds(
  shell: CanvasShell,
  view: DeckView | null,
  error: string | null,
  renderError: string | undefined,
  current: string | null,
  side: "tempcode" | "powerpoint",
  select: (key: string) => void,
  host: DeckHost,
  run: (work: Promise<DeckView>, fallback: string) => Promise<void>,
  retryRender: (() => void) | undefined,
  reviewRev: string | undefined,
  held: boolean,
  store: DeckStore,
  hand: HandState,
  session: HandSession,
  reload: () => void,
  copyDraft: () => void,
): void {
  const inPowerPoint = side === "powerpoint";
  // A read-only deck carries no mode: there is nothing an agent may do to it.
  const mode = view?.mode;
  useEffect(() => {
    if (!mode || inPowerPoint) return shell.mode(null);
    shell.mode({ value: mode, set: (next) => void run(host.mode(next), "Couldn't change what the agent does") });
    return () => shell.mode(null);
  }, [shell, host, mode, inPowerPoint, run]);

  // His own edit that did not go in comes before a picture that could not be drawn: his words wait in the box.
  const failure = hand.failure;
  useEffect(() => {
    shell.statusLine(
      // A deck that did not open says so in the body (`OpenFailed`), not on the line.
      error
        ? null
        : failure?.conflict
          ? failure.message === SHAPE_GONE
            ? { tone: "failed", word: failure.message, detail: "Copy your words before you go on", action: { label: "Copy words", run: copyDraft }, saving: true }
            : { tone: "failed", word: failure.message, detail: "Your words are still in the box", action: failure.message === CONFLICT_WORD ? { label: "Reload", run: reload } : undefined, saving: true }
          : failure
            ? { tone: "failed", word: "Couldn't save your words", detail: failure.message, action: { label: "Retry", run: () => session.commit() }, saving: true }
            : renderError
              ? { tone: "failed", word: "Can't draw the slides", detail: renderDetail(renderError), wrap: true, action: retryRender ? { label: "Retry", run: retryRender } : undefined }
              : null,
    );
    return () => shell.statusLine(null);
  }, [shell, error, renderError, retryRender, failure, reload, copyDraft, session]);

  // What saved means for the file, where he can edit it by hand (FILES-SEAM.md "Save state").
  const editable = !!view?.hand && !inPowerPoint;
  // Saving… only once an edit has been out a while, or the box's words waited past its pause (canvas/calm.ts).
  const saving = useSaving(unsavedOf(hand));
  const saved = editable ? session.saved(reload, copyDraft, saving) : null;
  // The offered draft's own key too: two offers in turn may read alike, and the line's presses must be the new one's.
  const savedKey = saved ? `${saved.state}:${saved.at ?? ""}:${saved.detail ?? ""}:${saved.actions?.map((a) => a.id).join() ?? ""}:${hand.offer?.key ?? ""}` : "";
  useEffect(() => {
    shell.saved?.(saved);
    return () => shell.saved?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell, savedKey]);

  const written = view?.written;
  const pending = view?.changes.length ?? 0;
  useEffect(() => {
    if (!written || pending > 0 || inPowerPoint) return shell.written(null);
    shell.written({ text: `${written.text}, ${dayTime(written.at)}`, undo: () => run(host.undo(written.id), "Couldn't undo") });
    return () => shell.written(null);
  }, [shell, host, written, pending, inPowerPoint, run]);

  const index = view ? changeIndex(view, current) : -1;
  const changes = view?.changes;
  useEffect(() => {
    if (!view || !changes || changes.length === 0 || inPowerPoint) return shell.review(null);
    const which = (w: number | { group: string } | "all"): string[] | "all" => (w === "all" || typeof w !== "number" ? "all" : [changes[w]?.id].filter(Boolean));
    const review: ReviewAdapter = {
      groups: [{ id: "deck", label: "Slides", by: changes[0].by, count: changes.length }],
      index,
      count: changes.length,
      step: (to) => {
        const change = changes[to];
        const slide = change && slideOfChange(view, change);
        if (slide) select(slide.key);
      },
      // Only the verdicts wait on the paint: Previous and Next stay live, so a keyboard review keeps its place in the bar
      // and a slide whose picture failed never stops him reaching the next change.
      verdictsHeld: held,
      accept: (w) => decide(which(w), "accept"),
      reject: (w) => decide(which(w), "reject"),
    };
    // A press goes with the revision of the changes he saw, never without one; one the host refuses (the changes moved
    // on since) says so, and the deck is read again, so he decides only on what is drawn.
    function decide(changes: string[] | "all", verdict: "accept" | "reject"): Promise<void> {
      if (held || !reviewRev) return Promise.reject(new Error("The slides are still being drawn"));
      return host.review(changes, verdict, reviewRev).then(
        (next) => store.view(next),
        (e: unknown) => {
          sayError(e, verdict === "accept" ? "Couldn't accept the change" : "Couldn't reject the change");
          return openDeck(host, store);
        },
      );
    }
    shell.review(review);
    return () => shell.review(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell, host, changes, index, inPowerPoint, run, select, reviewRev, held, store]);
}

// ── the stage ────────────────────────────────────────────────────────

const NO_EDITS: SlideChange["edits"] = [];

/** A drawn box's four corners, as a quad lists them. */
const quadOf = ([x0, y0, x1, y1]: Bbox): Quad => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** The tints a slide takes: the dark theme's on a dark picture, paper's on a light one. */
const TINTS = {
  dark: { add: "bg-(--add-bg-dark-pic)", del: "bg-(--del-bg-dark-pic)" },
  light: { add: "bg-(--add-bg-paper)", del: "bg-(--del-bg-paper)" },
} as const;

/** Whether a drawn picture is dark: its mean light over a coarse grid. */
export function toneOf(host: HTMLElement): "dark" | "light" {
  const canvas = host.querySelector("canvas");
  const ctx = canvas?.getContext("2d", { willReadFrequently: true });
  if (!canvas || !ctx || canvas.width === 0 || canvas.height === 0) return "light";
  let sum = 0;
  let n = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const [r, g, b] = ctx.getImageData(Math.floor(((x + 0.5) * canvas.width) / 8), Math.floor(((y + 0.5) * canvas.height) / 8), 1, 1).data;
      sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      n++;
    }
  }
  return sum / n < 128 ? "dark" : "light";
}

/**
 * The colour of the slide just inside a shape's edges, read from the stage's drawn picture (`groundOf`): seven
 * samples along each edge, 3px in (`inset`; below 0, that far outside it: the slide round a shape). Null where
 * nothing is drawn yet (no canvas, or a picture with no pixels to read).
 */
function groundAt(stage: Element | null, quad: Quad, width: number, height: number, inset = 3): string | null {
  const canvas = stage?.querySelector("canvas");
  const ctx = canvas?.getContext("2d", { willReadFrequently: true });
  if (!canvas || !ctx || canvas.width === 0 || width <= 0) return null;
  const k = canvas.width / width;
  const pts = quad.map(([x, y]) => ({ x: x * width, y: y * height }));
  const mid = { x: pts.reduce((n, p) => n + p.x, 0) / 4, y: pts.reduce((n, p) => n + p.y, 0) / 4 };
  const samples: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [pts[i], pts[(i + 1) % 4]];
    for (let j = 1; j <= 7; j++) {
      const t = j / 8;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const toward = Math.hypot(mid.x - p.x, mid.y - p.y) || 1;
      const x = Math.round((p.x + ((mid.x - p.x) / toward) * inset) * k);
      const y = Math.round((p.y + ((mid.y - p.y) / toward) * inset) * k);
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue;
      const [r, g, bl, al] = ctx.getImageData(x, y, 1, 1).data;
      samples.push([r, g, bl, al]);
    }
  }
  return groundOf(samples);
}

/** Every stage mount ever made in this window, counted: each takes the next as its token. */
let stageMounts = 0;

function Main({
  view,
  slide,
  doc,
  page,
  width,
  height,
  itemTitle,
  source,
  shell,
  onPainted,
  onPaintFailed,
  onMount,
  onUnmount,
  onTone,
  picked: firstPicked,
  typing: firstTyping,
  dragging: firstDrag,
  session,
  hand,
  target,
  tone,
  zoom,
  found,
  onMedia,
  under,
}: {
  /** a picture or a video dropped on the slide, where he let it go (shares of the slide); absent where his hand cannot add to it */
  onMedia?: (file: File, what: "picture" | "video", at: { x: number; y: number }) => void;
  /** Fit, or the slide at a share of its own size */
  zoom: StageZoom;
  /** the match find holds on this slide: its shape outlined, its notes brought into view */
  found: DeckMatch | null;
  /** the shape picked when the stage mounts (a preview) */
  picked?: number;
  /** the box open when the stage mounts (a preview) */
  typing?: SlidesDeps["typing"];
  /** a shape being dragged when the stage mounts (a preview) */
  dragging?: SlidesDeps["dragging"];
  session: HandSession;
  hand: HandState;
  target: Target;
  /** the picture's tone, read from its pixels when it paints */
  tone: "dark" | "light";
  onTone(tone: "dark" | "light"): void;
  /** the Format sheet, laid under the slide in the notes' place (a narrow canvas); the slide takes 42% of the height then */
  under?: ReactNode;
  view: DeckView;
  slide: DeckSlide;
  doc: PdfDoc | null;
  /** the slide's page in `doc` */
  page: number;
  width: number;
  height: number;
  itemTitle: string;
  source: CanvasBodyProps["source"];
  shell: CanvasShell;
  /** this stage (its mount's token) painted this slide from `doc`: the review it shows may open */
  onPainted(doc: PdfDoc, stage: number): void;
  onPaintFailed(stage: number): void;
  /** this mount of the stage came, or went: an approval lives no longer than the stage that earned it */
  onMount(stage: number): void;
  onUnmount(stage: number): void;
}) {
  // A token for this mount alone, taken when it mounts: a remount of the same slide is another stage.
  const [stage] = useState(() => ++stageMounts);
  useLayoutEffect(() => {
    onMount(stage);
    return () => onUnmount(stage);
  }, [stage, onMount, onUnmount]);
  const size = doc?.size(page);
  const aspect = size ? size.width / size.height : 16 / 9;
  // The slide in EMU, as the outline's boxes and his edits have it.
  const emuWidth = view.size?.width ?? (aspect < 1.5 ? 9_144_000 : 12_192_000);
  const w = zoom !== "fit" || width > 0 ? stageWidth(width, under ? Math.round(height * 0.42) + 150 : height, aspect, zoom, emuWidth) : STAGE_FIRST;
  // The shape picked is the session's, so the row acts on it; it is let go when the stage leaves the slide.
  const picked = hand.picked?.slideKey === slide.key ? hand.picked.shapeId : null;
  useLayoutEffect(() => {
    if (firstPicked !== undefined) session.pick(slide.key, firstPicked);
    return () => {
      if (session.get().picked?.slideKey === slide.key) session.pick(slide.key, null);
    };
  }, [session, slide.key, firstPicked]);
  const change = slide.change ? view.changes.find((c) => c.id === slide.change) : undefined;
  const tints = TINTS[tone];
  // A press takes the keyboard to the shape it picked, so Escape and the arrows answer after a pick by pointer.
  const byPointer = useRef(false);
  /** The shape Ask was last told of: a pick made elsewhere (a shape he just added) is told once it is on the stage. */
  const told = useRef<number | null>(null);
  const pick = (shape: DeckShape, el: HTMLElement): void => {
    told.current = shape.id;
    session.pick(slide.key, shape.id);
    tell(shape, el);
  };
  /** Ask's chip for the picked shape, anchored under the slide's lower right as the stage stands now. */
  const tell = (shape: DeckShape, el: HTMLElement): void => {
    const words = shape.text.replace(/\s+/g, " ").trim();
    const short = words.length > 40 ? `${words.slice(0, 40).trimEnd()}…` : words;
    // A shape with no words is named by what it is.
    const what = words ? `“${short}”` : KIND_WORDS[shape.kind ?? "other"];
    // The bar floats under the slide, not beside the shape: over the picture it would take the press meant for the next shape.
    const at = askAnchor((layer.current?.parentElement ?? el).getBoundingClientRect());
    shell.selection({
      align: at.align,
      chip: { kind: "selection", label: `${what}, slide ${slide.number ?? slide.id}`, ref: source, quote: `${words ? `${words}\n` : ""}(${itemTitle}, slide id ${slide.id}, shape ${shape.id} "${shape.name}")` },
      rect: new DOMRect(at.left, at.top, 0, 0),
    });
  };
  const unpick = (): void => {
    told.current = null;
    session.pick(slide.key, null);
    shell.selection(null);
  };
  useEffect(() => () => shell.selection(null), [shell]);
  // What a press can pick: every shape of a kind whose box was held to the drawn pixels (geometry.ts), by its own
  // corners. A host a release behind sends no corners: its shapes with words are picked by their box, as before.
  const shapes = useMemo(
    () =>
      slide.tint === "del"
        ? []
        : slide.shapes.flatMap((s): Array<DeckShape & { quad: Quad }> => {
            if (pickable(s)) return [s];
            if (s.quad || !s.bbox || !s.text.trim()) return [];
            const [x0, y0, x1, y1] = s.bbox;
            return [{ ...s, quad: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }];
          }),
    [slide],
  );
  const layer = useRef<HTMLDivElement>(null);
  const buttonOf = (id: number): HTMLElement | null => layer.current?.querySelector<HTMLElement>(`[data-shape="${id}"]`) ?? null;
  const h = Math.round(w / aspect);
  const selected = shapes.find((s) => s.id === picked);
  const emu = { width: emuWidth, height: view.size?.height ?? Math.round(emuWidth / aspect) };
  // His hand moves a shape with its own box on the slide, on a slide no suggestion changes, while no box is open.
  const canMove = (shape: DeckShape | undefined): shape is Movable => movable(shape) && session.slideRefusal(slide) === null && !hand.box;
  const manip = useRef<ManipulateHandle>(null);
  const [dragging, setDragging] = useState(false);
  // After a move the outline stands where he put it while the edit is on its way; the deck's own corners after.
  const land = hand.land?.slideKey === slide.key ? hand.land : null;
  const selectedQuad = selected && land?.shapeId === selected.id && !land.ground && land.phase === "saving" ? land.quad : selected?.quad;
  const selection = selected && selectedQuad && !dragging ? selectionOf(selectedQuad, w, h) : null;
  // The typing box, while it is on this slide: on the shape's corners as the deck has them now.
  const boxHere = hand.box?.slideKey === slide.key ? hand.box : null;
  const boxOn = boxHere ? shapes.find((s) => s.id === boxHere.shape.id) : undefined;
  const boxShape = boxOn && boxHere?.cell ? cellShape(boxOn, boxHere.cell) : (boxOn ?? null);
  const [ground, setGround] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (boxShape) setGround(groundAt(layer.current?.parentElement ?? null, boxShape.quad, w, h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxShape?.id, boxHere?.cell?.row, boxHere?.cell?.col, w, h]);
  // While he types the floating bar steps aside; once the box goes, the shape is Ask's again, in its new words.
  const typingHere = !!boxHere;
  const wasTyping = useRef(typingHere);
  useEffect(() => {
    if (typingHere) shell.selection(null);
    else if (wasTyping.current && selected) {
      const el = buttonOf(selected.id);
      if (el) pick(selected, el);
    }
    wasTyping.current = typingHere;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typingHere]);
  // The bar's anchor is a point on the screen: when the stage grows, shrinks or moves (the window, a sash, the dock), it is
  // told again, so the bar stays under the slide's lower right and never over a shape (docs/DESIGN.md "The floating bar").
  useTellAgain(selected && !typingHere ? `${selected.id}:${w}:${h}` : null, () => {
    const el = selected && buttonOf(selected.id);
    if (el && told.current === selected.id) tell(selected, el);
  });
  /** A second press on a picked text shape, Return or F2 on it: his words go in a box over it (a table's: the cell pressed, else its first). */
  const openBox = (shape: DeckShape, start: Start): boolean => {
    const stage = layer.current?.getBoundingClientRect();
    const cell = shape.kind === "table" && typeof start === "object" && stage && stage.width > 0 ? cellAt(shape, (start.x - stage.left) / stage.width, (start.y - stage.top) / stage.height) : undefined;
    return session.open(slide, shape, start, cell);
  };
  /** The shape off the slide; the slide's own colour round it lies over its place until the new picture lands. */
  const remove = (shape: DeckShape & { quad: Quad }): void => {
    unpick();
    const ground = groundAt(layer.current?.parentElement ?? null, shape.quad, w, h, -3);
    void session.edit([{ op: "delete", slide: slide.id, shape: shape.id }], "Couldn't delete the shape", ground ? { slideKey: slide.key, shapeId: shape.id, quad: shape.quad, ground } : undefined);
    layer.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const shape = firstTyping && shapes.find((s) => s.id === firstTyping.shape);
    if (!shape || !openBox(shape, "end")) return;
    if (firstTyping.sel) session.select(firstTyping.sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A shape picked from the row (one he just added) takes the keyboard and feeds Ask, as a press on it would; a box
  // opened on it keeps the keyboard.
  useEffect(() => {
    if (picked === null || picked === told.current) return;
    const shape = shapes.find((s) => s.id === picked);
    const el = shape ? buttonOf(shape.id) : null;
    if (!shape || !el) return;
    if (hand.box) {
      told.current = picked;
      return;
    }
    byPointer.current = true;
    el.focus({ preventScroll: true });
    byPointer.current = false;
    pick(shape, el);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, shapes]);
  const adding = hand.adding?.slideKey === slide.key ? hand.adding : null;
  // Find's shape: outlined on its own corners, else its drawn box; a match in the notes brings them into view.
  const foundShape = found?.shape != null ? slide.shapes.find((s) => s.id === found.shape) : undefined;
  const foundQuad: Quad | null = foundShape?.quad ?? (foundShape?.bbox ? quadOf(foundShape.bbox) : null);
  const notesFound = found !== null && found.shape === null;
  useEffect(() => {
    if (notesFound) layer.current?.closest("[data-slides-main]")?.querySelector("[data-slide-notes]")?.scrollIntoView?.({ block: "nearest" });
  }, [notesFound, found?.at]);
  // A change to the notes is drawn once, in the Notes section; the list above it is the slide's shapes.
  const notesEdit = change?.edits.find((e) => e.where === NOTES_WHERE);
  const edits = change?.edits.filter((e) => e !== notesEdit) ?? [];
  return (
    <div
      data-slides-main
      className={zoom === "fit" ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain" : "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-auto overflow-y-auto overscroll-contain"}
    >
      {/* Centred while it fits; a zoomed slide wider than the pane starts at its left edge, so all of it can be scrolled to. */}
      <div className="flex min-w-fit shrink-0 justify-center-safe bg-(--slide-stage) px-4 pt-4 pb-(--slide-stage-inset)">
        <div
          data-slides-stage
          className="relative shrink-0"
          style={{ width: w }}
          // A picture or a video from the desktop dropped on the slide is the slide's: taken here, so the pane does not open
          // it as a file of its own (canvas/fileDrop.tsx keeps a drop a surface took). Anything else keeps its meaning.
          onDragOver={(event) => {
            if (!onMedia || !Array.from(event.dataTransfer.items ?? []).some((i) => i.kind === "file" && mediaOf(i) !== null)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(event) => {
            const file = onMedia ? Array.from(event.dataTransfer.files).find((f) => mediaOf(f) !== null) : undefined;
            if (!file || !onMedia) return;
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect();
            const point = box.width > 0 && box.height > 0 ? { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height } : null;
            const at = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : { x: 0.5, y: 0.5 };
            onMedia(file, mediaOf(file)!, at);
          }}
        >
          <Picture
            doc={doc}
            page={page}
            width={w}
            ghost={slide.tint === "del"}
            title={slide.title}
            onPainted={(el) => {
              onTone(toneOf(el));
              if (doc) onPainted(doc, stage);
            }}
            onFailed={() => onPaintFailed(stage)}
          />
          <div
            ref={layer}
            data-slides-shapes
            role="group"
            aria-label="Shapes on this slide"
            // It holds the keyboard when a shape it held goes (a delete), so the keys stay the deck's.
            tabIndex={-1}
            className="absolute inset-0 outline-none"
            // A press on a shape he can move may become a drag (edit/Manipulate.tsx); until it moves it is a press.
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) manip.current?.down(event);
            }}
            // The pointer says what a press would do: move over a shape he can move, the way of a handle, grab on the
            // turn handle (grabbing while it turns). Set on the element itself: it changes many times a second.
            onPointerMove={(event) => {
              const el = event.currentTarget;
              const cursor = event.target === el ? (manip.current?.cursor(event) ?? "") : "";
              if (el.style.cursor !== cursor) el.style.cursor = cursor;
            }}
            // A press picks the topmost shape under it, by its own corners (a turned shape's box is wider than it
            // is); a press on the bare slide lets the selection go. The press that ends a drag, or lands on a handle, does neither.
            onClick={(event) => {
              if (event.target !== event.currentTarget || manip.current?.dragged()) return;
              const box = event.currentTarget.getBoundingClientRect();
              const under = box.width > 0 && box.height > 0 ? hit(shapes, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height) : null;
              const el = under ? buttonOf(under.id) : null;
              if (under && el) {
                // A second press on a picked text shape types in it; so does the first on an empty placeholder's prompt, as in PowerPoint.
                const types = under.id === picked || (!!under.prompt && session.refusal(slide, under) === null);
                if (types && typesIn(under) && openBox(under, { x: event.clientX, y: event.clientY })) return;
                byPointer.current = true;
                el.focus({ preventScroll: true });
                byPointer.current = false;
                pick(under, el);
              } else unpick();
            }}
            // A double-click types in the text shape under it, with the caret where he pressed, whether or not it was picked.
            onDoubleClick={(event) => {
              if (event.target !== event.currentTarget || manip.current?.dragged() || hand.box) return;
              const box = event.currentTarget.getBoundingClientRect();
              const under = box.width > 0 && box.height > 0 ? hit(shapes, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height) : null;
              if (under && typesIn(under)) openBox(under, { x: event.clientX, y: event.clientY });
            }}
            // Tab walks the shapes from the back of the slide to the front; the arrows nudge the picked one (Shift: ten
            // pixels), Delete and Backspace take it off the slide; Escape lets it go.
            onKeyDown={(event) => {
              // A press on a handle, or on the shape already picked, leaves the keyboard on the layer itself: its keys are the picked shape's.
              const at = Number((event.target as HTMLElement).dataset.shape) || (event.target === event.currentTarget ? (picked ?? 0) : 0);
              if (!at) return;
              if (event.key === "Escape") {
                if (!manip.current?.live()) unpick();
                return;
              }
              // Return opens the box with the words selected, F2 with the caret at their end, as in PowerPoint.
              if ((event.key === "Enter" && bareKey(event)) || (event.key === "F2" && !chordKey(event))) {
                const shape = shapes.find((s) => s.id === at);
                if (shape && typesIn(shape) && openBox(shape, event.key === "Enter" ? "all" : "end")) event.preventDefault();
                return;
              }
              const shape = shapes.find((s) => s.id === at);
              if ((event.key === "Delete" || event.key === "Backspace") && bareKey(event)) {
                if (shape && session.slideRefusal(slide) === null && !hand.box) {
                  event.preventDefault();
                  remove(shape);
                }
                return;
              }
              // The arrows alone or with Shift: with ⌘, Ctrl or Alt they are someone else's (a word, a line, the window).
              const step = event.shiftKey ? 10 : 1;
              const [dx, dy] = chordKey(event) ? [0, 0] : event.key === "ArrowRight" ? [step, 0] : event.key === "ArrowLeft" ? [-step, 0] : event.key === "ArrowDown" ? [0, step] : event.key === "ArrowUp" ? [0, -step] : [0, 0];
              if (!dx && !dy) return;
              event.preventDefault();
              event.stopPropagation();
              if (shape && canMove(shape)) manip.current?.nudge(shape, dx, dy);
            }}
          >
            {slide.changed.map((b: Bbox, i) => (
              <span key={`c${i}`} data-slide-changed style={boxStyle(b)} className={`pointer-events-none absolute rounded-[3px] ${tints.add}`} />
            ))}
            {/* Where a shape the change takes off the slide lay: the picture no longer shows it, the tint says where it was. */}
            {(slide.removed ?? []).map((b: Bbox, i) => (
              <span key={`r${i}`} data-slide-removed style={boxStyle(b)} className={`pointer-events-none absolute rounded-[3px] ${tints.del}`} />
            ))}
            {shapes.map((shape) => {
              const xs = shape.quad.map((p) => p[0]);
              const ys = shape.quad.map((p) => p[1]);
              return (
                <button
                  key={shape.id}
                  type="button"
                  data-shape={shape.id}
                  aria-label={shapeLabel(shape)}
                  aria-pressed={picked === shape.id}
                  style={boxStyle([Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)), Math.min(1, Math.max(...xs)), Math.min(1, Math.max(...ys))])}
                  // The layer takes the press and finds the shape by its corners; the button is the shape for the keyboard and a screen reader.
                  // Picked, the selection's own outline says where the keyboard is; let go, the focus ring does.
                  className="pointer-events-none absolute rounded-[4px] aria-pressed:outline-none"
                  onClick={(event) => pick(shape, event.currentTarget)}
                  onFocus={(event) => {
                    if (picked !== shape.id && !byPointer.current) pick(shape, event.currentTarget);
                  }}
                />
              );
            })}
            {/* An empty placeholder he can type in says where its words go, until a box opens on it. */}
            {shapes.map((shape) =>
              shape.prompt && shape.id !== boxHere?.shape.id && session.refusal(slide, shape) === null ? (
                <Prompt key={`p${shape.id}`} words={shape.prompt} place={textFrameOf(shape.quad, !!shape.flip, w, h)} emu={w / emuWidth} frame={shape.frame} para={modelOf(shape, session.fallback(view))[0]} />
              ) : null,
            )}
            {boxHere && boxShape ? (
              <TypingBox
                key={boxHere.id}
                session={session}
                box={boxHere}
                target={target}
                place={textFrameOf(boxShape.quad, !!boxShape.flip, w, h)}
                emu={w / emuWidth}
                frame={boxShape.frame}
                // With no picture the slide is the blank's own fill, and so is the box.
                ground={firstTyping?.ground ?? ground ?? (doc ? null : "var(--muted)")}
                tone={tone}
                label={boxShape.label ?? KIND_WORDS[boxShape.kind ?? "other"]}
                ink={boxHere.cell ? inkOn(ground, view.theme?.colors) : undefined}
                onLeave={() => buttonOf(boxShape.id)?.focus({ preventScroll: true })}
              />
            ) : null}
            {adding ? <Adding quad={adding.quad} width={w} height={h} sent={adding.total ? [adding.sent ?? 0, adding.total] : null} /> : null}
            {selection && selected ? <Selection selection={selection} width={w} height={h} handles={canMove(selected)} turn={canMove(selected) && turnable(selected)} /> : null}
            {hand.mark?.slideKey === slide.key ? <MarkOn mark={hand.mark} width={w} height={h} tone={tone} /> : null}
            {foundQuad && !selection ? <MarkOn mark={{ slideKey: slide.key, quad: foundQuad, fill: false }} width={w} height={h} tone={tone} found /> : null}
            <Manipulate
              ref={manip}
              slide={slide}
              shapes={shapes}
              picked={selected}
              size={emu}
              width={w}
              height={h}
              stage={() => layer.current?.parentElement ?? null}
              session={session}
              land={land}
              unit={UNIT}
              canMove={canMove}
              onPick={(shape) => {
                const el = buttonOf(shape.id);
                if (!el) return;
                byPointer.current = true;
                el.focus({ preventScroll: true });
                byPointer.current = false;
                pick(shape, el);
              }}
              onLive={setDragging}
              seed={firstDrag}
            />
          </div>
        </div>
      </div>
      {under ?? (
        <>
          {edits.length > 0 ? <Edits edits={edits} /> : null}
          {/* Where his hand may change the slide its notes are a field he types in, empty or not. Elsewhere a slide with no
              notes draws no Notes block: an empty heading over "None yet" said nothing he can act on there. */}
          {!notesEdit && session.slideRefusal(slide) === null && !notesCut(slide) ? (
            <NotesField slide={slide} session={session} />
          ) : notesEdit || slide.notes.trim() ? (
            <div data-slide-notes className="shrink-0 px-5 pt-4 pb-5">
              <div className="text-xs font-medium text-muted-foreground">Notes</div>
              {notesEdit ? (
                <p data-slide-notes-edit tabIndex={0} className="focus-ring mt-1 max-w-[70ch] text-sm leading-[22px] text-pretty whitespace-pre-wrap">
                  <Diff before={notesShown(notesEdit.before)} after={notesShown(notesEdit.after)} />
                </p>
              ) : (
                <p tabIndex={0} className="focus-ring mt-1 max-w-[70ch] text-sm leading-[22px] text-pretty whitespace-pre-wrap">
                  {notesShown(slide.notes)}
                </p>
              )}
              {!notesEdit && notesCut(slide) ? <div className="mt-1 text-xs text-muted-foreground">Too long to edit here</div> : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * A picked shape's selection (docs/DESIGN.md "The slide editor"): a 1px outline on its corners, eight 8px handles
 * and a rotate handle over its top edge, drawn at screen size whatever the slide's zoom and turned with the shape.
 * One look in both themes (`sel-line-dark-pic` on `paper`): it sits on the deck, not on the app.
 */
/** What a row of the Format sheet names, marked on the stage while it is under his pointer or focus: a shape outlined, a table's row or column filled. */
function MarkOn({ mark, width, height, tone, found }: { mark: Mark; width: number; height: number; tone: "dark" | "light"; /** find's match, not a row's */ found?: boolean }) {
  return (
    <svg data-slide-mark={found ? "found" : mark.fill ? "band" : "shape"} aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 overflow-visible">
      <polygon
        points={mark.quad.map(([x, y]) => `${x * width},${y * height}`).join(" ")}
        fill={mark.fill ? (tone === "dark" ? "var(--sel-bg-dark-pic)" : "var(--sel-bg-paper)") : "none"}
        stroke="var(--sel-line-dark-pic)"
        strokeWidth={1}
      />
    </svg>
  );
}

function Selection({ selection, width, height, handles: withHandles, turn: withTurn }: { selection: ReturnType<typeof selectionOf>; width: number; height: number; handles: boolean; turn: boolean }) {
  const { corners, rotate, stem } = selection;
  // Handles only where they do something: a shape he cannot move by hand is outlined alone.
  const handles = withHandles ? selection.handles : [];
  const [tl, tr] = corners;
  const turn = (Math.atan2(tr.y - tl.y, tr.x - tl.x) * 180) / Math.PI;
  return (
    <svg data-slide-selection aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 overflow-visible">
      <polygon points={corners.map((c) => `${c.x},${c.y}`).join(" ")} fill="none" stroke="var(--sel-line-dark-pic)" strokeWidth={1} />
      {withTurn ? (
        <>
          <line x1={stem[0].x} y1={stem[0].y} x2={stem[1].x} y2={stem[1].y} stroke="var(--sel-line-dark-pic)" strokeWidth={1} />
          <circle data-handle="rotate" cx={rotate.x} cy={rotate.y} r={ROTATE_HANDLE / 2 - HANDLE_EDGE / 2} fill="var(--paper)" stroke="var(--sel-line-dark-pic)" strokeWidth={HANDLE_EDGE} />
        </>
      ) : null}
      {handles.map((p, i) => (
        <rect
          key={i}
          data-handle={i}
          x={p.x - HANDLE / 2 + HANDLE_EDGE / 2}
          y={p.y - HANDLE / 2 + HANDLE_EDGE / 2}
          width={HANDLE - HANDLE_EDGE}
          height={HANDLE - HANDLE_EDGE}
          rx={2}
          transform={`rotate(${turn} ${p.x} ${p.y})`}
          fill="var(--paper)"
          stroke="var(--sel-line-dark-pic)"
          strokeWidth={HANDLE_EDGE}
        />
      ))}
    </svg>
  );
}

/**
 * Where a picture or a video he is adding will lie, while it is on its way to the host: its box outlined in the
 * selection's line, and the one word with a spinner in its middle.
 */
function Adding({ quad, width, height, sent }: { quad: Quad; width: number; height: number; /** bytes the host holds, of all: a file that goes in pieces */ sent: [number, number] | null }) {
  const xs = quad.map((p) => p[0] * width);
  const ys = quad.map((p) => p[1] * height);
  return (
    <>
      <svg data-slide-adding aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 overflow-visible">
        <polygon points={quad.map(([x, y]) => `${x * width},${y * height}`).join(" ")} fill="none" stroke="var(--sel-line-dark-pic)" strokeWidth={1} />
      </svg>
      <span
        className="pointer-events-none absolute flex h-5 -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-[4px] bg-(--sel-line-dark-pic) px-1.5 text-[11px] leading-4 font-medium text-(--paper-ink)"
        style={{ left: (Math.min(...xs) + Math.max(...xs)) / 2, top: (Math.min(...ys) + Math.max(...ys)) / 2 }}
      >
        <Spinner className="size-3" />
        {sent ? <span className="tabular-nums">{`Adding ${progressWords(sent[0], sent[1])}`}</span> : "Adding"}
      </span>
    </>
  );
}

/**
 * What the change says, under the stage: the words before struck in the
 * removed tint and the words after in the added tint, one paragraph a place.
 * The prototype tints the words in the slide itself; a real slide is a
 * picture, so its changed shapes are tinted there and the words are here.
 */
function Edits({ edits }: { edits: SlideChange["edits"] }) {
  return (
    <div data-slide-edits className="flex shrink-0 flex-col gap-3 px-5 pt-4">
      {edits.map((edit, i) => (
        <div key={i} className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">{edit.where}</div>
          <p className="mt-1 max-w-[70ch] text-sm leading-[22px] text-pretty">
            <Diff before={edit.before} after={edit.after} />
          </p>
        </div>
      ))}
    </div>
  );
}

/** The `where` the host gives an edit of the speaker notes (src/main/server/work/slides/view.ts). */
const NOTES_WHERE = "Notes";

/** The words before, struck in the removed tint, then the words after in the added tint. */
function Diff({ before, after }: { before: string; after: string }) {
  return (
    <>
      {before ? <span className="rounded-sm bg-(--del-bg) text-(--soft-foreground) line-through decoration-destructive/70">{before}</span> : null}
      {before && after ? " " : null}
      {after ? <span className="rounded-sm bg-(--add-bg)">{after}</span> : null}
    </>
  );
}

/** A deck while it opens: the format row's first controls, the slides' numbers, and the first slide's notes. */
const SAMPLE_DECK = {
  row: ["Aptos", "18"],
  slides: ["1", "2", "3", "4", "5", "6", "7"],
  notes: ["Open with the season so far, then the two numbers the board asked about.", "Leave the schedule for questions."],
} as const;

/**
 * Loading, in the body's shape: the strip beside the stage, or under it in a canvas under 400px (`NARROW`), as the
 * body lays it out; for a file, which he can most often edit, the format row's 36px over them, so nothing drops when
 * the deck lands. The frames (the row's hairline, the strip's band, the stage band) are known at once and stand as
 * they are; Skullet draws what is in them from `SAMPLE_DECK`, the stage's slide on the stage's own ground.
 */
function DeckSkeleton({ row }: { row: boolean }) {
  return (
    <div data-slides-skeleton role="status" aria-busy="true" aria-label="Loading" className="@container flex min-h-0 flex-1 flex-col">
      {row ? (
        <div data-slides-skeleton-row className="flex h-9 shrink-0 items-center border-b border-border px-3">
          <Bones label="">
            <div className="flex items-center gap-2 text-xs">
              {SAMPLE_DECK.row.map((control) => (
                <span key={control} className="px-1.5">
                  {control}
                </span>
              ))}
              <Bone className="size-4 rounded-sm" />
              <Bone className="size-4 rounded-sm" />
            </div>
          </Bones>
        </div>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 @max-[400px]:flex-col-reverse">
        <div className="flex w-[140px] shrink-0 flex-col overflow-hidden border-e border-border bg-sidebar pt-2 pr-2 pl-1 @max-[400px]:w-auto @max-[400px]:border-e-0 @max-[400px]:border-t @max-[400px]:p-2">
          <Bones label="">
            <div className="flex flex-col @max-[400px]:flex-row @max-[400px]:gap-1">
              {SAMPLE_DECK.slides.map((number) => (
                <div key={number} className="flex shrink-0 items-start gap-1 py-[3px] @max-[400px]:py-0">
                  <span className="w-5 shrink-0 pt-1 text-end text-xs leading-4 tabular-nums @max-[400px]:hidden">{number}</span>
                  <Bone className="m-[3px] aspect-video w-24 rounded-md" />
                </div>
              ))}
            </div>
          </Bones>
        </div>
        <div className="flex min-w-0 flex-1 flex-col [container-type:size]">
          {/* On the stage band at the size Fit gives the loaded slide (`stageWidth`: the room, short enough for the notes), so nothing moves when the deck lands. */}
          <div data-slides-skeleton-stage className="flex justify-center bg-(--slide-stage) px-4 pt-4 pb-(--slide-stage-inset)">
            <Bones label="" on="stage">
              <Bone className="aspect-video w-[min(calc(100cqw-32px),max(200px,calc((100cqh-150px)*16/9)))] rounded-md" />
            </Bones>
          </div>
          {/* The notes block as the loaded slide draws it: its heading, known at once, over the sample's lines. */}
          <Bones label="">
            <div className="flex flex-col px-5 pt-4">
              <div skullet-own="" className="text-xs font-medium text-muted-foreground">
                Notes
              </div>
              <div className="mt-1 max-w-[70ch] text-sm leading-[22px]">
                {SAMPLE_DECK.notes.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </div>
          </Bones>
        </div>
      </div>
    </div>
  );
}

// ── the tab row and the bar ──────────────────────────────────────────

/** A deck that lives in PowerPoint: TempCode or the real app, in the tab row as the sheet's Excel switch is. */
export function TabEnd({ item, source, env }: CanvasBodyProps<SlidesState>) {
  const store = deckStoreOf(item.id);
  const { view, side } = useDeck(store);
  // Absent, never greyed, where the deck's computer has no desktop PowerPoint.
  const here = usePowerPointOn(source, env, !!view?.hosted);
  if (!view?.hosted || !here) return null;
  const pick = (next: "tempcode" | "powerpoint"): void => {
    if (next === "powerpoint") void openInPowerPoint(item.id, source, env);
    store.set({ side: next });
  };
  return (
    <Tabs value={side} onValueChange={(next) => pick(next as "tempcode" | "powerpoint")} className="mx-1 shrink-0 gap-0">
      <TabsList aria-label="Open in" className="relative p-0.5 group-data-[orientation=horizontal]/tabs:h-6">
        <TabsIndicator />
        <TabsTrigger value="tempcode" className={`${TABS_PILL_TRIGGER} px-2 text-xs`}>
          Docket
        </TabsTrigger>
        <TabsTrigger value="powerpoint" className={`${TABS_PILL_TRIGGER} px-2 text-xs`}>
          PowerPoint
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

/**
 * While the deck loads the bar holds one bone where the mode will be, so the
 * body does not drop 32px when it lands. In TempCode it holds the stage's Zoom
 * while one slide is on the stage, then ends with History
 * where he can edit the deck by hand, and with Present (Present.tsx) where the
 * format row is not drawn (the row's way out is Present otherwise); in the
 * real PowerPoint the stepper is not there: how many changes wait here, and
 * the way back to them.
 */
/** The bar's end while the deck loads, drawn as the stage's Zoom and Present: 24px controls, so the bar keeps its height. */
function BarBones() {
  return (
    <Bones label="" className="ms-auto shrink-0">
      <span className="flex h-6 items-center gap-1 text-xs">
        <span className="px-2">Fit</span>
        <span className="px-2">Present</span>
      </span>
    </Bones>
  );
}

export function Bar({ item, env, source, host: given, engine }: CanvasBodyProps<SlidesState> & SlidesDeps) {
  const store = deckStoreOf(item.id);
  const { view, error, side, look, zoom, previewing } = useDeck(store);
  const inPowerPoint = useInPowerPoint(view, source, env);
  if (!view) return error ? null : <BarBones />;
  // A deck he can only read has its one row in its line (Present, and the zoom, at its end): the bar draws nothing.
  if (view.readOnly) return null;
  const pending = view.changes.length;
  const host = given ?? hostFor(env, item.id);
  if (side !== "powerpoint") {
    // Present, at the bar's end, wherever the host has a picture of the file to show and the row does not hold it.
    const presentHere = !view.hand && canPresent(view);
    if (look !== "slide" && !view.hand && !presentHere) return null;
    return (
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {/* Over Preview the stage's zoom would act on no picture in view: Preview's own Zoom is the one then. */}
        {look === "slide" && !previewing ? <ZoomMenu zoom={zoom} onZoom={(next) => store.set({ zoom: next })} /> : null}
        {view.hand ? <HistoryButton host={host} session={handOf(item.id, host, store)} engine={engine ?? pdfjsEngine} /> : null}
        {presentHere ? (
          <InPowerPointRow.Provider value={inPowerPoint}>
            <PreviewOpener.Provider value={() => askPreview(item.id)}>
              <PresentButton onPresent={(ask) => startPresenting(host, store, ask, engine)} />
            </PreviewOpener.Provider>
          </InPowerPointRow.Provider>
        ) : null}
      </div>
    );
  }
  if (pending === 0) return null;
  return (
    <>
      {/* Whole or gone: the narrow bar keeps Review alone rather than a cut sentence. */}
      <span data-narrow-hide className="min-w-0 truncate @max-[560px]/bar:hidden">
        {pending === 1 ? "1 suggestion waits in Docket" : `${pending} suggestions wait in Docket`}
      </span>
      <Button variant="ghost" size="xs" className="shrink-0" onClick={() => store.set({ side: "tempcode" })}>
        Review
      </Button>
    </>
  );
}

/** The stage's zoom, in the bar as the PDF's is: Fit fills the pane, the notes still starting on screen. Gone in the narrow bar. */
function ZoomMenu({ zoom, onZoom }: { zoom: StageZoom; onZoom(zoom: StageZoom): void }) {
  const rows: MenuRow[] = (["fit", ...ZOOMS] as const).map((z) => ({ kind: "item", id: String(z), label: zoomWords(z), checked: z === zoom }));
  return (
    <span data-narrow-hide className="@max-[560px]/bar:hidden">
      <RowsMenu
        label="Zoom"
        align="end"
        rows={rows}
        onPick={(id) => onZoom(id === "fit" ? "fit" : Number(id))}
        trigger={
          <Button data-slides-zoom variant="ghost" size="xs" className="shrink-0 font-normal text-muted-foreground tabular-nums">
            {zoomWords(zoom)}
            <ChevronDown />
          </Button>
        }
      />
    </span>
  );
}
