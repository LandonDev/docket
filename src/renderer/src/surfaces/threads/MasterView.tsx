import { defaultRangeExtractor, measureElement, useVirtualizer, type Range, type Virtualizer, type VirtualizerOptions } from "@tanstack/react-virtual";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { linkMay, useLinkMay } from "../../lib/linkMayCore";
import { useGraceEnd, useHostHeld } from "../../lib/connection/degraded";
import { hostStateNow, useHostStatesKey } from "../../lib/hostState";
import { hostsHeld } from "../../chrome/hostOffline";
import { ConfirmDialog } from "../../chrome/ConfirmDialog";
import { RowsContextMenu, RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { HeldTip } from "../../components/heldTip";
import { useThreadMenu } from "../../chrome/useThreadMenu";
import { MoreHorizontal, PanelLeft, Plus } from "../../chrome/icons";
import { masterFacesPort, TO_THE_MASTER, type FieldUnder } from "../../lib/threads/masterFacesPort";
import { needLinePort } from "../../lib/threads/needLinePort";
import { openHtmlRenderOverlay } from "../htmlRenderOverlayStore";
import { HTML_RENDER_MAX_HEIGHT } from "@shared/htmlRenderReference";
import { Button } from "../../components/ui/button";
import { Toggle } from "../../components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { usePaneVisible } from "../../hooks/paneVisibility";
import { useSlowClock } from "../../lib/turnClock";
import { registry } from "../../lib/connection";
import { boardPaintLine } from "../../lib/firstPaint";
import { openStamps } from "../../lib/openStamps";
import { useEnvironments } from "../../lib/connection/status";
import * as commands from "../../lib/tcserver/commands";
import type { SessionMeta } from "../../lib/tcserver/types";
import { PAUSE_ALL_BODY, requestThreadBatch, type BatchAction } from "../../lib/threadBatch";
import { selectionFor } from "../../lib/threadBatchSelection";
import { modKey } from "../../lib/keys";
import { cn } from "../../lib/cn";
import { actionFailed } from "../../lib/threadActionToast";
import { useProjects, useWorkspaces } from "../../lib/tcserver/workspaces";
import { useMetaById } from "../../lib/threads/agents";
import { rightPanel } from "../../lib/rightPanel";
import { sessionStore, useSessionMetasWhen, useSessionMetaValue } from "../../lib/tcserver/store";
import { COLUMN_GUTTER_CLASS, ChatColumn, ColumnBand, columnClass, heldRowOf, type ChatOpts, type ChatSlots } from "./chatSlots";
import { registerToastAnchor } from "../../lib/toastAnchor";
import { MasterPlan, PlanSlotContext, withPlanHead } from "./master/runPlan/MasterPlan";
import { useKnownPlan } from "./master/runPlan/usePlan";
import { ArchiveBatchDialog } from "./master/ArchiveBatchDialog";
import { BatchAddDialog } from "./master/BatchAddDialogs";
import { PLAN_NEED_ID, updateUnseen, type BatchState, type FeedSeen, type FeedSummary, type NeedsYou } from "@server/shared/contract-batch";
import { boardItems, clockOf, expiryOf, expiryParts, isHeading, keptLimitRows, limitRowsOf, limitStopOf, needsHim, needsLine, openNeeds, rowTimed, runAgainWords, sortBy, stepRowsOf, stickyHeader, workingOrder, type BoardItem as ListItem, type ComingRow, type LimitRow, type LimitTarget, type WorkingSort } from "./master/boardModel";
import { accountItems, HIDDEN_ACCOUNT, linesWant, updateTimes, type AccountInput } from "./master/accountModel";
import { AccountRow, type AccountPresses } from "./master/AccountRows";
import { useFeedSeen, type RuleSight } from "./master/feedSeen";
import { requestTranscriptJump, takeTranscriptJump } from "../../lib/transcriptJump";
import { setWorkLogShown, useWorkLogShown } from "../../lib/threads/workLog";
import { limitLinesOf, limitPressLabel, type LimitPress } from "@server/shared/limitStrip";
import { limitHostOf, runLimitPressAt } from "../../lib/limitPress";
import { useSessionMetasWhere } from "../../lib/tcserver/metaSelect";
import { resetClock } from "../../lib/resetClock";
import { FoldLine, GroupHeading, StatusHead, StatusStrip } from "./master/boardParts";
import { ComingRowView, FinishLine, HeadCells, HeadFinish } from "./master/boardTimes";
import { dueClock, etaLive, laterWords } from "@shared/etaWords";
import { LimitRowView, NeedRow, StepRow, type LimitFix } from "./master/BoardRows";
import { EACH_FIELD, EACH_TITLE, ORDER_ANOTHER, ORDER_END_REVIEW, againHosts, anotherWords, offersAgain, startAgainPick, startAgainRow, startAgainWords, eachLabel, eachWords, endReviewWords, endReviewsBody, limitMenuRow, limitPressOf, orderMenuRows, rowOrders, withOrders, type EachKind, type OrderThread } from "./master/boardOrders";
import { NO_SELECTION, pick as pickRow, pickAll, prune, selectedWords, selectionCounts, selectionScope, stepFrom, type PickHow, type Selection } from "./master/boardSelection";
import { OrderDialog } from "./master/OrderDialog";
import { SelectionBar } from "./master/SelectionBar";
import { useBoardView } from "./master/boardView";
import { useHeldOrder } from "./master/heldOrder";
import { ownRequest, useBoardMotion, useListMotion, type Entering } from "./master/boardMotion";
import { MasterRulesDialog } from "./master/MasterRulesDialog";
import { taskFoldKey, taskFoldOpen } from "./master/taskFold";
import { reaches } from "./master/timelineModel";
import { liveLine, livesOn } from "./master/liveLine";
import { useTimeline } from "./master/useTimeline";
import { modelMarkName, modelMarkTip } from "./ModelMark";
import { addMenuItems, adoptCandidates, batchThreadId, boardMenuItems, doneRows, mergeDone, names, openableIds, pairedProjectIds, pausableRows, pausedRows, selectionMenuItems, selectionPick, type ArchiveWhich } from "./master/boardActions";
import { ChildPane } from "./master/ChildPane";
import { MasterRow, type RowMenu, type SelectedAs } from "./master/MasterRow";
import { pastMenuRows } from "./master/pastTimes";
import { RowBoundary } from "./master/RowBoundary";
import { barShape, boardLine, rowPercent } from "./master/rowBody";
import { liveSteps, stepWord } from "./master/steps";
import { NewPassDialog } from "./master/NewPassDialog";
import { AgentSummaryContext } from "./master/agentSummary";
import {
  archiveBatch,
  batchHasPast,
  BoardDigestContext,
  boardShown,
  hostSaid,
  rowHost,
  rowModels,
  setBatchRules,
  stopBatchStep,
  useBatchStep,
  useFreshDone,
  useMasterModel,
  hasPlanned,
  useBatchEta,
  useHostSeen,
  useMasterStatus,
  SeenMarkContext,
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
import { blockedReason, opensMaster } from "@shared/batchWords";
import { nameInLine } from "../../lib/hostWords";

/**
 * A master thread (CLAUDE.md "Master threads", docs/LAYOUT.md "Master"):
 * the batch board on the left, the master's own chat on the right on the
 * SplitShell recipe, the chat folding from the header toggle as elsewhere
 * and the board from the one beside it.
 *
 * The board's head is the master's newest update in its own words with its
 * age. Under it one list (boardModel.ts): Needs you, then Updates, the
 * master's account with what he has not seen above one rule
 * (accountModel.ts, feedSeen.ts), then Working, Waiting and Finished, each
 * heading kept at the list's top while its rows pass under it. The rows
 * are the batch's children on every host the renderer knows, a step of the
 * batch while it runs or once it failed, what the master raised for him,
 * and a model's limit. The board is one column at every width (Landon: "the
 * view shouldn't ever become side by side with the timeline and the
 * working, always above each other"); a very wide pane gives the column a
 * measure (`BOARD_MEASURE_CLASS`), not a second column. Folded,
 * the board gives the pane to the chat and its status sits above the
 * composer with the way back.
 *
 * A row opens its thread's full view in the whole pane with one Back
 * control (Escape and ⌘↩ too); the board comes back at the scroll it was
 * left at. A right-click on a row, or on a subagent line under it, opens
 * that thread's menu (lib/threadMenu.ts): New pass… first, a dialog with
 * the thread's own composer (NewPassDialog), then Open and the thread's
 * rows as every surface has them (chrome/useThreadMenu.tsx). The board
 * comes with the batch (`boardShown`): while the batch has a row, a step
 * runs or the master has raised something for him, and after that for as
 * long as the master has a status and its batch a past (`batchHasPast`),
 * so its account outlives the last thread he archives. A master that has
 * started nothing is its transcript alone, as any thread; its thread menu
 * holds New batch thread… and Add existing thread… meanwhile. A board that arrives live opens the chat and fades in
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

const NOTHING: ReadonlySet<string> = new Set();
const NOTHING_GONE = () => NOTHING;
const NO_FOOT = () => null;
const NO_SUBSCRIBE = () => () => undefined;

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
/** The half-minute clock while the pane shows: a row's age is whole minutes. */
const useBoardNow = (): number => useSlowClock(usePaneVisible()) || Date.now();

/** A running step's finish as its clock says it ("" with no time), read only where the group's heading says "Done by". */
function useStepDue(holder: BatchHolder, stepId: string, times: boolean): string | undefined {
  const at = useSyncExternalStore(holder.subscribeEta, () => (times ? (holder.etaOf()?.coming.find((c) => c.kind === "step" && c.id === stepId)?.eta?.at ?? 0) : 0));
  const now = useBoardNow();
  return times ? (etaLive({ at }, now) ? dueClock(at, now) : "") : undefined;
}

const LiveStepRow = memo(function LiveStepRow({ holder, stepId, presses, times = false }: { holder: BatchHolder; stepId: string; presses: BatchPresses; /** The group's clock column holds finish times. */ times?: boolean }) {
  const step = useBatchStep(holder, stepId);
  const land = useSyncExternalStore(holder.subscribe, () => holder.get().rules.land);
  const rules = useMemo(() => ({ land }), [land]);
  const due = useStepDue(holder, stepId, times);
  if (!step) return null;
  return <StepRow step={step} rules={rules} onStop={presses.stopStep} onRerun={presses.rerun} held={presses.held} due={due} />;
});

/** A thing that has not started, on the board's half-minute clock. */
const LiveComingRow = memo(function LiveComingRow({ coming }: { coming: ComingRow }) {
  return <ComingRowView coming={coming} now={useBoardNow()} />;
});

const LiveNeedRow = memo(function LiveNeedRow({ need, presses }: { need: NeedsYou; presses: BatchPresses }) {
  const now = useBoardNow();
  return <NeedRow need={need} clock={clockOf(need.at, now)} onReply={presses.reply} onDismiss={presses.dismiss} held={presses.held} />;
});

const LiveLimitRow = memo(function LiveLimitRow({ limit, presses, hostOf, times = false }: { limit: LimitRow; presses: BatchPresses; hostOf: (environmentId: string) => RowHost | null; /** Its group's clock column holds finish times: how long it has waited is not one. */ times?: boolean }) {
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
    // A row with no stamp offers Resume only where session.resume moves every thread (stopped or paused): an errored
    // one would spin and stay put, and its own menu has Continue (R1-S11).
    if (!limit.targets) return resume && limit.resumable ? [{ label: (limit.resumeIds ?? limit.ids).length > 1 ? "Resume all" : "Resume", run: () => resume(limit), held: away ? hostSaid(away) : own }] : [];
    const heldAt = (environmentId: string): string | null => {
      const host = hostOf(environmentId);
      return host ? (host.offline ? hostSaid(host) : null) : presses.held;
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
  return <LimitRowView limit={limit} clock={times ? "" : clockOf(limit.since, now)} fix={fixes[0]} also={fixes[1]} />;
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

/** A group heading is 56px, its words on the last 16px with 4px under them: 36px of air over a section's word, more
 *  than any gap between its rows, is what parts one section from the next (no rule, no box). The first one is 28px.
 *  A Working row is 60px (12px above and under its title and line) and 72px with its Done cell (the percent, the
 *  bar, the tally); a Needs you row 48px, a Waiting or Landed row 32px, and 20px a task more with its list open (the
 *  compact TaskRows, 6px above them); a step's row holds its console under it once he opens it. */
const HEADER_PX = 56;
const FIRST_HEADER_PX = 28;
const ROW_PX = 48;
const WORKING_ROW_PX = 60;
/** A Working row with a task list: its Done cell is the taller of its cells. */
const BAR_ROW_PX = 72;
const DENSE_ROW_PX = 32;
const FOLD_PX = 28;
/** The Updates section's rows: an update is one line or two, a thread line one. */
const UPDATE_LINE_PX = 28;
const UPDATE_TWO_PX = 48;
const UPDATE_THREE_PX = 68;
const SAID_PX = 24;
const RULE_PX = 32;
const TASK_ROW_PX = 20;
const TASK_FOLD_PAD_PX = 6;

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
  onSort,
  account,
  order,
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
  /** He pressed Working's "Done by": order its rows by finish, the other way, or as the board has them. */
  onSort: (next: WorkingSort) => void;
  /** The Updates section's presses. */
  account: AccountPresses;
  /** Every thread of the board, top to bottom: on a two-column board the other column's too, so the arrows walk both. */
  order: readonly string[];
}) {
  const getItemKey = useCallback((i: number) => items[i]?.key ?? i, [items]);
  // A change that arrives by itself moves: rows travel to their new places and what is new comes in (boardMotion.ts).
  const listOrder = useMemo(() => items.map((item) => item.key).join("\n"), [items]);
  const entering = useCallback((): Entering[] => items.map((item) => ({ key: item.key, move: item.kind === "thread" || (item.kind === "account" && (item.item.kind === "update" || item.item.kind === "said" || item.item.kind === "log")) })), [items]);
  const moving = useListMotion(listOrder, scroller, entering);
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
      const index = items.findIndex((item) => item.kind === "thread" && item.row.id === next);
      if (index < 0) return;
      const land = (el: HTMLElement) => {
        el.focus({ preventScroll: true });
        el.scrollIntoView?.({ block: "nearest" });
      };
      const find = () => e.currentTarget.querySelector<HTMLElement>(`[data-board-key="${CSS.escape(next)}"]`);
      const there = find();
      if (there) return land(there);
      // Past the rendered window: bring it in, and focus it once it is drawn.
      const scrollerEl = e.currentTarget;
      virtualizer.scrollToIndex(index, { align: "auto" });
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
      // A row brought into view stops under the heading that stays at the list's top (scroll-pt), never behind it.
      className={cn("min-h-0 min-w-0 flex-1 scroll-pt-8 overflow-x-hidden overflow-y-auto px-1", selecting ? "scroll-pb-14 pb-14" : "pb-2")}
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
        <div className={cn("@container relative", BOARD_MEASURE_CLASS)} style={{ height: virtualizer.getTotalSize() }} data-board-pane>
          {shown.map((v) => {
            const item = items[v.index];
            if (!item) return null;
            const stuck = isHeading(item) && v.index === sticky.current;
            return (
              <div
                key={v.key}
                data-index={v.index}
                data-item-key={item.key}
                data-group={item.kind === "thread" ? item.row.group : item.kind === "header" || item.kind === "step" ? item.group : item.kind === "coming" ? "waiting" : undefined}
                ref={virtualizer.measureElement}
                // A heading kept at the top shows its word's 32px: the air over it is above the list's edge.
                className={stuck ? cn("sticky z-10 w-full", v.index === 0 ? "top-0" : "-top-6") : moving ? "absolute top-0 left-0 w-full transition-transform duration-(--dur-slow) ease-(--ease-in-out)" : "absolute top-0 left-0 w-full"}
                data-moving={moving && !stuck ? true : undefined}
                style={stuck ? undefined : { transform: `translateY(${v.start}px)` }}
              >
                {item.kind === "header" ? (
                  <GroupHeading label={item.label} id={item.group} first={v.index === 0} action={item.group === "working" ? workingAction : undefined} times={item.times} sort={item.sort ? { value: item.sort, onChange: onSort } : undefined} heads={item.group === "working"} />
                ) : item.kind === "thread" ? (
                  <BoardRow
                    masterId={masterId}
                    rowRef={item.row}
                    landed={landed(item.row)}
                    blocked={blockedOf(item.row)}
                    host={hostOf(item.row.environmentId)}
                    dense={item.dense}
                    fresh={item.fresh}
                    times={item.times}
                    selected={selectedAs(items, v.index, selected)}
                    onSelect={select.pick}
                    onOpen={onOpen}
                    menu={menu}
                  />
                ) : item.kind === "step" ? (
                  <LiveStepRow holder={holder} stepId={item.stepId} presses={presses} times={item.times} />
                ) : item.kind === "need" ? (
                  needs.has(item.id) ? (
                    <LiveNeedRow need={needs.get(item.id)!} presses={presses} />
                  ) : null
                ) : item.kind === "limit" ? (
                  <LiveLimitRow limit={item.limit} presses={presses} hostOf={hostOf} times={item.times} />
                ) : item.kind === "coming" ? (
                  <LiveComingRow coming={item.coming} />
                ) : item.kind === "account" ? (
                  <AccountRow item={item.item} presses={account} first={v.index === 0} />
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

/** The keyboard's stops inside one item of the list, in order: a thread's row itself first, then its presses. */
const stopsIn = (holder: HTMLElement): HTMLElement[] => [...holder.querySelectorAll<HTMLElement>("[tabindex], button, a[href]")].filter((el) => !el.hasAttribute("disabled"));

/** The threads the list shows, top to bottom, by id: what a selection is made over. */
const threadKeys = (items: readonly BoardItem[]): string[] => items.flatMap((item) => (item.kind === "thread" ? [item.row.id] : []));

/** This window's slot for a host as the host's own id: what the host and its master write in `<env>:<id>`. */
const hostId = (slot: string): string => sessionStore.hostIdOf(slot);
/** A host named by a row, as this window's slot for it: the batch's list names a machine by its own id, the link by its slot. */
const slotOf = (environmentId: string): string => sessionStore.attachedEnvironmentFor(environmentId) ?? environmentId;

/** The head on the status alone: a new line, its age and the stale look render nothing else. `seen`: the mark the
 *  board draws from; an update newer than it reads unseen. */
const LiveHead = memo(function LiveHead({
  holder,
  masterId,
  seen,
  watch,
  sight,
  folded,
  onShowUnseen,
  onAsk,
  held,
  needs,
  onRetry,
  lives,
}: {
  holder: BatchHolder;
  /** The master's own session: its live line is read from the host's record of it. */
  masterId: string;
  /** Draw the live line (One Docket's page); Classic's head stays as it was. */
  lives: boolean;
  /** Read the batch again, and the Updates with it. */
  onRetry: () => Promise<void>;
  /** Something on the board waits on him: the finish says so under its time. */
  needs: boolean;
  seen: FeedSeen | null;
  watch?: (el: Element, at: number) => () => void;
  /** Whether the rule under the unseen updates is on screen. */
  sight: RuleSight;
  /** Some of what he has not seen is behind a fold or still on the host. */
  folded: boolean;
  /** Bring the unseen updates under the head into view, down to the oldest; absent with none. Offered while some are
   *  folded away or their end is off screen. */
  onShowUnseen?: () => void;
  onAsk?: () => Promise<unknown>;
  held: string | null;
}) {
  const status = useMasterStatus(holder);
  // The master's host out of reach: its finish is from when it was last heard, and is not said.
  const eta = useBatchEta(holder);
  const shown = held ? null : eta;
  const { loaded, failed, stale } = useSyncExternalStore(holder.subscribe, holder.answered);
  const inSight = useSyncExternalStore(sight.subscribe, sight.get);
  const now = useBoardNow();
  const said = status?.line ?? null;
  // A primitive read, so a meta push that leaves the line's words alone re-renders nothing. Undefined: no room kept.
  const live = useSessionMetaValue(lives ? masterId : null, (meta) => (livesOn(meta.status) ? liveLine(meta, now, said) : undefined));
  return (
    <StatusHead
      status={status}
      now={now}
      live={live}
      finish={shown && !shown.finish && shown.heldBy ? <HeadFinish eta={shown} /> : undefined}
      finishLong={!!shown && !shown.finish && !!shown.heldBy}
      cells={shown?.finish && etaLive(shown.finish, now) ? <HeadCells eta={shown} now={now} needs={needs} /> : undefined}
      needs={needs}
      unseen={!!status && !!seen && updateUnseen(seen, status.at)}
      watch={watch}
      onShowUnseen={inSight && !folded ? undefined : onShowUnseen}
      onAsk={onAsk}
      held={held}
      loaded={loaded}
      failed={failed}
      // A host out of reach says so in the link's own words: the red line is for a read that failed on a live link.
      refreshFailed={stale && !held}
      onRetry={onRetry}
    />
  );
});

/** The folded board's stand-in above the composer, on the status, the finish and what needs him alone. */
const LiveStrip = memo(function LiveStrip({ holder, needsOf, onShow, held }: { holder: BatchHolder; needsOf: () => string; onShow: () => void; /** The master's host out of reach: its finish is not said. */ held: boolean }) {
  const status = useMasterStatus(holder);
  const finish = useBatchEta(holder)?.finish;
  // Folded, the board draws no split: the strip reads by the host's own mark, as it stands.
  const seen = useHostSeen(holder);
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
  return (
    <StatusStrip
      status={status}
      needs={needs}
      now={now}
      onShow={onShow}
      unseen={!!status && !!seen && updateUnseen(seen, status.at)}
      finish={finish && !held && etaLive(finish, now) ? <FinishLine finish={finish} now={now} /> : undefined}
      finishLong={!!finish && !!laterWords(finish)}
    />
  );
});


// What Run again sends the master (the step starts through its own tools and its chat says what it did): boardModel.ts, shared with the Masters page.
export { runAgainWords };

/** The board's column in a very wide pane: its rows keep a measure the eye can cross, centred, and the head's words
 *  stand on the same edges. */
export const BOARD_MEASURE_CLASS = "mx-auto w-full max-w-[1120px]";

/** What Ask sends the master for a stale status: his message, as if typed. */
export const ASK_STATUS = "Post your status now: one plain sentence saying what works, what comes next, and the one thing you need from me, if any.";

/** Today's first millisecond, moving at midnight: what a day heading and "yesterday" are read against. */
function useToday(): number {
  const [day, setDay] = useState(() => new Date().setHours(0, 0, 0, 0));
  useEffect(() => {
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const timer = window.setTimeout(() => setDay(new Date().setHours(0, 0, 0, 0)), Math.max(1_000, next.getTime() - Date.now() + 1_000));
    return () => window.clearTimeout(timer);
  }, [day]);
  return day;
}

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

/** The master's field on One Docket's page, with the working strip over it: one element whatever it stands under, so a
 *  file that opens beside the page moves neither his draft nor the caret. Under the board it takes the column's measure
 *  and its 12px text edge, where every row of the board starts; in the page's one pane, the transcript's column, as any
 *  thread's footer does. Toasts stack above it as above any footer (chatSlots.tsx `ChatFooter`). */
function BoardFoot({ slots, under }: { slots: ChatSlots; under: FieldUnder }) {
  const anchored = !!slots.anchor;
  const ref = useCallback((el: HTMLDivElement | null) => (anchored ? registerToastAnchor(el) : undefined), [anchored]);
  const board = under === "board";
  return (
    <ColumnBand
      bandRef={ref}
      placement={under === "transcript" ? (slots.placement ?? "hidden") : "hidden"}
      data-toast-anchor={slots.anchor || undefined}
      data-chat-footer="board"
      className={board ? cn(BOARD_MEASURE_CLASS, "ps-3! pe-3! pb-2 *:max-w-none!") : ""}
    >
      {/* The strip is the transcript column's, centred at 768px: under the board it takes the field's edges, so its
          glyph stands on the field's + axis and Resume ends where the field does. */}
      <div className={board ? "*:mx-0! *:max-w-none!" : undefined}>{slots.strip}</div>
      {slots.composer}
    </ColumnBand>
  );
}

function MasterBoardView(props: ThreadViewProps) {
  const { session } = props;
  // One Docket's master page (lib/threads/masterFacesPort.ts): bound once at load, so it never changes under a view.
  const faces = masterFacesPort.faces;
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
  // In a layout that binds it, an item he put away goes at his press, here and on every row (`needLinePort.adds.raised`).
  const raised = needLinePort.adds?.raised;
  const putAway = useSyncExternalStore(raised?.subscribe ?? NO_SUBSCRIBE, raised?.gone ?? NOTHING_GONE);
  const needs = useMemo(() => {
    void expired;
    const open = openNeeds(view.needs, Date.now());
    return raised && putAway.size > 0 ? open.filter((n) => !raised.has(putAway, session.id, n)) : open;
  }, [view.needs, expired, raised, putAway, session.id]);
  const needsById = useMemo(() => new Map(needs.map((n) => [n.id, n])), [needs]);
  // The board comes with the batch: a row, a running step, or something still open that the master raised. Once it
  // has a past (a landing, a step that ran, an end) or he has looked at it, it stays while the master has a status, so
  // the account he reads outlives the last thread he archives. A master that has started nothing and posts a status
  // is still its transcript alone.
  const status = useMasterStatus(batch);
  const past = useSyncExternalStore(batch.subscribe, () => batchHasPast(batch.get()));
  const everLooked = (useHostSeen(batch)?.lookedAt ?? 0) > 0;
  // The host says whether the master has ever run a batch (its timeline holds a fact): then the account is there to
  // read whatever the status says now. An older host says nothing, and the board goes by what this window knows.
  const ran = useSyncExternalStore(batch.subscribeSeen, batch.pastOf);
  // A master that has named the threads it will start has a board for them before the first one exists.
  const planned = useSyncExternalStore(batch.subscribeEta, () => hasPlanned(batch.etaOf()));
  const hasBoard = boardShown(layout, view.running, needs.length, planned) || ran || ((past || everLooked) && !!status?.line);
  // How he left this board: its reading, its fold, the two folds he opened, and when he last looked at its rows.
  const [boardView, setBoardView] = useBoardView(session.id);
  useBoardMotion();
  // On One Docket's page the board never folds: the master's transcript reads beside it (its Transcript face), and its
  // work log shows while he wants it, the one choice for every master (lib/threads/workLog.ts). Classic keeps this
  // board's own fold and Updates choice.
  const showBoard = hasBoard && (faces ? true : boardView.board);
  const logShown = useWorkLogShown();
  const updatesShown = faces ? logShown : boardView.updates;
  // A press that asks for a moment of the master's transcript: on One Docket's page it brings the Transcript face forward.
  const [toTranscript, setToTranscript] = useState(0);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const openMeta = useMetaById(openId);
  const environments = useEnvironments();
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
  const maySummarize = useLinkMay(masterHost, "batch.summarize");
  // The header's ⋯ (Pause all, Resume all, the archives: operate, as session.batch) and + rows go there too.
  const mayBatch = useLinkMay(masterHost, "session.batch");
  const mayCreate = useLinkMay(masterHost, "session.create");
  const mayAdopt = useLinkMay(masterHost, "batch.adopt");
  // Round 2: all of them go to the master's host; held while it is away.
  const hostHeld = useHostHeld(masterHost);
  // A row's host by its one state (lib/hostState.ts), a dropped link only past the 1.5 s grace: the memo reads again
  // when a grace ends or a computer's state moves (offline, asleep, signed out), never on its load.
  const graceEnded = useGraceEnd(useMemo(() => environments.map((e) => e.id), [environments]));
  const hostStates = useHostStatesKey();
  const hostOf = useMemo(() => {
    void graceEnded;
    void hostStates;
    const cache = new Map<string, RowHost | null>();
    return (environmentId: string): RowHost | null => {
      if (!cache.has(environmentId)) cache.set(environmentId, rowHost({ environmentId }, { environmentId: masterHost }, environments, hostStateNow));
      return cache.get(environmentId) ?? null;
    };
  }, [environments, masterHost, graceEnded, hostStates]);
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
  // The host's own rule, so the count and what leaves agree; the open menu asks the host anew (`batch.done`): a row
  // he archived by hand is read at the press, never trusted from the cache (docs/agents/prototype-threads.md "In a
  // batch"). The count he sees is the live pushed list MERGED with that answer — never a frozen one that would hide
  // a child finishing while the menu is open (I R12-S1).
  const freshDone = useFreshDone(meta, reading, view.done);
  const doneView = mergeDone(view, freshDone);
  const done = doneRows(rows, doneView, hostId);
  const workspaces = useWorkspaces();
  const projects = useProjects();
  const paired = useMemo(() => (meta ? pairedProjectIds(meta, workspaces, projects) : new Set<string>()), [meta, workspaces, projects]);
  const candidates = useMemo(() => (meta && menu === "add" ? adoptCandidates(metas, meta, paired) : []), [metas, meta, paired, menu]);

  // A trip into a child's full view comes back where it left: the split the
  // person set, the board's scroll, and the focus on the row that opened it.
  // On One Docket's page the split is the board's beside the pane of faces, which starts at about 400px.
  const split = useSplit(faces ? 64 : 50);
  // His last look at the rows: counted only while they are what he sees. In a narrow pane the open chat lies over
  // them, and a shell not yet measured (0) counts as narrow, so no look starts before its width is known. The shell
  // leaves for an opened thread: measured again when it is back.
  const shellWidth = useShellWidth(split.rootRef, hasBoard && !openId);
  // On One Docket's page what lies over the rows in a narrow pane is the pane of faces, as its frame says.
  const [facesCover, setFacesCover] = useState(false);
  const covered = faces ? facesCover : chatOpen && shellWidth < NARROW_FOLD;
  const rowsShown = showBoard && !openId && !covered;
  // The master's account: its timeline read while the board shows, the mark of what he has seen (held still for the
  // visit, feedSeen.ts), and how he left the section (its three folds).
  // On One Docket's page the account is the work log (`batch.log`): the timeline with what the master said to him,
  // the cards that waited on him, its pages, its needs and run plans.
  // Hidden on One Docket's page, the work log reads nothing (Classic's hidden Updates still read: its head keeps them).
  const timelineLive = rowsShown && (!faces || logShown);
  const timeline = useTimeline(batch, session.id, masterHost, timelineLive);
  const headAt = status?.at ?? null;
  const entries = timeline.state.pages.entries;
  const mayMarkSeen = useLinkMay(masterHost, "batch.seen");
  const scroller = useRef<HTMLDivElement>(null);
  // A new look with updates he has not seen opens on them: Needs you and Updates are the top of their list.
  const timelineStore = timeline.store;
  // The head's red line is up (a refresh that failed, or no read at all): its one Retry asks the updates too.
  const boardStale = useSyncExternalStore(batch.subscribe, () => batch.answered().stale || (batch.answered().loaded && batch.answered().failed));
  const retryBoard = useCallback(() => Promise.all([batch.retry(), !faces || logShown ? timelineStore.head() : undefined]).then(() => undefined), [batch, timelineStore, faces, logShown]);
  // Its folds start closed again (the thread lines are a way of reading and stay): a fold left open would make the
  // next long absence a wall.
  const onVisit = useCallback(() => {
    setBoardView({ more: false, earlier: false, stretches: [] });
    const host = batch.seenOf();
    if (host && updateTimes(timelineStore.get().pages.entries, batch.statusOf()?.at ?? null).some((at) => updateUnseen(host, at))) scroller.current?.scrollTo({ top: 0 });
  }, [batch, timelineStore, setBoardView]);
  // His looks count with the work log hidden too: the board's new marks and the head's ink take their seen mark from here.
  const feed = useFeedSeen(batch, session.id, masterHost, rowsShown, mayMarkSeen, onVisit);
  const seenAt = feed.seen?.at ?? null;
  // One mark for the whole board: a thread's line and a landing are new when they came after his last look.
  const looked = feed.seen ? Math.max(feed.seen.at, feed.seen.lookedAt) : null;
  // The reads go back to the mark the split is drawn from, so what is new to him is whole.
  useEffect(() => timelineStore.drawFrom(seenAt), [timelineStore, seenAt]);
  // His messages hidden draw no line: a read fills the view, and Older reads on, by what is left.
  useEffect(() => timelineStore.listMessages(boardView.messages), [timelineStore, boardView.messages]);
  const today = useToday();
  const accountInput = useMemo<AccountInput>(
    () => ({
      entries,
      headAt,
      headLine: status?.line,
      seen: feed.seen,
      now: Math.max(today, Date.now()),
      lines: boardView.lines,
      earlier: boardView.earlier,
      more: boardView.more,
      stretches: new Set(boardView.stretches),
      messages: boardView.messages,
      summary: timeline.state.summary,
      hasOlder: timeline.state.pages.before != null,
      // What a summary covers is seen: the pages need reach back no further than its edge for the unseen side to be whole.
      reached: seenAt === null || reaches(timeline.state.pages, Math.max(seenAt, timeline.state.summary?.through ?? 0)),
      busy: timeline.state.busy,
      olderFailed: timeline.state.olderFailed,
      loading: timeline.state.loading,
      // One cause, one red line: while the head says its own read failed, its line and Retry stand for the updates' too.
      failed: timeline.state.failed && !boardStale,
      // A host out of reach says so in the link's words: the red line is for a read that failed on a live link.
      // One cause, one red line: while the batch's own read says it could not refresh, the head's line stands for both, and its Retry asks both.
      stale: timeline.state.stale && !hostHeld && !boardStale,
      // On One Docket's page the log sits on the board, the transcript a face of its own: pages that stop short of his
      // mark and hold nothing new to him are laid out as at rest, never as an empty split.
      // There too a master posts at nearly every reply: a stretch of what he has seen folds under its newest.
      ...(faces ? { gapAtRest: true, foldStretches: true } : {}),
    }),
    [entries, headAt, status?.line, feed.seen, seenAt, today, boardView.lines, boardView.earlier, boardView.more, boardView.stretches, boardView.messages, timeline.state.summary, timeline.state.pages, timeline.state.busy, timeline.state.olderFailed, timeline.state.loading, timeline.state.failed, timeline.state.stale, boardStale, hostHeld, faces],
  );
  // Keep the timeline to confirm the visible status. Only rows on screen can count as read.
  const account = useMemo(() => (updatesShown ? accountItems(accountInput) : faces ? HIDDEN_ACCOUNT : []), [updatesShown, accountInput, faces]);
  const accountRef = useRef(account);
  accountRef.current = account;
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
      return { id: r.id, title: plan?.title || meta?.title || "", model: meta ? modelMarkName(meta.provider, meta.model) : "", environmentId: r.environmentId, ruled, ...(meta ? { status: meta.status, treeHasPaused: !!meta.treeHasPaused } : {}), ...(r.at ? { since: r.at } : {}), ...(r.until ? { until: r.until } : {}) };
    });
    return limitRowsOf(limitLinesOf(stopped, (at) => resetClock(at, now), now), held);
  }, [heldRows, heldMetas, limitClock]);
  // The same row objects until a word, a time or a target changes, whatever stamp or tick asked.
  const [limitsWere, setLimitsWere] = useState(limitsNow);
  const limits = keptLimitRows(limitsWere, limitsNow);
  if (limits !== limitsWere) setLimitsWere(limits);
  const steps = useMemo(() => stepRowsOf(view.steps), [view.steps]);
  // When the batch is done and what has not started: the rows under Waiting and the word over the clock columns.
  const batchEta = useBatchEta(batch);
  // The batch lists a landing by the thread's id on its own host, and as `<env>:<session>` for one on another.
  // By the id here, this window's slot, or the host's own id for this machine, which the batch names it by (R1-S6).
  const isLanded = useCallback((row: Pick<BoardRowRef, "id" | "environmentId">) => [...landed].some((id) => names(id, row, hostId)), [landed]);
  // The times that have passed with no new one, as a word that changes only when one more does: the list is laid
  // out again then (a heading may lose its "Done by"), and a timer set for the next of them asks again.
  const gone = useSyncExternalStore(digests.subscribe, () => expiryOf(layout.rows, (id) => digests.get(id).eta, batchEta?.coming, Date.now()));
  const nextExpiry = expiryParts(gone).next;
  // Set again after each wake as well: a clock put back fires it early, with the same moment still ahead.
  const [woke, expire] = useState(0);
  useEffect(() => {
    if (nextExpiry === null) return;
    const timer = setTimeout(() => expire((n) => n + 1), Math.max(nextExpiry - Date.now(), 0) + 50);
    return () => clearTimeout(timer);
  }, [nextExpiry, woke]);
  // Working by finish or by percent done, where he asked for it: the order as a word that changes only when the order
  // does (a moved time that moves no row lays nothing out), then held still while a press is down and through a burst
  // (heldOrder.ts). A row goes by what it shows: no finish in view, or no percent from its host, and it comes last.
  // A percent counts on between pushes, so a sort by it reads the half-minute clock the rows' figures read: the
  // order follows the figures at each tick, and one render reads one instant however often the store asks.
  const sort = boardView.sort;
  const byPercent = sortBy(sort) === "percent";
  const sortClock = useSlowClock(usePaneVisible() && byPercent);
  const sortAt = sortClock || Date.now();
  const wantOrder = useSyncExternalStore(digests.subscribe, () => {
    if (sort === "board") return "";
    const passed = expiryParts(gone).gone;
    const valueOf = (row: BoardRowRef): number | null => {
      const eta = digests.get(row.id).eta;
      if (!eta || !rowTimed({ ...row, timed: true }, { untimed: !!hostHeld, gone: passed, away: (environmentId) => !!hostOf(environmentId)?.offline })) return null;
      return byPercent ? rowPercent(eta, sortAt) : eta.at;
    };
    return (workingOrder(layout.rows, sort, valueOf) ?? []).join("\n");
  });
  const wantKeys = useMemo(() => (sort === "board" ? null : wantOrder ? wantOrder.split("\n") : []), [sort, wantOrder]);
  const sortedOrder = useHeldOrder(wantKeys, `${session.id}:${sort}`);
  const onSort = useCallback((next: WorkingSort) => setBoardView({ sort: next }), [setBoardView]);
  const items = useMemo<BoardItem[]>(
    // A host that keeps no mark shows no landing as new.
    // While the master's host is out of reach its times are from when it was last heard: none is drawn.
    () => boardItems({ threads: layout.rows, needs, limits, steps, open: { queue: boardView.queue, landed: boardView.landed }, lookedAt: looked ?? Infinity, account, eta: batchEta, untimed: !!hostHeld, away: (environmentId) => !!hostOf(environmentId)?.offline, expired: gone, sort, order: sortedOrder }),
    [layout, needs, limits, steps, boardView.queue, boardView.landed, looked, account, batchEta, hostHeld, hostOf, gone, sort, sortedOrder],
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
      if (!blocked || !names(blocked.sessionId, row, hostId)) return null;
      return blockedReason(blocked.why, blocked.environmentId ? hostInLine(blocked.environmentId) : null);
    },
    [blocked, hostInLine],
  );

  // A live row is two lines, three with a task bar, and a list he opened a
  // row a task; a Waiting or Landed row is one line; a step is a row until he opens its console. The measure
  // follows whatever a row really takes.
  const sizeOf = useCallback(
    (item: BoardItem | undefined, i: number) => {
      if (!item) return ROW_PX;
      if (item.kind === "header") return i === 0 ? FIRST_HEADER_PX : HEADER_PX;
      if (item.kind === "fold") return FOLD_PX;
      if (item.kind === "account") {
        const row = item.item;
        if (row.kind === "head" || row.kind === "hidden") return i === 0 ? FIRST_HEADER_PX : HEADER_PX;
        if (row.kind === "update") return row.text.length > 70 ? UPDATE_TWO_PX : UPDATE_LINE_PX;
        if (row.kind === "rule") return RULE_PX;
        if (row.kind === "said" || row.kind === "you" || row.kind === "older") return SAID_PX;
        // What the master said to him is up to three lines; the work log's other lines are one.
        if (row.kind === "log") return row.line === "said" ? (row.text.length > 140 ? UPDATE_THREE_PX : row.text.length > 70 ? UPDATE_TWO_PX : UPDATE_LINE_PX) : SAID_PX;
        if (row.kind === "loading") return 2 * UPDATE_TWO_PX;
        return FOLD_PX;
      }
      if (item.kind === "step") return ROW_PX;
      if (item.kind === "coming") return ROW_PX;
      if (item.kind === "need") return needsById.get(item.id)?.detail ? ROW_PX : DENSE_ROW_PX;
      if (item.kind === "limit") return ROW_PX;
      // A Waiting row says why it waits under its title; a Landed row is its title alone.
      if (item.dense) return item.row.group === "waiting" ? ROW_PX : DENSE_ROW_PX;
      // The row's own rule for its bar and the line under it (rowBody.ts `barShape`), so the guess is the row it will draw.
      const meta = sessionStore.metaOf(item.row.id) ?? item.row.fallback;
      if (!meta || item.row.group !== "working") return ROW_PX;
      const digest = digests.get(item.row.id);
      const open = taskFoldOpen(taskFoldKey(session.id, item.row.key));
      const shape = barShape(meta, digest, boardLine(meta, digest, { group: "working", landed: false, blocked: null, wait: null, model: "" }), "working", open);
      if (!shape.bar) return WORKING_ROW_PX;
      // With the host's percent the Done cell is the row's tallest (the figure, the bar, the tally); with the tally alone the row is its title and line.
      return (digest?.eta?.progress ? BAR_ROW_PX : WORKING_ROW_PX) + (open ? shape.bar.total * TASK_ROW_PX + TASK_FOLD_PAD_PX : 0);
    },
    [digests, session.id, needsById],
  );
  const estimateSize = useCallback((i: number) => sizeOf(items[i], i), [sizeOf, items]);
  const list = useRef<Virtualizer<HTMLDivElement, HTMLDivElement> | null>(null);

  // An item of the board brought into view in the column that draws it, by its key, and one of its stops focused when
  // asked (`focus`: which, the row itself first): the item when it is drawn, else its list scrolled to it and the item
  // found once it is. The answer cancels what is still to come.
  const bringRef = useRef<(key: string, focus: number | null, block?: "nearest" | "start" | "end") => () => void>(() => () => {});
  bringRef.current = (key, focus, block = "nearest") => {
    const index = items.findIndex((item) => item.key === key);
    const el = scroller.current;
    const api = list.current;
    if (index < 0 || !el) return () => {};
    const itemOf = () => el.querySelector<HTMLElement>(`[data-item-key="${CSS.escape(key)}"]`);
    const land = (holder: HTMLElement) => {
      const stops = focus === null ? [] : stopsIn(holder);
      const stop = focus === null ? null : (stops[focus] ?? stops[0] ?? null);
      (stop ?? holder).scrollIntoView?.({ block });
      stop?.focus({ preventScroll: true });
    };
    const drawn = itemOf();
    if (drawn) {
      land(drawn);
      return () => {};
    }
    let frame = 0;
    let gone = false;
    queueMicrotask(() => {
      if (gone) return;
      const now = itemOf();
      if (now) return land(now);
      // Out of the rendered window: bring it in, and focus it once it is drawn.
      api?.scrollToIndex(index, { align: block === "nearest" ? "auto" : block });
      frame = requestAnimationFrame(() => {
        const later = itemOf();
        if (later) land(later);
      });
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
  };
  /** A thread's row, by the thread's id. */
  const bringRow = (id: string): (() => void) => {
    const item = items.find((it) => it.kind === "thread" && it.row.id === id);
    return item ? bringRef.current(item.key, 0) : () => {};
  };
  const bringRowRef = useRef(bringRow);
  bringRowRef.current = bringRow;
  // Back from a child: each column's saved offset first, then the row that opened it in view and focused, in the
  // column that draws it. Rows re-sort by state while a child is open, so the raw offset can land elsewhere; a row
  // the board no longer lists leaves the offset. BoardList draws the scroller and attaches its virtualizer in its own
  // layout effects, which run before this one; its first rows land in the render that effect asks for, which React
  // finishes before any microtask.
  useLayoutEffect(() => {
    if (openId) return;
    const id = returnTo.current;
    returnTo.current = null;
    if (scroller.current) scroller.current.scrollTop = savedScroll.current;
    if (!id) return;
    return bringRowRef.current(id);
    // Only a return from a child decides this; the rows and the virtualizers are read as they stand.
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
    openStamps.press(id);
    sessionStore.pressOnScreen(id);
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
    else if (id === "updates") setBoardView({ updates: !boardView.updates });
    else if (id === "rules") setEditingRules(true);
  };

  // Folding the board gives the pane to the chat, which opens if it was folded: something always shows.
  const foldBoard = useCallback(() => {
    setBoardView({ board: false });
    setChatOpen(true);
  }, [setBoardView, setChatOpen]);
  // In a narrow pane the open chat lies over the board's body: the press that asks for the board gets it, and the chat
  // folds to its header's toggle.
  const showTheBoard = useCallback(() => {
    setBoardView({ board: true });
    if (shellWidth > 0 && shellWidth < NARROW_FOLD) setChatOpen(false);
  }, [setBoardView, setChatOpen, shellWidth]);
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
            rows={() => boardMenuItems({ pausable: pausableCount, paused: pausedCount, done: doneCount, all: rowCount }, { rules: mayEditRules }, faces ? null : boardView.updates)}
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
        {/* The board's own fold, beside the conversation's: folded, the chat has the pane and the status sits above its
            composer. On One Docket's page the board stays, and its work log is hidden and shown where it stands. */}
        {faces ? null : (
          <Tooltip>
            <TooltipTrigger render={<Toggle size="sm" aria-label="Board" pressed onPressedChange={() => foldBoard()} />}>
              <PanelLeft />
            </TooltipTrigger>
            <TooltipContent>Board</TooltipContent>
          </Tooltip>
        )}
      </>
    ),
    [candidateCount, doneCount, pausableCount, pausedCount, pick, rowCount, mayBatch, mayCreate, mayAdopt, maySend, mayEditRules, hostHeld, foldBoard, boardView.updates, faces],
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
            // His message lands in the chat, which opens where it was folded, so the press is seen to have gone (R1-O4).
            // An order, never an answer: refused while the master waits on a question, and the chat opens either way.
            return commands.queueOrder(masterId, runAgainWords(name)).then(
              () => setChatOpen(true),
              (err: unknown) => {
                if (opensMaster(err)) setChatOpen(true);
                actionFailed("ask for it again", batchTitle, err);
              },
            );
          }
        : undefined,
      dismiss: mayClearNeed
        ? (id) => {
            const item = raised && batch.get().needs?.find((n) => n.id === id);
            if (item) return raised.clear(masterId, item);
            void ask("batch.clearNeed", { id }).catch((err: unknown) => actionFailed("dismiss it", batchTitle, err));
          }
        : undefined,
      // The answer to what the master asked goes in its chat: open it and land in the composer.
      reply: () => {
        setChatOpen(true);
        requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>("[data-composer-input]")?.focus());
      },
      // Each thread on its own host (the limit's row asks each host's key); the first refusal is said once, the rest still resume.
      resume: async (limit) => {
        // Asked again at the press, in the one pass that sends: a thread the store has moved since the row drew, or a
        // key that changed, sends nothing.
        // Its stopped threads alone: a tree he paused is his tree Resume's.
        const ids = limit.resumeIds ?? limit.ids;
        const what = ids.length > 1 ? `resume ${String(ids.length)} threads` : "resume it";
        const moved = limit.threads.some((t) => limitHostOf(t.id) !== t.environmentId);
        if (moved || !limit.threads.every((t) => linkMay(t.environmentId, "session.resume"))) {
          actionFailed(what, limit.title, new Error(moved ? "a thread moved to another host; try again" : "this computer's key may no longer resume there"));
          return;
        }
        const results = await Promise.allSettled(ids.map((id) => commands.resume(id)));
        const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (failed) actionFailed(what, limit.title, failed.reason);
      },
    };
  }, [masterEnv, masterId, batchTitle, hostHeld, mayStopStep, maySend, mayClearNeed, raised, batch, setChatOpen]);
  // Every press that only sends the master his message opens the chat where it lands (R1-O4): what the press did is
  // there to see, and a second press is not sent for want of an answer.
  // Ask for a status is an order too: never a question card's answer (R4-S1).
  const askStatus = useCallback(
    () =>
      commands.queueOrder(masterId, ASK_STATUS).then(
        () => setChatOpen(true),
        (err: unknown) => {
          if (opensMaster(err)) setChatOpen(true);
          actionFailed("ask for an update", batchTitle, err);
        },
      ),
    [masterId, batchTitle, setChatOpen],
  );
  // An order: his message to the master, as if typed (a steer, like Ask). The master acts, and its chat says what it did.
  // Never an answer: refused while the master waits on a question, and the chat opens either way so he sees it or the card.
  const order = useCallback(
    (text: string): Promise<void> =>
      commands.queueOrder(masterId, text).then(
        () => setChatOpen(true),
        (err: unknown) => {
          if (opensMaster(err)) setChatOpen(true);
          throw err;
        },
      ),
    [masterId, setChatOpen],
  );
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
    // Archive done is not a selection switch (I R14-S1): the batch archive takes the host's whole eligibility
    // list, wider than any selection, so it lives in Batch actions alone. The selection's switches keep their
    // selected targets.
    const scope = selectionScope(chosenRows(), () => mergeDone(batch.get(), freshDone), hostId);
    void requestThreadBatch(action, scope, () => selectionFor(scope));
  };
  // Clear, from the bar or by Escape. The bar leaves with the selection, so a focus inside it goes back to the list: to
  // a row he can see, a selected one first (the selected ones may be scrolled away), else to any row still drawn.
  const clearSelection = () => {
    const lists = [scroller.current].filter((el): el is HTMLDivElement => !!el);
    if (lists.length > 0 && document.activeElement?.closest("[data-selection-bar]")) {
      const inView = (row: HTMLElement): boolean => {
        const box = row.closest("[data-board-scroller]")?.getBoundingClientRect();
        const r = row.getBoundingClientRect();
        return !!box && r.bottom > box.top && r.top < box.bottom;
      };
      const rows = (selector: string): HTMLElement[] => lists.flatMap((list) => [...list.querySelectorAll<HTMLElement>(selector)]);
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
  // "Start again on" for a row on another computer that has been offline ten minutes, read as the menu opens.
  const againRow = (slot: string) => {
    const dropped = hostId(slotOf(slot));
    if (dropped === hostId(masterEnv) || !offersAgain(hostStateNow(slotOf(slot)), Date.now())) return null;
    const states = registry.environments().flatMap((e) => {
      const state = hostStateNow(e.id);
      return state ? [{ hostId: hostId(e.id), state }] : [];
    });
    return startAgainRow(againHosts(states, dropped), hostHeld);
  };
  orderApi.current = {
    rowsFor: (id) => {
      const ref = layout.rows.find((r) => r.id === id);
      // A subagent's line under a row: the thread's own menu.
      if (!ref) return null;
      if (kept.keys.size > 1 && kept.keys.has(ref.id)) {
        const chosen = chosenRows();
        return selectionMenuItems(selectionCounts(chosen, doneView, hostId), heldFor(chosen));
      }
      const threadRows = menuApi.current.rowsFor(id, { open: true, newPass: true });
      const held = sessionStore.metaOf(id) ?? ref.fallback;
      if (!held) return threadRows;
      const orders = maySend ? orderMenuRows(rowOrders(held, ref.group, digests.get(id).state), hostHeld) : [];
      // A thread whose computer has been offline ten minutes: his order to start it again elsewhere (startAgain.ts).
      const again = maySend && ref.group !== "landed" ? againRow(ref.environmentId) : null;
      // A thread a limit holds: its own share of the limit row's presses, on the host the row would send it to.
      const limited = LIMIT_PRESSES.flatMap((press) => {
        const target = limitTarget(press, id);
        return target && linkMay(target.environmentId, "session.batch") ? [limitMenuRow(press, hostsHeld([target.environmentId]))] : [];
      });
      // A Landed row's menu ends with how its expected times went (master/pastTimes.tsx): its clock can hold no hover.
      // Only once its host has said how the row stands: a row drawn before its digest is in has nothing to say yet.
      const past = ref.group === "landed" && digests.has(id) ? pastMenuRows(digests.get(id).past, Date.now()) : [];
      return [...withOrders(threadRows, [...limited, ...orders, ...(again ? [again] : [])]), ...past];
    },
    onPick: (id, picked) => {
      const action = selectionPick(picked);
      if (action) {
        runSelection(action);
        return true;
      }
      const ref = layout.rows.find((r) => r.id === id);
      if (!ref) return false;
      const againTo = startAgainPick(picked);
      if (againTo) {
        const name = againTo === "any" ? null : (registry.environments().map((e) => hostStateNow(e.id)).find((h) => h && hostId(h.id) === againTo)?.name ?? againTo);
        void tell(startAgainWords(orderThread(ref), name === null ? null : { id: againTo, name }));
        return true;
      }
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
  const openable = useMemo(() => openableIds(layout.rows, hostId), [layout]);
  const openableRef = useRef(openable);
  openableRef.current = openable;
  // A thread's line opens the thread at the moment of the line, where it has a row for it (its post, its decision):
  // the request waits until that thread's transcript mounts and has the row (lib/transcriptJump.ts).
  const openFromTimeline = useCallback((id: string, seq?: number) => {
    const row = openableRef.current.get(id);
    if (!row) return;
    openRef.current(row);
    if (seq !== undefined) requestTranscriptJump(row, seq);
  }, []);
  // The Updates section's presses. His message lands in the chat, which opens if he had folded it.
  const viewRef = useRef(boardView);
  viewRef.current = boardView;
  const accountInputRef = useRef(accountInput);
  accountInputRef.current = accountInput;
  const { markSeen, see, watch, sight } = feed;
  // Summarize is his order to the master: offered where he may write to it, on a host that knows the order.
  const canSummarize = maySend && maySummarize && timeline.state.summary !== null;
  const accountPresses = useMemo<AccountPresses>(
    () => {
      // A press that leaves with what it did (Mark seen, Summarize) hands the keyboard on: to what he has seen, or
      // to the section's own press; with the whole section gone, to the first row.
      const handOn = (): void =>
        void requestAnimationFrame(() => {
          if (document.activeElement && document.activeElement !== document.body) return;
          const root = shell.current;
          (root?.querySelector<HTMLElement>('[data-fold="earlier"]') ?? root?.querySelector<HTMLElement>("[data-thread-lines]") ?? root?.querySelector<HTMLElement>("[data-board-key]"))?.focus();
        });
      // The one choice for every master (lib/threads/workLog.ts). The press he made leaves with it: the one that undoes
      // it, in its place, takes the focus.
      const chooseLog = (shown: boolean) => {
        setWorkLogShown(shown);
        requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>("[data-work-log]")?.focus({ preventScroll: true }));
      };
      return {
      onLines: () => {
        const on = !viewRef.current.lines;
        // Turned on with every line the threads wrote behind a fold: that fold opens too, or the press shows nothing.
        setBoardView(on ? { lines: true, ...linesWant(accountInputRef.current) } : { lines: false });
      },
      onMessages: () => setBoardView({ messages: !viewRef.current.messages }),
      onMore: () => setBoardView({ more: !viewRef.current.more }),
      onEarlier: () => setBoardView({ earlier: !viewRef.current.earlier }),
      onStretch: (key) => {
        const open = viewRef.current.stretches;
        setBoardView({ stretches: open.includes(key) ? open.filter((k) => k !== key) : [...open, key] });
      },
      onOlder: () => void timelineStore.older(),
      onRetry: () => timelineStore.head(),
      // Held while the master's host is out of reach, as every other press of the board is (R1-S12).
      held: hostHeld,
      onMarkSeen: markSeen
        ? (newest) =>
            // The split folding away is the answer to his own press, however late it comes: nothing glides for it.
            ownRequest(markSeen(newest)).then(handOn, (err: unknown) => {
              actionFailed("mark the updates seen", batchTitle, err);
              throw err;
            })
        : undefined,
      onSummarize: canSummarize
        ? () =>
            timelineStore
              .summarize(
                () => {
                  const link = registry.link(masterHost);
                  if (!link) throw new Error("The master's host is not connected");
                  return link.request<FeedSummary>("batch.summarize", { masterId });
                },
                // The summary takes the head and the updates it covers fold away; with none in the time the host
                // gives the master, he is told, and everything stands as it was.
                (written) => (written ? handOn() : actionFailed("summarize", batchTitle, new Error("The master did not answer in time. Nothing was archived"))),
              )
              // The host's refusal; an answer lost after the order left is none, and holds the press instead.
              .catch((err: unknown) => {
                actionFailed("summarize", batchTitle, err);
                throw err;
              })
        : undefined,
      onOpen: openFromTimeline,
      opens: (id) => openableRef.current.has(id),
      onJump: (seq) => {
        // On One Docket's page the transcript reads beside the board (its Transcript face).
        if (faces) setToTranscript((n) => n + 1);
        else setChatOpen(true);
        requestTranscriptJump(masterId, seq);
      },
      // The master's update: its chat goes to where it was posted (the chat opens if he had folded it; in a narrow
      // window it lies over the board), and the update he pressed counts as seen.
      onUpdate: (seq, at) => {
        if (faces) setToTranscript((n) => n + 1);
        else setChatOpen(true);
        requestTranscriptJump(masterId, seq);
        see(at);
      },
      ...(faces
        ? {
            label: "Work log",
            onHide: () => chooseLog(false),
            onShow: () => chooseLog(true),
            // A page the master made opens over the window, from the master's own host.
            onPage: (pageId: string, title: string) => openHtmlRenderOverlay({ sessionId: masterId, pageId, title, height: HTML_RENDER_MAX_HEIGHT }, masterHost),
          }
        : {}),
      watch,
      ruleRef: sight.ref,
      };
    },
    [setBoardView, timelineStore, markSeen, see, watch, sight, openFromTimeline, setChatOpen, masterId, masterHost, batchTitle, hostHeld, canSummarize, faces],
  );
  // Something of the master's besides the head's update is unseen: the head offers the way to it while some of it is
  // folded away or still on the host, or its end (the rule) is off screen. The press opens what "N more" folds and
  // lands on the oldest unseen update, the rule under it; with older ones still on the host, on the press that loads
  // them.
  const backlog = useMemo(() => account.some((item) => (item.kind === "update" && item.unseen) || item.kind === "more" || (item.kind === "older" && item.unseen)), [account]);
  const foldedUnseen = useMemo(() => account.some((item) => (item.kind === "more" && !item.open) || (item.kind === "older" && item.unseen)), [account]);
  const showUnseen = useCallback(() => {
    if (!viewRef.current.more) setBoardView({ more: true });
    requestAnimationFrame(() => {
      const items = accountRef.current;
      const oldest = items.findLast((item) => item.kind === "update" && item.unseen);
      const to = items.some((item) => item.key === "a:older:unseen") ? "a:older:unseen" : (oldest?.key ?? "a:rule");
      bringRef.current(to, 0, "end");
    });
  }, [setBoardView]);

  const waitsOnHim = useMemo(() => needsHim(items), [items]);
  // Folded, the board's stand-in above the composer names what needs him: the titles in the board's order.
  const needsNames = useCallback(() => {
    const titles: string[] = [];
    for (const item of items) {
      if (item.kind === "need") titles.push(needsById.get(item.id)?.title ?? "");
      else if (item.kind === "limit" && !item.limit.quiet) titles.push(item.limit.title);
      else if (item.kind === "step" && item.group === "needs") titles.push(stepWord(liveSteps(batch.get()).find((s) => s.id === item.stepId)?.name ?? ""));
      else if (item.kind === "thread" && item.row.group === "needs") {
        const plan = item.row.planId ? sessionStore.metaOf(item.row.planId) : null;
        titles.push(plan?.title || (sessionStore.metaOf(item.row.id) ?? item.row.fallback)?.title || "");
      }
    }
    return needsLine(titles);
  }, [items, needsById, batch]);
  // The chat's slots only when the pane hands new render functions, or the board folds: a board push renders no chat column, footer, transcript or composer.
  const { renderSlots, renderChat, onOpenSession: openSession } = props;
  const strip = useMemo(() => (hasBoard && !showBoard ? <LiveStrip holder={batch} needsOf={needsNames} onShow={showTheBoard} held={!!hostHeld} /> : undefined), [hasBoard, showBoard, batch, needsNames, showTheBoard, hostHeld]);
  // The run plan card (master/runPlan/): Classic draws it at the head of the master's transcript; One Docket's page
  // draws it in its own slot under the board's head (faces.RunPlan).
  // Its bones, and the line a failed read leaves, stand only where the host has said a plan is there: its own `plan`
  // need, a `run-plan` push, or a plan this window read before. Planned rows say nothing of one: titles alone
  // (`plan_threads` with no brief) make them too, and their card never came.
  const planKnown = useKnownPlan(session.id, masterHost);
  const planExpected = planKnown || view.needs.some((n) => n.id === PLAN_NEED_ID);
  // A thread on the board opens in the board's place; one that left it (archived) opens as its own.
  const openPlanned = useCallback((id: string) => (layoutRef.current.rows.some((row) => row.id === id || row.planId === id) ? open(id) : openSession?.(id)), [open, openSession]);
  // It reads its threads' states as the board does: from the digests, and the batch's word on what landed.
  const planSlot = useMemo(() => ({ master: meta ?? null, held: hostHeld, expected: planExpected, board: { digests, view, onOpen: openPlanned } }), [meta, hostHeld, planExpected, digests, view, openPlanned]);
  const planHead = useMemo(() => (faces ? null : <MasterPlan {...planSlot} masterHost={masterHost} />), [faces, planSlot, masterHost]);
  const chat = useMemo(() => (faces ? null : withPlanHead({ renderSlots, renderChat }, strip ? { topSlot: strip } : undefined, planHead)), [faces, renderSlots, renderChat, strip, planHead]);
  // One Docket's page builds the chat's slots once: the field docks under the board column, and the transcript reads
  // in the pane's Transcript face, mounted only while that face is in front. A master with no board is its whole chat.
  // A host that gives no slots (the desktop always does) leaves the chat whole: the face then holds the field too.
  const facesChat = useMemo(() => {
    if (!faces) return null;
    const opts: ChatOpts = { hearer: TO_THE_MASTER, ...(strip ? { topSlot: strip } : {}) };
    if (!renderSlots) {
      const whole = renderChat(opts);
      return { whole, transcript: whole, foot: () => null };
    }
    const slots = renderSlots(opts);
    return { whole: <ChatColumn slots={slots} />, transcript: slots.transcript, foot: (under: FieldUnder) => <BoardFoot slots={slots} under={under} /> };
  }, [faces, renderSlots, renderChat, strip]);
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
          onBack={() => {
            // A jump asked of this thread that never landed (its rows did not come) is dropped with the visit: a later
            // visit opens the thread as it stands.
            takeTranscriptJump(openId);
            setOpenId(null);
          }}
          onOpenFile={props.onOpenFile}
          onOpenDiff={props.onOpenDiff}
          onOpenSession={props.onOpenSession}
        />
      </div>
    );
  }

  const title = meta?.title || session.title || "Master";
  const listProps = {
    masterId: session.id,
    holder: batch,
    needs: needsById,
    landed: isLanded,
    blockedOf,
    hostOf,
    onOpen: open,
    onFold: toggleFold,
    menu: rowMenu,
    presses,
    selected: kept.keys,
    select,
    workingAction,
    onSort,
    account: accountPresses,
    order: keyOrder,
  };
  const board = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <LiveHead holder={batch} masterId={masterId} lives={!!faces} onRetry={retryBoard} needs={waitsOnHim} seen={feed.seen} watch={watch} sight={sight} folded={foldedUnseen} onShowUnseen={backlog ? showUnseen : undefined} onAsk={maySend ? askStatus : undefined} held={hostHeld} />
      {faces ? (
        <PlanSlotContext.Provider value={planSlot}>
          <faces.RunPlan masterId={masterId} environmentId={masterHost} />
        </PlanSlotContext.Provider>
      ) : null}
      <div className="relative flex min-h-0 min-w-0 flex-1" onKeyDown={onListKey}>
        <BoardDigestContext.Provider value={digests}>
          <AgentSummaryContext.Provider value={summaries}>
            <SeenMarkContext.Provider value={looked}>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-board-column="all">
                <BoardList items={items} scroller={scroller} savedScroll={savedScroll} estimateSize={estimateSize} api={list} {...listProps} />
              </div>
            </SeenMarkContext.Provider>
          </AgentSummaryContext.Provider>
        </BoardDigestContext.Provider>
        {/* Said as the selection changes, from a region that is there before the first pick. */}
        <span className="sr-only" aria-live="polite" data-selection-said>
          {kept.keys.size > 0 ? selectedWords(kept.keys.size) : ""}
        </span>
        {kept.keys.size > 0 ? <LiveSelectionBar count={kept.keys.size} chosen={chosenRows()} view={doneView ?? view} onAction={runSelection} onClear={clearSelection} /> : null}
      </div>
    </div>
  );

  const Page = faces && hasBoard ? faces.Page : null;
  return (
    <div ref={shell} className="relative flex min-h-0 min-w-0 flex-1">
      {Page ? (
        <Page
          masterId={masterId}
          environmentId={masterHost}
          workspaceId={session.workspaceId ?? ""}
          title={title}
          actions={actions}
          held={heldRowOf(props, session)}
          split={split}
          board={board}
          foot={facesChat?.foot ?? NO_FOOT}
          transcript={facesChat?.transcript}
          toTranscript={toTranscript}
          onCovered={setFacesCover}
        />
      ) : (
        <SplitShell
          board={board}
          chat={chat ?? facesChat?.whole}
          hasBoard={showBoard}
          splitState={split}
          collapsed={!chatOpen}
          onToggleChat={setChatOpen}
          title={title}
          actions={actions}
          held={heldRowOf(props, session)}
          narrowFold
        />
      )}
      {adding ? <BatchAddDialog masterId={session.id} kind={adding} onClose={() => setAdding(null)} /> : null}
      {archiving ? (
        <ArchiveBatchDialog
          which={archiving}
          count={archiving === "done" ? done.length : layout.rows.length}
          onCancel={() => setArchiving(null)}
          onConfirm={() => archiveBatch(session, rows, archiving, hostId)}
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
