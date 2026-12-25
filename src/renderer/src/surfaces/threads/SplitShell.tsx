import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { refreshToastAnchor } from "../../lib/toastAnchor";
import { Toggle } from "../../components/ui/toggle";
import { TruncateTip } from "../../components/tip";
import { HeaderWidth } from "./headerTip";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/ui/tooltip";
import { MessageSquare } from "../../chrome/icons";
import { BackButton, useViewBack } from "./viewBack";
import { useSashKeys } from "../../hooks/useSashKeys";
import { animate } from "motion/react";
import { SPRING_GLIDE } from "../../lib/ease";
import { pushSample, releaseVelocity, rubber, suppressTextSelection, type DragSample } from "../../lib/drag";
import { reducedMotion } from "../../lib/motion";
import { NARROW_FOLD } from "./narrowFold";

/**
 * The board | sash | chat recipe every thread view with a board shares.
 * The board sits left at `split%` (30–70, double-click resets to 50) under
 * one header: the view's title, under it one muted state line where the view
 * has one (52px then, 36px without), its actions and the conversation toggle. A board that asks for a `fit` (px) gets that
 * width, never over half the pane, until the person drags the sash;
 * double-click then goes back to the fit. Folding is a toggle, never a tween: the board
 * takes the full width at once and the chat stays mounted (`inert`,
 * `invisible`, parked at its last width) so the transcript keeps its
 * measurements; unfolding returns it to its slot, its content fading in.
 * The board fades in when it arrives live (opacity only, `--dur-base`), not
 * when it was already there at mount; without one (`hasBoard` false: a
 * master with an empty batch, a plan with no document yet) the chat fills
 * the pane with no header, sash or fold, and a board that leaves goes in
 * the same frame the chat takes the width. Beside the board the chat never goes under 360px: the
 * board yields first (DESIGN "Panels"). A view with something of its own to
 * lead the header (the canvas pane's tab row) passes `lead` in the title's
 * place: the header then sits on the strip's fill at the strip's inset. A
 * view that passes `narrowFold` keeps its board whole in a shell narrower
 * than `NARROW_FOLD`: the board takes the full width, and the open chat lies
 * over its body under the header, so the board's header and the conversation
 * toggle never leave. That layout is a container query on the shell, the same
 * at run time and in a static render; only the board body's `inert` under the
 * chat is measured. A view may ask for that layout at any width (`onePane`),
 * with a 36px row of its own under the header that the chat never covers
 * (`head`) and a foot docked under the board that the chat ends at, or covers
 * (`foot`, `footShown`). Going in or out of it moves no element, so the chat
 * and the foot keep their state, their scroll and the caret.
 */

/** Under this shell width a `narrowFold` view's chat lies over its board: the chat's 360px and the board's 320px. The classes below spell it. */
export { NARROW_FOLD };
const FOLD_BOARD = "@max-[680px]/split:basis-full!";
const FOLD_SASH = "@max-[680px]/split:hidden";
const FOLD_CHAT = "@max-[680px]/split:absolute @max-[680px]/split:inset-x-0 @max-[680px]/split:bottom-0 @max-[680px]/split:min-w-0 @max-[680px]/split:bg-background";

/** The split's bounds in percent of the shell. A fitted board drawn under
 *  30% keeps its own width as the lower bound for the drag that starts there. */
const SPLIT_MIN = 30;
const SPLIT_MAX = 70;

export type SplitState = {
  /** Where the split starts, and where a double-click on the sash puts it back. */
  initial: number;
  split: number;
  setSplit: (n: number) => void;
  /** The person dragged the sash: their split wins over a fitted width. */
  manual: boolean;
  setManual: (manual: boolean) => void;
  dragging: boolean;
  rootRef: React.RefObject<HTMLDivElement | null>;
  startDrag: (e: React.PointerEvent<HTMLElement>) => void;
};

/**
 * The board's share of the shell and the sash's drag. A drag starts from the
 * board as drawn (a fitted width included), so a grab never jumps it; it holds
 * the pointer (capture), keeps text from selecting, follows the rubber band
 * past its bounds and, released, settles back inside them on SPRING_GLIDE with
 * the pointer's speed. Escape glides it back to where the drag began. Reduced
 * motion settles at once.
 */
/** `row`: the row it splits, when the caller holds it already. */
export function useSplit(initial = 50, row?: React.RefObject<HTMLDivElement | null>): SplitState {
  const [split, setSplitState] = useState(initial);
  const [manual, setManual] = useState(false);
  const [dragging, setDragging] = useState(false);
  const own = useRef<HTMLDivElement | null>(null);
  const rootRef = row ?? own;
  const splitRef = useRef(initial);
  const settle = useRef<{ stop: () => void } | null>(null);
  const setSplit = useCallback((n: number) => {
    splitRef.current = n;
    setSplitState(n);
  }, []);
  const startDrag = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const root = rootRef.current;
      if (!root) return;
      settle.current?.stop();
      settle.current = null;
      const rect = root.getBoundingClientRect();
      if (rect.width <= 0) return;
      const board = root.querySelector<HTMLElement>("[data-board]");
      const startPct = board ? (board.getBoundingClientRect().width / rect.width) * 100 : splitRef.current;
      const lo = Math.min(SPLIT_MIN, startPct);
      const manualAtStart = manual;
      const startX = e.clientX;
      const pointerId = e.pointerId;
      const handle = e.currentTarget;
      const toPct = (px: number) => (px / rect.width) * 100;
      const startPx = (startPct / 100) * rect.width;
      const samples: DragSample[] = [];
      let moved = false;
      handle.setPointerCapture?.(pointerId);
      setDragging(true);
      const restoreSelection = suppressTextSelection();
      document.body.style.cursor = "col-resize";
      document.documentElement.classList.add("is-resizing");
      const glideTo = (to: number, velocity: number, done?: () => void) => {
        const from = splitRef.current;
        if (from === to || reducedMotion()) {
          setSplit(to);
          done?.();
          return;
        }
        settle.current = animate(from, to, { ...SPRING_GLIDE, velocity, onUpdate: setSplit, onComplete: done });
      };
      const onMove = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        if (!moved) {
          moved = true;
          setManual(true);
        }
        const px = startPx + ev.clientX - startX;
        pushSample(samples, toPct(px), ev.timeStamp);
        setSplit(toPct(rubber(px, (lo / 100) * rect.width, (SPLIT_MAX / 100) * rect.width)));
      };
      const end = (): void => {
        setDragging(false);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        window.removeEventListener("keydown", onKey, true);
        handle.removeEventListener("lostpointercapture", onLost);
        try {
          handle.releasePointerCapture?.(pointerId);
        } catch {
          /* already released */
        }
        restoreSelection();
        document.body.style.cursor = "";
        document.documentElement.classList.remove("is-resizing");
      };
      const release = (now: number): void => {
        end();
        if (!moved) return;
        const current = splitRef.current;
        glideTo(Math.min(SPLIT_MAX, Math.max(lo, current)), releaseVelocity(samples, now));
      };
      const onUp = (ev: PointerEvent): void => {
        if (ev.pointerId === pointerId) release(ev.timeStamp);
      };
      const onLost = (ev: PointerEvent): void => {
        if (ev.pointerId === pointerId) release(ev.timeStamp);
      };
      const onKey = (ev: KeyboardEvent): void => {
        if (ev.key !== "Escape") return;
        ev.preventDefault();
        ev.stopPropagation();
        end();
        if (!moved) return;
        // Back to where the drag began; a board that was drawn at its fit goes back to the fit.
        glideTo(startPct, 0, () => {
          if (!manualAtStart) setManual(false);
        });
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      window.addEventListener("keydown", onKey, true);
      handle.addEventListener("lostpointercapture", onLost);
    },
    [manual, setSplit],
  );
  useEffect(() => () => settle.current?.stop(), []);
  return { initial, split, setSplit, manual, setManual, dragging, rootRef, startDrag };
}

/** True once the board has painted: a board there at mount (or within
 *  800ms of it) is true at once and skips the fade; one arriving later is
 *  false for its first frame so it fades in. A board that leaves resets
 *  it, so its next arrival fades again. */
function useLiveEntry(has: boolean): boolean {
  const mountedAt = useRef(performance.now());
  const [entered, setEntered] = useState(false);
  if (!has && entered) setEntered(false);
  useEffect(() => {
    if (!has) return;
    const live = performance.now() - mountedAt.current > 800;
    if (!live) {
      setEntered(true);
      return;
    }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [has]);
  return has && entered;
}

/** The shell's width while a fitted board is drawn, for the keys to read the board's share. */
export function useShellWidth(ref: React.RefObject<HTMLDivElement | null>, on: boolean): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    const read = () => setWidth(el.getBoundingClientRect().width);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    // The shell may be another element, or another width, when it is next asked: no reader acts on the old one.
    return () => {
      ro.disconnect();
      setWidth(0);
    };
  }, [ref, on]);
  return width;
}

/** The chat column's width while it is shown, so a fold can park it there. */
function useShownWidth(ref: React.RefObject<HTMLDivElement | null>, shown: boolean): number | undefined {
  const [width, setWidth] = useState<number>();
  useEffect(() => {
    const el = ref.current;
    if (!el || !shown || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, shown]);
  return width;
}

/** The header's conversation toggle: pressed while the chat is shown. */
/** What the toggle folds, when it is not a conversation (the Mail view's reader beside an attachment). */
/** `mark`: what the folded pane holds unseen, drawn in the button's top corner (the kit's `UnreadMark`, as the
 *  jump-to-latest button's) with its own hidden words, which join the label as the button's name. */
export type ChatToggleWords = { label: string; icon: typeof MessageSquare; mark?: ReactNode };

export function ChatToggle({ open, onToggle, words }: { open: boolean; onToggle: (open: boolean) => void; words?: ChatToggleWords }) {
  const Icon = words?.icon ?? MessageSquare;
  const label = words?.label ?? "Conversation";
  const mark = words?.mark;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          mark === undefined ? (
            <Toggle size="sm" aria-label={label} pressed={open} onPressedChange={(p) => onToggle(p)} />
          ) : (
            <Toggle size="sm" className="relative" pressed={open} onPressedChange={(p) => onToggle(p)} />
          )
        }
      >
        <Icon />
        {mark === undefined ? null : (
          <>
            <span className="sr-only">{label}</span>
            {mark}
          </>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The header's content width, the size its container queries read. */
function useHeaderWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // An observer may call back with no entries (a test's stand-in does): the element's own width then.
    const ro = new ResizeObserver((entries) => setWidth(entries?.[0]?.contentRect.width ?? el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** The header's state line, under the title on the title's edge (grounded text: the status under the title, never
 *  beside it in a smaller face). One line that ends in an ellipsis at the header's width; a StatusMark in it is laid
 *  out as a row, so its detail is what cuts and its word keeps its column. */
const VIEW_DETAIL_CLASS = "min-w-0 truncate text-xs leading-4 text-muted-foreground tabular-nums [&>[data-slot=status-mark]]:flex";
/** A view with a state line stands two lines tall (52px); one with none, or with a `lead` of its own, keeps the 36px line. The header's height and the folded chat's offset both read this. */
const stackedHeader = (lead: ReactNode, detail: ReactNode): boolean => lead === undefined && !!detail;
/** The title's column: the title, and 2px under it the state line where the view has one. */
const VIEW_TITLE_COLUMN_CLASS = "flex min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-hidden";

function ViewHeader({
  title,
  detail,
  lead,
  actions,
  chatOpen,
  onToggleChat,
  chatToggle,
}: {
  title?: ReactNode;
  detail?: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  chatOpen: boolean;
  onToggleChat: (open: boolean) => void;
  chatToggle?: ChatToggleWords | false;
}) {
  const heading = <span data-view-title className="min-w-0 truncate text-sm leading-5 font-semibold text-foreground">{title}</span>;
  const stacked = stackedHeader(lead, detail);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const width = useHeaderWidth(headerRef);
  // Opened from a master's board, the header leads with Back (viewBack.tsx)
  // and the child pane draws no bar of its own.
  const back = useViewBack();
  // The title reads as the header (14px semibold) over 13px rows; its one
  // fact sits under it at 12px, muted, on the title's own left edge; each cuts
  // at the header's width and the actions never do. The controls are equal 28px
  // squares 2px apart, the last ending on the rows' 12px right edge.
  return (
    <div
      ref={headerRef}
      data-view-header
      data-stacked={stacked || undefined}
      className={`@container/header flex shrink-0 items-center border-b border-border ${stacked ? "h-13" : "h-9"} ${
        // A lead is a row of chips: the strip's fill, 6px from the header's ends, the chips 2px apart.
        lead !== undefined ? "gap-0.5 bg-sidebar px-1.5" : `gap-2 bg-background pr-3 ${back ? "pl-2" : "pl-3"}`
      }`}
    >
      {back ? <BackButton onBack={back} /> : null}
      {lead !== undefined ? (
        <div data-view-lead className="flex min-w-0 flex-1 items-center">
          {lead}
        </div>
      ) : (
        <div className={VIEW_TITLE_COLUMN_CLASS}>
          {typeof title === "string" ? <TruncateTip text={title}>{heading}</TruncateTip> : heading}
          {detail ? (
            <span data-view-detail className={VIEW_DETAIL_CLASS}>
              {detail}
            </span>
          ) : null}
        </div>
      )}
      <div data-view-actions className="flex shrink-0 items-center gap-0.5">
        <TooltipProvider>
          <HeaderWidth.Provider value={width}>{actions}</HeaderWidth.Provider>
          {chatToggle === false ? null : <ChatToggle open={chatOpen} onToggle={onToggleChat} words={chatToggle} />}
        </TooltipProvider>
      </div>
    </div>
  );
}

export function SplitShell({
  board,
  chat,
  hasBoard,
  collapsed,
  onToggleChat,
  title,
  detail,
  lead,
  actions,
  held,
  fit,
  splitState,
  narrowFold = false,
  onePane = false,
  head,
  foot,
  footShown = true,
  chatToggle,
  className = "",
}: {
  /** The board's body; the header is drawn from `title`. */
  board: ReactNode;
  chat: ReactNode;
  /** The board has something to show; without it the chat fills the pane. */
  hasBoard: boolean;
  /** The chat is folded away. */
  collapsed: boolean;
  onToggleChat: (open: boolean) => void;
  /** The header's title; omitted, no header (the view draws its own). */
  title?: ReactNode;
  /** One muted state line after the title. */
  detail?: ReactNode;
  /** Drawn in the title's place, with the header on the strip's fill: a row of chips (the canvas pane's tabs). */
  lead?: ReactNode;
  /** The view's buttons, before the conversation toggle. */
  actions?: ReactNode;
  /** The thread's paused row (`heldRowOf`): under the header while the
   *  chat is folded, so a pause is never out of sight; with the chat
   *  shown its own strip says it, and this is not drawn. */
  held?: ReactNode;
  /** The board's wanted width in px while the chat shows, capped at half
   *  the pane; a drag replaces it, a double-click on the sash restores it. */
  fit?: number;
  /** The split, held by a view that unmounts the shell for a while (the master
   *  board's child pane) so the person's split is there when it comes back. */
  splitState?: SplitState;
  /** Under `NARROW_FOLD` of shell the board keeps the full width and the open chat lies over its body; absent, the board yields to the chat's 360px. */
  narrowFold?: boolean;
  /** One pane at any width: the board takes the shell and the open chat lies over its body. */
  onePane?: boolean;
  /** A 36px row under the header, over the board and over the chat that lies on it: the view's one row of tabs. */
  head?: ReactNode;
  /** Docked under the board's body, in the same place in the tree whichever way the view is drawn. */
  foot?: ReactNode;
  /** Whether the chat that lies over the board ends at the foot (it stays in reach), or covers it. */
  footShown?: boolean;
  /** The toggle's word and glyph, when the chat column is not a conversation; false draws no toggle (the view folds
   *  its column by a control of its own, or has nothing to put there yet). */
  chatToggle?: ChatToggleWords | false;
  className?: string;
}) {
  const ownSplit = useSplit(50);
  const { initial, split, setSplit, manual, setManual, dragging, rootRef, startDrag } = splitState ?? ownSplit;
  const fitted = fit !== undefined && !manual;
  const basis = fitted ? `min(${String(fit)}px, 50%)` : `${String(split)}%`;
  const fold = hasBoard && narrowFold;
  const shellWidth = useShellWidth(rootRef, fitted || fold);
  // While a fit is drawn the keys move from the board as it stands, not from 50.
  const drawn = fitted && shellWidth > 0 ? Math.min((fit / shellWidth) * 100, 50) : split;
  const resetSplit = (): void => {
    if (fit !== undefined) setManual(false);
    else setSplit(initial);
  };
  // The keyboard moves the split 2% (Shift 10%) of the shell, in percent.
  const sashKeys = useSashKeys({
    label: "Resize",
    orientation: "vertical",
    value: drawn,
    min: Math.min(SPLIT_MIN, drawn),
    max: SPLIT_MAX,
    getSpan: () => 100,
    onChange: (next) => {
      setManual(true);
      setSplit(next);
    },
    onReset: resetSplit,
  });
  const entered = useLiveEntry(hasBoard);
  const folded = hasBoard && collapsed;
  // Too narrow for both: the chat, while open, lies over the board's body (the layout is CSS; this is for `inert`).
  const over = hasBoard && !folded && (onePane || (fold && shellWidth > 0 && shellWidth < NARROW_FOLD));
  const footCovered = over && !footShown;
  const header = title !== undefined || lead !== undefined;
  const chatRef = useRef<HTMLDivElement | null>(null);
  const footRef = useRef<HTMLDivElement | null>(null);
  // The foot's height, for the chat that ends at its top: written before paint, so a field that grows a line as he
  // types and the chat over it move in one frame. It is kept while the chat stands beside the board too: a chat that
  // came to lie over it with no height to end at would stand as tall as its rows for a moment, and lose its scroll.
  const footed = !!foot;
  useLayoutEffect(() => {
    const el = footRef.current;
    if (!el || !footed) return;
    const read = (): void => chatRef.current?.style.setProperty("--board-foot", `${String(el.offsetHeight)}px`);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [footed]);
  const lies = onePane && !folded ? { top: (header ? (stackedHeader(lead, detail) ? 52 : 36) : 0) + (head ? 36 : 0), bottom: footed && footShown ? "var(--board-foot, 0px)" : 0 } : undefined;
  const width = useShownWidth(chatRef, !folded);
  // Continue or Stop on the held row takes the row away with the focus in
  // it: the focus lands on the conversation toggle, not the page.
  const showHeld = folded && !!held;
  // The folded chat is inert, and so is a covered foot: a footer in either seats no toast, and the stack asks again.
  useLayoutEffect(() => {
    refreshToastAnchor();
  }, [folded, footCovered]);
  const heldFocus = useRef(false);
  useLayoutEffect(() => {
    if (showHeld || !heldFocus.current) return;
    heldFocus.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    rootRef.current?.querySelector<HTMLElement>("[data-board] [aria-label='Conversation']")?.focus();
  }, [showHeld, rootRef]);
  return (
    <div ref={rootRef} data-one-pane={onePane || undefined} className={`relative flex min-h-0 min-w-0 flex-1 overflow-hidden ${fold ? "@container/split" : ""} ${className}`}>
      {hasBoard ? (
        <div
          data-board
          className={`flex min-h-0 min-w-0 flex-col overflow-hidden transition-opacity duration-(--dur-base) ease-(--ease-out) [contain:layout_style] motion-reduce:transition-none ${
            entered ? "opacity-100" : "opacity-0"
          } ${fold ? FOLD_BOARD : ""}`}
          style={{ flexBasis: folded || onePane ? "100%" : basis, flexGrow: 0, flexShrink: 1 }}
        >
          {header ? (
            <ViewHeader
              title={title}
              detail={detail}
              lead={lead}
              actions={actions}
              chatOpen={!folded}
              onToggleChat={onToggleChat}
              chatToggle={chatToggle}
            />
          ) : null}
          {showHeld ? (
            <div
              data-board-held
              className="shrink-0 border-b border-border"
              onFocus={() => (heldFocus.current = true)}
              onBlur={(e) => {
                if (e.relatedTarget) heldFocus.current = false;
              }}
            >
              {held}
            </div>
          ) : null}
          {head ? <div className="flex h-9 shrink-0 items-center border-b border-border">{head}</div> : null}
          {/* Under the chat that lies over it, the body takes no focus. */}
          <div data-board-body inert={over || undefined} className="contents">
            {board}
          </div>
          {foot ? (
            <div ref={footRef} data-board-foot inert={footCovered || undefined} className="shrink-0">
              {foot}
            </div>
          ) : null}
        </div>
      ) : null}
      {hasBoard && !folded && !onePane ? (
        <div
          {...sashKeys}
          onPointerDown={startDrag}
          className={`relative w-px shrink-0 cursor-col-resize outline-none focus-visible:bg-accent ${
            dragging ? "bg-foreground/12" : "bg-border hover:bg-foreground/7"
          } ${fold ? FOLD_SASH : ""}`}
        >
          {/* The hairline is the sash; this widens the grab to 8px. */}
          <span className="absolute inset-y-0 -inset-x-1" />
        </div>
      ) : null}
      <div
        ref={chatRef}
        data-chat
        inert={folded || undefined}
        style={folded && width ? { width } : lies}
        data-chat-over={over || undefined}
        className={`flex min-h-0 min-w-0 flex-col overflow-hidden ${
          folded
            ? "invisible absolute inset-y-0 right-0"
            : lies
              ? "absolute inset-x-0 min-w-0 bg-background"
              : fold
                ? `relative min-w-90 flex-1 ${FOLD_CHAT} ${!header ? "@max-[680px]/split:top-0" : stackedHeader(lead, detail) ? "@max-[680px]/split:top-13" : "@max-[680px]/split:top-9"}`
                : hasBoard
                  ? "relative min-w-90 flex-1"
                  : "relative flex-1"
        }${hasBoard ? " [contain:layout_style]" : ""}`}
      >
        <div
          className={`flex min-h-0 flex-1 flex-col transition-opacity duration-(--dur-fast) ease-(--ease-out) motion-reduce:transition-none ${
            folded ? "opacity-0" : "opacity-100"
          }`}
        >
          {chat}
        </div>
      </div>
    </div>
  );
}
