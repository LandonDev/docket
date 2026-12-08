import { memo, useContext, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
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
import { modKey } from "../../../lib/keys";
import { useKept } from "../../../lib/keptValue";
import * as commands from "../../../lib/tcserver/commands";
import { useSessionMeta } from "../../../lib/tcserver/store";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { hasRunningTurn } from "../../../lib/threadBatch";
import { actionFailed } from "../../../lib/threadActionToast";
import { marksAtRest } from "../../../lib/threadStripModel";
import { detailText, plainStatus } from "@shared/statusWords";
import { ModelMark, modelMarkName, modelMarkTip, storeHostGlyph, type HostGlyphOf } from "../ModelMark";
import { tasksOf } from "../implementationBoard";
import { LookStrip } from "../prototype/LookStrip";
import { TypeGlyph } from "../TypeGlyph";
import { agentTail, useRowAgents, type AgentLine, type RowAgents } from "./agentSummary";
import { barShape, boardLine, ownStatusLine, rowClock, rowDue, rowFact, statusWhen, taskDues, taskList, taskTally } from "./rowBody";
import { useTaskFold } from "./taskFold";
import { DONE_BY, waitOf, type BoardGroupId } from "./boardModel";
import { useLiveFade } from "./boardMotion";
import type { PickHow } from "./boardSelection";
import { SeenMarkContext, typeWord, useBoardDigest, useRowMeta, type BoardRowRef, type RowHost } from "./useMasterModel";
import { CutTip } from "../../../components/cutTip";
import { pastDescription } from "./pastTimes";

/**
 * One thread of the batch (docs/LAYOUT.md "Master"), its glyph column 12px
 * from the pane, in one of two shapes by the group it sits in.
 *
 * A live row (Needs you, Working) is two lines, 48px. Line one (20px): the
 * type's glyph (its word on hover; a star for a master of its own batch),
 * the title in 13px medium, the host's glyph, then two columns that read
 * down the board: the provider's mark with the model and its effort, and
 * the row's clock, its time in its state ("41m"). Line two (16px): the
 * status glyph hanging under the type's, then the thread's own line, one
 * line cut with an ellipsis and whole on hover (rowBody.ts `boardLine`): a
 * question or an approval in amber, a failure in red after its word, a
 * working thread's own status. A row with a one-press fix shows it at rest,
 * at the line's end (Resume on a stopped thread). An implementation row
 * with a task list that works plainly is three lines, 64px: its bar, "4/7"
 * and a chevron keep line two, and its own line goes under the bar at the
 * row's full text width (his word: the status reads badly squeezed beside
 * the bar). That third line keeps its 16px with nothing to say, so every
 * bar row is one height and the list never moves as a status comes or
 * goes (in a pane under 32rem a row's own line takes a second line, so a
 * sentence is whole there). The task list is folded until he opens it (taskFold.ts), under
 * both lines. Any other live row with tasks ends line two in the tally.
 * Under the lines its live subagents, one still line each (AgentLines), and
 * for a prototype showing looks the newest round as small pictures
 * (prototype/LookStrip.tsx): they take no press of their own, so the row's
 * press opens the thread, where he picks.
 *
 * A row that only waits or has landed is one 32px line, read down as
 * columns: the title, its cause (or, landed, its summary if it has one),
 * the model, the clock (a landed row's is when it landed). A landed row he
 * has seen is muted by its title; one new to him is not (`fresh`). In a pane
 * under 32.5rem the cause goes on a line of its own under the title, whole.
 * A working row whose own status line was written after what he has seen
 * of the batch says it in the foreground, not muted (`newLine`), until his
 * next visit: the one sign of something new on a thread.
 *
 * Nothing here wraps: a row is never taller than its lines at rest (two,
 * or a bar row's three). A row
 * of a host out of reach is muted by its title and keeps Message alone. A
 * click opens the thread's full view in the board's place; on hover the
 * model and the clock give way to Message, the one verb the state calls for
 * (Pause, Continue, Resume, Start now) and ⋯, the thread's menu
 * (lib/threadMenu.ts), which a right-click on the row or an agent line
 * opens too (MasterView's one context menu reads `data-menu-id`). Every
 * action goes to the row's own host. A ⌘-click adds the row to the
 * selection or takes it out and a Shift-click takes the run
 * (boardSelection.ts); a selected row is filled `muted`, a run of them as
 * one block.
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
  /** One line (Waiting, Landed) in place of two. */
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

/** The row's actions over line one's end: the shared hover reveal, at once
 *  on the row's keyboard focus, taking no pointer at rest; the model mark
 *  and the clock under them yield on the same timing. */
const REVEALS = reveal("", { row: true, overlay: true });
const YIELDS = yields("");

/** The model's column and the clock's: one width each on every row, so the marks and the times stand under each other. */
export const MODEL_COLUMN_CLASS = "flex w-32 shrink-0 items-center @max-[26rem]:hidden";
export const CLOCK_COLUMN_CLASS = "w-16 shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums";
/** The clock as a finish time, a fact he reads: in the foreground. A time on another day ("Tue 12:20 AM") is wider
 *  than the column: it keeps the column's right edge and takes the room from the gap before it, never a second line. */
export const DUE_CLOCK_CLASS = "flex justify-end text-foreground";
/** The finish of a thread whose command has gone quiet (the row's amber fact): it may well be later, so it stays
 *  the column's muted ink and is no fact to read against the others. */
export const DUE_UNSURE_CLASS = "flex justify-end";
/** A dense row's title column: 32% of the pane, so the causes after it read down as one column. */
export const TITLE_COLUMN_CLASS = "w-[max(132px,32cqw)] shrink-0";
/** Amber and red say their detail in the state's tone; every other detail is muted. */
const TONED = "**:data-[slot=status-detail]:text-current";
/** A line newer than he has seen says its detail in the foreground. */
const NEW_LINE = "**:data-[slot=status-detail]:text-foreground";
/** In a pane under 32rem a line that says something takes a second line, since a cut sentence can say the opposite of
 *  the whole one: a Needs you row's title, and every live row's own line (what it asks, where its work stands). */
const ASK_TITLE = "leading-5 @max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal";
const WHOLE_LINE = "@max-[32rem]:**:data-[slot=status-detail]:line-clamp-2 @max-[32rem]:**:data-[slot=status-detail]:whitespace-normal";
const WHOLE_TEXT = "@max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal";
/** Beside its time's column a status has less room: it wraps whole there, a long word broken where it must be (a
 *  status is a hundred characters at most; an older, longer one stops at four lines and is whole on hover). */
const WHOLE_STATUS_LINE =
  "@max-[32rem]:**:data-[slot=status-detail]:line-clamp-4 @max-[32rem]:**:data-[slot=status-detail]:whitespace-normal @max-[32rem]:**:data-[slot=status-detail]:[overflow-wrap:anywhere]";
const WHOLE_STATUS_TEXT = "@max-[32rem]:line-clamp-4 @max-[32rem]:whitespace-normal @max-[32rem]:[overflow-wrap:anywhere]";
/** When a row's status was posted: one quiet column before the sentence on every row, the Updates list's own width,
 *  so "when, then what" reads one way down the board and no sentence moves as a time ticks. */
export const WHEN_COLUMN_CLASS = "w-[72px] shrink-0 truncate text-xs leading-4 text-muted-foreground tabular-nums";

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
  /** The row's clock, for the one fact a Working row says of what its thread runs (rowBody.ts `rowFact`), and what its open task list says each task's end against; 0 says none. */
  now?: number;
  /** He opened the task list under the bar. */
  tasksOpen?: boolean;
  /** Records his choice; undefined folds it back. */
  onTasksOpen?: (choice: boolean | undefined) => void;
}) {
  const title = planTitle || meta.title;
  const wait = waitOf(meta, digest.wait, linkDown);
  const line = boardLine(meta, digest, { group, landed, blocked, wait, model: modelMarkName(meta.provider, meta.model), hostName: host?.name });
  const { state, toned } = line;
  const tasks = taskList(digest);
  // The bar is a working row's: it keeps line two, and the row's line goes under it.
  const shape = barShape(meta, digest, line, group, tasksOpen);
  const progress = dense ? null : shape.bar;
  // Only a working thread's own words read new: a question, a failure and a cause have their own tone.
  const ownLine = detailText(digest.state);
  // Said once: the open list names the task in hand on its own row, and a busy row's agent lines name what it waits
  // on (its own status is never among them, and stays).
  const said = (progress !== null && shape.said) || (state === "watching" && (agents?.lines.length ?? 0) > 0 && line.detail !== ownLine);
  const detail = said ? "" : line.detail;
  // The word the glyph stands for and the detail, as one name for readers.
  // A busy thread's line is whole, with no state word before it.
  const lineSaid = line.word === false && state === "watching" ? statusText(state, detail) : plainStatus(line.word || STATUS_WORD[state], detail);
  // Whether the thread is alive, in one fact after the line: amber when what it runs has gone quiet too long; then
  // how far its finish has slipped. A Waiting row whose clock is its finish says the same two after its cause (a
  // thread waiting to merge may be late, or stuck); the command's count is a Working row's alone.
  const finish = due && !host?.offline ? digest.eta : null;
  // The line is the thread's own status, by where its words came from (a question, a failure and a cause are not).
  const ownStatus = !dense && !!detail && ownStatusLine(meta, digest, line, group);
  const fact = dense ? (group === "waiting" && due ? rowFact(meta, now, false, finish) : null) : group === "working" ? rowFact(meta, now, !ownStatus && !!detail && detail === detailText(meta.busyWith?.line), finish) : null;
  // A status says when the thread posted it, from the row that carried the line (`stateAt`): how long ago under an
  // hour, its clock time after (`statusWhen`), on the board's half-minute clock. The line of what a thread runs has its
  // own age instead, which is why a status never takes the command's count or last output as its fact.
  const when = ownStatus && digest.stateAt !== undefined && now > 0 ? statusWhen(digest.stateAt, now) : "";
  const statusLabel = [lineSaid, when, fact?.text].filter(Boolean).join(", ");
  // Said once to a reader: the row's label holds the time and the fact, so the words on screen are the eye's alone.
  // A status stands apart: its time first, in a quiet column of its own, then the sentence alone on its line (his
  // word: the status, a fact and its age "clump together" as one comma sentence). So an amber fact or a slip is no
  // part of that line: it stands at the end of the row's second line (the bar's line, or the line itself on a row with
  // no bar), under the row's clock, where the eye finds an amber one down one edge of the board.
  const whenMark = when ? (
    <span aria-hidden className={WHEN_COLUMN_CLASS} data-line-age>
      {when}
    </span>
  ) : null;
  const apart = !dense && !!fact && !fact.run;
  const factEnd = apart ? (
    <span aria-hidden className={cn("shrink-0 text-xs leading-4 whitespace-nowrap tabular-nums", fact.warn ? "text-warning" : "text-muted-foreground")} data-line-fact data-quiet={fact.warn || undefined}>
      {fact.text}
    </span>
  ) : null;
  // Two facts of a kind are one comma sentence (DESIGN.md: two facts on a line never differ by space alone): a
  // Waiting row's cause and its fact ("Waiting to merge, 1 ahead, 55 min late"), and what a thread runs with the
  // command's own count or sign of life ("Running the sign-in tests, 14 of 40"). The fact hugs the words; in a pane
  // under 32rem it goes on a line of its own under them and needs no comma.
  const lineEnd =
    fact && !apart ? (
      <span
        aria-hidden
        className={cn("-ms-2 shrink-0 text-xs leading-4 tabular-nums @max-[32rem]:order-last @max-[32rem]:ms-0 @max-[32rem]:basis-full", fact.warn ? "text-warning" : "text-muted-foreground")}
        data-line-fact
        data-quiet={fact.warn || undefined}
      >
        <span className="text-muted-foreground @max-[32rem]:hidden">, </span>
        {fact.text}
      </span>
    ) : null;
  // A status that changes while he looks, and a finish that moves, fade their new words in, in place: no row moves
  // for them, and a tick of an age or of an elapsed clock is no change (boardMotion.ts). Only the words that changed
  // fade: the status and its age, never the count or the fact beside them.
  const statusLine = useLiveFade(ownStatus ? detail : "", "[data-line-age], [data-bar-aside], [data-slot=status-mark]");
  const finishClock = useLiveFade(due ? clock : "");
  const tally = dense || progress || group === "landed" ? null : taskTally(tasks);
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
    <span className={cn("flex items-center justify-center", dense ? "h-6" : "h-5")}>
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
  const ends = (
    <>
      <span className={MODEL_COLUMN_CLASS} data-model-column>
        <ModelMark meta={meta} effort />
      </span>
      <span className={cn(CLOCK_COLUMN_CLASS, YIELDS, ask && "leading-5", due && (fact?.warn ? DUE_UNSURE_CLASS : DUE_CLOCK_CLASS))} data-clock data-due={due || undefined} data-unsure={(due && fact?.warn) || undefined} aria-description={group === "landed" ? pastDescription(digest.past, now) : undefined}>
        {due && clock ? <span className="sr-only">{DONE_BY} </span> : null}
        {/* The fade of a finish that moved is the words' own: the column's opacity is what yields it to the hover actions. */}
        <span ref={finishClock}>{clock}</span>
      </span>
    </>
  );
  const actions = (
    <span data-actions onKeyDown={stop} className={`absolute top-1 right-2 flex gap-0.5 ${REVEALS}`}>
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
    "group relative grid cursor-default grid-cols-[16px_1fr] gap-x-2 gap-y-0 rounded-md px-2",
    selected ? cn("bg-muted", RUN_CORNERS[selected]) : cn(ROW_PRESS, "[&:has(button:active)]:bg-foreground/5"),
  );
  const picked = selected ? <span className="sr-only">Selected</span> : null;

  if (dense) {
    return (
      <Item {...rowProps} data-dense className={cn(ROW, "items-start py-1")}>
        {lead}
        {/* In a pane under 32.5rem the line has no room beside the title: it goes under it, whole. */}
        <span className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 @min-[32.5rem]:flex-nowrap">
          {/* Titles keep one column while a line follows them, so the lines read down as one. */}
          <span className={cn("flex min-w-0 items-center gap-2", detail ? cn(TITLE_COLUMN_CLASS, "@max-[32.5rem]:w-auto @max-[32.5rem]:flex-1 @max-[32.5rem]:shrink") : "flex-1")}>
            {titleText}
            {hostGlyph(meta.environmentId, host?.offline ? `${host.name} is offline` : undefined)}
          </span>
          {detail && fact ? (
            // The fact follows the cause's words and goes under the title with them in a narrow pane.
            <span className="flex min-w-0 flex-1 items-center gap-2 @max-[32rem]:flex-wrap @max-[32.5rem]:order-last @max-[32.5rem]:basis-full @max-[32.5rem]:pb-1">
              <CutTip text={detail}>
                <span className={cn("min-w-0 truncate text-xs text-muted-foreground", WHOLE_TEXT)} data-row-status aria-label={statusLabel}>
                  {detail}
                </span>
              </CutTip>
              {lineEnd}
            </span>
          ) : detail ? (
            <CutTip text={detail}>
              <span className={cn("min-w-0 flex-1 truncate text-xs text-muted-foreground @max-[32.5rem]:order-last @max-[32.5rem]:basis-full @max-[32.5rem]:pb-1", WHOLE_TEXT)} data-row-status aria-label={statusLabel}>
                {detail}
              </span>
            </CutTip>
          ) : (
            <>
              <span className="sr-only" data-row-status>
                {statusLabel}
              </span>
              {lineEnd}
            </>
          )}
          {ends}
        </span>
        {picked}
        {actions}
      </Item>
    );
  }

  const glyph = marksAtRest(state) ? <StatusMark state={state} word={false} {...(progress ? { "aria-label": statusLabel } : { "aria-hidden": true })} /> : null;
  return (
    <Item {...rowProps} className={cn(ROW, "items-start py-1.5")}>
      {/* Line one: the type's glyph, the title, the host; then the model's column and the clock's. */}
      {lead}
      <span className={cn("flex min-w-0 gap-2", ask ? "min-h-5 items-center @max-[32rem]:items-start" : "h-5 items-center")}>
        <span className="flex min-w-16 flex-1 items-center gap-2">
          {titleText}
          {hostGlyph(meta.environmentId, host?.offline ? `${host.name} is offline` : undefined)}
        </span>
        {ends}
      </span>

      {/* Line two: the status glyph hangs under the type's, so the line starts under the title. */}
      <span className="flex h-4 items-center justify-center" data-row-glyph>
        {glyph}
      </span>
      {progress ? (
        <TaskBar bar={progress} working={state === "working"} todos={tasks} open={tasksOpen} onOpenChange={(next) => onTasksOpen?.(next ? true : undefined)} aside={detail} asideNew={fresher} asideLead={whenMark} asideEnd={lineEnd} asideRef={statusLine} barEnd={factEnd} eta={due && !host?.offline ? digest.eta : undefined} now={now || undefined} />
      ) : (
        <span ref={statusLine} className="flex min-h-4 min-w-0 items-center gap-x-2 @max-[32rem]:flex-wrap @max-[32rem]:items-start" data-row-status>
          {whenMark}
          <CutTip text={detail}>
            <StatusMark state={state} glyph={false} word={line.word} detail={detail || undefined} aria-label={statusLabel} className={cn("min-w-0", lineEnd ? "@max-[32rem]:flex-1" : "flex-1", toned && TONED, fresher && NEW_LINE, when ? WHOLE_STATUS_LINE : WHOLE_LINE)} />
          </CutTip>
          {/* A count follows the words of what the thread runs; what ends the line (the tally, a fix) stays at its end. */}
          {lineEnd}
          {lineEnd ? <span className="flex-1 @max-[32rem]:hidden" /> : null}
          {tally ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums" data-tally>
              {tally}
            </span>
          ) : null}
          {/* An amber fact or a slip stands at the line's very end, under the row's clock, apart from the words. In a
              narrow pane there is no room for it beside them: it takes a line of its own, at the same edge. */}
          {factEnd ? <span className="flex shrink-0 @max-[32rem]:order-last @max-[32rem]:basis-full @max-[32rem]:justify-end">{factEnd}</span> : null}
          {fix ? (
            // 20px in a 16px line: the button's own 2px above and under, so the row keeps its 48px.
            <Button variant="secondary" size="xs" className="-my-0.5 h-5 shrink-0" onClick={fixing.press} onKeyDown={stop} disabled={fixing.busy} aria-busy={fixing.busy || undefined} data-fix>
              <BusyLabel busy={fixing.busy} label={fix.label} />
            </Button>
          ) : null}
        </span>
      )}

      {agents ? (
        <>
          <span />
          <AgentLines agents={agents} hostGlyph={hostGlyph} onOpen={onOpen} />
        </>
      ) : null}

      {/* A prototype showing looks: the pictures he is asked to pick from, 6px under the line that says how many. */}
      {digest.looks?.showing ? (
        <>
          <span />
          <LookStrip environmentId={meta.environmentId} looks={digest.looks} className="pt-1.5 pb-0.5" />
        </>
      ) : null}

      {picked}
      {actions}
    </Item>
  );
}

/** The bar is 35% of the board pane, never under 160px: the pane is the
 *  board's row list, a size container (`@container` on MasterView's
 *  `data-board-pane`, the width of the scroller's content box), so `cqw` reads the same pane on every row and every bar is
 *  one width. No cap: in a column too narrow for the bar, its tally and
 *  chevron, the bar shrinks and they never do. The open list keeps the
 *  column's width, its rows truncating at the column's edge.
 *  Literal classes: Tailwind reads no built ones. */
export const TASK_BAR_CLASS = "min-w-0 shrink w-[max(160px,35cqw)]";
export const TASK_FOLD_CLASS = "py-0.5";

/** A bar row's two lines under its title and the task list they fold open.
 *  The bar line: the 4px bar (foreground while the thread works, muted in
 *  every other state), the tally and a chevron, one button. Under it, on
 *  the bar's left edge and at the row's full text width, the row's own line
 *  in the muted ink, one line cut with an ellipsis and whole on hover. That
 *  line keeps its 16px with nothing to say, so a bar row at rest is always
 *  64px; with the list open and nothing to say it gives way, the list's
 *  running row saying the task. The list is folded until he opens it, on
 *  the standard Fold row (DESIGN.md), under both lines; the bar's fill is
 *  Progress's own and moves only when a task ticks. Its click and keys stay
 *  off the row, which would open the thread. */
/** The fold's tasks, each one not done with when it is expected to end. */
function timedTasks(todos: ReturnType<typeof taskList>, working: boolean, eta: BoardDigest["eta"], now = Date.now()): ReturnType<typeof tasksOf> {
  const tasks = tasksOf(todos, 0, working);
  if (!eta?.steps?.length) return tasks;
  const dues = taskDues(todos, eta, now);
  return tasks.map((task, i) => (dues[i] ? { ...task, due: dues[i] } : task));
}

function TaskBar({
  bar,
  working,
  todos,
  open,
  onOpenChange,
  aside,
  asideNew = false,
  asideLead,
  asideEnd,
  asideRef,
  barEnd,
  eta,
  now,
}: {
  /** The line under the bar, for the fade of a status that changed (boardMotion.ts `useLiveFade`). */
  asideRef?: Ref<HTMLDivElement>;
  bar: { done: number; total: number };
  /** The thread's times, where its row shows them: each task not done ends its line with when it is expected done. */
  eta?: BoardDigest["eta"];
  now?: number;
  /** The row's line, under the bar. */
  aside?: string;
  /** The line is newer than he has seen. */
  asideNew?: boolean;
  /** What stands before the line, in a column of its own (when the status was posted). */
  asideLead?: ReactNode;
  /** What follows the line's words, uncut (a count, with the line of what the thread runs). */
  asideEnd?: ReactNode;
  /** What stands at the bar line's end, apart from the bar and its tally (the row's fact). */
  barEnd?: ReactNode;
  working: boolean;
  todos: ReturnType<typeof taskList>;
  open: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Collapsible open={open} onOpenChange={(next) => onOpenChange?.(next)} className="min-w-0" data-task-bar>
      <div className="flex h-4 min-w-0 items-center gap-2" data-bar-line>
        {/* Its hit area reaches 4px up into the title's line and stops at the bar line's foot: the status line under it is the row's press. */}
        <CollapsibleTrigger
          aria-label={`Tasks: ${String(bar.done)} of ${String(bar.total)} done`}
          onClick={stop}
          onKeyDown={stop}
          className={cn("relative -mx-1 flex h-4 w-fit max-w-[calc(100%+8px)] min-w-0 shrink items-center gap-2 rounded-sm px-1 after:absolute after:inset-x-0 after:-top-1 after:bottom-0 after:content-['']", ROW_PRESS)}
        >
          <Progress value={bar.done} max={bar.total} fill={working ? "foreground" : "muted"} aria-hidden data-bar className={TASK_BAR_CLASS} />
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums" dir="ltr" data-bar-tally>
            {bar.done}/{bar.total}
          </span>
          <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground", DISCLOSURE_CHEVRON, open && "rotate-90")} />
        </CollapsibleTrigger>
        {/* At the line's end, under the row's clock: the bar gives way, never the fact. */}
        {barEnd ? <span className="ms-auto flex shrink-0">{barEnd}</span> : null}
      </div>
      {aside || asideEnd || !open ? (
        // A count wraps under the words of what the thread runs in a narrow pane; a status keeps its time beside it.
        // The glyph's label names the row's status for a reader: the words on this line are the eye's alone.
        <div ref={asideRef} aria-hidden className={cn("flex min-h-4 min-w-0 items-center gap-x-2 @max-[32rem]:items-start", asideEnd ? "@max-[32rem]:flex-wrap" : undefined)} data-row-status>
          {aside ? asideLead : null}
          {aside ? (
            <CutTip text={aside}>
              <span className={cn("min-w-0 truncate text-xs leading-4", asideLead ? WHOLE_STATUS_TEXT : WHOLE_TEXT, asideNew ? "text-foreground" : "text-muted-foreground")} data-bar-aside>
                {aside}
              </span>
            </CutTip>
          ) : null}
          {asideEnd}
        </div>
      ) : null}
      <CollapsibleContent data-task-fold>
        <TaskRows size="compact" tasks={timedTasks(todos, working, eta, now)} className={TASK_FOLD_CLASS} />
      </CollapsibleContent>
    </Collapsible>
  );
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

/** The thread's live subagents under its two lines (agentSummary.ts), in
 *  the title's column: per agent a still status glyph, working as a dot
 *  (the row's own spinner is its one moving mark), its title, the state's word in its
 *  tone 4px after the title (none for working, which the dot says) and what it is about, muted, then the host's glyph; one quiet line
 *  for the ones past the cap ("2 more"). A
 *  line opens its agent in the board's place, where its approval or
 *  question is answered; its click never reaches the row. */
function AgentLines({ agents, hostGlyph, onOpen }: { agents: RowAgents; hostGlyph: HostGlyphOf; onOpen: (id: string) => void }) {
  const tail = agentTail(agents);
  return (
    <ul className="flex flex-col pt-0.5 pb-0.5" data-agents>
      {agents.lines.map((line) => (
        <AgentLineRow key={line.id} line={line} hostGlyph={hostGlyph} onOpen={onOpen} />
      ))}
      {tail ? (
        <li className={cn("pl-[22px] text-xs leading-5 tabular-nums", tail.waiting ? statusToneClass("waiting") : "text-muted-foreground")} data-agents-tail>
          {tail.text}
        </li>
      ) : null}
    </ul>
  );
}

function AgentLineRow({ line, hostGlyph, onOpen }: { line: AgentLine; hostGlyph: HostGlyphOf; onOpen: (id: string) => void }) {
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
        className="relative -mx-1 flex h-5 w-[calc(100%+8px)] min-w-0 justify-start gap-2 rounded-sm px-1 text-left text-xs font-normal hover:bg-foreground/5 after:absolute after:inset-x-0 after:-inset-y-0.5 after:content-['']"
        data-agent={line.id}
      >
        <StatusMark state={line.state} word={false} still aria-hidden />
        <span className="max-w-[45%] min-w-0 shrink-0 truncate text-foreground">{line.title || "Subagent"}</span>
        {/* Working says no word here: beside the title in the same ink it read as one run-on title. The still dot and the
            detail say it, and the mark's name keeps "Working" for a screen reader. */}
        <StatusMark state={line.state} word={line.state !== "working"} glyph={false} detail={line.detail || undefined} className="min-w-0 flex-1 -ms-1" data-agent-what />
        {hostGlyph(line.environmentId)}
      </Button>
    </li>
  );
}
