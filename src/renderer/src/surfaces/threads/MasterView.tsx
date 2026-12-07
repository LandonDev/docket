import { defaultRangeExtractor, measureElement, useVirtualizer, type Range, type Virtualizer, type VirtualizerOptions } from "@tanstack/react-virtual";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { linkMay, useLinkMay } from "../../lib/linkMayCore";
import { useGraceEnd, useHostHeld } from "../../lib/connection/degraded";
import { hostsHeld } from "../../chrome/hostOffline";
import { ConfirmDialog } from "../../chrome/ConfirmDialog";
import { RowsContextMenu, RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { HeldTip } from "../../components/heldTip";
import { useThreadMenu } from "../../chrome/useThreadMenu";
import { MoreHorizontal, PanelLeft, Plus } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Toggle } from "../../components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { usePaneVisible } from "../../hooks/paneVisibility";
import { useSlowClock } from "../../lib/turnClock";
import { registry } from "../../lib/connection";
import { boardPaintLine } from "../../lib/firstPaint";
import { useEnvironments, useEnvironmentStatuses } from "../../lib/connection/status";
import * as commands from "../../lib/tcserver/commands";
import type { SessionMeta } from "../../lib/tcserver/types";
import { PAUSE_ALL_BODY, requestThreadBatch, resourcesHeldBy, type BatchAction } from "../../lib/threadBatch";
import { selectionFor } from "../../lib/threadBatchSelection";
import { modKey } from "../../lib/keys";
import { cn } from "../../lib/cn";
import { actionFailed } from "../../lib/threadActionToast";
import { useProjects, useWorkspaces } from "../../lib/tcserver/workspaces";
import { useMetaById } from "../../lib/threads/agents";
import { rightPanel } from "../../lib/rightPanel";
import { sessionStore, useSessionMetasWhen } from "../../lib/tcserver/store";
import { COLUMN_GUTTER_CLASS, chatOf, columnClass, heldRowOf } from "./chatSlots";
import { ArchiveBatchDialog } from "./master/ArchiveBatchDialog";
import { BatchAddDialog } from "./master/BatchAddDialogs";
import type { BatchState, NeedsYou } from "@server/shared/contract-batch";
import { boardItems, clockOf, keptLimitRows, limitRowsOf, limitStopOf, needsLine, openNeeds, runAgainWords, stepRowsOf, stickyHeader, type BoardItem as ListItem, type LimitRow, type LimitTarget } from "./master/boardModel";
import { limitLinesOf, limitPressLabel, type LimitPress } from "@server/shared/limitStrip";
import { limitHostOf, runLimitPressAt } from "../../lib/limitPress";
import { useSessionMetasWhere } from "../../lib/tcserver/metaSelect";
import { resetClock } from "../../lib/resetClock";
import { FoldLine, GroupHeading, StatusHead, StatusStrip, type BoardMode } from "./master/boardParts";
import { LimitRowView, NeedRow, StepRow, type LimitFix } from "./master/BoardRows";
import { EACH_FIELD, EACH_TITLE, ORDER_ANOTHER, ORDER_END_REVIEW, anotherWords, eachLabel, eachWords, endReviewWords, endReviewsBody, limitMenuRow, limitPressOf, orderMenuRows, rowOrders, withOrders, type EachKind, type OrderThread } from "./master/boardOrders";
import { NO_SELECTION, pick as pickRow, pickAll, prune, selectedWords, selectionCounts, selectionScope, stepFrom, type PickHow, type Selection } from "./master/boardSelection";
import { OrderDialog } from "./master/OrderDialog";
import { SelectionBar } from "./master/SelectionBar";
import { useBoardView, useLookedAt } from "./master/boardView";
import { MasterRulesDialog } from "./master/MasterRulesDialog";
import { taskFoldKey, taskFoldOpen } from "./master/taskFold";
import { Timeline } from "./master/Timeline";
import { useTimeline } from "./master/useTimeline";
import { modelMarkName, modelMarkTip } from "./ModelMark";
import { addMenuItems, adoptCandidates, batchThreadId, boardMenuItems, doneRows, pairedProjectIds, pausableRows, pausedRows, selectionMenuItems, selectionPick, type ArchiveWhich } from "./master/boardActions";
import { ChildPane } from "./master/ChildPane";
import { MasterRow, type RowMenu, type SelectedAs } from "./master/MasterRow";
import { RowBoundary } from "./master/RowBoundary";
import { barShape, boardLine } from "./master/rowBody";
import { liveSteps } from "./master/steps";
import { NewPassDialog } from "./master/NewPassDialog";
import { AgentSummaryContext } from "./master/agentSummary";
import {
  archiveBatch,
  BoardDigestContext,
  boardShown,
  hostDown,
  rowHost,
  rowModels,
  setBatchRules,
  stopBatchStep,
  useBatchStep,
  useMasterModel,
  useMasterStatus,
  type BatchHolder,
  type BoardDigests,
  type BoardLayout,
  type BoardRowRef,
  type MasterRowModel,
  type RowHost,
} from "./master/useMasterModel";
import { NARROW_FOLD, SplitShell, useShellWidth, useSplit } from "./SplitShell";
import type { ThreadViewProps } from "./ThreadView";
import { useChatFold } from "../../lib/chatFold";
import { ChunkBoundary } from "../../lib/lazyChunk";
import { tagRendererError } from "../../lib/rendererErrors";
import { blockedReason } from "@shared/batchWords";
import { nameInLine } from "../../lib/hostWords";

/**
 * A master thread (CLAUDE.md "Master threads", docs/LAYOUT.md "Master"):
 * the batch board on the left, the master's own chat on the right on the
 * SplitShell recipe, the chat folding from the header toggle as elsewhere
 * and the board from the one beside it.
 *
 * The board's head is the master's status in its own words with its age,
 * and one switch: Threads, Timeline. Threads is the batch in four groups
 * (boardModel.ts): Needs you, Working, Waiting, Landed, each heading kept at
 * the list's top while its rows pass under it. The rows are the batch's
 * children on every host the renderer knows, a step of the batch while it
 * runs or once it failed, what the master raised for him, and a model's
 * limit. Timeline is what happened, newest first (Timeline.tsx). A board
 * 1040px wide or more shows both side by side and no switch. Folded, the
 * board gives the pane to the chat and its status sits above the composer
 * with the way back.
 *
 * A row opens its thread's full view in the whole pane with one Back
 * control (Escape and ⌘↩ too); the board comes back at the scroll it was
 * left at. A right-click on a row, or on a subagent line under it, opens
 * that thread's menu (lib/threadMenu.ts): New pass… first, a dialog with
 * the thread's own composer (NewPassDialog), then Open and the thread's
 * rows as every surface has them (chrome/useThreadMenu.tsx). The board
 * comes with the batch (`boardShown`): while the batch has a row, a step
 * runs or the master has raised something for him. Until then, and again
 * once the batch empties, the master is its transcript alone, as any
 * thread; its thread menu holds New batch thread… and Add existing thread…
 * meanwhile. A board that arrives live opens the chat and fades in
 * (SplitShell); one that leaves goes at once.
 *
 * The board paints from one `batch.board` answer (useMasterModel) and
 * mounts only the rows on screen: the list is virtualized with the group
 * headings as their own rows, each row memoized on its own data. The head
 * reads the status alone, a step's row that step alone, so a push renders
 * the one thing it changed. Its first complete paint is reported once per
 * open as `board-paint master=<id> n=<rows> ms=<since mount> answer=<ms>
 * render=<ms>` (stall.report): the wait for `batch.board`'s first answer,
 * then the answer to the paint.
 *
 * The orders he types most are presses (master/boardOrders.ts): each sends
 * the master one message in his name, and the master acts. End review and
 * land and Start another like this… are in a row's menu, End review and
 * land for every thread in a round shows on the Working heading, Plan
 * each… and Build each… are in the + menu. Rows are selected with ⌘ and
 * Shift, by click or from the keyboard (master/boardSelection.ts); while
 * any is, the board's foot is the fleet switches over them
 * (master/SelectionBar.tsx).
 *
 * The master's own subagents (spawn_agent, not its batch) sit where every
 * thread's do: the right panel's Agents section and the pulse line above
 * the composer. They are never board rows.
 */

/** The children Pause all would reach: a running turn anywhere in their
 *  tree, by the fleet switches' rule (lib/threadBatch.ts). */
export function pausable(children: readonly SessionMeta[]): SessionMeta[] {
  return pausableRows(children.map((meta) => ({ meta }))).map((r) => r.meta);
}


type BoardItem = ListItem<BoardRowRef>;

/** One board row in its boundary, memoized on its own data: a board render
 *  (a row joining, a menu opening) leaves an unchanged row, its boundary
 *  and its chunk attempt alone. */
const BoardRow = memo(function BoardRow({
  masterId,
  ...row
}: { masterId: string } & Omit<ComponentProps<typeof MasterRow>, "masterId">) {
  return (
    <RowBoundary threadId={masterId} rowId={row.rowRef.id} titleOf={() => sessionStore.metaOf(row.rowRef.id)?.title ?? row.rowRef.fallback?.title}>
      <MasterRow masterId={masterId} {...row} />
    </RowBoundary>
  );
});

/** What the rows that are not threads ask of the batch: each goes to the master's host; one a key may not use is absent. */
type BatchPresses = {
  stopStep?: (stepId: string) => Promise<unknown>;
  rerun?: (stepId: string) => Promise<unknown>;
  dismiss?: (id: string) => void;
  reply: () => void;
  resume: (limit: LimitRow) => Promise<unknown>;
  /** The master's host away: the presses are held, this their tooltip. */
  held: string | null;
};

/** What the list asks of the selection: a pick, every row, none. Stable for the board's life. */
type BoardSelect = {
  pick: (key: string, how: PickHow, from?: string) => void;
  all: () => void;
  clear: () => void;
};

/** A step's row on the step alone: a log line renders nothing else on the board. */
const LiveStepRow = memo(function LiveStepRow({ holder, stepId, presses }: { holder: BatchHolder; stepId: string; presses: BatchPresses }) {
  const step = useBatchStep(holder, stepId);
  const land = useSyncExternalStore(holder.subscribe, () => holder.get().rules.land);
  const rules = useMemo(() => ({ land }), [land]);
  if (!step) return null;
  return <StepRow step={step} rules={rules} onStop={presses.stopStep} onRerun={presses.rerun} held={presses.held} />;
});

/** The half-minute clock while the pane shows: a row's age is whole minutes. */
const useBoardNow = (): number => useSlowClock(usePaneVisible()) || Date.now();

const LiveNeedRow = memo(function LiveNeedRow({ need, presses }: { need: NeedsYou; presses: BatchPresses }) {
  const now = useBoardNow();
  return <NeedRow need={need} clock={clockOf(need.at, now)} onReply={presses.reply} onDismiss={presses.dismiss} held={presses.held} />;
});

const LiveLimitRow = memo(function LiveLimitRow({ limit, presses, hostOf }: { limit: LimitRow; presses: BatchPresses; hostOf: (environmentId: string) => RowHost | null }) {
  // Resume asks each thread's own host: a key that may not resume on one of them gets no press, and the press is held
  // while one is away (read with the row's render, as a thread row reads its own).
  // Resume is sent where the store holds each thread: a row with a thread it does not hold, or holds on another host
  // than the batch lists (it moved), gets no press rather than one sent to the wrong computer.
  const routed = limit.threads.every((t) => limitHostOf(t.id) === t.environmentId);
  const resume = routed && limit.hosts.every((host) => linkMay(host, "session.resume")) ? presses.resume : undefined;
  const away = limit.hosts.map(hostOf).find((host) => host?.offline);
  // A thread on the master's own host (`hostOf` names only the others) is held as every press there is.
  const own = limit.hosts.some((host) => !hostOf(host)) ? presses.held : null;
  // A limit the hosts stamped takes the limits strip's presses, each over the threads it would move, on the host the
  // batch lists each on: only the hosts this key may operate, and of those only the ones that answer now. With none
  // of them up the press is held and says whose link it waits for; the other press is not. A row with no stamp
  // keeps Resume. `hostOf` is new when a link opens, drops or changes its key, which reads all of this again.
  const fixes = useMemo((): LimitFix[] => {
    if (!limit.targets) return resume ? [{ label: limit.ids.length > 1 ? "Resume all" : "Resume", run: () => resume(limit), held: away ? `${away.name} is offline` : own }] : [];
    const heldAt = (environmentId: string): string | null => {
      const host = hostOf(environmentId);
      return host ? (host.offline ? `${host.name} is offline` : null) : presses.held;
    };
    return (["resume", "fallback"] as const).flatMap((press) => {
      const allowed = limit.targets![press].filter((t) => linkMay(t.environmentId, "session.batch"));
      if (allowed.length === 0) return [];
      const up = allowed.filter((t) => !heldAt(t.environmentId));
      const reach = up.length > 0 ? up : allowed;
      return [{ label: limitPressLabel(press, reach.length, limit.ids.length), run: () => runLimitPressAt(press, reach), held: up.length > 0 ? null : heldAt(allowed[0].environmentId) }];
    });
  }, [resume, limit, hostOf, presses.held, away, own]);
  const now = useBoardNow();
  return <LimitRowView limit={limit} clock={clockOf(limit.since, now)} fix={fixes[0]} also={fixes[1]} />;
});

const LIMIT_PRESSES: readonly LimitPress[] = ["resume", "fallback"];

/** Where a selected row stands among its neighbours in the list: a run of selected rows is one block. */
function selectedAs(items: readonly BoardItem[], index: number, keys: ReadonlySet<string>): SelectedAs | false {
  const on = (i: number): boolean => {
    const item = items[i];
    return item?.kind === "thread" && keys.has(item.row.id);
  };
  if (!on(index)) return false;
  const above = on(index - 1);
  const below = on(index + 1);
  return above && below ? "mid" : above ? "last" : below ? "first" : "only";
}

/** The threads of the Working group in a review round (boardOrders.ts `rowOrders`), in the board's order. */
function reviewRows(layout: BoardLayout, digests: BoardDigests): BoardRowRef[] {
  return layout.rows.filter((row) => {
    if (row.group !== "working") return false;
    const meta = sessionStore.metaOf(row.id) ?? row.fallback;
    return !!meta && rowOrders(meta, row.group, digests.get(row.id).state).endReview;
  });
}

/**
 * End reviews and land for every Working thread in a round, on the Working
 * heading: shown on the heading's hover and on the keyboard's focus, and
 * only while two or more are in a round (one thread's press is in its own
 * row's menu, where it says which thread). It reads the digests itself, so
 * a round starting draws this and nothing else.
 */
const EndReviews = memo(function EndReviews({ layout, digests, held, onPress }: { layout: BoardLayout; digests: BoardDigests; held: string | null; onPress: () => void }) {
  const count = useSyncExternalStore(digests.subscribe, () => reviewRows(layout, digests).length);
  if (count < 2) return null;
  return (
    <HeldTip held={held}>
      <Button variant="ghost" size="xs" disabled={!!held} onClick={onPress} data-end-reviews>
        End reviews and land
      </Button>
    </HeldTip>
  );
});

/** A group heading is 32px, its words on the last 16px with 4px under them;
 *  the first one 28px. A live row is 48px (MasterRow), 64px with a task
 *  bar (its status line sits under the bar), a Waiting or Landed row 32px, and 20px a task more with its list open (the compact
 *  TaskRows, 2px above and under); a running step's row holds its console
 *  under it; rows sit flush. */
const HEADER_PX = 32;
const FIRST_HEADER_PX = 28;
const ROW_PX = 48;
/** A row with a task bar: the bar's line, then its status line under it. */
const BAR_ROW_PX = 64;
const STATUS_LINE_PX = 16;
const DENSE_ROW_PX = 32;
const FOLD_PX = 28;
const TASK_ROW_PX = 20;
const TASK_FOLD_PAD_PX = 4;
const CONSOLE_PX = 136;

/** Row sizes come from the ResizeObserver (WorkspaceSessions' rule): a row
 *  mounting while the list scrolls keeps its cached or estimated size
 *  instead of reading a rect, which would force a layout per new row. */
const measureRow: VirtualizerOptions<HTMLDivElement, HTMLDivElement>["measureElement"] = (node, entry, instance) => {
  if (entry) return measureElement(node, entry, instance);
  const index = instance.indexFromElement(node);
  return instance.measurementsCache[index]?.size ?? instance.options.estimateSize(index);
};

/**
 * The board's rows, virtualized, with the scroller they scroll in. The
 * virtualizer re-renders the component that holds it, through flushSync,
 * whenever its range or its `isScrolling` moves (as a scroll starts and
 * rests, and at every row a long board's window gains or drops): held here,
 * that re-renders this list and its group headings, the rows staying as
 * they are (BoardRow), never the board, its head and chat.
 *
 * The heading of the group at the list's top stays there: the range always
 * holds it (`stickyHeader`), drawn `sticky` in the flow where every other
 * item is placed by its offset.
 */
const BoardList = memo(function BoardList({
  items,
  scroller,
  savedScroll,
  estimateSize,
  api,
  masterId,
  holder,
  needs,
  landed,
  blockedOf,
  hostOf,
  onOpen,
  onFold,
  menu,
  presses,
  selected,
  select,
  workingAction,
}: {
  items: BoardItem[];
  /** The board's scroller, drawn here, so the virtualizer finds it attached in its first layout effect. */
  scroller: RefObject<HTMLDivElement | null>;
  savedScroll: RefObject<number>;
  estimateSize: (index: number) => number;
  /** The virtualizer, for the board's return from a child (MasterBoardView). */
  api: RefObject<Virtualizer<HTMLDivElement, HTMLDivElement> | null>;
  masterId: string;
  holder: BatchHolder;
  needs: ReadonlyMap<string, NeedsYou>;
  /** Whether the batch has landed the row's branch. */
  landed: (row: BoardRowRef) => boolean;
  blockedOf: (row: BoardRowRef) => string | null;
  hostOf: (environmentId: string) => RowHost | null;
  onOpen: (id: string, focus?: boolean) => void;
  onFold: (fold: "queue" | "landed") => void;
  menu: RowMenu;
  presses: BatchPresses;
  /** The selected rows, by the id of the thread each shows. */
  selected: ReadonlySet<string>;
  select: BoardSelect;
  /** The Working heading's press (End review and land for every thread in a round). */
  workingAction?: ReactNode;
}) {
  const getItemKey = useCallback((i: number) => items[i]?.key ?? i, [items]);
  const order = useMemo(() => threadKeys(items), [items]);
  // The heading that stays on top, set as the virtualizer reads its range.
  const sticky = useRef(0);
  const rangeExtractor = useCallback(
    (range: Range) => {
      sticky.current = stickyHeader(items, range.startIndex);
      return [...new Set([sticky.current, ...defaultRangeExtractor(range)])].sort((a, b) => a - b);
    },
    [items],
  );
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize,
    getItemKey,
    rangeExtractor,
    overscan: 6,
    gap: 0,
    initialOffset: () => savedScroll.current,
    measureElement: measureRow,
  });
  useLayoutEffect(() => {
    api.current = virtualizer;
    return () => {
      api.current = null;
    };
  }, [api, virtualizer]);
  const shown = virtualizer.getVirtualItems();
  // While rows are selected the bar floats over the list's foot: the list keeps 56px under its last row (the Files
  // place's rule), and a row brought into view stops above the bar. The row the keyboard stands on when the bar
  // arrives is brought clear of it.
  const selecting = selected.size > 0;
  useLayoutEffect(() => {
    if (!selecting) return;
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.dataset.boardKey !== undefined && scroller.current?.contains(at)) at.scrollIntoView?.({ block: "nearest" });
  }, [selecting, scroller]);
  // The keyboard on a row itself (a control inside one keeps its keys): the arrows walk the threads, Shift takes the
  // run with them, ⌘A takes every row. Nothing here animates: a key is answered in the same frame.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const row = e.target instanceof HTMLElement && e.target.dataset.boardKey !== undefined ? e.target : null;
    if (!row || !e.currentTarget.contains(row)) return;
    const key = row.dataset.boardKey!;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (modKey(e) || e.altKey) return;
      e.preventDefault();
      const next = stepFrom(order, key, e.key === "ArrowDown" ? 1 : -1);
      if (!next) return;
      if (e.shiftKey) select.pick(next, "run", key);
      const land = (el: HTMLElement) => {
        el.focus({ preventScroll: true });
        el.scrollIntoView?.({ block: "nearest" });
      };
      const find = () => e.currentTarget.querySelector<HTMLElement>(`[data-board-key="${CSS.escape(next)}"]`);
      const there = find();
      if (there) return land(there);
      // Past the rendered window: bring it in, and focus it once it is drawn.
      const scrollerEl = e.currentTarget;
      virtualizer.scrollToIndex(items.findIndex((item) => item.kind === "thread" && item.row.id === next), { align: "auto" });
      requestAnimationFrame(() => {
        const drawn = scrollerEl.querySelector<HTMLElement>(`[data-board-key="${CSS.escape(next)}"]`);
        if (drawn) land(drawn);
      });
    } else if (modKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      select.all();
    }
  };
  return (
    <div
      ref={scroller}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        // Where the list stood, for its return from a child or from the timeline.
        savedScroll.current = e.currentTarget.scrollTop;
      }}
      className={cn("min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-1", selecting ? "scroll-pb-14 pb-14" : "pb-2")}
      data-board-scroller
    >
      <RowsContextMenu
        label="Thread actions"
        lazyMount
        rowsFor={(id) => (id ? menu.rowsFor(id) : null)}
        onPick={(pick, id) => id && menu.onPick(id, pick)}
        onOpenChange={(open, id) => id && menu.onOpenChange(id, open)}
      >
        {/* The board pane: a size container, so a bar's 35% and a title's 32% read the same pane on every row. */}
        <div className="@container relative w-full" style={{ height: virtualizer.getTotalSize() }} data-board-pane>
          {shown.map((v) => {
            const item = items[v.index];
            if (!item) return null;
            const stuck = item.kind === "header" && v.index === sticky.current;
            return (
              <div
                key={v.key}
                data-index={v.index}
                data-group={item.kind === "thread" ? item.row.group : item.kind === "header" || item.kind === "step" ? item.group : undefined}
                ref={virtualizer.measureElement}
                className={stuck ? "sticky top-0 z-10 w-full" : "absolute top-0 left-0 w-full"}
                style={stuck ? undefined : { transform: `translateY(${v.start}px)` }}
              >
                {item.kind === "header" ? (
                  <GroupHeading label={item.label} id={item.group} first={v.index === 0} action={item.group === "working" ? workingAction : undefined} />
                ) : item.kind === "thread" ? (
                  <BoardRow
                    masterId={masterId}
                    rowRef={item.row}
                    landed={landed(item.row)}
                    blocked={blockedOf(item.row)}
                    host={hostOf(item.row.environmentId)}
                    dense={item.dense}
                    fresh={item.fresh}
                    selected={selectedAs(items, v.index, selected)}
                    onSelect={select.pick}
                    onOpen={onOpen}
                    menu={menu}
                  />
                ) : item.kind === "step" ? (
                  <LiveStepRow holder={holder} stepId={item.stepId} presses={presses} />
                ) : item.kind === "need" ? (
                  needs.has(item.id) ? (
                    <LiveNeedRow need={needs.get(item.id)!} presses={presses} />
                  ) : null
                ) : item.kind === "limit" ? (
                  <LiveLimitRow limit={item.limit} presses={presses} hostOf={hostOf} />
                ) : (
                  <FoldLine label={item.label} open={item.open} name={item.fold} onToggle={() => onFold(item.fold)} />
                )}
              </div>
            );
          })}
        </div>
      </RowsContextMenu>
    </div>
  );
});

/** The threads the list shows, top to bottom, by id: what a selection is made over. */
const threadKeys = (items: readonly BoardItem[]): string[] => items.flatMap((item) => (item.kind === "thread" ? [item.row.id] : []));

/** This window's slot for a host as the host's own id: what the host and its master write in `<env>:<id>`. */
const hostId = (slot: string): string => sessionStore.hostIdOf(slot);
/** A host named by a row, as this window's slot for it: the batch's list names a machine by its own id, the link by its slot. */
const slotOf = (environmentId: string): string => sessionStore.attachedEnvironmentFor(environmentId) ?? environmentId;

/** The head on the status alone: a new line, its age and the stale look render nothing else. */
const LiveHead = memo(function LiveHead({
  holder,
  mode,
  both,
  onMode,
  onAsk,
  held,
}: {
  holder: BatchHolder;
  mode: BoardMode;
  both: boolean;
  onMode: (mode: BoardMode) => void;
  onAsk?: () => Promise<unknown>;
  held: string | null;
}) {
  const status = useMasterStatus(holder);
  const { loaded, failed } = useSyncExternalStore(holder.subscribe, holder.answered);
  const now = useBoardNow();
  return <StatusHead status={status} now={now} mode={mode} both={both} onMode={onMode} onAsk={onAsk} held={held} loaded={loaded} failed={failed} onRetry={holder.retry} />;
});

/** The timeline in its scroller, read only while it shows and nothing covers it. */
const TimelinePane = memo(function TimelinePane({
  holder,
  masterId,
  environmentId,
  onOpen,
  openable,
  active,
  className,
}: {
  holder: BatchHolder;
  masterId: string;
  environmentId: string;
  onOpen: (sessionId: string) => void;
  /** The threads a fact may open, by either form of their id. */
  openable: ReadonlyMap<string, string>;
  /** False while the chat lies over the board: nothing is read behind it. */
  active: boolean;
  className: string;
}) {
  const status = useMasterStatus(holder);
  const { store, state } = useTimeline(holder, masterId, environmentId, active);
  const earlier = useCallback(() => void store.older(), [store]);
  const retry = useCallback(() => void store.head(), [store]);
  const now = useBoardNow();
  return (
    <div className={className} data-timeline-pane>
      <Timeline state={state} shownAt={status?.at} now={now} onEarlier={earlier} onRetry={retry} onOpen={onOpen} openable={openable} />
    </div>
  );
});



/** The folded board's stand-in above the composer, on the status and what needs him alone. */
const LiveStrip = memo(function LiveStrip({ holder, needsOf, onShow }: { holder: BatchHolder; needsOf: () => string; onShow: () => void }) {
  const status = useMasterStatus(holder);
  // The names are the threads' titles in the store and the steps' in the batch: read with both, so a rename shows
  // while the board is folded.
  const subscribe = useCallback(
    (listener: () => void) => {
      const offMeta = sessionStore.onMetaChange(listener);
      const offBatch = holder.subscribe(listener);
      return () => {
        offMeta();
        offBatch();
      };
    },
    [holder],
  );
  const needs = useSyncExternalStore(subscribe, needsOf);
  const now = useBoardNow();
  return <StatusStrip status={status} needs={needs} now={now} onShow={onShow} />;
});

/** From this width the board shows its rows and its timeline side by side. */
export const WIDE_BOARD_PX = 1040;

/** Whether the element is at least `min` wide, moving only as it crosses; false while there is none. */
function useWide(el: HTMLElement | null, min: number): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") {
      setWide(false);
      return;
    }
    const read = () => setWide(el.clientWidth >= min);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, min]);
  return wide;
}

// What Run again sends the master (the step starts through its own tools and its chat says what it did): boardModel.ts, shared with the Masters page.
export { runAgainWords };

/** What Ask sends the master for a stale status: his message, as if typed. */
export const ASK_STATUS = "Update your status now: one sentence, what is happening and the one thing you need from me, if any.";

/** The board's first complete paint, once per open, to this machine's stall log. */
function reportBoardPaint(line: string): void {
  try {
    void registry
      .primary()
      .request("stall.report", { line })
      .catch(() => undefined);
  } catch {
    // No local link yet (web mode before connect): the report is a nicety.
  }
}

/**
 * The board in its own boundary: a board that throws (its model, a row
 * outside its RowBoundary, the head) leaves the master as its transcript
 * alone under one line with Retry, so the chat, its composer and the rail
 * stay usable; the error's stalls.log line ends `thread=<id> view=master`.
 * Retry mounts the board afresh.
 */
export function MasterView(props: ThreadViewProps) {
  const id = props.session.id;
  return (
    <ChunkBoundary
      name={`master-board.${id}`}
      fallback={null}
      onRetry={() => {}}
      onError={(error) => tagRendererError(error, { thread: id, view: "master" })}
      failed={(retry) => <BoardFailed renderChat={props.renderChat} onRetry={retry} />}
    >
      <MasterBoardView {...props} />
    </ChunkBoundary>
  );
}

/** The master as ChatView draws a thread, under the load line's grid: the line, then Retry. */
export function BoardFailed({ renderChat, onRetry }: Pick<ThreadViewProps, "renderChat"> & { onRetry: () => void }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col [contain:layout_style]" data-board-failed>
      {/* The column's gutter outside and the column inside, as NoRowsLine: the words start on the transcript's text edge. */}
      <div className={`${COLUMN_GUTTER_CLASS} mt-2 shrink-0`}>
        <div role="alert" className={`${columnClass()} flex h-6 items-center gap-2 text-xs text-muted-foreground`}>
          <span className="min-w-0 flex-1 truncate">Couldn't load the board</span>
          {/* Retry's word ends on the column's edge (-me-2 takes the button's own inset back). */}
          <Button variant="ghost" size="xs" className="-me-2 shrink-0" onClick={onRetry}>
            Retry
          </Button>
        </div>
      </div>
      {renderChat()}
    </div>
  );
}

/** A title-bar menu of the board: held in place, the link's words its tooltip, while the master's host is away. */
function BoardMenu({ label, icon, held, rows, onPick, onOpenChange }: { label: string; icon: ReactElement; held: string | null; rows: () => MenuRow[]; onPick: (id: string) => void; onOpenChange: (open: boolean) => void }) {
  if (held)
    return (
      <HeldTip held={held}>
        <Button variant="ghost" size="icon-sm" aria-label={label} disabled>
          {icon}
        </Button>
      </HeldTip>
    );
  return (
    <RowsMenu
      label={label}
      tip={{ label }}
      trigger={
        <Button variant="ghost" size="icon-sm" aria-label={label}>
          {icon}
        </Button>
      }
      rows={rows}
      onPick={onPick}
      onOpenChange={onOpenChange}
    />
  );
}

/** The selection bar over the rows as they stand: what each switch would reach, and whether their hosts answer. */
function LiveSelectionBar({ count, chosen, view, onAction, onClear }: { count: number; chosen: readonly MasterRowModel[]; view: Pick<BatchState, "done" | "blocked">; onAction: (action: BatchAction) => void; onClear: () => void }) {
  const held = hostsHeld([...new Set(chosen.map((r) => slotOf(r.meta.environmentId)))]);
  return <SelectionBar count={count} counts={selectionCounts(chosen, view, hostId)} held={held} onAction={onAction} onClear={onClear} />;
}

/** Start another like this…: his one line as the task of a thread like the row's (boardOrders.ts `anotherWords`). */
function AnotherDialog({ id, layout, masterEnv, onSend, onClose }: { id: string; layout: BoardLayout; masterEnv: string; onSend: (text: string) => Promise<unknown>; onClose: () => void }) {
  // Read once, as the dialog opens: the thread it names is the one he pressed on, whatever the row does meanwhile.
  const [like] = useState(() => {
    const ref = layout.rows.find((r) => r.id === id);
    const meta = sessionStore.metaOf(id) ?? ref?.fallback;
    if (!ref || !meta) return null;
    const plan = ref.planId ? sessionStore.metaOf(ref.planId) : null;
    return {
      id: batchThreadId({ id, environmentId: ref.environmentId }, { environmentId: masterEnv }, hostId),
      title: plan?.title || meta.title || "",
      type: meta.threadType ?? "chat",
      model: modelMarkTip(meta),
    };
  });
  if (!like) return null;
  return (
    <OrderDialog
      title={`Start another like ${like.title || "this thread"}`}
      label="Task"
      confirmLabel={() => "Start"}
      required
      onSend={(text) => onSend(anotherWords(like, text))}
      onClose={onClose}
    />
  );
}

function MasterBoardView(props: ThreadViewProps) {
  const { session } = props;
  const meta = useMetaById(session.id);
  const model = useMasterModel(session);
  const { layout, batch, view, digests, summaries, loaded, landed, openId, setOpenId } = model;
  // What the master raised, less what has expired: a client hides one the moment it is past. One timer, for the next
  // expiry still to come.
  const [expired, setExpired] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(...view.needs.map((n) => (n.expiresAt !== undefined && n.expiresAt > now ? n.expiresAt : Infinity)));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setExpired((n) => n + 1), next - now + 50);
    return () => window.clearTimeout(timer);
  }, [view.needs, expired]);
  const needs = useMemo(() => {
    void expired;
    return openNeeds(view.needs, Date.now());
  }, [view.needs, expired]);
  const needsById = useMemo(() => new Map(needs.map((n) => [n.id, n])), [needs]);
  // The board comes with the batch: a row, a running step, or something still open that the master raised.
  const hasBoard = boardShown(layout, view.running, needs.length);
  // How he left this board: its reading, its fold, the two folds he opened, and when he last looked at its rows.
  const [boardView, setBoardView] = useBoardView(session.id);
  const showBoard = hasBoard && boardView.board;
  // A board wide enough shows its timeline beside its rows. The column comes and goes with the board's fold, so it is held as state.
  const [boardEl, setBoardEl] = useState<HTMLDivElement | null>(null);
  const wide = useWide(boardEl, WIDE_BOARD_PX);
  const threads = wide || boardView.mode === "threads";
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const openMeta = useMetaById(openId);
  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  const hostNames = useMemo(() => new Map(environments.map((e) => [e.id, e.name])), [environments]);
  // A host named mid-line reads "on this Mac", "on the box" (nameInLine): the blocked row's detail.
  const hostInLine = useCallback((id: string) => { const name = hostNames.get(id); return name && nameInLine(name); }, [hostNames]);
  // One host object per host, so a row's props stay the same while its host does.
  const masterHost = session.environmentId;
  // D5 (boards-03): the steps' Stop and Run again, the rules and a needs-you item's Dismiss go to the master's host; a key that may not has none.
  const maySetRules = useLinkMay(masterHost, "batch.setRules");
  const mayStopStep = useLinkMay(masterHost, "batch.stopStep");
  const mayClearNeed = useLinkMay(masterHost, "batch.clearNeed");
  const maySend = useLinkMay(masterHost, "session.send");
  // The header's ⋯ (Pause all, Resume all, the archives: operate, as session.batch) and + rows go there too.
  const mayBatch = useLinkMay(masterHost, "session.batch");
  const mayCreate = useLinkMay(masterHost, "session.create");
  const mayAdopt = useLinkMay(masterHost, "batch.adopt");
  // Round 2: all of them go to the master's host; held while it is away.
  const hostHeld = useHostHeld(masterHost);
  // A row's host goes offline as every held control does, past the 1.5 s grace: the memo reads again when a grace ends.
  const graceEnded = useGraceEnd(useMemo(() => environments.map((e) => e.id), [environments]));
  const hostOf = useMemo(() => {
    void graceEnded;
    const cache = new Map<string, RowHost | null>();
    return (environmentId: string): RowHost | null => {
      if (!cache.has(environmentId)) cache.set(environmentId, rowHost({ environmentId }, { environmentId: masterHost }, environments, (id) => hostDown(id, statuses.get(id))));
      return cache.get(environmentId) ?? null;
    };
  }, [environments, statuses, masterHost, graceEnded]);
  const [chatOpen, setChatOpen] = useChatFold(session.id, true, session.status === "waiting");
  // A board that arrives live (the first child, or a step starting after
  // the batch emptied) comes with the chat open: a fold remembered from an
  // earlier batch never pulls the person off the transcript they read. A
  // board already there at the first render keeps its remembered fold.
  const [sawBoard, setSawBoard] = useState(hasBoard);
  if (hasBoard !== sawBoard) {
    setSawBoard(hasBoard);
    if (hasBoard && !chatOpen) setChatOpen(true);
  }
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const selecting = selection.keys.size > 0;
  // The open title-bar menu: the rows' metas are read only while one is.
  const [menu, setMenu] = useState<"board" | "add" | null>(null);
  const [adding, setAdding] = useState<"new" | "adopt" | null>(null);
  const [archiving, setArchiving] = useState<ArchiveWhich | null>(null);
  const [pausing, setPausing] = useState(false);
  const [editingRules, setEditingRules] = useState(false);
  // The steps are edited only once the batch's own rules are read: before that the dialog would open on the defaults, and Save would write them over the host's.
  const rulesRead = useSyncExternalStore(batch.subscribe, () => batch.answered().loaded && !batch.answered().failed);
  const mayEditRules = maySetRules && rulesRead;
  const [focusComposer, setFocusComposer] = useState(false);
  const [passFor, setPassFor] = useState<string | null>(null);
  // The orders that take his words, and the one that asks first: the thread a new one is modelled on, Plan each or
  // Build each, and the threads whose reviews end.
  const [another, setAnother] = useState<string | null>(null);
  const [each, setEach] = useState<EachKind | null>(null);
  const [ending, setEnding] = useState<OrderThread[] | null>(null);
  const threadMenu = useThreadMenu({
    onOpen: (id) => openRef.current(id),
    onNewPass: setPassFor,
    // A row the board's answer names before the store holds it menus from that answer.
    metaFor: (id) => layoutRef.current.rows.find((r) => r.id === id)?.fallback ?? null,
  });
  // The rows' ⋯ and the board's one right-click read the same list, with Open and New pass…, then the board's orders
  // for that row. A right-click on one of several selected rows is the selection's menu: the fleet switches over them.
  const menuApi = useRef(threadMenu);
  menuApi.current = threadMenu;
  const orderApi = useRef<{ rowsFor: (id: string) => MenuRow[] | null; onPick: (id: string, pick: string) => boolean }>({ rowsFor: () => null, onPick: () => false });
  const rowMenu = useMemo<RowMenu>(
    () => ({
      rowsFor: (id) => orderApi.current.rowsFor(id) ?? menuApi.current.rowsFor(id, { open: true, newPass: true }),
      onPick: (id, pick) => {
        if (!orderApi.current.onPick(id, pick)) menuApi.current.onPick(id, pick);
      },
      onOpenChange: (id, open) => menuApi.current.onOpenChange(id, open),
    }),
    [],
  );
  // The rows' metas (and the adopt candidates' count) are read, and
  // followed, only while a menu or a dialog needs them; never per frame of
  // the board. The add dialogs read their own (BatchAddDialog).
  const reading = menu !== null || archiving !== null || pausing || selecting;
  const metas = useSessionMetasWhen(reading);
  const rows = useMemo(() => (reading ? rowModels(layout) : []), [reading, layout, metas]);
  const toPause = pausableRows(rows);
  const paused = pausedRows(rows);
  // The host's own rule, so the count and what leaves agree.
  const done = doneRows(rows, view);
  const workspaces = useWorkspaces();
  const projects = useProjects();
  const paired = useMemo(() => (meta ? pairedProjectIds(meta, workspaces, projects) : new Set<string>()), [meta, workspaces, projects]);
  const candidates = useMemo(() => (meta && menu === "add" ? adoptCandidates(metas, meta, paired) : []), [metas, meta, paired, menu]);

  // A trip into a child's full view comes back where it left: the split the
  // person set, the board's scroll, and the focus on the row that opened it.
  const split = useSplit(50);
  // His last look at the rows: counted only while they are what he sees. In a narrow pane the open chat lies over
  // them, and a shell not yet measured (0) counts as narrow, so no look starts before its width is known. The shell
  // leaves for an opened thread: measured again when it is back.
  const shellWidth = useShellWidth(split.rootRef, hasBoard && !openId);
  const covered = chatOpen && shellWidth < NARROW_FOLD;
  const lookedAt = useLookedAt(session.id, showBoard && threads && !openId && !covered);
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const returnTo = useRef<string | null>(null);

  // A limit is one row, in the limits strip's words and with its presses (`limitLinesOf` over the threads the batch
  // holds on a limit); a thread whose host stamped no limit keeps the row by the model it runs on. The layout stands
  // while a host stamps a held thread again (the model has room, the read grew old), so the rows read those threads'
  // metas too, and theirs alone: another batch's stop wakes nothing here.
  const heldRows = useMemo(() => layout.rows.filter((r) => r.wait === "limit"), [layout]);
  const isHeld = useMemo(() => {
    const ids = new Set(heldRows.map((r) => r.id));
    return (m: SessionMeta): boolean => ids.has(m.id);
  }, [heldRows]);
  const heldMetas = useSessionMetasWhere(isHeld);
  const limitClock = useSlowClock(usePaneVisible() && heldRows.length > 0);
  const limitsNow = useMemo(() => {
    const now = limitClock || Date.now();
    const stored = new Map(heldMetas.map((m) => [m.id, m]));
    const stopped: SessionMeta[] = [];
    const held = heldRows.map((r) => {
      const { meta, judged, ruled } = limitStopOf(r, stored.get(r.id) ?? null);
      const plan = r.planId ? sessionStore.metaOf(r.planId) : null;
      if (judged) stopped.push(judged);
      return { id: r.id, title: plan?.title || meta?.title || "", model: meta ? modelMarkName(meta.provider, meta.model) : "", environmentId: r.environmentId, ruled, ...(r.at ? { since: r.at } : {}), ...(r.until ? { until: r.until } : {}) };
    });
    return limitRowsOf(limitLinesOf(stopped, (at) => resetClock(at, now), now), held);
  }, [heldRows, heldMetas, limitClock]);
  // The same row objects until a word, a time or a target changes, whatever stamp or tick asked.
  const [limitsWere, setLimitsWere] = useState(limitsNow);
  const limits = keptLimitRows(limitsWere, limitsNow);
  if (limits !== limitsWere) setLimitsWere(limits);
  const steps = useMemo(() => stepRowsOf(view.steps), [view.steps]);
  // The batch lists a landing by the thread's id on its own host, and as `<env>:<session>` for one on another.
  const isLanded = useCallback((row: Pick<BoardRowRef, "id" | "environmentId">) => landed.has(row.id) || landed.has(`${row.environmentId}:${row.id}`), [landed]);
  const items = useMemo<BoardItem[]>(
    () => boardItems({ threads: layout.rows, needs, limits, steps, open: { queue: boardView.queue, landed: boardView.landed }, lookedAt }),
    [layout, needs, limits, steps, boardView.queue, boardView.landed, lookedAt],
  );
  // The rows he selected, by their threads; a thread the list no longer shows (archived, folded away, a plan whose
  // row its build took) leaves the selection.
  const keyOrder = useMemo(() => threadKeys(items), [items]);
  const orderRef = useRef(keyOrder);
  orderRef.current = keyOrder;
  const kept = prune(selection, keyOrder);
  if (kept !== selection) setSelection(kept);
  const select = useMemo<BoardSelect>(
    () => ({
      pick: (key, how, from) => setSelection((sel) => pickRow(sel, orderRef.current, key, how, from)),
      all: () => setSelection(pickAll(orderRef.current)),
      clear: () => setSelection(NO_SELECTION),
    }),
    [],
  );
  // The child that blocks the batch's end says why on its own row (a far
  // child is named `<env>:<session>`); every other row gets null.
  const blocked = view.blocked;
  const blockedOf = useCallback(
    (row: BoardRowRef): string | null => {
      if (!blocked || (blocked.sessionId !== row.id && blocked.sessionId !== `${row.environmentId}:${row.id}`)) return null;
      return blockedReason(blocked.why, blocked.environmentId ? hostInLine(blocked.environmentId) : null);
    },
    [blocked, hostInLine],
  );

  // A live row is two lines, three with a task bar, and a list he opened a
  // row a task; a Waiting or Landed row is one line; a running step holds its console. The measure
  // follows whatever a row really takes.
  const estimateSize = useCallback(
    (i: number) => {
      const item = items[i];
      if (!item) return ROW_PX;
      if (item.kind === "header") return i === 0 ? FIRST_HEADER_PX : HEADER_PX;
      if (item.kind === "fold") return FOLD_PX;
      if (item.kind === "step") return item.group === "working" ? ROW_PX + CONSOLE_PX : ROW_PX;
      if (item.kind === "need") return needsById.get(item.id)?.detail ? ROW_PX : DENSE_ROW_PX;
      if (item.kind === "limit") return ROW_PX;
      if (item.dense) return DENSE_ROW_PX;
      // The row's own rule for its bar and the line under it (rowBody.ts `barShape`), so the guess is the row it will draw.
      const meta = sessionStore.metaOf(item.row.id) ?? item.row.fallback;
      if (!meta || item.row.group !== "working") return ROW_PX;
      const digest = digests.get(item.row.id);
      const open = taskFoldOpen(taskFoldKey(session.id, item.row.key));
      const shape = barShape(meta, digest, boardLine(meta, digest, { group: "working", landed: false, blocked: null, wait: null, model: "" }), "working", open);
      if (!shape.bar) return ROW_PX;
      return BAR_ROW_PX - (shape.status ? 0 : STATUS_LINE_PX) + (open ? shape.bar.total * TASK_ROW_PX + TASK_FOLD_PAD_PX : 0);
    },
    [items, digests, session.id, needsById],
  );
  const list = useRef<Virtualizer<HTMLDivElement, HTMLDivElement> | null>(null);

  // Back from a child: the saved offset first, then the row that opened it in
  // view and focused. Rows re-sort by state while a child is open, so the raw
  // offset can land elsewhere; a row the board no longer lists leaves the offset.
  // BoardList draws the scroller and attaches its virtualizer in its own
  // layout effects, which run before this one; its first rows land in the
  // render that effect asks for, which React finishes before any microtask.
  useLayoutEffect(() => {
    if (openId) return;
    const el = scroller.current;
    const id = returnTo.current;
    returnTo.current = null;
    if (!el) return;
    el.scrollTop = savedScroll.current;
    if (!id) return;
    const index = items.findIndex((item) => item.kind === "thread" && item.row.id === id);
    if (index < 0) return;
    const rowOf = () => el.querySelector<HTMLElement>(`[data-menu-id="${id}"]`);
    const land = (row: HTMLElement) => {
      row.scrollIntoView?.({ block: "nearest" });
      row.focus({ preventScroll: true });
    };
    const row = rowOf();
    if (row) return land(row);
    let frame = 0;
    let gone = false;
    queueMicrotask(() => {
      if (gone) return;
      const drawn = rowOf();
      if (drawn) return land(drawn);
      // Out of the rendered window: bring it in, and focus it once it is drawn.
      list.current?.scrollToIndex(index, { align: "auto" });
      frame = requestAnimationFrame(() => {
        const later = rowOf();
        if (later) land(later);
      });
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
    // Only a return from a child decides this; the rows and the virtualizer are read as they stand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  // The first complete paint: the answer is in and its rows are on screen.
  const openedAt = useRef(performance.now());
  const painted = useRef(false);
  const paintFrame = useRef<number | null>(null);
  useEffect(() => {
    if (painted.current || !loaded || openId || !showBoard) return;
    painted.current = true;
    const n = layout.rows.length;
    paintFrame.current = requestAnimationFrame(() =>
      reportBoardPaint(boardPaintLine(session.id, n, openedAt.current, batch.answeredAt, performance.now())),
    );
  }, [loaded, openId, showBoard, layout, session.id, batch]);
  // A board that leaves before its frame paints reports nothing: the line is
  // about a paint the person saw.
  useEffect(
    () => () => {
      if (paintFrame.current !== null) cancelAnimationFrame(paintFrame.current);
    },
    [],
  );

  const openRef = useRef<(id: string, focus?: boolean) => void>(() => {});
  openRef.current = (id: string, focus = false) => {
    if (scroller.current) savedScroll.current = scroller.current.scrollTop;
    returnTo.current = id;
    setFocusComposer(focus);
    setOpenId(id);
  };
  const open = useCallback((id: string, focus?: boolean) => openRef.current(id, focus), []);

  // The pane's right panel and agents cue follow the thread the pane shows:
  // the open child or subagent, on its own host; Back hands them back.
  const shownHost = openId ? (layout.rows.find((r) => r.id === openId)?.environmentId ?? openMeta?.environmentId) : undefined;
  useEffect(() => {
    rightPanel.showThread(session.id, openId && shownHost ? { id: openId, environmentId: shownHost } : null);
  }, [openId, session.id, shownHost]);
  useEffect(() => () => rightPanel.showThread(session.id, null), [session.id]);

  // Pause all and Resume all, one session.batch per host; what a host
  // refused (or never got) is said in one toast, never dropped.
  const byHost = async (list: readonly { meta: SessionMeta }[], action: "pause" | "resume") => {
    const map = new Map<string, string[]>();
    for (const { meta: c } of list) (map.get(c.environmentId) ?? map.set(c.environmentId, []).get(c.environmentId)!).push(c.id);
    const hosts = [...map];
    const results = await Promise.allSettled(hosts.map(([env, ids]) => commands.sessionBatch(env, action, ids)));
    const failed: { id: string; error: unknown }[] = [];
    results.forEach((r, i) => {
      if (r.status === "rejected") for (const id of hosts[i][1]) failed.push({ id, error: r.reason });
      else for (const f of r.value?.failed ?? []) failed.push({ id: f.sessionId, error: f.error });
    });
    if (failed.length === 0) return;
    const titleOf = (id: string) => list.find(({ meta: c }) => c.id === id)?.meta.title || "Untitled";
    if (failed.length === 1) actionFailed(`${action} it`, titleOf(failed[0].id), failed[0].error);
    else actionFailed(`${action} ${failed.length} threads`, session.title || "The batch", failed[0].error);
  };

  const onMenuPick = (id: string) => {
    setMenu(null);
    if (id === "pause") setPausing(true);
    else if (id === "resume") void byHost(paused, "resume");
    else if (id === "archive-done") setArchiving("done");
    else if (id === "archive-all") setArchiving("all");
    else if (id === "new" || id === "adopt") setAdding(id);
    else if (id === "plan-each") setEach("plan");
    else if (id === "build-each") setEach("build");
    else if (id === "rules") setEditingRules(true);
  };

  // Folding the board gives the pane to the chat, which opens if it was folded: something always shows.
  const foldBoard = useCallback(() => {
    setBoardView({ board: false });
    setChatOpen(true);
  }, [setBoardView, setChatOpen]);
  const showTheBoard = useCallback(() => setBoardView({ board: true }), [setBoardView]);
  const setMode = useCallback((mode: BoardMode) => setBoardView({ mode }), [setBoardView]);
  const toggleFold = useCallback((fold: "queue" | "landed") => setBoardView({ [fold]: !boardView[fold] }), [setBoardView, boardView]);

  // The title bar's two menus, built once per change in what they offer: the
  // view renders on every batch and meta push, and fresh menus each time
  // re-rendered their triggers, tooltips and buttons with it.
  const pickRef = useRef(onMenuPick);
  useLayoutEffect(() => {
    pickRef.current = onMenuPick;
  });
  const pick = useCallback((id: string) => pickRef.current(id), []);
  const pausableCount = toPause.length;
  const pausedCount = paused.length;
  const doneCount = done.length;
  const rowCount = layout.rows.length;
  const candidateCount = candidates.length;
  const actions = useMemo(
    () => (
      <>
        {/* Each menu only for a key that may use it, held in place while the master's host is away. */}
        {mayBatch ? (
          <BoardMenu
            label="Batch actions"
            icon={<MoreHorizontal />}
            held={hostHeld}
            rows={() => boardMenuItems({ pausable: pausableCount, paused: pausedCount, done: doneCount, all: rowCount }, { rules: mayEditRules })}
            onPick={pick}
            onOpenChange={(open) => setMenu(open ? "board" : null)}
          />
        ) : null}
        {mayCreate || mayAdopt || maySend ? (
          <BoardMenu
            label="Add thread"
            icon={<Plus />}
            held={hostHeld}
            rows={() => addMenuItems(candidateCount, { create: mayCreate, adopt: mayAdopt, order: maySend })}
            onPick={pick}
            onOpenChange={(open) => setMenu(open ? "add" : null)}
          />
        ) : null}
        {/* The board's own fold, beside the conversation's: folded, the chat has the pane and the status sits above its composer. */}
        <Tooltip>
          <TooltipTrigger render={<Toggle size="sm" aria-label="Board" pressed onPressedChange={() => foldBoard()} />}>
            <PanelLeft />
          </TooltipTrigger>
          <TooltipContent>Board</TooltipContent>
        </Tooltip>
      </>
    ),
    [candidateCount, doneCount, pausableCount, pausedCount, pick, rowCount, mayBatch, mayCreate, mayAdopt, maySend, mayEditRules, hostHeld, foldBoard],
  );

  // The presses of the rows that are not threads, stable across board renders: all go to the master's host.
  const masterEnv = session.environmentId;
  const masterId = session.id;
  const batchTitle = meta?.title || session.title || "The batch";
  const saveRules = useCallback((next: Parameters<typeof setBatchRules>[2]) => setBatchRules(masterEnv, masterId, next), [masterEnv, masterId]);
  const shell = useRef<HTMLDivElement>(null);
  const presses = useMemo<BatchPresses>(() => {
    const ask = <T,>(method: string, params: Record<string, unknown>): Promise<T> => {
      const link = registry.link(masterEnv);
      if (!link) return Promise.reject(new Error("The master's host is not connected"));
      return link.request<T>(method, { masterId, ...params });
    };
    return {
      held: hostHeld,
      stopStep: mayStopStep ? (stepId) => stopBatchStep(masterEnv, masterId, stepId).catch((err: unknown) => actionFailed("stop the step", batchTitle, err)) : undefined,
      // Run again is his word to the master, which runs the batch: its own tools start the step, and its chat says what it did.
      rerun: maySend
        ? (stepId) => {
            const name = liveSteps(batch.get()).find((step) => step.id === stepId)?.name ?? "failed";
            return commands.queueAdd(masterId, runAgainWords(name), [], {}, true).catch((err: unknown) => actionFailed("ask for it again", batchTitle, err));
          }
        : undefined,
      dismiss: mayClearNeed ? (id) => void ask("batch.clearNeed", { id }).catch((err: unknown) => actionFailed("dismiss it", batchTitle, err)) : undefined,
      // The answer to what the master asked goes in its chat: open it and land in the composer.
      reply: () => {
        setChatOpen(true);
        requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>("[data-composer-input]")?.focus());
      },
      // Each thread on its own host (the limit's row asks each host's key); the first refusal is said once, the rest still resume.
      resume: async (limit) => {
        // Asked again at the press, in the one pass that sends: a thread the store has moved since the row drew, or a
        // key that changed, sends nothing.
        const what = limit.ids.length > 1 ? `resume ${String(limit.ids.length)} threads` : "resume it";
        const moved = limit.threads.some((t) => limitHostOf(t.id) !== t.environmentId);
        if (moved || !limit.threads.every((t) => linkMay(t.environmentId, "session.resume"))) {
          actionFailed(what, limit.title, new Error(moved ? "a thread moved to another host; try again" : "this computer's key may no longer resume there"));
          return;
        }
        const results = await Promise.allSettled(limit.ids.map((id) => commands.resume(id)));
        const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (failed) actionFailed(what, limit.title, failed.reason);
      },
    };
  }, [masterEnv, masterId, batchTitle, hostHeld, mayStopStep, maySend, mayClearNeed, batch, setChatOpen]);
  const askStatus = useCallback(() => commands.queueAdd(masterId, ASK_STATUS, [], {}, true).catch((err: unknown) => actionFailed("ask for an update", batchTitle, err)), [masterId, batchTitle]);
  // An order: his message to the master, as if typed (a steer, like Ask). The master acts, and its chat says what it did.
  const order = useCallback((text: string): Promise<void> => commands.queueAdd(masterId, text, [], {}, true).then(() => undefined), [masterId]);
  const tell = useCallback((text: string) => order(text).catch((err: unknown) => actionFailed("send it", batchTitle, err)), [order, batchTitle]);
  // A thread as an order names it: the row's title (its plan's, when it is a plan's build) and the id the master's tools take.
  const orderThread = useCallback(
    (ref: BoardRowRef): OrderThread => {
      const plan = ref.planId ? sessionStore.metaOf(ref.planId) : null;
      return { id: batchThreadId({ id: ref.id, environmentId: ref.environmentId }, { environmentId: masterEnv }, hostId), title: plan?.title || (sessionStore.metaOf(ref.id) ?? ref.fallback)?.title || "" };
    },
    [masterEnv],
  );
  // End reviews and land for every Working thread in a round: it asks first, and its confirm names them.
  const endReviews = useCallback(() => {
    const threads = reviewRows(layoutRef.current, digests).map(orderThread);
    if (threads.length > 1) setEnding(threads);
  }, [digests, orderThread]);
  const workingAction = useMemo(() => (maySend ? <EndReviews layout={layout} digests={digests} held={hostHeld} onPress={endReviews} /> : undefined), [maySend, layout, digests, hostHeld, endReviews]);

  // The selection as the fleet switches read it, read afresh at each use (a render, a menu opening, a press): the
  // selected rows whose host this window's key may operate now, each on its own host.
  const chosenRows = () => (kept.keys.size ? rowModels(layout).filter((r) => kept.keys.has(r.meta.id) && linkMay(slotOf(r.meta.environmentId), "session.batch")) : []);
  const heldFor = (chosen: readonly { meta: SessionMeta }[]) => hostsHeld([...new Set(chosen.map((r) => slotOf(r.meta.environmentId)))]);
  const runSelection = (action: BatchAction) => {
    // The threads are fixed at his press; what the batch counts done is read again when the confirm is pressed.
    const scope = selectionScope(chosenRows(), () => batch.get(), hostId);
    void requestThreadBatch(action, scope, () => selectionFor(scope));
  };
  // Clear, from the bar or by Escape. The bar leaves with the selection, so a focus inside it goes back to the list: to
  // a row he can see, a selected one first (the selected ones may be scrolled away), else to any row still drawn.
  const clearSelection = () => {
    const list = scroller.current;
    if (list && document.activeElement?.closest("[data-selection-bar]")) {
      const box = list.getBoundingClientRect();
      const inView = (row: HTMLElement): boolean => {
        const r = row.getBoundingClientRect();
        return r.bottom > box.top && r.top < box.bottom;
      };
      const rows = (selector: string): HTMLElement[] => [...list.querySelectorAll<HTMLElement>(selector)];
      const to = rows("[data-selected]").find(inView) ?? rows("[data-board-key]").find(inView) ?? rows("[data-selected]")[0] ?? rows("[data-board-key]")[0];
      to?.focus({ preventScroll: true });
    }
    select.clear();
  };
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // A menu or a dialog opened from a row is a portal: its Escape is its own.
    if (e.key !== "Escape" || kept.keys.size === 0 || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
    clearSelection();
  };

  // The thread as one of a limit row's presses would move it (boardModel.ts `limitRowsOf`), if that press reaches it.
  const limitTarget = (press: LimitPress, id: string): LimitTarget | undefined => limits.flatMap((limit) => limit.targets?.[press] ?? []).find((t) => t.id === id);
  orderApi.current = {
    rowsFor: (id) => {
      const ref = layout.rows.find((r) => r.id === id);
      // A subagent's line under a row: the thread's own menu.
      if (!ref) return null;
      if (kept.keys.size > 1 && kept.keys.has(ref.id)) {
        const chosen = chosenRows();
        return selectionMenuItems(selectionCounts(chosen, view, hostId), heldFor(chosen));
      }
      const threadRows = menuApi.current.rowsFor(id, { open: true, newPass: true });
      const held = sessionStore.metaOf(id) ?? ref.fallback;
      if (!held) return threadRows;
      const orders = maySend ? orderMenuRows(rowOrders(held, ref.group, digests.get(id).state), hostHeld) : [];
      // A thread a limit holds: its own share of the limit row's presses, on the host the row would send it to.
      const limited = LIMIT_PRESSES.flatMap((press) => {
        const target = limitTarget(press, id);
        return target && linkMay(target.environmentId, "session.batch") ? [limitMenuRow(press, hostsHeld([target.environmentId]))] : [];
      });
      return withOrders(threadRows, [...limited, ...orders]);
    },
    onPick: (id, picked) => {
      const action = selectionPick(picked);
      if (action) {
        runSelection(action);
        return true;
      }
      const ref = layout.rows.find((r) => r.id === id);
      if (!ref) return false;
      if (picked === ORDER_END_REVIEW) void tell(endReviewWords([orderThread(ref)]));
      else if (picked === ORDER_ANOTHER) setAnother(id);
      else if (limitPressOf(picked)) {
        const target = limitTarget(limitPressOf(picked)!, id);
        if (target) void runLimitPressAt(limitPressOf(picked)!, [target]);
      }
      else return false;
      return true;
    },
  };
  // A fact of the timeline opens its thread where a row would, when the board still lists it: by the thread's id on
  // the master's host, or as `<env>:<session>` for one on another. A fact with no row is plain text.
  const openable = useMemo(() => {
    const ids = new Map<string, string>();
    for (const r of layout.rows) {
      ids.set(r.id, r.id);
      ids.set(`${r.environmentId}:${r.id}`, r.id);
    }
    return ids;
  }, [layout]);
  const openableRef = useRef(openable);
  openableRef.current = openable;
  const openFromTimeline = useCallback((id: string) => {
    const row = openableRef.current.get(id);
    if (row) openRef.current(row);
  }, []);
  // Folded, the board's stand-in above the composer names what needs him: the titles in the board's order.
  const needsNames = useCallback(() => {
    const titles: string[] = [];
    for (const item of items) {
      if (item.kind === "need") titles.push(needsById.get(item.id)?.title ?? "");
      else if (item.kind === "limit" && !item.limit.quiet) titles.push(item.limit.title);
      else if (item.kind === "step" && item.group === "needs") titles.push(liveSteps(batch.get()).find((s) => s.id === item.stepId)?.name ?? "");
      else if (item.kind === "thread" && item.row.group === "needs") {
        const plan = item.row.planId ? sessionStore.metaOf(item.row.planId) : null;
        titles.push(plan?.title || (sessionStore.metaOf(item.row.id) ?? item.row.fallback)?.title || "");
      }
    }
    return needsLine(titles);
  }, [items, needsById, batch]);
  // The chat's slots only when the pane hands new render functions, or the board folds: a board push renders no chat column, footer, transcript or composer.
  const { renderSlots, renderChat } = props;
  const strip = useMemo(() => (hasBoard && !showBoard ? <LiveStrip holder={batch} needsOf={needsNames} onShow={showTheBoard} /> : undefined), [hasBoard, showBoard, batch, needsNames, showTheBoard]);
  const chat = useMemo(() => chatOf({ renderSlots, renderChat }, strip ? { topSlot: strip } : undefined), [renderSlots, renderChat, strip]);
  // A row, or a subagent opened from a row's agent lines (it lives on its own host).
  const openHost = shownHost;
  if (openId && openHost) {
    return (
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <ChildPane
          key={openId}
          sessionId={openId}
          environmentId={openHost}
          title={rowModels(layout).find((r) => r.meta.id === openId)?.title}
          focusComposer={focusComposer}
          onBack={() => setOpenId(null)}
          onOpenFile={props.onOpenFile}
          onOpenDiff={props.onOpenDiff}
          onOpenSession={props.onOpenSession}
        />
      </div>
    );
  }

  const title = meta?.title || session.title || "Master";
  const board = (
    <div ref={setBoardEl} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <LiveHead holder={batch} mode={boardView.mode} both={wide} onMode={setMode} onAsk={maySend ? askStatus : undefined} held={hostHeld} />
      <div className="flex min-h-0 min-w-0 flex-1">
        {threads ? (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={onListKey}>
          <BoardDigestContext.Provider value={digests}>
            <AgentSummaryContext.Provider value={summaries}>
              <BoardList
                items={items}
                scroller={scroller}
                savedScroll={savedScroll}
                estimateSize={estimateSize}
                api={list}
                masterId={session.id}
                holder={batch}
                needs={needsById}
                landed={isLanded}
                blockedOf={blockedOf}
                hostOf={hostOf}
                onOpen={open}
                onFold={toggleFold}
                menu={rowMenu}
                presses={presses}
                selected={kept.keys}
                select={select}
                workingAction={workingAction}
              />
            </AgentSummaryContext.Provider>
          </BoardDigestContext.Provider>
          {/* Said as the selection changes, from a region that is there before the first pick. */}
          <span className="sr-only" aria-live="polite" data-selection-said>
            {kept.keys.size > 0 ? selectedWords(kept.keys.size) : ""}
          </span>
          {kept.keys.size > 0 ? <LiveSelectionBar count={kept.keys.size} chosen={chosenRows()} view={view} onAction={runSelection} onClear={clearSelection} /> : null}
          </div>
        ) : null}
        {wide ? (
          <TimelinePane holder={batch} masterId={masterId} environmentId={masterEnv} onOpen={openFromTimeline} openable={openable} active={!covered} className="w-2/5 max-w-[640px] min-w-[480px] shrink-0 overflow-x-hidden overflow-y-auto border-l border-border px-1 pb-2" />
        ) : threads ? null : (
          <TimelinePane holder={batch} masterId={masterId} environmentId={masterEnv} onOpen={openFromTimeline} openable={openable} active={!covered} className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-1 pb-2" />
        )}
      </div>
    </div>
  );

  return (
    <div ref={shell} className="relative flex min-h-0 min-w-0 flex-1">
      <SplitShell
        board={board}
        chat={chat}
        hasBoard={showBoard}
        splitState={split}
        collapsed={!chatOpen}
        onToggleChat={setChatOpen}
        title={title}
        actions={actions}
        held={heldRowOf(props, session)}
        narrowFold
      />
      {adding ? <BatchAddDialog masterId={session.id} kind={adding} onClose={() => setAdding(null)} /> : null}
      {archiving ? (
        <ArchiveBatchDialog
          which={archiving}
          count={archiving === "done" ? done.length : layout.rows.length}
          resources={resourcesHeldBy((archiving === "done" ? done : rows).map((r) => r.meta.id))}
          onCancel={() => setArchiving(null)}
          onConfirm={(removeResources) => archiveBatch(session, rows, archiving, removeResources, batch.get())}
        />
      ) : null}
      {/* The batch's steps: the board shows one only while it runs or once it failed, so the list is edited here. */}
      {editingRules && mayEditRules ? <MasterRulesDialog masterId={masterId} rules={batch.get().rules} onSaveRules={saveRules} tab="done" onClose={() => setEditingRules(false)} /> : null}
      {threadMenu.dialogs}
      {another ? <AnotherDialog id={another} layout={layout} masterEnv={masterEnv} onSend={order} onClose={() => setAnother(null)} /> : null}
      {each ? (
        <OrderDialog
          title={EACH_TITLE[each]}
          label={EACH_FIELD[each]}
          hint="One per line, or name the set"
          placeholder="What the master last listed"
          confirmLabel={(text) => eachLabel(each, text)}
          onSend={(text) => order(eachWords(each, text))}
          onClose={() => setEach(null)}
        />
      ) : null}
      {ending ? (
        <ConfirmDialog
          title={`End ${String(ending.length)} reviews and land?`}
          body={endReviewsBody(ending)}
          confirmLabel={`End ${String(ending.length)}`}
          onCancel={() => setEnding(null)}
          onConfirm={() => order(endReviewWords(ending))}
          onDone={() => setEnding(null)}
        />
      ) : null}
      {passFor ? (
        <BoardDigestContext.Provider value={digests}>
          <NewPassDialog sessionId={passFor} landed={landed.has(passFor)} onClose={() => setPassFor(null)} />
        </BoardDigestContext.Provider>
      ) : null}
      {pausing ? (
        <ConfirmDialog
          title={`Pause ${toPause.length} running thread${toPause.length === 1 ? "" : "s"}?`}
          body={PAUSE_ALL_BODY}
          confirmLabel={`Pause ${toPause.length}`}
          onCancel={() => setPausing(false)}
          onConfirm={() => byHost(toPause, "pause")}
          onDone={() => setPausing(false)}
        />
      ) : null}
    </div>
  );
}
