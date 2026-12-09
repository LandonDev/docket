import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { lookSizesOf, lookThemesOf, type DesignSystem, type LookSize, type LookTheme } from "@shared/designSystem";
import type { ScrollAt } from "@shared/lookPage";
import { LOOK_PAGE_MAX_HEIGHT, letterOf, pickOf, roundsOf, type Look, type ThreadLooks } from "@shared/looks";
import { ArrowLeft, RefreshCw } from "../../../chrome/icons";
import { openLightbox } from "../../../chrome/lightboxStore";
import { Bone } from "../../../components/bones";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { Spinner } from "../../../components/ui/spinner";
import { Toggle } from "../../../components/ui/toggle";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { OVERFLOW_FADE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { cn } from "../../../lib/cn";
import { bareKey, keyHint } from "../../../lib/keys";
import { useLookImage, useLookOpenUrl } from "../../../lib/looks";
import { LiveFrame, liveAddress, type LiveApi, type LiveState } from "./LiveFrame";
import { LookNotes, NotePin, NotesPress, type NotesTarget, type Pending } from "./LookNotes";
import { LookCaption, LookFrame, STRIP_TILE, frameClass, type LookActions } from "./LookParts";
import { LookPicture } from "./LookPicture";
import { compareShown, compareToggle } from "./prototypeBoard";
import { chosenOf, earlierPicture, numberedNotes, pinsFor, scaleWords, stepLook, themedAddress, type BoardMode } from "./stageModel";

/**
 * The stage (docs/LAYOUT.md "Prototype", "The stage"): one look at full
 * size, or two to four side by side, each as the page itself where it runs
 * live, at the design system's sizes and in its themes, switched in place.
 * Looks side by side share the size and the theme and scroll together. A
 * look whose server is gone shows its picture and says so. Under the looks,
 * every look of the thread as a small picture: a press shows that one, or
 * in compare adds it to the ones side by side. With one look on the stage
 * his notes on it stand beside it (under it in a narrow board), and a note
 * can name a point on it.
 */

/** The size and theme the stage shows, by name: held by the view, so they outlive a step between looks. */
export type StageView = { size: string | null; theme: string | null };

/** How a look on the stage fares: its page on its way, running, or not running; and whether it has a picture drawn in the page's place. */
type Standing = { state: "loading" | "ready" | "off"; pictured: boolean };

const NO_PINS: ReturnType<typeof numberedNotes> = [];

/** A frame's place where the frame may stack over its notes: a size container only beside them, and under them held to part of the board's height. */
const PLACE_STACKS = "[--frame-h:60cqh] @min-[44rem]/stage:min-h-0 @min-[44rem]/stage:flex-1 @min-[44rem]/stage:[--frame-h:100cqh] @min-[44rem]/stage:[container-type:size]";
/** A frame's place in a column of its own (compare): the room its column has. */
const PLACE_COLUMN = "min-h-0 flex-1 [container-type:size]";

export function LookStage({
  doc,
  looks,
  mode,
  onMode,
  view,
  onView,
  designSystem,
  actions,
  target,
}: {
  doc: ThreadLooks | undefined;
  looks: readonly Look[];
  mode: Exclude<BoardMode, { kind: "grid" }>;
  onMode: (mode: BoardMode) => void;
  view: StageView;
  onView: (view: StageView) => void;
  designSystem: DesignSystem | null | undefined;
  actions: LookActions;
  target: NotesTarget;
}) {
  const one = mode.kind === "one";
  const shown = one ? looks.filter((look) => look.id === mode.id) : compareShown(looks, mode.ids);
  const sizes = lookSizesOf(designSystem);
  const themes = lookThemesOf(designSystem);
  const size = chosenOf(sizes, view.size);
  const theme = chosenOf(themes, view.theme);
  const key = shown.map((look) => look.id).join(" ");
  // A point belongs to the look it was placed on: another look on the stage lets it go.
  const [point, setPoint] = useState<{ key: string; pointing: boolean; pending: Pending }>({ key, pointing: false, pending: null });
  if (point.key !== key) setPoint({ key, pointing: false, pending: null });
  const pointing = point.key === key && point.pointing;
  const pending = point.key === key ? point.pending : null;
  const setPointing = useCallback((on: boolean) => setPoint((had) => ({ ...had, pointing: on })), []);
  const setPending = useCallback((next: Pending) => setPoint((had) => ({ ...had, pending: next })), []);
  // A note kept late (he has stepped to another look, or placed another point) lets go of its own point alone.
  const letGo = useCallback((kept: NonNullable<Pending>) => setPoint((had) => (had.pending === kept ? { ...had, pending: null } : had)), []);
  const [scale, setScale] = useState<number | null>(null);
  const [reloads, setReloads] = useState(0);
  // How each look on the stage fares: the switches are the live looks', and stand while one runs or is on its way.
  const [standing, setStanding] = useState<Readonly<Record<string, Standing>>>({});
  const apis = useRef(new Map<string, LiveApi>());
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement | null>(null);
  const edges = useOverflowEdges<HTMLDivElement>();
  const compareEdges = useOverflowEdges<HTMLDivElement>();
  const here = shown.map((look) => standing[look.id]);
  const anyLive = here.some((each) => each && each.state !== "off");
  const loading = here.some((each) => each?.state === "loading");
  const first = shown[0] ? standing[shown[0].id] : undefined;
  // A point goes on a page that has loaded, or on a picture that stands in a look's place.
  const canPoint = !!first && (first.state === "ready" || (first.state === "off" && first.pictured));

  // Looks side by side scroll together: one that moved tells the others how far along it is.
  const onScroll = useCallback((from: string, at: ScrollAt) => {
    for (const [id, api] of apis.current) if (id !== from) api.scrollTo(at);
  }, []);
  const onStanding = useCallback((id: string, next: Standing | null) => {
    setStanding((had) => {
      const was = had[id];
      if (next ? was?.state === next.state && was.pictured === next.pictured : !was) return had;
      const rest = { ...had };
      delete rest[id];
      return next ? { ...rest, [id]: next } : rest;
    });
  }, []);

  // The stage takes the focus its tile gave up, so Tab starts in it and its keys are heard.
  useEffect(() => {
    if (!root.current?.contains(document.activeElement)) back.current?.focus({ preventScroll: true });
  }, []);

  // ← and → step through the looks while one is on the stage; a field, the live page and an open layer keep their
  // keys, and a stage that is not on screen (the chat lies over a narrow board) hears none.
  useEffect(() => {
    if (!one) return;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || event.defaultPrevented || !bareKey(event)) return;
      if (root.current?.closest("[inert], [aria-hidden='true']")) return;
      const at = event.target as HTMLElement | null;
      if (at?.closest("input, textarea, select, webview, [contenteditable], [role=dialog], [role=menu], [data-slot=popover-content], [data-slot=toggle-group]")) return;
      const next = stepLook(looks, mode.id, event.key === "ArrowRight" ? 1 : -1);
      if (next === mode.id) return;
      event.preventDefault();
      onMode({ kind: "one", id: next });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [one, looks, mode, onMode]);

  // The look on the stage is in view in the strip.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [key]);

  // Escape lets go of a point first; the view's own Escape (back to every look) is the press after. Heard on the way
  // down (capture): a tooltip open on the focused press would take the Escape for itself and stop it there.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented || !(pointing || pending)) return;
    event.preventDefault();
    event.stopPropagation();
    setPoint({ key, pointing: false, pending: null });
  };

  const choose = (id: string): void => onMode(one ? { kind: "one", id } : { ...mode, ids: compareToggle(mode.ids, id) });
  const rounds = roundsOf(looks);
  // A note names a size and theme only where its own look is the running page: a picture beside a live look, or the
  // stand-in while the page loads, is of no size.
  const noteViewOf = (id: string) => (standing[id]?.state === "ready" ? { size: size.name, theme: theme.name } : undefined);
  const frameOf = (look: Look, single: boolean) => (
    <StageFrame
      key={`${look.id} ${reloads}`}
      look={look}
      environmentId={actions.environmentId}
      thread={target.sessionId}
      picked={!!pickOf(actions, look)}
      size={size}
      theme={theme}
      round={shown}
      pins={single ? numberedNotes(doc, look.id) : NO_PINS}
      pending={single ? pending : null}
      pointing={single && pointing && canPoint}
      single={single}
      onPoint={(at) => setPoint({ key, pointing: false, pending: { point: at, ...(look.rev ? { rev: look.rev } : {}), ...(noteViewOf(look.id) ?? {}) } })}
      onScroll={onScroll}
      onStanding={onStanding}
      onScale={look.id === shown[0]?.id ? setScale : undefined}
      register={(api) => {
        if (api) apis.current.set(look.id, api);
        else apis.current.delete(look.id);
      }}
    />
  );

  return (
    <div ref={root} data-stage={mode.kind} className="@container/board flex min-h-0 flex-1 flex-col" onKeyDownCapture={onKeyDown}>
      {/* In a narrow board the bar keeps its switches: the back press is its arrow alone, the scale goes, and
          switches too long for one line take a second, at the bar's end. */}
      <div className="flex min-h-10 min-w-0 shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 py-1 pr-6 pl-4">
        <TooltipProvider>
          <Tip label="All looks" shortcut={keyHint("Esc")}>
            <Button ref={back} variant="ghost" size="sm" aria-label="All looks" className="shrink-0" onClick={() => onMode({ kind: "grid" })}>
              <ArrowLeft />
              <span className="@max-[30rem]/board:hidden">All looks</span>
            </Button>
          </Tip>
          <span className="min-w-0 flex-1" />
          {anyLive ? (
            <>
              {loading ? (
                <Spinner aria-label="Loading the page" className="size-3.5 text-muted-foreground" />
              ) : scale !== null && scale < 0.995 ? (
                <span data-stage-scale className="text-xs text-muted-foreground tabular-nums @max-[30rem]/board:hidden">
                  {scaleWords(scale)}
                </span>
              ) : null}
              {sizes.length > 1 ? <ChoiceToggle fit label="Size" value={size.name} options={sizes.map((each) => ({ value: each.name, label: each.name }))} onChange={(name) => onView({ ...view, size: name })} /> : null}
              {themes.length > 1 ? <ChoiceToggle fit label="Theme" value={theme.name} options={themes.map((each) => ({ value: each.name, label: each.name }))} onChange={(name) => onView({ ...view, theme: name })} /> : null}
              <Tip label="Reload">
                <Button variant="ghost" size="icon-sm" aria-label="Reload" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => setReloads((n) => n + 1)}>
                  <RefreshCw />
                </Button>
              </Tip>
            </>
          ) : null}
        </TooltipProvider>
      </div>
      {one && shown[0] ? (
        // One look: the page takes the room, and what he reads and does about it stands beside it, so a phone-sized
        // frame never leaves the board empty. In a narrow board they stack and scroll as one: the caption, the
        // frame held to part of the board's height, and the notes right under it.
        <div className="flex min-h-0 flex-1 px-6 pt-2 [container-name:stage] [container-type:size]">
          <div
            data-look={shown[0].id}
            className="grid min-h-0 min-w-0 flex-1 content-start gap-x-6 gap-y-3 overflow-x-hidden overflow-y-auto [grid-template-areas:'caption'_'frame'_'notes'] @min-[44rem]/stage:grid-cols-[minmax(0,1fr)_18rem] @min-[44rem]/stage:grid-rows-[auto_minmax(0,1fr)] @min-[44rem]/stage:overflow-visible @min-[44rem]/stage:[grid-template-areas:'frame_caption'_'frame_notes']"
          >
            <div className="min-w-0 [grid-area:caption]">
              <LookCaption look={shown[0]} letter={letterOf(looks, shown[0].id)} actions={actions} />
            </div>
            <div className="flex min-h-0 min-w-0 flex-col [grid-area:frame]">{frameOf(shown[0], true)}</div>
            <div className="min-h-0 min-w-0 overflow-x-hidden [grid-area:notes] @min-[44rem]/stage:overflow-y-auto">
              {target.may || numberedNotes(doc, shown[0].id).length ? (
                <LookNotes
                  key={shown[0].id}
                  doc={doc}
                  look={shown[0]}
                  target={target}
                  view={noteViewOf(shown[0].id)}
                  pending={pending}
                  onPending={setPending}
                  onKept={letGo}
                  pointing={pointing && canPoint}
                  onPointing={canPoint ? setPointing : undefined}
                />
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        // Two rows shared by every look: the captions' row as tall as the tallest, so the frames under them start on
        // one line and have the same height to fill. A look's two parts are the grid's own cells (`contents`). A
        // column is never narrower than 240px: in a board too narrow for them all, the looks scroll sideways.
        <div ref={compareEdges} className={cn("grid min-h-0 flex-1 auto-cols-[minmax(15rem,1fr)] grid-flow-col grid-rows-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 overflow-x-auto overflow-y-hidden px-6 pt-2", OVERFLOW_FADE)}>
          {shown.map((look) => (
            <CompareLook
              key={look.id}
              look={look}
              // Side by side a caption has no room for its round: the strip under the looks groups them by round.
              caption={<LookCaption look={look} letter={letterOf(looks, look.id)} actions={actions} notes={<NotesPress doc={doc} look={look} target={target} view={noteViewOf(look.id)} />} />}
              frame={frameOf(look, false)}
            />
          ))}
        </div>
      )}
      {looks.length > 1 ? (
        <div className="flex shrink-0 items-center gap-2 px-6 py-3">
          <div
            ref={(el) => {
              strip.current = el;
              edges(el);
            }}
            role="group"
            aria-label={one ? "Looks" : "Looks to compare"}
            // 4px of room round the tiles: the scroller clips, and the look on the stage wears an edge 4px out.
            className={cn("-m-1 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overflow-y-hidden p-1", OVERFLOW_FADE)}
          >
            {rounds.map(({ round, looks: inRound }, index) => (
              <div key={round} className={cn("flex shrink-0 items-center gap-2", index > 0 && "border-l border-border ps-2")}>
                {inRound.map((look) => {
                  const letter = letterOf(looks, look.id);
                  const name = rounds.length > 1 ? `${letter}, ${look.title}, round ${round}` : `${letter}, ${look.title}`;
                  return (
                    <Tip key={look.id} label={name}>
                      <Toggle aria-label={name} pressed={shown.some((each) => each.id === look.id)} onPressedChange={() => choose(look.id)} className={STRIP_TILE}>
                        {look.picture || look.thumb ? <LookPicture environmentId={actions.environmentId} look={look} small /> : <span className="text-xs text-muted-foreground tabular-nums">{letter}</span>}
                      </Toggle>
                    </Tip>
                  );
                })}
              </div>
            ))}
          </div>
          {one ? (
            <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground @max-[30rem]/board:hidden">
              <Kbd size="sm">←</Kbd>
              <Kbd size="sm">→</Kbd>
            </span>
          ) : null}
        </div>
      ) : (
        <div className="h-6 shrink-0" />
      )}
    </div>
  );
}

/**
 * Why a look with an address is not running in its frame, in one line: no
 * frame can hold it here, or its page did not come (its server stopped, the
 * fence refused it, it never loaded: one line for them all, since the frame
 * cannot tell them apart). A look with a picture says that the picture
 * stands in.
 */
export function liveOffWords(canRun: boolean, pictured: boolean, pageHeight?: number): string {
  const why = canRun ? "Its page didn't load" : "Not running live here";
  // The frame shows what stands in; the line says why alone (R1-O9). A picture of a page cut to what a capture holds
  // says so here too: it could otherwise pass for the whole look.
  return pictured && pageHeight ? `${why}, ${cutAt(pageHeight)}` : why;
}

/**
 * One look on the stage: its page, live, where its address opens on this
 * computer and its server answers; its picture otherwise, with one line
 * right under it that says so when the look does have an address. While the
 * page is on its way the picture stands in its place (a bone where it has
 * none), so the frame is never empty. His pointed notes are pins over it,
 * and in pointing a press on it places the next one.
 */
function StageFrame({
  look,
  environmentId,
  thread,
  picked,
  size,
  theme,
  round,
  pins,
  pending,
  pointing,
  single,
  onPoint,
  onScroll,
  onStanding,
  onScale,
  register,
}: {
  look: Look;
  environmentId: string;
  /** The look's thread: its page runs live only at that thread's own dev server. */
  thread: string;
  picked: boolean;
  size: LookSize;
  theme: LookTheme;
  /** The looks on the stage with it: a press on its picture opens it among theirs. */
  round: readonly Look[];
  pins: ReturnType<typeof numberedNotes>;
  pending: Pending;
  pointing: boolean;
  /** One look alone: its frame stands in the middle of its place, and may stack over its notes. */
  single: boolean;
  onPoint: (point: { x: number; y: number; what?: string }) => void;
  onScroll: (from: string, at: ScrollAt) => void;
  onStanding: (id: string, standing: Standing | null) => void;
  onScale?: (scale: number) => void;
  register: (api: LiveApi | null) => void;
}) {
  const opens = useLookOpenUrl(look.url, environmentId, thread);
  const at = liveAddress(look.url, opens);
  const address = at ? themedAddress(at, theme) : null;
  const [state, setState] = useState<LiveState>({ kind: "loading" });
  const api = useRef<LiveApi | null>(null);
  const image = useLookImage(environmentId, look.picture, look.thumb);
  const live = address !== null && state.kind !== "off";
  const ready = live && state.kind === "ready";
  const pictured = !!look.picture && image.state === "ready";

  // Told before paint, so the bar's switches stand with the look's first frame.
  useLayoutEffect(() => {
    onStanding(look.id, { state: ready ? "ready" : live ? "loading" : "off", pictured });
  }, [look.id, live, ready, pictured, onStanding]);
  useLayoutEffect(() => () => onStanding(look.id, null), [look.id, onStanding]);

  const zoom = (from: DOMRect): void => {
    const shown = round.filter((each) => each.picture);
    openLightbox(
      shown.map((each) => ({ environmentId, name: each.title, path: each.picture! })),
      shown.findIndex((each) => each.id === look.id),
      from,
    );
  };
  const place = (event: MouseEvent<HTMLElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    // A press by key has no pointer: its point is the middle of the look.
    const keyed = event.detail === 0 || !(box.width > 0) || !(box.height > 0);
    const x = keyed ? 0.5 : Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const y = keyed ? 0.5 : Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
    const asked = ready ? api.current?.whatAt(x, y) : undefined;
    void (asked ?? Promise.resolve("")).then((what) => onPoint({ x, y, ...(what ? { what } : {}) }));
  };
  const over = (
    <>
      {pinsFor(pins, { size: size.name, theme: theme.name, live: ready, rev: look.rev }).map(({ note, number }) => (
        <NotePin key={note.id} point={note.point!}>
          {number}
        </NotePin>
      ))}
      {/* A point placed on the picture before the look was pinned again is no pin on this one: its line says so. */}
      {pending && !earlierPicture(pending, look) && (ready ? pending.size === size.name && pending.theme === theme.name : !pending.size) ? <NotePin point={pending.point} pending /> : null}
      {pointing ? <Button variant="ghost" aria-label={`Place a note on ${look.title}`} className="absolute inset-0 h-auto w-auto cursor-crosshair rounded-[inherit] border-0 p-0 hover:bg-transparent active:bg-transparent" onClick={place} /> : null}
    </>
  );
  const placeClass = cn(single ? PLACE_STACKS : PLACE_COLUMN, single && "items-center");

  if (live) {
    return (
      <div data-look-place className={cn("flex min-w-0 flex-col items-start", placeClass)}>
        <LiveFrame
          ref={(handle) => {
            api.current = handle;
            register(handle);
          }}
          src={address}
          thread={thread}
          scheme={theme.scheme}
          size={size}
          title={look.title}
          onState={setState}
          onScroll={(to) => onScroll(look.id, to)}
          onScale={onScale}
          className={frameClass(picked)}
        >
          {/* Until the page has loaded its picture stands in (the small copy is here at once), or a bone where it has none. */}
          {ready ? null : (
            <span data-live-loading className="absolute inset-0 bg-(--stage)">
              {look.picture || look.thumb ? <LookPicture environmentId={environmentId} look={look} /> : <Bone width="100%" height="100%" />}
            </span>
          )}
          {over}
        </LiveFrame>
      </div>
    );
  }
  return (
    <LookFrame
      look={look}
      environmentId={environmentId}
      picked={picked}
      hug
      zoom
      onOpen={pointing || !look.picture ? undefined : zoom}
      className={placeClass}
      foot={
        look.url ? (
          <p data-live-off className="flex min-h-6 shrink-0 flex-wrap items-center gap-x-2 text-xs/4 text-muted-foreground">
            <span className="min-w-0 text-pretty tabular-nums">{liveOffWords(address !== null, !!look.picture, look.pageHeight)}</span>
            {address !== null ? (
              <Button variant="ghost" size="xs" onClick={() => setState({ kind: "loading" })}>
                Try again
              </Button>
            ) : null}
          </p>
        ) : look.pageHeight ? (
          // A page taller than a picture holds: the picture is its top, and he is told how much of it.
          <p data-page-cut className="flex min-h-6 shrink-0 items-center text-xs/4 text-muted-foreground tabular-nums">
            {pageCutWords(look.pageHeight)}
          </p>
        ) : undefined
      }
    >
      {over}
    </LookFrame>
  );
}

/** What a cut page's picture holds, under it on the stage. */
const cutAt = (pageHeight: number): string => `cut at ${LOOK_PAGE_MAX_HEIGHT.toLocaleString("en-US")}px of ${pageHeight.toLocaleString("en-US")}px`;
export const pageCutWords = (pageHeight: number): string => `C${cutAt(pageHeight).slice(1)}`;

/** Under this a caption takes its column's width whatever its frame's: a title and its presses need the room. */
const CAPTION_MIN_PX = 192;

/**
 * One look in Compare: its caption in the captions' shared row, its frame under it. The caption keeps to the
 * frame's own width (a portrait look's frame is narrower than its column), so Build this sits over its picture's
 * edge and not out past it. The frame's width is read as drawn, since it follows the column's height and the
 * picture's shape, and the frame swaps between the page and its picture.
 */
function CompareLook({ look, caption, frame }: { look: Look; caption: ReactNode; frame: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = place.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    let seen: Element | null = null;
    const measure = (): void => {
      const drawn = seen ? Math.round(seen.getBoundingClientRect().width) : 0;
      setWidth(drawn > 0 ? Math.max(drawn, CAPTION_MIN_PX) : null);
    };
    const sizes = new ResizeObserver(measure);
    const follow = (): void => {
      const next = box.querySelector("[data-look-place] > :first-child");
      if (next === seen) return;
      if (seen) sizes.unobserve(seen);
      seen = next;
      if (seen) sizes.observe(seen);
      measure();
    };
    const swaps = new MutationObserver(follow);
    swaps.observe(box, { childList: true, subtree: true });
    follow();
    return () => {
      sizes.disconnect();
      swaps.disconnect();
    };
  }, []);
  return (
    <section data-look={look.id} aria-label={look.title} className="contents">
      <div data-compare-caption className="min-w-0" style={width === null ? undefined : { maxWidth: width }}>
        {caption}
      </div>
      <div ref={place} className="flex min-h-0 min-w-0 flex-col">
        {frame}
      </div>
    </section>
  );
}
