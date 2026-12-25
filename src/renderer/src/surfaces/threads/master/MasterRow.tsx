import { memo, useContext, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { BusyLabel, Button } from "../../../components/ui/button";
import { linkMay } from "../../../lib/linkMayCore";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../components/ui/collapsible";
import { Item } from "../../../components/ui/item";
import { ROW_PRESS } from "../../../components/ui/press";
import { Progress } from "../../../components/ui/progress";
import { reveal, yields } from "../../../components/ui/reveal";
import { STATUS_WORD, StatusMark, statusText, statusToneClass } from "../../../components/ui/status";
import { TaskRows } from "../../../components/ui/task-list";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { useSlowClock } from "../../../lib/turnClock";
import { ChevronRight, MessageSquare, MoreHorizontal, Pause, Play, Star } from "../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { modKey } from "../../../lib/keys";
import { useKept } from "../../../lib/keptValue";
import { useNamedHost } from "../../../lib/hostPlatform";
import * as commands from "../../../lib/tcserver/commands";
import { useSessionMeta } from "../../../lib/tcserver/store";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { plainFolderAt } from "../../../lib/tcserver/workspaces";
import { hasRunningTurn } from "../../../lib/threadBatch";
import { actionFailed } from "../../../lib/threadActionToast";
import { marksAtRest } from "../../../lib/threadStripModel";
import { PERSISTENT_ALLOWANCE } from "@shared/etaWords";
import { detailText, plainStatus } from "@shared/statusWords";
import { reviewLine } from "@shared/reviewWords";
import { useLiveReview } from "../../../lib/threads/reviewPort";
import { ModelMark, modelMarkName, modelMarkTip, storeHostGlyph, type HostGlyphOf } from "../ModelMark";
import { tasksOf } from "../implementationBoard";
import { LookStrip } from "../prototype/LookStrip";
import { serverWaitsChunk } from "../../chunks";
import { TypeGlyph } from "../TypeGlyph";
import { agentTail, useRowAgents, type AgentLine, type RowAgents } from "./agentSummary";
import { agentTime, barShape, boardLine, doneBand, withHost, ownStatusLine, rowClock, rowDue, rowFacts, rowPercent, rowStage, statusWhen, tallyWords, taskDues, taskList } from "./rowBody";
import { useTaskFold } from "./taskFold";
import { DONE_BY, waitOf, type BoardGroupId } from "./boardModel";
import { useLiveFade } from "./boardMotion";
import type { PickHow } from "./boardSelection";
import { SeenMarkContext, typeWord, useBoardDigest, useRowMeta, type BoardRowRef, type RowHost, hostSaid } from "./useMasterModel";
import { CutTip } from "../../../components/cutTip";
import { CLOCK_COLUMN_CLASS, COLUMNS_CLASS, COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, DUE_CLOCK_CLASS, DUE_UNSURE_CLASS, FIGURE_CLASS, LEAD_GRID_CLASS, MODEL_COLUMN_CLASS, MODEL_NAME_CLASS } from "./columns";
import { pastDescription } from "./pastTimes";

/**
 * One thread of the batch (docs/LAYOUT.md "Master", "The rows, on columns"),
 * on the board's columns (columns.ts): every text on an edge that repeats
 * down the board, what belongs with it stacked under it on that edge, two
 * sizes (docs/DESIGN.md "Grounded text").
 *
 * A live row (Needs you, Working). The lead column: the type's glyph (its
 * word on hover; a star for a master of its own batch) and the state's
 * glyph, and under them, on the status's own line, when the status was
 * said. The thread: the title in 13px medium with the host's glyph, and
 * under it on the same edge the thread's own line, whole (rowBody.ts
 * `boardLine`): a question or an approval in amber, a failure in red after
 * its word, a working thread's own status; a row with a one-press fix
 * shows it at that line's end (Resume on a stopped thread). Model: the
 * provider's mark with the model and its effort. Done: on a Working row
 * with a task list the percent, under it the bar, under that the tally,
 * which is the press that opens the list (taskFold.ts); any other live row
 * with tasks says its tally there. Done by: the row's clock, a Working
 * row's finish as a figure, and under it how late it is, then the amber
 * quiet fact. A Working row is one object: 12px above and under it and a
 * hairline over it. Under its lines, its live subagents, one still line
 * each (AgentLines), the open task list on the same columns, and for a
 * prototype showing looks the newest round as small pictures
 * (prototype/LookStrip.tsx): they take no press of their own, so the row's
 * press opens the thread, where he picks.
 *
 * A row that only waits or has landed: its title, under it on the same
 * edge why it waits (a landed row its summary, if it has one), and the
 * same Model and Done by edges (a landed row's clock is when it landed). A
 * landed row he has seen is muted by its title; one new to him is not
 * (`fresh`). A working row whose own status line was written after what he
 * has seen of the batch says it in the foreground, not muted (`newLine`),
 * until his next visit: the one sign of something new on a thread.
 *
 * A row of a host out of reach is muted by its title and keeps Message
 * alone. A click opens the thread's full view in the board's place; on
 * hover Message, the one verb the state calls for (Pause, Continue,
 * Resume, Start now) and ⋯, the thread's menu (lib/threadMenu.ts), stand
 * over the Model column (a one-line row's end), never over a figure; a
 * right-click on the row or an agent line opens the menu too (MasterView's
 * one context menu reads `data-menu-id`). Every action goes to the row's
 * own host. A ⌘-click adds the row to the selection or takes it out and a
 * Shift-click takes the run (boardSelection.ts); a selected row is filled
 * `muted`, a run of them as one block.
 *
 * `MasterRow` reads its own meta, its plan's, its digest (the host's
 * `batch.board`) and its agents' lines, and takes nothing else that
 * changes but the half-minute clock: one child's activity re-renders this
 * row alone, and nothing here loads a transcript, polls a context or reads
 * notes. `MasterRowView` draws from props alone, so a static preview
 * renders it without a store.
 */

/** The board's thread menu (chrome/useThreadMenu.tsx): the rows a thread's ⋯ shows and its picks. */
export type RowMenu = {
  rowsFor: (id: string) => readonly MenuRow[];
  onPick: (id: string, pick: string) => void;
  onOpenChange: (id: string, open: boolean) => void;
};

/** Where a selected row stands in a run of selected rows: the block's corners are the run's, not each row's. */
export type SelectedAs = "only" | "first" | "mid" | "last";

/** The corners a selected row gives up to its selected neighbours. */
const RUN_CORNERS: Record<SelectedAs, string> = { only: "", first: "rounded-b-none", mid: "rounded-none", last: "rounded-t-none" };

export type { HostGlyphOf };
export { modelMarkName, modelMarkTip };

const hostGlyph = storeHostGlyph;

/** An act on a server that waits for his press, answered on the row (servers/ThreadWaits.tsx). */
const ThreadWaits = serverWaitsChunk.surface("ThreadWaits");

/** What a board row never shows: the live context and each event's stamp. */
const UNSHOWN = new Set<string>(["context", "lastEventAt"]);

/** True when the two metas differ only in what a row never shows. */
export function sameShownMeta(a: SessionMeta, b: SessionMeta): boolean {
  if (a === b) return true;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (UNSHOWN.has(key)) continue;
    const x = (a as unknown as Record<string, unknown>)[key];
    const y = (b as unknown as Record<string, unknown>)[key];
    if (x === y) continue;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
    if (JSON.stringify(x) !== JSON.stringify(y)) return false;
  }
  return true;
}

/** The meta a row last drew, kept while only what it never shows changes, so
 *  the row and everything under it render again only for what they show. */
const sameShown = (kept: SessionMeta | null, next: SessionMeta | null): boolean => kept !== null && next !== null && sameShownMeta(kept, next);

export const MasterRow = memo(function MasterRow({
  masterId,
  rowRef,
  landed,
  blocked = null,
  host,
  dense = false,
  fresh = false,
  times = false,
  selected = false,
  onSelect,
  onOpen,
  menu,
}: {
  /** The master whose board this is: the fold memory's scope. */
  masterId: string;
  rowRef: BoardRowRef;
  /** The batch marked this row's branch landed. */
  landed: boolean;
  /** Why this child blocks the batch's end ("ended its turn without completing"); null for every other row. */
  blocked?: string | null;
  /** The thread's host when it is not the master's; null otherwise. */
  host: RowHost | null;
  /** One line (Waiting, Finished) in place of two. */
  dense?: boolean;
  /** A Landed row he has not seen yet. */
  fresh?: boolean;
  /** Its group's heading says "Done by": the clock is the row's finish, or nothing with no time from its host. */
  times?: boolean;
  /** He selected the row, and where it stands in a run of selected rows. */
  selected?: SelectedAs | false;
  /** A ⌘-click (`one`) or a Shift-click (`run`) on the row, by the id of the thread it shows. */
  onSelect?: (key: string, how: PickHow) => void;
  /** Open the thread's full view; `focus` lands in its composer. */
  onOpen: (id: string, focus?: boolean) => void;
  /** The thread's menu: the ⋯ button's rows (a right-click reads `data-menu-id`). */
  menu: RowMenu;
}) {
  const meta = useKept(useRowMeta(rowRef), sameShown);
  const plan = useSessionMeta(rowRef.planId);
  const digest = useBoardDigest(rowRef.id);
  const agents = useRowAgents(rowRef.id);
  // The line was written after his last look at the batch (feedSeen.ts): it reads new until his next visit.
  const seenAt = useContext(SeenMarkContext);
  const newLine = seenAt !== null && digest.stateAt !== undefined && digest.stateAt > seenAt;
  const [tasksOpen, setTasksOpen] = useTaskFold(masterId, rowRef.key);
  // The half-minute clock: a row's time in its state is whole minutes.
  const now = useSlowClock(usePaneVisible());
  const named = useNamedHost(meta?.environmentId);
  if (!meta) return null;
  return (
    <ShownRow
      meta={meta}
      planTitle={plan?.title}
      planId={plan?.id}
      digest={digest}
      agents={dense ? null : agents}
      landed={landed}
      blocked={blocked}
      host={host}
      hostGlyph={hostGlyph}
      named={named}
      onOpen={onOpen}
      menu={menu}
      group={rowRef.group}
      linkDown={rowRef.wait === "host-link"}
      dense={dense}
      fresh={fresh}
      newLine={newLine}
      rowKey={rowRef.id}
      selected={selected}
      onSelect={onSelect}
      // A row whose host is out of reach says no finish: its time is from when it was last heard.
      clock={times ? (host?.offline ? "" : rowDue(digest, now || Date.now())) : rowClock(meta, digest, rowRef.group, now || Date.now())}
      due={times}
      now={now || Date.now()}
      tasksOpen={tasksOpen === true}
      onTasksOpen={setTasksOpen}
    />
  );
});

const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
const NO_FACTS = { late: "", quiet: "", run: "" } as const;

/** The row's actions over line one's end: the shared hover reveal, at once
 *  on the row's keyboard focus, taking no pointer at rest; the model mark
 *  and the clock under them yield on the same timing. */
const REVEALS = reveal("", { row: true, overlay: true });
const YIELDS = yields("");

export { CLOCK_COLUMN_CLASS, COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, DUE_CLOCK_CLASS, DUE_UNSURE_CLASS, FIGURE_CLASS, LEAD_GRID_CLASS, MODEL_COLUMN_CLASS };
/** What stands under a finish on its right edge: how late it is, in the foreground at medium weight (found in one
 *  place on every row; never amber, which is for what needs him), and the amber quiet fact under that. */
/** A bar's fill eases to its new band's colour with its slide: this board's bars alone (the usage meter's swap stays at once). */
const BAND_EASES = "[&_[data-slot=progress-indicator]]:transition-[transform,background-color]";
const LATE_CLASS = "text-xs leading-4 font-medium whitespace-nowrap text-foreground tabular-nums";
const QUIET_CLASS = "text-xs leading-4 whitespace-nowrap text-warning tabular-nums";
/** A Working row is one object: 12px of air above and under it, more than any gap inside it, and a hairline over it. */
const WORKING_ROW_CLASS = "py-3 before:pointer-events-none before:absolute before:inset-x-2 before:top-0 before:h-px before:bg-border before:content-['']";
/** Amber and red say their detail in the state's tone; every other detail is muted. */
const TONED = "**:data-[slot=status-detail]:text-current";
/** A line newer than he has seen says its detail in the foreground. */
const NEW_LINE = "**:data-[slot=status-detail]:text-foreground";
/** In a pane under 32rem a line that says something takes a second line, since a cut sentence can say the opposite of
 *  the whole one: a Needs you row's title, and every live row's own line (what it asks, where its work stands). */
const ASK_TITLE = "leading-5 @max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal";
const WHOLE_LINE = "**:data-[slot=status-detail]:line-clamp-4 **:data-[slot=status-detail]:whitespace-normal **:data-[slot=status-detail]:[overflow-wrap:anywhere]";
const WHOLE_TEXT = "@max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal";
/** When a row's status was posted: one quiet column before the sentence on every row, the Updates list's own width,
 *  so "when, then what" reads one way down the board and no sentence moves as a time ticks. */
export const WHEN_COLUMN_CLASS = "truncate text-xs leading-4 text-muted-foreground tabular-nums";

/** The view, drawn again only when what it is handed changes: the row's own
 *  subscriptions wake it on every push of its thread, most of which it keeps. */
const ShownRow = memo(function ShownRow(props: Parameters<typeof MasterRowView>[0]) {
  return <MasterRowView {...props} />;
});

/** A press that waits for its request: the button spins in place and takes no second press. */
export function useBusy(run?: () => Promise<unknown>): { busy: boolean; press: (e: MouseEvent) => void } {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    press: (e) => {
      e.stopPropagation();
      if (busy || !run) return;
      setBusy(true);
      void run()
        .catch(() => undefined)
        .finally(() => setBusy(false));
    },
  };
}

/** The one verb a thread's state calls for, in the thread menu's words; null when it calls for none. */
export function rowVerb(meta: SessionMeta): { label: string; icon: typeof Play; failed: string; run: () => Promise<unknown> } | null {
  if (meta.status === "queued") return { label: "Start now", icon: Play, failed: "start it now", run: () => commands.startNow(meta.id) };
  if (hasRunningTurn(meta)) return { label: "Pause", icon: Pause, failed: "pause it", run: () => commands.pause(meta.id) };
  if (meta.status === "paused") return { label: "Continue", icon: Play, failed: "continue it", run: () => commands.resume(meta.id) };
  // The harness is gone: the same resume boots a fresh one (the thread menu's words).
  if (meta.status === "stopped") return { label: "Resume", icon: Play, failed: "resume it", run: () => commands.resume(meta.id) };
  return null;
}

export function MasterRowView({
  meta,
  planTitle,
  planId,
  digest,
  agents,
  landed,
  blocked = null,
  host,
  hostGlyph,
  named = "",
  onOpen,
  menu,
  group,
  linkDown = false,
  dense = false,
  fresh = false,
  newLine = false,
  rowKey,
  selected = false,
  onSelect,
  clock = "",
  due = false,
  now = 0,
  tasksOpen = false,
  onTasksOpen,
}: {
  meta: SessionMeta;
  /** The plan's title when the row is a plan and the build it started. */
  planTitle?: string;
  planId?: string;
  digest: BoardDigest;
  agents: RowAgents | null;
  landed: boolean;
  blocked?: string | null;
  host: RowHost | null;
  hostGlyph: HostGlyphOf;
  /** The thread's host's name, given only when another linked host is of its kind (hostPlatform.ts `namedHost`). */
  named?: string;
  onOpen: (id: string, focus?: boolean) => void;
  menu: RowMenu;
  /** The group the board put the row in (boardModel.ts `boardGroupOf`). */
  group: BoardGroupId;
  /** The batch cannot reach the row's host: it waits on the link. */
  linkDown?: boolean;
  dense?: boolean;
  fresh?: boolean;
  /** The thread's own status line is newer than he has seen: it reads in the foreground, not muted. */
  newLine?: boolean;
  /** What a selection holds the row by: the id of the thread it shows. */
  rowKey?: string;
  selected?: SelectedAs | false;
  onSelect?: (key: string, how: PickHow) => void;
  /** The row's clock, as text (rowBody.ts `rowClock`). */
  clock?: string;
  /** The clock is when the row will be done (rowBody.ts `rowDue`), under a heading that says so: in the foreground, as a fact he reads. */
  due?: boolean;
  /** The row's clock, for what a Working row says of its thread beyond its line (rowBody.ts `rowFacts`), and what its open task list says each task's end against; 0 says none. */
  now?: number;
  /** He opened the task list under the bar. */
  tasksOpen?: boolean;
  /** Records his choice; undefined folds it back. */
  onTasksOpen?: (choice: boolean | undefined) => void;
}) {
  const title = planTitle || meta.title;
  const wait = waitOf(meta, digest.wait, linkDown);
  // Where its review stands, in the line its own status takes (a layout that binds reviews: lib/threads/reviewPort.ts).
  // A reading seat's minutes move with the board's half-minute clock (`now`); with none the line names no minutes.
  const review = useLiveReview(meta.environmentId, meta.id);
  const told = review ? { ...digest, state: reviewLine(review, { clock: clockTime, now: now || undefined }) } : digest;
  const line = boardLine(meta, told, { group, landed, blocked, wait, model: modelMarkName(meta.provider, meta.model), hostName: host?.name, noBranch: !meta.openedRepo && plainFolderAt(meta.environmentId, meta.cwd), ...(host?.offline ? { hostSaid: hostSaid(host) } : {}), named });
  const { state, toned } = line;
  const tasks = taskList(digest);
  // The bar is a working row's: it keeps line two, and the row's line goes under it.
  const shape = barShape(meta, digest, line, group, tasksOpen);
  const progress = dense ? null : shape.bar;
  // Only a working thread's own words read new: a question, a failure and a cause have their own tone.
  const ownLine = detailText(told.state);
  // Said once: the open list names the task in hand on its own row, and a busy row's agent lines name what it waits
  // on (its own status is never among them, and stays).
  const said = (progress !== null && shape.said) || (state === "watching" && (agents?.lines.length ?? 0) > 0 && line.detail !== ownLine);
  const detail = said ? "" : line.detail;
  // With a second host of its kind the row names its own after its words (", on Mac mini"): the glyph alone cannot.
  const shown = withHost(detail, line.where);
  // The word the glyph stands for and the detail, as one name for readers.
  // A busy thread's line is whole, with no state word before it.
  const lineSaid = line.word === false && state === "watching" ? statusText(state, shown) : plainStatus(line.word || STATUS_WORD[state], shown);
  // Whether the thread is alive, in one fact after the line: amber when what it runs has gone quiet too long; then
  // how far its finish has slipped. A Waiting row whose clock is its finish says the same two after its cause (a
  // thread waiting to merge may be late, or stuck); the command's count is a Working row's alone.
  const finish = due && !host?.offline ? digest.eta : null;
  // Where its job stands, said once: under the finish, where "Finishing" stands.
  // A review's line says its stage already: the stage word is not said again under the finish.
  const stage = finish && !review ? rowStage(digest, now || Date.now()) : "";
  // The line is the thread's own status, by where its words came from (a question, a failure and a cause are not).
  const ownStatus = !dense && !!detail && ownStatusLine(meta, told, line, group);
  const facts =
    dense && group === "waiting" && due
      ? rowFacts(meta, now, false, finish)
      : !dense && group === "working"
        ? rowFacts(meta, now, !ownStatus && !!detail && detail === detailText(meta.busyWith?.line), finish)
        : NO_FACTS;
  // A status says when the thread posted it, from the row that carried the line (`stateAt`): how long ago under an
  // hour, its clock time after (`statusWhen`), on the board's half-minute clock. The line of what a thread runs has its
  // own age instead, which is why a status never takes the command's count or last output as its fact.
  // A review's line is as old as the review's state.
  const saidAt = review ? review.since : digest.stateAt;
  const when = ownStatus && saidAt !== undefined && now > 0 ? statusWhen(saidAt, now) : "";
  const statusLabel = [lineSaid, when, facts.run, stage, facts.late, facts.quiet].filter(Boolean).join(", ");
  // Said once to a reader: the row's label holds the time and the facts, so the words on screen are the eye's alone.
  // When the status was said has one place on every row: the lead column, on the sentence's own line, the column the
  // Updates list keeps its times in. In a pane under 28rem that column is the glyph's alone and the age goes under
  // the sentence, on its edge.
  const whenMark = when ? (
    <span aria-hidden className={cn(WHEN_COLUMN_CLASS, "basis-full @max-[28rem]:hidden")} data-line-age>
      {when}
    </span>
  ) : null;
  const whenUnder = when ? (
    <span aria-hidden className={cn(WHEN_COLUMN_CLASS, "hidden @max-[28rem]:block")} data-line-age="under">
      {when}
    </span>
  ) : null;
  // How late and whether it has gone quiet stand under the finish, on the Done by edge: one place on every row.
  const lateMark = facts.late ? (
    // Read off a finish that may itself be later (the thread has gone quiet), it is no surer than that finish: muted with it.
    <span aria-hidden className={cn(LATE_CLASS, due && !!facts.quiet && "text-muted-foreground")} data-line-late>
      {facts.late}
    </span>
  ) : null;
  const quietMark = facts.quiet ? (
    <span aria-hidden className={QUIET_CLASS} data-line-fact data-quiet>
      {facts.quiet}
    </span>
  ) : null;
  // The command's own count is part of the sentence of what the thread runs: one text, one size.
  // The count never breaks across lines ("14 of 40").
  const said13 = withHost(facts.run && detail ? `${detail}, ${facts.run.replace(/ /g, "\u00a0")}` : detail, line.where);
  // A status that changes while he looks, and a finish that moves, fade their new words in, in place: no row moves
  // for them, and a tick of an age or of an elapsed clock is no change (boardMotion.ts). Only the words that changed
  // fade: the status and its age, never the count or the fact beside them.
  const statusLine = useLiveFade(ownStatus ? detail : "", "[data-line-age], [data-row-said], [data-row-status]");
  // When it was said changes with the words: its place in the lead column fades with them.
  const ageLine = useLiveFade(ownStatus ? detail : "", "[data-line-age]");
  const finishClock = useLiveFade(due ? clock : "");
  const tally = dense || progress || group === "landed" || tasks.length === 0 ? null : tallyWords(tasks.filter((t) => t.status === "completed").length, tasks.length);
  // The host's percent, on the row's clock: only on a Working row whose times are drawn.
  const percent = !dense && group === "working" ? rowPercent(finish, now) : null;
  const fresher = newLine && ownStatus;
  // A row of a host that is away, and a landing he has seen, read muted by the title.
  const quiet = !!host?.offline || (group === "landed" && !fresh);
  const type = typeWord(meta);

  // React bubbles a portal's events through the tree: a pick in the ⋯
  // menu (rendered in a portal) reaches this row's handlers. Only a click
  // or key inside the row's own DOM opens the thread.
  const own = (e: { currentTarget: EventTarget; target: EventTarget }) => (e.currentTarget as Node).contains(e.target as Node);
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || !own(e)) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      // Shift+Space is the keyboard's ⌘-click: it adds the row to the selection or takes it out.
      if (e.key === " " && e.shiftKey && onSelect && rowKey !== undefined) onSelect(rowKey, "one");
      else onOpen(meta.id);
    }
  };
  // Read with the row's own render (a map lookup, no subscription): the board's offline fact, then the key.
  const refused = !!host?.offline || !linkMay(meta.environmentId, "session.pause");
  const verb = refused ? null : rowVerb(meta);
  const run = verb ? () => void verb.run().catch((err: unknown) => actionFailed(verb.failed, meta.title || "Untitled", err)) : undefined;
  // Under Needs you a held thread's way on (Resume, Continue) is the row's one-press fix: it shows at rest, as a word.
  // A question has none: only his answer clears it.
  const fix = verb && group === "needs" && !dense && (meta.status === "stopped" || meta.status === "paused") ? verb : null;
  // One press, one request: the word spins in place until the host answers.
  const fixing = useBusy(fix ? () => fix.run().catch((err: unknown) => actionFailed(fix.failed, meta.title || "Untitled", err)) : undefined);

  const lead = (
    <span className="flex h-5 shrink-0 items-center">
      {meta.isMaster ? (
        <Tooltip>
          <TooltipTrigger render={<span className="flex text-muted-foreground" role="img" aria-label="Master" />}>
            <Star className="size-4" />
          </TooltipTrigger>
          <TooltipContent>Master</TooltipContent>
        </Tooltip>
      ) : meta.threadType ? (
        <Tooltip>
          <TooltipTrigger render={<span className="flex" role="img" aria-label={type || undefined} />}>
            <TypeGlyph type={meta.threadType} className="size-4" />
          </TooltipTrigger>
          {type ? <TooltipContent>{type}</TooltipContent> : null}
        </Tooltip>
      ) : null}
    </span>
  );
  const ask = !dense && group === "needs";
  const titleText = (
    <CutTip text={title || "Untitled"}>
      <span className={cn("min-w-0 truncate text-[13px] font-medium", quiet ? "text-muted-foreground" : "text-foreground", ask && ASK_TITLE)} data-row-title>
        {title || "Untitled"}
      </span>
    </CutTip>
  );
  const unsure = due && !!facts.quiet;
  const estimating = due && !host?.offline && group === "working" && !finish && meta.provider === "codex" && meta.reasoning === "persistent";
  const finishing = finish?.finishing || (estimating && tasks.length > 0 && tasks.every((t) => t.status === "completed"));
  const range = Math.max(clock.indexOf(" to "), 0);
  const clockMark = (
    <span className={cn(CLOCK_COLUMN_CLASS, dense && YIELDS, due && (unsure ? DUE_UNSURE_CLASS : DUE_CLOCK_CLASS))} data-clock data-due={due || undefined} data-unsure={unsure || undefined} aria-description={group === "landed" ? pastDescription(digest.past, now) : undefined}>
      {due && clock ? <span className="sr-only">{DONE_BY} </span> : null}
      {/* The fade of a finish that moved is the words' own: the column's opacity is what yields it to the hover actions. */}
      <span ref={finishClock}>
        {/* A weak forecast's range is wider than the column: its two ends stand one over the other on the edge. */}
        {due && range ? (
          <>
            {clock.slice(0, range + 3)}
            <br />
            {clock.slice(range + 4)}
          </>
        ) : (
          clock
        )}
      </span>
    </span>
  );
  // The finish, and under it on the same right edge how late it is, then the amber quiet fact.
  const dueCell = (
    <span className="flex min-w-0 flex-col items-end" data-due-cell>
      {estimating ? null : clockMark}
      {finishing || estimating || stage ? (
        <span className="text-xs leading-4 text-muted-foreground" data-forecast-state aria-description={estimating ? PERSISTENT_ALLOWANCE : undefined}>
          {finishing ? "Finishing" : estimating ? "Estimating" : stage}
        </span>
      ) : null}
      {lateMark}
      {quietMark}
    </span>
  );
  const modelMark = <ModelMark meta={meta} effort nameClassName={MODEL_NAME_CLASS} effortClassName={MODEL_NAME_CLASS} />;
  // A one-line row's end: the same three columns on the same edges, the Done column's place kept empty.
  const ends = (
    <span className={cn("flex shrink-0 items-start", COLUMN_GAP_CLASS)}>
      <span className={cn(MODEL_COLUMN_CLASS, "h-5")} data-model-column>
        {modelMark}
      </span>
      <span className={DONE_COLUMN_CLASS} />
      {dueCell}
    </span>
  );
  const actions = (
    // On a one-line row the actions stand over its end, which yields; on a Working row over the Model column alone,
    // so its figures are never covered.
    <span data-actions onKeyDown={stop} className={cn("absolute flex gap-0.5", dense ? "top-1 right-2" : "-top-0.5 right-0", REVEALS)}>
      <RowAction label="Message" onClick={() => onOpen(meta.id, true)}>
        <MessageSquare />
      </RowAction>
      {/* A host away, or a key that may not, would refuse the verb and the menu's: Message alone stays, it opens the mirror (D5). */}
      {verb && run && !fix ? (
        <RowAction label={verb.label} onClick={run}>
          <verb.icon />
        </RowAction>
      ) : null}
      {refused ? null : (
        <RowsMenu
          label="Thread actions"
          tip={{ label: "More" }}
          trigger={
            <Button variant="ghost" size="icon-xs" aria-label="Thread actions" onClick={stop}>
              <MoreHorizontal />
            </Button>
          }
          rows={() => menu.rowsFor(meta.id)}
          onPick={(pick) => menu.onPick(meta.id, pick)}
          onOpenChange={(open) => menu.onOpenChange(meta.id, open)}
          align="start"
        />
      )}
    </span>
  );
  const rowProps = {
    size: "xs",
    role: "button",
    tabIndex: 0,
    onClick: (e: MouseEvent) => {
      if (!own(e)) return;
      // ⌘ adds the row or takes it out, Shift takes the run; a plain click opens the thread, as it always has.
      const how: PickHow | null = !onSelect || rowKey === undefined ? null : e.shiftKey ? "run" : modKey(e) ? "one" : null;
      if (how) onSelect?.(rowKey!, how);
      else onOpen(meta.id);
    },
    // A Shift-click would select the text between the two rows: it selects rows. The row still takes the focus.
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      if (!e.shiftKey || !onSelect || !own(e)) return;
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
    },
    onKeyDown: onKey,
    "data-board-key": rowKey,
    "data-selected": selected || undefined,
    "data-menu-id": meta.id,
    "data-status": meta.status,
    "data-type": meta.threadType ?? undefined,
    "data-kind": meta.isMaster ? "master" : "thread",
    "data-group": group,
    "data-plan": planId,
    "data-host": host?.id,
    "data-host-offline": host?.offline || undefined,
    "data-fresh": fresh || undefined,
    "data-new-line": fresher || undefined,
  } as const;
  // A press on a control inside the row (its actions, the task bar) is that control's: the row keeps its hover fill.
  // Selected is `muted`, darker than the hover wash and in its place (DESIGN.md: rest, hover, selected).
  const ROW = cn(
    // No border of its own: the row's glyph stands on the pane's 8px, where the headings' words and the Updates' times stand.
    "group relative grid cursor-default gap-x-2 gap-y-0 rounded-md border-0 px-2",
    LEAD_GRID_CLASS,
    selected ? cn("bg-muted", RUN_CORNERS[selected]) : cn(ROW_PRESS, "[&:has(button:active)]:bg-foreground/5"),
  );
  const picked = selected ? <span className="sr-only">Selected</span> : null;

  if (dense) {
    return (
      <Item {...rowProps} data-dense className={cn(ROW, "items-start py-1.5")}>
        {lead}
        <span className={cn("flex min-w-0 items-start", COLUMN_GAP_CLASS)}>
          {/* The title, and under it on the same left edge why the row waits: stacked at every width, never trailing it. */}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-5 min-w-0 items-center gap-2">
              {titleText}
              {hostGlyph(meta.environmentId, host?.offline ? hostSaid(host) : undefined)}
            </span>
            {detail ? (
              <CutTip text={shown}>
                <span className={cn("min-w-0 truncate text-xs leading-4 text-muted-foreground", WHOLE_TEXT)} data-row-status aria-label={statusLabel}>
                  {shown}
                </span>
              </CutTip>
            ) : (
              <span className="sr-only" data-row-status>
                {statusLabel}
              </span>
            )}
          </span>
          {ends}
        </span>
        {picked}
        {actions}
      </Item>
    );
  }

  const glyph = marksAtRest(state) ? <StatusMark state={state} word={false} {...(progress ? { "aria-label": statusLabel } : { "aria-hidden": true })} /> : null;
  const working = group === "working";
  // Done: the percent, the bar under it on the same left edge (its fill is the percent), and under the bar the tally,
  // which is the handle that opens the tasks. `under`: its place in a pane under 28rem, under the thread's status.
  const doneCell = (under: boolean) =>
    progress || percent !== null ? (
      <span className={cn("min-w-0 flex-col", under ? "hidden pt-1.5 @max-[28rem]:flex" : cn(DONE_COLUMN_CLASS, "flex"))} data-done={under ? "under" : ""}>
        {/* The percent and its bar are the host's number alone: with none, the cell says the tally and claims no fill.
            The fill wears the band its percent is in (red, orange, yellow, green); a thread that is not at work
            keeps the muted fill, and the figure its own ink at every percent. */}
        {percent !== null ? (
          <>
            <span className={cn(FIGURE_CLASS, state === "working" ? "text-foreground" : "text-muted-foreground")} data-percent>
              {percent}%<span className="sr-only"> done</span>
            </span>
            <span className="flex h-3 items-center">
              <Progress value={percent} max={100} fill={state === "working" ? doneBand(percent) : "muted"} aria-hidden data-bar className={cn("w-full", BAND_EASES)} />
            </span>
          </>
        ) : null}
        {/* The whole tally line is the press, its hit area 24px or more at every shape: it reaches up over the bar, or
            2px above and under its own line. Its click and keys stay off the row, which would open the thread. */}
        {progress ? (
          <CollapsibleTrigger
            aria-label={`Tasks: ${String(progress.done)} of ${String(progress.total)} done`}
            onClick={stop}
            onKeyDown={stop}
            className={cn("relative -mx-1 flex w-fit max-w-[calc(100%+8px)] min-w-0 items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground tabular-nums after:absolute after:inset-x-0 after:content-['']", percent !== null ? "h-4 leading-4 after:-top-3 after:bottom-0" : "h-5 leading-5 after:-inset-y-0.5", ROW_PRESS)}
            data-task-press
          >
            <span className="min-w-0 truncate" dir="ltr" data-bar-tally>
              {tallyWords(progress.done, progress.total)}
            </span>
            <ChevronRight aria-hidden className={cn("size-3 shrink-0", DISCLOSURE_CHEVRON, tasksOpen && "rotate-90")} />
          </CollapsibleTrigger>
        ) : tally ? (
          // A row with tasks and no fold (a paused thread, a chat with a list) keeps its tally under the host's figure.
          <span className="min-w-0 truncate text-xs leading-4 text-muted-foreground tabular-nums" data-tally={under ? "under" : ""}>
            {tally}
          </span>
        ) : null}
      </span>
    ) : tally ? (
      <span className={cn("min-w-0 truncate text-xs leading-5 text-muted-foreground tabular-nums", under ? "hidden @max-[28rem]:block" : cn(DONE_COLUMN_CLASS, "block"))} data-tally={under ? "under" : ""}>
        {tally}
      </span>
    ) : under ? null : (
      <span className={DONE_COLUMN_CLASS} />
    );
  // The row's line, under the title on its left edge. A thread's own words are whole: two lines, four where the
  // column is narrow (a status is a hundred characters at most), and whole on hover when an older one is longer.
  const plainLine = working && line.word === false;
  const saidLine = !detail ? null : plainLine ? (
    <CutTip text={said13}>
      <span className={cn("line-clamp-4 min-w-0 text-xs leading-4 text-pretty [overflow-wrap:anywhere]", fresher ? "text-foreground" : "text-muted-foreground")} data-row-said>
        {said13}
      </span>
    </CutTip>
  ) : (
    <CutTip text={shown}>
      {/* Found by an attribute of its own: as a tooltip's trigger the mark's slot becomes the trigger's once tooltips wake. */}
      <StatusMark data-row-status="" state={state} glyph={false} word={line.word} detail={shown || undefined} className={cn("min-w-0 flex-1", toned && TONED, fresher && NEW_LINE, WHOLE_LINE)} />
    </CutTip>
  );
  return (
    <Item {...rowProps} className={cn(ROW, "items-start", working ? WORKING_ROW_CLASS : "py-1.5")}>
      {/* The task list's press is in the Done cell and its list under the row's lines: one disclosure around both, with no box of its own. */}
      <Collapsible open={tasksOpen} onOpenChange={(next) => onTasksOpen?.(next ? true : undefined)} className="contents" data-task-bar={progress ? "" : undefined}>
        {/* The lead column: the type's glyph and the state's on line one; under them, on the status's own line, when it was said. */}
        <span ref={ageLine} className="flex min-w-0 flex-wrap content-start items-center gap-x-1.5" data-row-lead>
          {lead}
          <span className="flex h-5 shrink-0 items-center @max-[28rem]:h-4" data-row-glyph>
            {glyph}
          </span>
          {whenMark}
        </span>
        <span className={cn("grid min-w-0 items-start", COLUMN_GAP_CLASS, COLUMNS_CLASS)}>
          {/* The thread: its title, and under it on the same left edge its line. */}
          <span ref={statusLine} className="flex min-w-0 flex-col" data-row-thread>
            <span className={cn("flex min-w-0 gap-2", ask ? "min-h-5 items-center @max-[32rem]:items-start" : "h-5 items-center")}>
              {titleText}
              {hostGlyph(meta.environmentId, host?.offline ? hostSaid(host) : undefined)}
            </span>
            {/* A bar row's glyph names its status for a reader, so the words here are the eye's alone; any other row's line carries the name. */}
            <span aria-hidden={progress ? true : undefined} aria-label={progress ? undefined : statusLabel} role={progress ? undefined : "group"} className="flex min-h-4 min-w-0 items-start gap-x-2" data-row-status>
              {saidLine}
              {fix ? (
                // 20px in a 16px line: the button's own 2px above and under.
                <Button variant="secondary" size="xs" className="-my-0.5 ms-auto h-5 shrink-0" onClick={fixing.press} onKeyDown={stop} disabled={fixing.busy} aria-busy={fixing.busy || undefined} data-fix>
                  <BusyLabel busy={fixing.busy} label={fix.label} />
                </Button>
              ) : null}
            </span>
            {whenUnder}
            {doneCell(true)}
          </span>
          {/* Model: the provider's mark and the model's name, and over them on hover the row's actions. */}
          <span className={cn(MODEL_COLUMN_CLASS, "relative h-5")} data-model-column>
            {modelMark}
            {actions}
          </span>
          {doneCell(false)}
          {dueCell}
        </span>

        {agents ? (
          <>
            <span />
            {/* Its subagents' times are drawn where its own is: under a heading that says "Done by", from a host in reach. */}
            <AgentLines agents={agents} times={due && !host?.offline ? digest.agents : undefined} now={now} hostGlyph={hostGlyph} onOpen={onOpen} />
          </>
        ) : null}

        {/* The open task list, on the row's own columns: each task's mark in the lead column, its words on the
            thread's edge, when it is expected done on the Done by edge. */}
        {progress ? (
          <CollapsibleContent className="col-span-full" data-task-fold>
            <TaskRows size="compact" tasks={timedTasks(tasks, state === "working", due && !host?.offline ? digest.eta : undefined, now || undefined)} className={TASK_FOLD_CLASS} />
          </CollapsibleContent>
        ) : null}

        {/* An act on a server that waits for his press: answered here, on the thread's edge. */}
        {meta.serverAsks ? (
          <>
            <span />
            <ThreadWaits threadId={meta.id} className="pt-1.5 pb-0.5" />
          </>
        ) : null}

        {/* A prototype showing looks: the pictures he is asked to pick from, 6px under the line that says how many. */}
        {digest.looks?.showing ? (
          <>
            <span />
            <LookStrip environmentId={meta.environmentId} looks={digest.looks} className="pt-1.5 pb-0.5" />
          </>
        ) : null}
      </Collapsible>

      {picked}
    </Item>
  );
}

/** The open task list on the row's columns: each task's mark stands in the lead column and its words on the
 *  thread's edge (the mark's 12px, this margin and the list's 8px gap make the lead column and its gap); what it
 *  ends with is on the Done by edge. Literal classes: Tailwind reads no built ones. */
export const TASK_FOLD_CLASS = "pt-1.5 [&_.task-mark]:me-[60px] @max-[28rem]:[&_.task-mark]:me-1";

/** The fold's tasks, each one not done with when it is expected to end. */
function timedTasks(todos: ReturnType<typeof taskList>, working: boolean, eta: BoardDigest["eta"], now = Date.now()): ReturnType<typeof tasksOf> {
  const tasks = tasksOf(todos, 0, working);
  if (!eta?.steps?.length) return tasks;
  const dues = taskDues(todos, eta, now);
  return tasks.map((task, i) => (dues[i] ? { ...task, due: dues[i] } : task));
}

function RowAction({
  label,
  tooltip = label,
  onClick,
  children,
}: {
  label: string;
  tooltip?: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            onClick={(e) => {
              e.stopPropagation();
              onClick(e);
            }}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/** The thread's live subagents under its two lines (agentSummary.ts), on
 *  the row's own columns: per agent a still status glyph, working as a dot
 *  (the row's own spinner is its one moving mark), and its title in the
 *  thread's column; the state's word in its tone (none for working, which the
 *  dot says) and what it is about, muted, from the Model column's edge across
 *  Done and Done by, under the "Model" word, then the host's glyph; one quiet
 *  line for the ones past the cap ("2 more"). An agent at work that its
 *  host has a time for (the row's digest, `times`) says it on the row's own
 *  columns: what it does keeps to the Model column, its percent and a bar in
 *  the percent's band stand on the Done column's edge under the row's own,
 *  and its finish on the Done by edge, in the words the row's finish is
 *  said in. A
 *  line opens its agent in the board's place, where its approval or
 *  question is answered; its click never reaches the row. */
function AgentLines({ agents, times, now, hostGlyph, onOpen }: { agents: RowAgents; times?: BoardDigest["agents"]; now: number; hostGlyph: HostGlyphOf; onOpen: (id: string) => void }) {
  const tail = agentTail(agents);
  return (
    // Under 28rem each agent is two lines (its title, its status under it): 4px parts one agent from the next, more than the nothing inside one.
    <ul className="flex flex-col pt-0.5 pb-0.5 @max-[28rem]:gap-1" data-agents>
      {agents.lines.map((line) => (
        <AgentLineRow key={line.id} line={line} time={line.state === "working" ? agentTime(times?.[line.id], now) : null} hostGlyph={hostGlyph} onOpen={onOpen} />
      ))}
      {tail ? (
        <li className={cn("pl-[22px] text-xs leading-5 tabular-nums", tail.waiting ? statusToneClass("waiting") : "text-muted-foreground")} data-agents-tail>
          {tail.text}
        </li>
      ) : null}
    </ul>
  );
}

/** What a subagent does: on one line from 28rem; under it, its words wrap rather than cut, on 16px lines that fill
 *  the line's 20px. Literal classes: Tailwind reads no built ones. */
export const AGENT_WHAT_CLASS = "min-w-0 flex-1 @max-[28rem]:py-0.5 @max-[28rem]:leading-4 @max-[28rem]:[&_[data-slot=status-detail]]:whitespace-normal @max-[28rem]:[&_[data-slot=status-detail]]:text-pretty";

function AgentLineRow({ line, time, hostGlyph, onOpen }: { line: AgentLine; time: ReturnType<typeof agentTime>; hostGlyph: HostGlyphOf; onOpen: (id: string) => void }) {
  const what = <StatusMark state={line.state} word={line.state !== "working"} glyph={false} detail={time?.finishing ? "Finishing" : line.detail || undefined} className={AGENT_WHAT_CLASS} data-agent-what />;
  return (
    <li>
      <Button
        variant="ghost"
        onClick={(e) => {
          e.stopPropagation();
          onOpen(line.id);
        }}
        onKeyDown={stop}
        data-menu-id={line.id}
        // The row's columns (its 4px of padding each side give the hover fill its margin and keep the content on
        // the row's edges): what each agent does starts on the Model column's edge, under the "Model" word. Under
        // 28rem, where the columns leave an ask no room ("Needs you Approv…"), it stands under the title on the
        // title's edge (the glyph's 14px and the 8px gap), whole: it may wrap to a second line.
        className={cn("relative -mx-1 grid h-5 w-[calc(100%+8px)] min-w-0 justify-stretch rounded-sm px-1 text-left text-xs font-normal hover:bg-foreground/5 after:absolute after:inset-x-0 after:-inset-y-0.5 after:content-[''] @max-[28rem]:h-auto @max-[28rem]:items-start", COLUMNS_CLASS, COLUMN_GAP_CLASS, "gap-y-0")}
        data-agent={line.id}
      >
        <span className={cn("flex h-5 min-w-0 items-center gap-2", time ? "@max-[28rem]:col-span-2" : "@max-[28rem]:col-span-full")} data-agent-thread>
          <StatusMark state={line.state} word={false} still aria-hidden />
          <span className="min-w-0 truncate text-foreground" data-agent-title>{line.title || "Subagent"}</span>
        </span>
        {/* Working says no word here: the still dot and the detail say it, and the mark's name keeps "Working" for a
            screen reader. */}
        {time ? (
          <>
            {/* What it does keeps to the Model column: under 38rem that column is the model's mark alone, and the
                agent's percent and finish say more of it than a phrase cut to a letter. There it is drawn no more
                and still read: a screen reader hears its state and what it does at every width (under 28rem the
                cell itself leaves the grid, where it would take a third line of its own). */}
            <span className="flex min-h-5 min-w-0 items-center gap-2 @max-[38rem]:*:sr-only @max-[28rem]:sr-only" data-agent-columns>
              {what}
              {hostGlyph(line.environmentId)}
            </span>
            {/* Its percent on the Done column's edge, the bar after it in the percent's band: one line, where the
                row above stacks the two. Under 28rem, under its title on the title's edge. */}
            <span className="flex h-5 min-w-0 items-center gap-2 text-muted-foreground tabular-nums @max-[28rem]:col-span-full @max-[28rem]:row-start-2 @max-[28rem]:w-[134px] @max-[28rem]:ps-[22px]" data-agent-done>
              {time.percent !== null ? (
                <>
                  <span className="w-7 shrink-0" data-agent-percent>
                    {time.percent}%<span className="sr-only"> done</span>
                  </span>
                  <Progress value={time.percent} max={100} fill={doneBand(time.percent)} aria-hidden data-bar className={cn("min-w-0 flex-1", BAND_EASES)} />
                </>
              ) : null}
            </span>
            <span className={cn(CLOCK_COLUMN_CLASS, "w-auto @max-[28rem]:col-start-3 @max-[28rem]:row-start-1")} data-agent-due>
              <span className="sr-only">{DONE_BY} </span>
              {time.due}
            </span>
          </>
        ) : (
          <span className="col-span-3 flex min-h-5 min-w-0 items-center gap-2 @max-[28rem]:col-span-full @max-[28rem]:items-start @max-[28rem]:ps-[22px]" data-agent-columns>
            {what}
            {hostGlyph(line.environmentId)}
          </span>
        )}
      </Button>
    </li>
  );
}
