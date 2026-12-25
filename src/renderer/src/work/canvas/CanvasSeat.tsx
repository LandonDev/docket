import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { CanvasItem, CanvasKind, ContextChip } from "@shared/work";
import { workingKey, workingOf } from "@shared/work/working";
import { Check, FolderOpen, PanelLeft, X } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Progress } from "../../components/ui/progress";
import { Spinner } from "../../components/ui/spinner";
import type { MenuRow } from "../../chrome/menuRows";
import { addContextChip } from "./chips";
import { canvasClosePort } from "../../lib/canvasClosePort";
import { openBesidePicker } from "../../lib/besidePort";
import { subagentPort, type ShownSubagent } from "../../lib/subagentPort";
import { sessionStore, useSessionMetaValue } from "../../lib/tcserver/store";
import { refreshToastAnchor } from "../../lib/toastAnchor";
import { focusComposer, UNFOLD_FOR_COMPOSER } from "../../lib/shownSubagent";
import { ItemBeside } from "../../lib/threads/itemBeside";
import { closeThroughDoor } from "./closeDoor";
import type { Session } from "../../lib/session";
import { NARROW_FOLD, SplitShell, useSplit, type ChatToggleWords } from "../../surfaces/threads/SplitShell";
import { CanvasPane, useKindModule } from "./CanvasPane";
import { CanvasMore, CanvasTabs, type CanvasTab } from "./CanvasTabs";
import { sayError, useFrame } from "./frame";
import { useLinkHeld } from "./KindBar";
import { useHostLinkDown } from "../shell/hostLinkDown";
import type { CanvasKindDef, CanvasSelection } from "./kind";
import { useOpening, type Opening } from "./fileDrop";
import { itemVerbsFor } from "./itemVerbs";
import { CANVAS, kindDefOf } from "./registry";
import { reorderItems, selectItem, setFolded, setWatch, showOpened, useCanvas, useKeptState, useWatchState, watchOf } from "./store";
import { askSeat, elsewhereLine, retryItemCopy, useHolder, useItemCopy, useItemRefused, useReread, useSeatCopy, withCopyLine } from "../watch/elsewhere";
import { kindNoun, OpenFailed } from "./FetchState";
import { ItemSkeleton } from "./ItemBones";
import { fold, heldThings, leave, pick, rejoin, settled, startWatch, watchEntries, type WatchEntry } from "../watch/watchSeat";
import { rejoined, useWatchShown } from "../watch/follow";
import { FollowButton, WatchBack } from "../watch/WatchControls";
import { hasRecord } from "../watch/record";
import { askNames, barAgentsOf, busyOf, pruneItems, seatRef, useBusyKey, useWatchNames, useWatchPane, useWritingKey } from "../watch/touches";
// Where a child opens: in place in a mounted Work seat (the port's rule, installed as this chunk loads).
import "../watch/route";
import { PARKED } from "../../lib/parked";

/** Google's Picker, loaded when asked for (work/google). */
const PickDialog = lazy(() => import("../google/PickDialog").then((m) => ({ default: m.PickDialog })));

/** A kind's own row in More is named apart from the frame's, and a pillar's verb apart from both. */
const KIND_ROW = "kind:";
const VERB_ROW = "verb:";
/** A subagent's tab for a thing the pane holds no item of yet, named apart from every item's. */
const REF_TAB = "ref:";

/** The item's share of the pane while the thread shows: it takes the room, and the thread keeps its 360px. */
export const ITEM_SPLIT = 70;

/** A subagent shown in the thread's chat place (work/watch, ThreadView). */
export interface SeatWatch {
  child: ShownSubagent;
  /** The subagent's column, given the seat's Back (`byKey`: the swap is at once, else it fades). */
  column(back: (byKey: boolean) => void): ReactNode;
}

/**
 * A Work thread's view with its canvas beside it (docs/DESIGN.md "The canvas
 * pane"): the thread's open items at the left under their tab row, the
 * thread at the right, one toggle that folds the thread away. With no item
 * open the thread fills the pane as it always did, in the same place in the
 * tree, so an item arriving never remounts the transcript.
 *
 * With a subagent shown (`watch`, docs/agents/work-subagent-file.md) the
 * subagent's column takes the chat's place and the thread's own view stays
 * mounted under it, hidden and inert, so Back finds it at the scroll he left.
 * The pane narrows to the things on the subagent's record and follows it
 * (work/watch/watchSeat.ts), its tab and fold its own (`setWatch`): the same
 * item stays the same mount, so nothing he has not sent is lost. Its tabs
 * close nothing, More offers no Close or Open, and ⌘W and Escape on the tab
 * row go Back.
 */
export function CanvasSeat({
  session,
  held,
  kinds = CANVAS,
  onAsk,
  chatToggle,
  watch,
  children,
}: {
  session: Pick<Session, "id" | "environmentId">;
  /** The thread's paused row, shown under the tab row while the thread is folded (chatSlots `heldRowOf`). */
  held?: ReactNode;
  /** The registry; a test's or a preview's own kinds in its place. */
  kinds?: Record<CanvasKind, CanvasKindDef>;
  /** Ask, for a pane with no composer beside it (the Mail view's): the chip goes where this says, not into a thread of the pane. */
  onAsk?: (chip: ContextChip) => void;
  /** The toggle's word and glyph when `children` is not a thread. */
  chatToggle?: ChatToggleWords;
  /** A subagent shown in the chat's place. */
  watch?: SeatWatch;
  /** The thread's own view. */
  children: ReactNode;
}) {
  const { id: sessionId, environmentId } = session;
  const view = useCanvas(environmentId, sessionId);
  const split = useSplit(ITEM_SPLIT);

  // While a subagent of the thread keeps a record, the seat hears what they touch (work/watch/touches.ts): who is at
  // work on each tab, when each last wrote, the names of things with no item yet.
  const recorded = useSyncExternalStore(subscribeMetas, () => !onAsk && hasRecord(sessionId, sessionStore.childrenOf));
  useWatchPane(environmentId, sessionId, recorded);
  const busyKey = useBusyKey(environmentId, sessionId);
  const busy = useMemo(() => busyOf(busyKey), [busyKey]);
  // The writing dot is a recent write's alone; the faces keep every kind of touch (work/watch/touches.ts).
  const writingKey = useWritingKey(environmentId, sessionId);
  const busyTabs = useMemo(() => new Set(writingKey ? writingKey.split("\n") : []), [writingKey]);
  // A touch kept for an item that closed goes with it.
  useEffect(() => {
    if (view.loaded) pruneItems(environmentId, sessionId, new Set(view.items.map((item) => item.id)));
  }, [environmentId, sessionId, view.items, view.loaded]);
  const names = useWatchNames(environmentId, sessionId);

  // The subagent's view: its record's things as tabs, followed or as he left them, folded on its own.
  const child = watch?.child ?? null;
  const record = useSessionMetaValue(child?.id ?? null, (meta) => workingKey(meta.working)) ?? "";
  const stored = useWatchState(sessionId);
  const listed = useMemo(() => workingOf(record), [record]);
  // A paused view holds the file he picked while it is open, even once its ref leaves the record (watchSeat.ts).
  const things = useMemo(() => heldThings(stored?.child === child?.id ? stored : null, listed, (id) => view.items.some((item) => item.id === id)), [stored, child?.id, listed, view.items]);
  // A thing the seat asked a tab for (`Unseated`) is shown by the item it answered, before the record says so.
  const [seated, setSeated] = useState<ReadonlyMap<string, string>>(new Map());
  const entries = useMemo(() => (child ? watchEntries(things.map((t) => (t.item || !seated.has(t.ref) ? t : { ...t, item: seated.get(t.ref)! })), view.items) : []), [child, things, view.items, seated]);
  const narrow = (): boolean => {
    const width = split.rootRef.current?.getBoundingClientRect().width ?? 0;
    return width > 0 && width < NARROW_FOLD;
  };
  // Until the view's state is stored (before paint, below) a subagent just opened reads as following, unfolded.
  const watching = child ? (stored?.child === child.id ? stored : startWatch(child.id, false, entries.length > 0)) : null;
  const showRef = useWatchShown(watching, things);
  const entry = watching ? (entries.find((e) => e.ref === showRef) ?? null) : null;
  useLayoutEffect(() => {
    if (!child) return setWatch(sessionId, null);
    const now = watchOf(sessionId);
    setWatch(sessionId, settled(now?.child === child.id ? now : startWatch(child.id, narrow(), entries.length > 0), showRef));
  });
  const hasFile = entries.length > 0;
  const shown = watching ? (entry?.item ?? null) : (view.items.find((item) => item.id === view.selected) ?? view.items[0] ?? null);
  // His wheel, press or key in the file leaves Follow; the view stays where he put it (the store's state: what it followed).
  const touched = (): void => {
    const now = watchOf(sessionId);
    if (now?.following) setWatch(sessionId, leave(now, now.followed, entries.find((e) => e.ref === now.followed)));
  };
  const follow = (next: NonNullable<typeof watching>): void => setWatch(sessionId, next);
  // A following view goes to the place last written in each item it comes to: on Follow, on opening, when dwell moves it
  // to another file, and when a thing with no tab gets its item (from the seat's reply or from the host's own pushes,
  // whichever comes first). A place a write by path left under its ref is handed to its item first (`seatRef`). Read
  // from the store: his takeover since the render tells nothing. The body is told as it mounts if it has not.
  const placed = useRef<string | null>(null);
  useEffect(() => {
    const now = watchOf(sessionId);
    const at = now?.following && now.child === child?.id ? (shown?.id ?? null) : null;
    if (child) for (const e of entries) if (e.item) seatRef(environmentId, sessionId, child.id, e.ref, e.item.id);
    // By the subagent with the item: A to B on one file goes to B's place, its body kept mounted.
    const here = at && child ? `${child.id}\n${at}` : null;
    if (at && here !== placed.current) rejoined(sessionId, at);
    placed.current = here;
  }, [environmentId, sessionId, child, entries, shown?.id, watching?.following]);
  // A thing the record gained since the watch began, with no item and no name yet: the watch is asked for its name.
  useEffect(() => {
    if (!child) return;
    const unnamed = entries.filter((e) => !e.item && !names.some((n) => n.by === child.id && n.ref === e.ref)).map((e) => e.ref);
    if (unnamed.length) askNames(environmentId, sessionId, child.id, unnamed);
  }, [environmentId, sessionId, child, entries, names]);

  // Back: the thread's own view again, at once on a key or with one fade on a press, the focus on what opened the view.
  const [fading, setFading] = useState(false);
  const opener = useRef<{ el: Element; agent: string | null } | null>(null);
  const from = child?.from ?? null;
  useLayoutEffect(() => {
    // A face is drawn again as React likes, or goes while the subagent shows: it is found again by its agent.
    if (from) opener.current = { el: from, agent: from.getAttribute("data-agent") };
  }, [from]);
  const back = (byKey: boolean): void => {
    setFading(!byKey);
    subagentPort.closeSubagent(sessionId);
  };
  const childId = child?.id ?? null;
  useLayoutEffect(() => {
    refreshToastAnchor();
    if (childId) return;
    const was = opener.current;
    opener.current = null;
    const root = split.rootRef.current;
    const face = was?.agent ? root?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(was.agent)}"]`) : null;
    const target = was?.el instanceof HTMLElement && was.el.isConnected && !was.el.closest(PARKED) ? was.el : face;
    // What opened it is gone (a face whose agent stopped): the thread's own composer holds the focus in the view.
    (target ?? (was ? root?.querySelector<HTMLElement>("[data-thread-own] [data-composer-input]") : null))?.focus({ preventScroll: true });
  }, [childId]);
  // A view that opens folded on its file (a narrow pane) has its conversation inert: Back, leading the tab row, takes the
  // focus, so the keys reach the view (Escape, ⌘W) wherever the open came from (an Agents row).
  const folded = !!watching?.folded;
  useEffect(() => {
    if (childId && folded) split.rootRef.current?.querySelector<HTMLElement>("[data-view-lead] [data-watch-back]")?.focus({ preventScroll: true });
  }, [childId, folded, split.rootRef]);
  // The focus-composer key, with the subagent's conversation folded away, unfolds it first and puts the caret in its
  // composer once it is back in its slot (lib/shownSubagent.ts `composerOnScreen` asks).
  useEffect(() => {
    const root = split.rootRef.current;
    if (!root || !childId) return;
    const unfold = (): void => {
      const now = watchOf(sessionId);
      if (now) setWatch(sessionId, fold(now, false, true));
      requestAnimationFrame(() => root.querySelector<HTMLElement>("[data-watch-column] [data-composer-input]")?.focus());
    };
    root.addEventListener(UNFOLD_FOR_COMPOSER, unfold);
    return () => root.removeEventListener(UNFOLD_FOR_COMPOSER, unfold);
  }, [sessionId, childId, split.rootRef]);

  // Ask, from the selection bar or a kind's own menu: the chip goes in, the thread unfolds, and its composer takes the caret once it is back in its slot.
  // With a subagent shown, its composer is the one on screen.
  const putChip = (chip: ContextChip): void => {
    if (onAsk) {
      window.getSelection()?.removeAllRanges();
      return onAsk(chip);
    }
    addContextChip(child?.id ?? sessionId, chip);
    window.getSelection()?.removeAllRanges();
    if (watching) setWatch(sessionId, fold(watching, false, hasFile));
    else setFolded(sessionId, false);
    const composer = child ? "[data-watch-column] [data-composer-input]" : "[data-chat] [data-composer-input]";
    requestAnimationFrame(() => focusComposer(split.rootRef.current?.querySelector<HTMLElement>(composer) ?? null));
  };
  const { feeds, shell } = useFrame(environmentId, sessionId, shown, putChip, touched);
  const module = useKindModule((shown ? kindDefOf(kinds, shown.kind) : kinds.document).chunk);
  const TabEnd = shown ? module?.TabEnd : undefined;
  const [kept, keep] = useKeptState(shown?.id ?? "");
  const [picking, setPicking] = useState(false);
  // A file from outside is said in the pane until it lands, items or none.
  const opening = useOpening(sessionId);
  const board = (watching ? hasFile : shown !== null) || opening !== null;
  // What stands beside the thread's own view, a subagent's over it or not, so Back finds that view as he left it. In a
  // seat too narrow for both, the thread lies over the item: nothing is beside it then.
  const overItem = useNarrowSeat(split.rootRef);
  const beside = (view.items.length > 0 || opening !== null) && !overItem;

  // Every close goes through the door a Files tab's close uses, so what the item holds is sent before it goes.
  const closeOne = async (itemId: string): Promise<void> => {
    const item = view.items.find((i) => i.id === itemId);
    if (item) await closeThroughDoor(environmentId, sessionId, item).catch((error: unknown) => sayError(error, "Couldn't close the item", environmentId));
  };
  const close = (itemId: string): void => void closeOne(itemId);
  const closeMany = async (itemIds: readonly string[]): Promise<void> => {
    for (const id of itemIds) await closeOne(id);
  };
  // ⌘W with focus on the item's side closes the item shown, never the thread (lib/canvasClosePort.ts); anywhere in a subagent's view it goes Back.
  const closeShown = useRef(() => {});
  closeShown.current = () => (watching ? back(true) : shown ? close(shown.id) : undefined);
  useEffect(() => canvasClosePort.set(sessionId, () => closeShown.current()), [sessionId]);
  // The thread's own seat: its composer's + offers Open beside chat… (chrome/ComposerBar.tsx `BesideRow`). A pane with no thread is none.
  useEffect(() => {
    const root = split.rootRef.current;
    if (!root || onAsk) return;
    root.setAttribute("data-beside-seat", sessionId);
    return () => root.removeAttribute("data-beside-seat");
  }, [sessionId, onAsk, split.rootRef]);
  // A subagent's view marks the seat, so ⌘W from its column finds its Back.
  useEffect(() => {
    const root = split.rootRef.current;
    if (!root || !childId) return;
    root.setAttribute("data-watching", sessionId);
    return () => root.removeAttribute("data-watching");
  }, [sessionId, childId, split.rootRef]);
  const ask = (selection: CanvasSelection): void => {
    shell.selection(null);
    putChip(selection.chip);
  };

  const review = useLinkHeld(feeds.review && feeds.review.count > 0 ? feeds.review : null, environmentId);
  // While the window's link to the thread's computer is down, what asks that computer rests: opening a file, and a close, which sends what the item holds first.
  const down = !!useHostLinkDown(environmentId);
  const own = feeds.more ?? [];
  // A pillar's verbs for this item (canvas/itemVerbs.ts), after the pane's own rows and before Close.
  const verbs = shown ? itemVerbsFor(shown, shown.kind) : [];
  // The kind's own verbs first, then the verbs on every pending change, then the tab's. A subagent's view opens and closes nothing: the items are the thread's.
  const rows: MenuRow[] = [
    ...own.map((entry): MenuRow => ({ kind: "item", id: KIND_ROW + entry.id, label: entry.label, icon: entry.icon, disabled: entry.disabled })),
    ...(own.length > 0 ? ([{ kind: "sep" }] satisfies MenuRow[]) : []),
    ...(review
      ? ([
          ...(review.acceptHeld ? [] : ([{ kind: "item", id: "accept-all", label: "Accept all", icon: Check, disabled: review.held || review.verdictsHeld }] satisfies MenuRow[])),
          { kind: "item", id: "reject-all", label: "Reject all", icon: X, disabled: review.held || review.verdictsHeld },
          { kind: "sep" },
        ] satisfies MenuRow[])
      : []),
    // A pane with no thread (the Mail view's) holds what its mail opens, and nothing else.
    ...(onAsk || watching
      ? []
      : ([
          // The one picker over the job's things, the desktop's pick its last row (work/beside).
          { kind: "item", id: "open-beside", label: "Open…", icon: PanelLeft, disabled: down },
          { kind: "item", id: "google-open", label: "Open from Google…", icon: FolderOpen, disabled: down },
          { kind: "sep" },
        ] satisfies MenuRow[])),
    ...verbs.map((verb): MenuRow => ({ kind: "item", id: VERB_ROW + verb.id, label: verb.label, icon: verb.icon })),
    ...(verbs.length > 0 ? ([{ kind: "sep" }] satisfies MenuRow[]) : []),
    ...(watching
      ? []
      : ([
          { kind: "item", id: "close", label: "Close", icon: X, disabled: down },
          ...(view.items.length > 1 ? ([{ kind: "item", id: "close-others", label: "Close others", icon: X, disabled: down }] satisfies MenuRow[]) : []),
        ] satisfies MenuRow[])),
  ];
  // A menu that ends on a separator (a subagent's view: no Close after the verbs) ends on its last row.
  while (rows.at(-1)?.kind === "sep") rows.pop();
  const pick_ = (id: string): void => {
    if (!shown) return;
    if (down && (id === "open-beside" || id === "google-open" || id === "close" || id === "close-others")) return;
    const entry = id.startsWith(KIND_ROW) ? own.find((e) => KIND_ROW + e.id === id) : undefined;
    if (entry) {
      Promise.resolve()
        .then(() => entry.run())
        .catch((error: unknown) => sayError(error, `Couldn't ${entry.label.charAt(0).toLowerCase()}${entry.label.slice(1)}`, environmentId));
      return;
    }
    const verb = id.startsWith(VERB_ROW) ? verbs.find((v) => VERB_ROW + v.id === id) : undefined;
    if (verb) {
      Promise.resolve()
        .then(() => verb.run(shown, { environmentId }))
        .catch((error: unknown) => sayError(error, `Couldn't ${verb.label.charAt(0).toLowerCase()}${verb.label.slice(1)}`, environmentId));
      return;
    }
    // The review's verbs act in a subagent's view as in the thread's; opening and closing are the thread's alone.
    if (review && !review.held && !review.verdictsHeld && (id === "reject-all" || (id === "accept-all" && !review.acceptHeld))) {
      const accept = id === "accept-all";
      review[accept ? "accept" : "reject"]("all").catch((error: unknown) => sayError(error, accept ? "Couldn't accept the changes" : "Couldn't reject the changes", environmentId));
    }
    if (watching) return;
    if (id === "google-open") setPicking(true);
    if (id === "open-beside") openBesidePicker(sessionId);
    if (id === "close") close(shown.id);
    if (id === "close-others") void closeMany(view.items.filter((item) => item.id !== shown.id).map((item) => item.id));
  };

  // The view's tabs: an item where the pane holds one, else the record's ref under its kind's name until it is seated.
  const tabs: readonly CanvasTab[] = watching
    ? entries.map((e) => e.item ?? { id: REF_TAB + e.ref, kind: e.kind, title: names.find((n) => n.by === child?.id && n.ref === e.ref)?.title || kindDefOf(kinds, e.kind).label })
    : view.items;
  // A copy of another computer's file says so: quiet while its holder answers, the one line that names it while it does
  // not (work/watch/elsewhere.ts). Its line stands over the kind's own while the holder is away.
  // Asked through the subagent's thing; read by the item the pane shows, so Back keeps its line, no Share, no History.
  useSeatCopy(environmentId, child?.id ?? null, entry?.item ? entry.ref : null, entry?.item?.rev);
  const copy = useItemCopy(environmentId, shown?.id ?? null);
  // A copy read again mounts its body again, so each kind's own stamp sees the new file (a PDF's size and mtime).
  const reread = useReread(environmentId, shown?.id ?? null);
  const holder = useHolder(copy);
  const refusal = useItemRefused(environmentId, shown?.id ?? null);
  const copyLine = copy && shown ? elsewhereLine(copy, holder, () => retryItemCopy(environmentId, shown.id, holder), Date.now(), refusal) : null;
  const paneFeeds = copyLine ? { ...feeds, status: withCopyLine(feeds.status, copyLine) } : feeds;
  // The agents at work on the shown item, beside the people in its bar: in a subagent's view, not that subagent itself.
  const agents = shown ? barAgentsOf(environmentId, sessionId, shown.id, busy.get(shown.id) ?? [], feeds.presence.flatMap((p) => (p.hue ? [p.hue] : [])), child?.id ?? null) : [];
  const tabOf = (id: string): string | undefined => entries.find((e) => (e.item?.id ?? REF_TAB + e.ref) === id)?.ref;
  const selectedTab = watching ? (entry ? (entry.item?.id ?? REF_TAB + entry.ref) : null) : (shown?.id ?? null);
  const onSelect = (id: string): void => {
    if (!watching) return selectItem(sessionId, id);
    const ref = tabOf(id);
    if (ref) follow(pick(watching, ref, things, entries.find((e) => e.ref === ref)));
  };
  // Escape on the view's tab row goes Back; inside the file it stays the kind's.
  const tabKeys = (event: KeyboardEvent): void => {
    if (!watching || event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    back(true);
  };

  return (
    <>
      {picking ? (
        <Suspense fallback={null}>
          <PickDialog env={environmentId} sessionId={sessionId} onClose={() => setPicking(false)} />
        </Suspense>
      ) : null}
      <SplitShell
        hasBoard={board}
        collapsed={watching ? watching.folded : view.folded}
        onToggleChat={(open) => (watching ? setWatch(sessionId, fold(watching, !open, hasFile)) : setFolded(sessionId, !open))}
        splitState={split}
        // Under the thread's 360px and the item's 320px, the item keeps the pane and the open thread lies over it, under the tab row and its toggle.
        narrowFold
        chatToggle={chatToggle}
        held={watching ? undefined : held}
        lead={
          selectedTab ? (
            <div data-canvas-seat={sessionId} className="contents" onKeyDown={tabKeys}>
              {/* While the conversation is folded or lies over the file, Back leads the tab row, and only there. */}
              {watching ? <WatchBack onBack={back} className={watching.folded ? "me-0.5" : "me-0.5 hidden @max-[680px]/split:inline-flex"} /> : null}
              <CanvasTabs
                items={tabs}
                selected={selectedTab}
                detail={feeds.detail}
                onSelect={onSelect}
                busy={busyTabs}
                onClose={watching ? undefined : close}
                kinds={kinds}
                onReorder={watching ? undefined : (order) => void reorderItems(environmentId, sessionId, order).catch((error: unknown) => sayError(error, "Couldn't move the tab", environmentId))}
              />
              {watching && !watching.following ? (
                <FollowButton
                  onFollow={(byKey) => {
                    follow(rejoin(watching));
                    // By a key the button goes from under the focus: the tab the view now shows takes it.
                    if (byKey) requestAnimationFrame(() => split.rootRef.current?.querySelector<HTMLElement>("[data-view-lead] [role='tab'][aria-selected='true'], [data-view-lead] [data-canvas-title]")?.focus());
                  }}
                />
              ) : null}
            </div>
          ) : undefined
        }
        actions={
          shown ? (
            <CanvasMore rows={rows} onPick={pick_}>
              {TabEnd ? <TabEnd item={shown} source={shown.source} env={environmentId} state={kept} setState={keep} shell={shell} /> : null}
            </CanvasMore>
          ) : undefined
        }
        board={
          board ? (
            <>
              {shown ? (
                <CanvasPane key={reread ? `${shown.id}:${reread}` : shown.id} item={shown} environmentId={environmentId} feeds={paneFeeds} copy={!!copy} shell={shell} onAsk={ask} kinds={kinds} tabbed={tabs.length > 1} agents={agents} />
              ) : entry ? (
                // A thing with no item yet: the pane asks for its tab, over its kind's bones.
                <Unseated
                  key={entry.ref}
                  env={environmentId}
                  child={child!.id}
                  entry={entry}
                  name={names.find((n) => n.by === child!.id && n.ref === entry.ref)?.title}
                  kinds={kinds}
                  onSeated={(item) => {
                    setSeated((was) => new Map(was).set(entry.ref, item.id));
                    showOpened(sessionId, item);
                  }}
                />
              ) : null}
              {opening ? <OpeningState opening={opening} docked={shown !== null} /> : null}
            </>
          ) : null
        }
        chat={
          <>
            {/* The thread's own view, kept mounted under a subagent's so Back finds it as he left it. */}
            <div
              data-thread-own
              inert={child ? true : undefined}
              className={`flex min-h-0 min-w-0 flex-1 flex-col ${child ? "invisible absolute inset-0" : fading ? "z-fade-in" : ""}`}
              onAnimationEnd={(event) => (event.target === event.currentTarget ? setFading(false) : undefined)}
            >
              <ItemBeside value={beside}>{children}</ItemBeside>
            </div>
            {watch ? watch.column(back) : null}
          </>
        }
      />
    </>
  );
}

/** Whether the seat is too narrow for the item and the thread side by side (`NARROW_FOLD`), read before paint. */
function useNarrowSeat(ref: RefObject<HTMLDivElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (): void => {
      const { width } = el.getBoundingClientRect();
      if (width > 0) setNarrow(width < NARROW_FOLD);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return narrow;
}

const subscribeMetas = (listener: () => void): (() => void) => sessionStore.onMetaChange(() => listener());

/**
 * A thing a subagent touched that the pane holds no item of (a sheet written by path, a document the LifeOS add-on
 * made): shown, it asks its host for a tab (`work.watch.seat`, under the subagent's id, whose record names it). While
 * the tab is made the pane's 36px "Opening <name>" row stands over the kind's bones; a refusal (the tab cap's sentence
 * among them) is the kind's own failed `Empty` with Retry.
 */
function Unseated({ env, child, entry, name, kinds, onSeated }: { env: string; child: string; entry: WatchEntry; name: string | undefined; kinds: Record<CanvasKind, CanvasKindDef>; onSeated(item: CanvasItem): void }) {
  const [failed, setFailed] = useState<{ why: string } | null>(null);
  const [tries, setTries] = useState(0);
  const seated = useRef(onSeated);
  useEffect(() => {
    seated.current = onSeated;
  });
  useEffect(() => {
    let live = true;
    setFailed(null);
    askSeat(env, child, entry.ref).then(
        (answer) => live && seated.current(answer.item),
        (error: unknown) => live && setFailed({ why: error instanceof Error ? error.message : String(error) }),
      );
    return () => {
      live = false;
    };
  }, [env, child, entry.ref, tries]);
  // A file no kind of a thread shows is not helped by asking again: the host's sentence stands alone.
  if (failed) return <OpenFailed kind={entry.kind} name={name} why={failed.why} onRetry={NO_VIEWER.test(failed.why) ? undefined : () => setTries((n) => n + 1)} />;
  return (
    <div data-watch-unseated={entry.ref} className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="min-h-0 flex-1 overflow-hidden">{kindDefOf(kinds, entry.kind).bones?.(null) ?? <ItemSkeleton />}</div>
      <OpeningState opening={{ name: name ?? `this ${kindNoun(entry.kind)}`, sent: 0, total: 0 }} docked />
    </div>
  );
}

/** The host's words for a file no kind of a thread shows (work/files/handle.ts `noThreadViewer`). */
const NO_VIEWER = / has no viewer beside a chat\./;

/** An upload under this size opens with the spinner alone: it is over before a bar would mean anything. */
export const BAR_FROM_BYTES = 4 * 1024 * 1024;

/**
 * A file from outside on its way into the pane: the spinner and its name, the upload's bar once it is big enough to take
 * a while, and Cancel. In an empty pane it is the pane's one content, centred; beside an item it is a 36px row at the
 * pane's foot, under the item, so the item stays readable while a big file goes up.
 */
function OpeningState({ opening, docked }: { opening: Omit<Opening, "cancel"> & { cancel?: () => void }; docked: boolean }) {
  const { name, sent, total, cancel } = opening;
  const what = (
    <span aria-live="polite" className={`flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground ${docked ? "flex-1" : ""}`}>
      <Spinner className="size-3.5 shrink-0" />
      <span className="truncate">Opening {name}</span>
    </span>
  );
  const bar = total >= BAR_FROM_BYTES ? <Progress value={(sent / total) * 100} aria-label={`Uploading ${name}`} className={docked ? "w-24 shrink-0" : "w-full"} /> : null;
  const stop = cancel ? (
    <Button variant="ghost" size="xs" onClick={cancel}>
      Cancel
    </Button>
  ) : null;
  return docked ? (
    <div data-file-opening className="flex h-9 shrink-0 items-center gap-3 border-t border-border bg-background pr-2 pl-3">
      {what}
      {bar}
      {stop}
    </div>
  ) : (
    <div data-file-opening className="grid min-h-0 flex-1 place-items-center">
      <div className="flex w-64 max-w-[calc(100%-32px)] flex-col items-center gap-3">
        {what}
        {bar}
        {stop}
      </div>
    </div>
  );
}
