// bun run ui:preview src/renderer/src/surfaces/threads/master/board.preview.tsx#BoardSmall --shot --fresh --width 1440
// The board's states: BoardSmall, BoardWide, BoardLarge, BoardLargeLanded, BoardStale, BoardFolded (`TZ=America/Chicago` for
// their clock times), BoardNarrow (the head at 320px), BoardLoading and BoardReadFailed.
// Back after a night away (the Updates section's seen and unseen sides): BoardNight, BoardNightHeld (its host out of
// reach), BoardNightWide (two columns),
// BoardNightNarrow (400px), BoardNightLines (the threads' lines shown, Earlier updates open), BoardNightSeen (he has
// looked) and BoardWeekend (more unseen than the section lists).
// BoardLive (the head's live line; `at` half or narrow) and BoardStretch (ten updates in one stretch folded; `open`).
// BoardSelected and BoardSelectedNarrow (rows selected, the bar floating over the list's foot; under 30rem its switches
// are one Actions menu) and BoardReviews (two threads in a round: the Working heading's End reviews and land, held shown).
// The parts: BoardPreview, TaskBarPreview, TaskBarWidthPreview, MasterPreview, MasterReadOnly, MasterHeld, MasterOffline,
// MasterRowFailed, MasterRevealed, MasterAtCap, MasterFolded and MasterSettledChat.
// A data-popup-open marker holds the row's reveal. Drag, hover timing, the sticky heading and Retry need a live page.
import { useEffect, useRef, type ReactNode } from "react";
import { updateUnseen } from "@server/shared/contract-batch";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { MoreHorizontal, PanelLeft, Plus } from "../../../chrome/icons";
import { HeldTip } from "../../../components/heldTip";
import { Button } from "../../../components/ui/button";
import { Toggle } from "../../../components/ui/toggle";
import { setHarnessModels } from "../../../lib/models";
import { SplitShell } from "../SplitShell";
import { foldRows } from "./useMasterModel";
import { AGENT_TIMES_ROWS, AGE_BOARD, BOARD_FIXTURE_CLOCK, FIXTURE_BOARD, FIXTURE_ROWS, LARGE_BOARD, LOOK_CLOCK, NIGHT_BOARD, NIGHT_LATE_BOARD, NIGHT_LONG_BOARD, NIGHT_NO_FINISH_BOARD, NIGHT_OWED_BOARD, NIGHT_SEEN_BOARD, NIGHT_SUMMED, NIGHT_SUMMED_BOARD, NIGHT_SUMMING, NIGHT_UNTIMED_BOARD, OLDER_HOST_BOARD, PLANNER_BOARD, SMALL_BOARD, STAGE_BOARD, STALE_BOARD, STRETCH_BOARD, TASK_BAR_ROWS, TASK_BAR_WIDTH_ROWS, WEEKEND_BOARD, WEEKEND_READ_BOARD, fixtureItems, type FixtureBoard, type FixtureRow, type FixtureView } from "./boardFixture";
import { AccountNow, AccountRow, type AccountPresses } from "./AccountRows";
import { clockOf, needsHim, needsLine, type BoardGroupId, type WorkingSort } from "./boardModel";
import { FoldLine, GroupHeading, StatusHead, StatusStrip } from "./boardParts";
import { ComingRowView, FinishLine, HeadCells, HeadFinish } from "./boardTimes";
import { dueClock, etaLive } from "@shared/etaWords";
import { LimitRowView, NeedRow, StepRow } from "./BoardRows";
import { MasterRowView, type SelectedAs } from "./MasterRow";
import { SelectionBar } from "./SelectionBar";
import { rowOrders } from "./boardOrders";
import { RowBoundary } from "./RowBoundary";
import { rowClock, rowDue } from "./rowBody";
import { liveSteps } from "./steps";

/**
 * The board drawn from boardFixture.ts with no store, for `bun run
 * ui:preview` and the dom tests that keep the fixture honest. The list is
 * the board's own rules over the fixture (`fixtureItems`), drawn with the
 * board's own rows. Rendered by nothing in the app.
 */

const noop = () => {};
const never = async () => {};
/** The Updates section's presses, inert; `read`: a key that may only read has no Mark seen. */
const accountPresses = (read: boolean, held: string | null = null): AccountPresses => ({ onLines: noop, onMessages: noop, onMore: noop, onEarlier: noop, onStretch: noop, onOlder: noop, onRetry: noop, onMarkSeen: read ? undefined : never, onSummarize: read ? undefined : never, held, onOpen: noop, opens: () => true, onJump: noop });
setHarnessModels("codex", [
  { id: "codex:gpt-6.1-sol", nativeId: "gpt-6.1-sol", harness: "codex", name: "GPT-6.1 Sol" },
  { id: "codex:gpt-6.2-sol", nativeId: "gpt-6.2-sol", harness: "codex", name: "GPT-6.2 Sol" },
]);
function BrokenRow(): never { throw new Error("Preview row read failed"); }

/** The far row's host glyph (drawn once the window knows two hosts). */
const hostGlyph = (environmentId: string) => (environmentId === "local" ? null : <HostGlyph environmentId={environmentId} className="shrink-0" />);

type Access = "owner" | "read" | "held";

/** The board's list alone: its groups, rows and folds, in a scroller as MasterView draws them. */
export function BoardPreview({
  board = FIXTURE_BOARD,
  rows,
  clock,
  offline = false,
  failed = false,
  reveal = false,
  access = "owner",
  open,
  from,
  selected,
  ending = false,
  view,
  sort = "board",
}: {
  /** How Working is ordered (the heading's "Done by" press). */
  sort?: WorkingSort;
  board?: FixtureBoard;
  /** How he left the Updates section. */
  view?: FixtureView;
  /** Other rows over the same batch. */
  rows?: readonly FixtureRow[];
  clock?: number;
  offline?: boolean;
  failed?: boolean;
  reveal?: boolean;
  access?: Access;
  open?: { queue: boolean; landed: boolean };
  /** The group the picture starts at, for what is under the first screen (a static page keeps no scroll). */
  from?: BoardGroupId;
  /** The rows he selected, by id. */
  selected?: readonly string[];
  /** The Working heading's press, held shown. */
  ending?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const now = clock ?? board.clock ?? (board === FIXTURE_BOARD ? BOARD_FIXTURE_CLOCK : LOOK_CLOCK);
  // A row's line is new when it came after his last look.
  const seenAt = board.seen ? Math.max(board.seen.at, board.seen.lookedAt) : null;
  useEffect(() => {
    if (reveal) frame.current?.querySelector("[data-actions] button")?.setAttribute("data-popup-open", "");
    if (ending) frame.current?.querySelector("[data-group-action] button")?.setAttribute("data-popup-open", "");
  }, [reveal, ending]);
  const picked = new Set(selected);
  /** Where a selected row stands in a run of them, as the board's list says it. */
  const selectedAs = (items: typeof all, index: number): SelectedAs | false => {
    const on = (i: number): boolean => {
      const item = items[i];
      return item?.kind === "thread" && picked.has(item.row.id);
    };
    if (!on(index)) return false;
    return on(index - 1) && on(index + 1) ? "mid" : on(index - 1) ? "last" : on(index + 1) ? "first" : "only";
  };
  const shown = rows ? { ...board, rows } : board;
  const steps = liveSteps(shown.batch);
  const held = access === "held" ? "This Mac is not connected" : null;
  let brokeOne = false;
  const whole = fixtureItems(shown, open, view, sort, access === "held");
  const all = whole;
  const start = from ? Math.max(0, all.findIndex((item) => item.kind === "header" && item.group === from)) : 0;
  const shownItems = all.slice(start);
  // The heading's press is drawn by the board's own rule: two or more Working threads in a review round.
  const inRound = whole.filter((item) => item.kind === "thread" && item.row.group === "working" && rowOrders(item.row.row.meta, "working", item.row.row.digest.state).endReview).length;
  return (
    <div ref={frame} className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-background px-1 ${picked.size ? "pb-14" : "pb-2"}`} data-board-scroller>
      <div className="@container mx-auto w-full max-w-[1120px]" data-board-pane>
        {shownItems.map((item, index) => {
          if (item.kind === "header")
            return (
              <div key={item.key} className={index === 0 ? "sticky top-0 z-10" : "sticky -top-6 z-10"}>
                <GroupHeading
                  label={item.label}
                  id={item.group}
                  first={index === 0}
                  action={ending && item.group === "working" && inRound >= 2 ? <Button variant="ghost" size="xs">End reviews and land</Button> : undefined}
                  times={item.times}
                  sort={item.sort ? { value: item.sort, onChange: noop } : undefined}
                  heads={item.group === "working"}
                />
              </div>
            );
          if (item.kind === "fold") return <FoldLine key={item.key} label={item.label} open={item.open} name={item.fold} onToggle={noop} />;
          if (item.kind === "account") return <AccountNow key={item.key} value={now}><AccountRow item={item.item} presses={accountPresses(access === "read", held)} first={index === 0} /></AccountNow>;
          if (item.kind === "need") {
            const need = shown.batch.needs?.find((n) => n.id === item.id);
            return need ? <NeedRow key={item.key} need={need} clock={clockOf(need.at, now)} onReply={noop} onDismiss={access === "read" ? undefined : noop} held={held} /> : null;
          }
          if (item.kind === "limit") return <LimitRowView key={item.key} limit={item.limit} clock={item.times ? "" : clockOf(item.limit.since, now)} fix={access === "read" ? undefined : { label: item.limit.ids.length > 1 ? "Resume all" : "Resume", run: never }} held={held} />;
          if (item.kind === "step") {
            const step = steps.find((s) => s.id === item.stepId);
            const at = shown.eta?.coming.find((c) => c.kind === "step" && c.id === item.stepId)?.eta?.at;
            return step ? <StepRow key={item.key} step={step} rules={shown.batch.rules} clock={now} due={item.times ? (at ? dueClock(at, now) : "") : undefined} onStop={access === "read" ? undefined : never} onRerun={access === "read" ? undefined : never} held={held} /> : null;
          }
          if (item.kind === "coming") return <ComingRowView key={item.key} coming={item.coming} now={now} />;
          const { row } = item.row;
          if (failed && !brokeOne) {
            brokeOne = true;
            return (
              <div key={item.key} data-preview-expected-error>
                <RowBoundary threadId="guide-batch" rowId={row.meta.id} titleOf={() => row.meta.title}><BrokenRow /></RowBoundary>
              </div>
            );
          }
          return (
            <MasterRowView
              key={item.key}
              meta={row.meta}
              digest={row.digest}
              agents={item.dense ? null : row.agents}
              landed={row.landed}
              blocked={row.blocked ?? null}
              host={offline && row.meta.environmentId !== "local" ? { id: row.meta.environmentId, name: "This Mac", offline: true } : null}
              hostGlyph={hostGlyph}
              onOpen={noop}
              menu={{ rowsFor: () => [], onPick: noop, onOpenChange: noop }}
              group={item.row.group}
              dense={item.dense}
              fresh={item.fresh}
              newLine={seenAt !== null && row.digest.stateAt !== undefined && row.digest.stateAt > seenAt}
              rowKey={item.row.id}
              selected={selectedAs(shownItems, index)}
              clock={item.times ? rowDue(row.digest, now) : rowClock(row.meta, row.digest, item.row.group, now)}
              due={item.times}
              now={now}
              tasksOpen={row.tasksOpen}
              onTasksOpen={noop}
            />
          );
        })}
      </div>
    </div>
  );
}

/** The board column as MasterView draws it: the head, then the one list, at every width. */
export function BoardColumn({ board, list, foot, slot, loaded = true, failed = false, access = "owner", view, backlog = false }: { board: FixtureBoard; list?: ReactNode; /** The selection bar, over the rows' foot. */ foot?: ReactNode; /** Under the head, over the list: where One Docket's page draws the run plan card (MasterView's `faces.RunPlan`). */ slot?: ReactNode; loaded?: boolean; failed?: boolean; access?: Access; view?: FixtureView; /** The end of what he has not seen is off screen: the head offers the way to it. */ backlog?: boolean }) {
  const now = board.clock ?? (board === FIXTURE_BOARD ? BOARD_FIXTURE_CLOCK : LOOK_CLOCK);
  const unseen = !!board.status && !!board.seen && updateUnseen(board.seen, board.status.at);
  // As LiveHead draws it: no finish and no figures while the master's host is out of reach, and "needs you first" by
  // what waits on him on the board (`needsHim`), not by the batch's needs alone.
  const eta = access === "held" ? undefined : board.eta;
  const needs = needsHim(fixtureItems(board, undefined, view, undefined, access === "held"));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <StatusHead status={board.status} now={now} finish={eta && !eta.finish && eta.heldBy ? <HeadFinish eta={eta} /> : undefined} finishLong={!!eta && !eta.finish && !!eta.heldBy} cells={eta?.finish && etaLive(eta.finish, now) ? <HeadCells eta={eta} now={now} needs={needs} /> : undefined} needs={needs} unseen={unseen} live={board.live} onShowUnseen={backlog ? noop : undefined} onAsk={access === "read" ? undefined : never} held={access === "held" ? "This Mac is not connected" : null} loaded={loaded} failed={failed} onRetry={never} />
      {slot}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-board-column="all">
          {list ?? <BoardPreview board={board} access={access} view={view} />}
        </div>
        {foot}
      </div>
    </div>
  );
}

/** A stand-in for the master's transcript and composer; `strip` sits in the slot above the composer. */
function Chat({ strip }: { strip?: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-6 pb-5">
        <div className="mx-auto flex w-full max-w-[768px] flex-col gap-5">
          <div className="max-w-[80%] self-end rounded-2xl bg-muted px-3.5 py-2 text-sm leading-[22px] text-foreground">Split the phone work into threads and start them. Land each as it finishes.</div>
          <div className="text-sm leading-[22px] text-foreground">Started eight threads from the plan, two at a time, and the watch app as a master of its own. I merge each branch as it finishes and run the tests on the result.</div>
        </div>
      </div>
      <div className="px-6 pb-4">
        <div className="mx-auto w-full max-w-[768px]">
          {strip}
          <div className="h-24 rounded-xl border border-border bg-card" />
        </div>
      </div>
    </div>
  );
}

/** The title bar's own controls: the batch's menu, Add thread and the board's fold. None for a key that may only read; held while the master's host is away. */
function HeaderActions({ access = "owner" }: { access?: Access }) {
  const held = access === "held" ? "This Mac is not connected" : null;
  return (
    <>
      {access === "read" ? null : (
        <>
          <HeldTip held={held}>
            <Button variant="ghost" size="icon-sm" aria-label="Batch actions" disabled={!!held}>
              <MoreHorizontal />
            </Button>
          </HeldTip>
          <HeldTip held={held}>
            <Button variant="ghost" size="icon-sm" aria-label="Add thread" disabled={!!held}>
              <Plus />
            </Button>
          </HeldTip>
        </>
      )}
      <Toggle size="sm" aria-label="Board" pressed onPressedChange={noop}>
        <PanelLeft />
      </Toggle>
    </>
  );
}

/** One picture: the master view at `width`, cut to `crop` when only the board is the subject. */
function Frame({ column, width = 1440, height = 800, crop, collapsed = false, title = "iOS batch 3", access = "owner" }: { column: ReactNode; width?: number; height?: number; crop?: number; collapsed?: boolean; title?: string; access?: Access }) {
  return (
    <div data-board-shot className="max-w-full overflow-hidden bg-background" style={{ width: crop ?? width, height }}>
      <div className="flex h-full bg-background" style={{ width }}>
        <SplitShell board={column} chat={<Chat />} hasBoard collapsed={collapsed} onToggleChat={noop} title={title} actions={<HeaderActions access={access} />} />
      </div>
    </div>
  );
}

/** The board's half of the 1440px view: what a picture of the board alone is cut to. */
const HALF = 720;

/** The whole view over the small batch: status, the four groups, a running gate, the chat beside it. */
export function BoardSmall() {
  return <Frame height={860} column={<BoardColumn board={SMALL_BOARD} />} />;
}

/** Three rows selected: two that work, as one block, and one that waits; the bar floats over the list's foot. */
const PICKED = ["home", "watch", "live"];
const PICKED_COUNTS = { pause: 2, resume: 0, stop: 2, archiveDone: 0 };

export function BoardSelected() {
  return (
    <Frame
      crop={HALF}
      height={860}
      column={<BoardColumn board={SMALL_BOARD} list={<BoardPreview board={SMALL_BOARD} selected={PICKED} />} foot={<SelectionBar count={PICKED.length} counts={PICKED_COUNTS} onAction={noop} onClear={noop} />} />}
    />
  );
}

/** The same in a board too narrow for the switches' words: one Actions menu between the count and Clear. */
export function BoardSelectedNarrow() {
  return (
    <Frame
      width={360}
      height={860}
      collapsed
      column={<BoardColumn board={SMALL_BOARD} list={<BoardPreview board={SMALL_BOARD} selected={PICKED} />} foot={<SelectionBar count={PICKED.length} counts={PICKED_COUNTS} onAction={noop} onClear={noop} />} />}
    />
  );
}

/** Two threads in a review round: the Working heading's press, shown as on its hover. */
const REVIEW_ROWS: FixtureRow[] = SMALL_BOARD.rows.map((row) => (row.meta.id === "live" ? { ...row, meta: { ...row.meta, status: "running" }, digest: { since: row.digest.since, state: "Review round 1 of 2: Sol reading" } } : row));

export function BoardReviews() {
  return <Frame crop={HALF} height={860} column={<BoardColumn board={SMALL_BOARD} list={<BoardPreview board={SMALL_BOARD} rows={REVIEW_ROWS} ending />} />} />;
}

/** The chat folded on a wide window: the board is still one column, at its measure. */
export function BoardWide() {
  return <Frame collapsed column={<BoardColumn board={SMALL_BOARD} />} />;
}

/** Back after a night away: the head's update and four more unseen above the rule, the rest behind Earlier updates. */
export function BoardNight() {
  return <Frame crop={HALF} height={1180} column={<BoardColumn board={NIGHT_BOARD} />} />;
}

/** The same with the master's host out of reach: every press held, Mark seen with them, the link's words their tooltip (R1-S12). */
export function BoardNightHeld() {
  return <Frame crop={HALF} height={1180} column={<BoardColumn board={NIGHT_BOARD} access="held" />} />;
}

/** The same in a very wide window (`width`, 1440 by default): one column still, Updates above Working, at the
 *  column's measure. */
export function BoardNightWide({ width = 1440, height = 1500 }: { width?: number; height?: number }) {
  return <Frame collapsed width={width} height={height} title="Offline mode for the phone app" column={<BoardColumn board={NIGHT_BOARD} />} />;
}

/** The Updates heading's two presses, each on or off: the threads' lines, and his own messages. */
export function BoardUpdatesHead({ lines = false, messages = true, width = 720 }: { lines?: boolean; messages?: boolean; width?: number }) {
  return (
    <div data-board-shot className="flex h-[620px] w-full flex-col border-r border-border bg-background" style={{ maxWidth: width }}>
      <BoardColumn board={NIGHT_SEEN_BOARD} view={{ lines, messages, earlier: true }} />
    </div>
  );
}

/** The night's board at a pane's width with nothing else: `width` 800, 560 or 400. */
export function BoardAt({ width = 800, height = 1500 }: { width?: number; height?: number }) {
  return (
    <div data-board-shot className="flex w-full flex-col border-r border-border bg-background" style={{ maxWidth: width, height }}>
      <BoardColumn board={AGE_BOARD} />
    </div>
  );
}

/** The same in a 400px pane: the head whole, each update whole, a waiting row's cause under its title. */
export function BoardNightNarrow() {
  return (
    <div data-board-shot className="flex h-[1480px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      <BoardColumn board={NIGHT_BOARD} />
    </div>
  );
}

/** He asked for the threads' lines and opened what he has seen: every line in its place in time. `messages: false`:
 *  he hid his own messages from the heading's menu, and the list closes up with nothing said of them. */
export function BoardNightLines({ messages = true }: { messages?: boolean }) {
  return <Frame crop={HALF} height={1180} column={<BoardColumn board={NIGHT_BOARD} view={{ lines: true, earlier: true, messages }} />} />;
}

/** The night board's head in a pane between 28rem and 40rem with the most it ever holds on its second line: a stale
 *  status (Ask), what he has not seen past the screen's foot (Show unseen), and the figures beside it. */
export function BoardNightMiddle() {
  const now = NIGHT_BOARD.clock ?? LOOK_CLOCK;
  const board = { ...NIGHT_BOARD, status: NIGHT_BOARD.status ? { ...NIGHT_BOARD.status, at: now - 40 * 60_000, movedAt: now - 5 * 60_000 } : null };
  return (
    <div data-board-shot className="flex h-[520px] w-full max-w-[540px] flex-col border-r border-border bg-background">
      <BoardColumn board={board} backlog />
    </div>
  );
}

/** BoardNightNarrow before `batch.board` answers: the head's bones hold the sentence, its age and the batch's figures,
 *  so Needs you stands where it will when the answer lands. */
export function BoardNightNarrowLoading() {
  return (
    <div data-board-shot className="flex h-[480px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      <BoardColumn board={NIGHT_BOARD} loaded={false} />
    </div>
  );
}

/** The same in a 400px pane. */
export function BoardNightNarrowLines() {
  return (
    <div data-board-shot className="flex h-[1320px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      <BoardColumn board={NIGHT_BOARD} view={{ lines: true, earlier: true }} />
    </div>
  );
}

/** The weekend after a first look that read the five listed and no further: what he read is under the rule, the four
 *  that were folded stand above it with the one that came since in the head, and the head offers the way down. */
export function BoardWeekendRead() {
  return <Frame crop={HALF} height={640} column={<BoardColumn board={WEEKEND_READ_BOARD} />} />;
}

/** A short 400px pane after a weekend: the rule is under the first screen, so the head offers the way to what is unseen. */
export function BoardWeekendShort() {
  return (
    <div data-board-shot className="flex h-[420px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      <BoardColumn board={WEEKEND_BOARD} backlog />
    </div>
  );
}

/** The board's times in the three states that are not the plain one, each at the board's half and in a 400px pane:
 *  `late` (the finish past its promise: the same ink, how late in words after it, and the row that slipped says so),
 *  `none` (the host cannot say: the head says what holds the finish, no time on what waits for a thread with none,
 *  nor on the steps), `long` (a finish two days off: the head and the last row in the same words) and `untimed` (a
 *  host that keeps no times). */
const TIMES_BOARDS = { late: NIGHT_LATE_BOARD, none: NIGHT_NO_FINISH_BOARD, long: NIGHT_LONG_BOARD, untimed: NIGHT_UNTIMED_BOARD, owed: NIGHT_OWED_BOARD };

export function BoardTimes({ state = "late", narrow = false, from }: { state?: keyof typeof TIMES_BOARDS; narrow?: boolean; from?: BoardGroupId }) {
  const board = TIMES_BOARDS[state];
  const column = <BoardColumn board={board} list={from ? <BoardPreview board={board} from={from} /> : undefined} />;
  if (!narrow) return <Frame crop={HALF} height={1180} column={column} />;
  return (
    <div data-board-shot className="flex h-[1180px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      {column}
    </div>
  );
}

/** Each stage of a job on its row, said once under the finish on the Done by edge: nothing while it builds, "In
 *  review" (by its own reviewers at work, and at rest between turns while its master reviews: still under Working,
 *  with its live time), "Fixing", "Landing"; a weak forecast as a range in the instant's place, one whose range is
 *  too wide as one time; and a row with no job.
 *  `ui:preview …board.preview.tsx#BoardStages --props '{"width":400,"height":1700}'` for the narrow pane. */
export function BoardStages({ width = 800, height = 900 }: { width?: number; height?: number }) {
  return (
    <div data-board-shot className="flex max-w-full flex-col bg-background" style={{ width, height }}>
      <BoardPreview board={STAGE_BOARD} from="working" />
    </div>
  );
}

/** An older host's rows, which carry no job: drawn exactly as before the stages (the shot diff's page). */
export function BoardOlderHost({ width = 800 }: { width?: number }) {
  return (
    <div data-board-shot className="flex h-[640px] max-w-full flex-col bg-background" style={{ width }}>
      <BoardPreview board={OLDER_HOST_BOARD} from="working" />
    </div>
  );
}

/** A working row's task list open: each task not done ends its line with when it is expected done, under the row's own time. */
export function BoardTimesTasks({ width = 720 }: { width?: number }) {
  const rows = NIGHT_BOARD.rows.map((row) => (row.meta.id === "merge" ? { ...row, tasksOpen: true } : row));
  return (
    <div data-board-shot className="flex h-[420px] max-w-full flex-col bg-background" style={{ width }}>
      <BoardPreview board={NIGHT_BOARD} rows={rows} from="working" />
    </div>
  );
}

/** A working row's subagents with their host's times: each line's percent and bar on the Done column's edge, its
 *  finish on the Done by edge, under the row's own; one with no time yet says what it does across them.
 *  `ui:preview …board.preview.tsx#BoardAgentTimes --props '{"width":560}'` for the pane under 38rem, 400 under 28rem. */
export function BoardAgentTimes({ width = 800 }: { width?: number }) {
  return (
    <div data-board-shot className="flex h-[520px] max-w-full flex-col bg-background" style={{ width }}>
      <BoardPreview board={NIGHT_BOARD} rows={AGENT_TIMES_ROWS} from="working" />
    </div>
  );
}

/** A Working row's status apart from the rest: when it was posted first, in its own column (a moment ago, minutes,
 *  yesterday), then the sentence alone; an amber fact at the end of line two, under the clock, on a bar row and on one
 *  with no bar; a count with the line of what the thread runs. `at`: the board's half, a 400px pane, the wide board. */
export function BoardRowStatus({ at = "half" }: { at?: "half" | "narrow" | "wide" }) {
  const column = <BoardColumn board={AGE_BOARD} />;
  if (at === "wide") return <Frame collapsed height={760} title="Offline mode for the phone app" column={column} />;
  if (at === "half") return <Frame crop={HALF} height={1180} column={column} />;
  return (
    <div data-board-shot className="flex h-[1560px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      {column}
    </div>
  );
}

/** The head leading the board: the master's sentence at the title's size, semibold while he has not seen it and
 *  medium once he has (`seen`), its finish and age on the quiet line under it. `at` as `BoardRowStatus`. */
export function BoardHead({ seen = false, at = "half" }: { seen?: boolean; at?: "half" | "narrow" | "wide" }) {
  const board = seen ? { ...AGE_BOARD, seen: NIGHT_SEEN_BOARD.seen } : AGE_BOARD;
  const column = <BoardColumn board={board} />;
  if (at === "wide") return <Frame collapsed height={560} title="Offline mode for the phone app" column={column} />;
  if (at === "half") return <Frame crop={HALF} height={620} column={column} />;
  return (
    <div data-board-shot className="flex h-[620px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      {column}
    </div>
  );
}

/** The head with its live line under the sentence: what the master does now, in the host's words (`live`). `at` as
 *  `BoardRowStatus`. */
export function BoardLive({ at = "half" }: { at?: "half" | "narrow" }) {
  const column = <BoardColumn board={{ ...AGE_BOARD, seen: NIGHT_SEEN_BOARD.seen, live: "Reading the outbox thread's report" }} />;
  if (at === "half") return <Frame crop={HALF} height={620} column={column} />;
  return (
    <div data-board-shot className="flex h-[620px] w-full max-w-[400px] flex-col border-r border-border bg-background">
      {column}
    </div>
  );
}

/** Ten updates in one stretch: the newest stands, the other nine fold to one line under it ("9 before this"); `open`: he opened it. */
export function BoardStretch({ open = false }: { open?: boolean }) {
  return <Frame crop={HALF} height={open ? 1000 : 620} column={<BoardColumn board={STRETCH_BOARD} view={{ stretches: open }} />} />;
}

/** Working ordered by each row's expected finish: `soonest` first (the arrow up before "Done by"), `latest` first
 *  (the arrow down), or the board's own order (no arrow; the word is still the press). A row with no finish in view
 *  comes last. `narrow`: a 400px pane. */
export function BoardSorted({ sort = "soonest", narrow = false }: { sort?: WorkingSort; narrow?: boolean }) {
  return (
    <div data-board-shot className={`flex w-full flex-col bg-background ${narrow ? "h-[660px] max-w-[400px] border-r border-border" : "h-[500px] max-w-[720px]"}`}>
      <BoardPreview board={AGE_BOARD} from="working" sort={sort} />
    </div>
  );
}

/** Summarize, in its three states (Landon: "a 'summarize' button to press when there is more than 2 unread status
 *  updates that will turn ALL the past status updates into one status line for me and archive the rest"). `press`:
 *  more than two updates are unseen, so the rule offers it before Mark seen. `working`: he pressed, and the master
 *  writes. `done`: the summary is the head's sentence ("Summarized just now"), and everything it covers is behind
 *  Seen updates; `open` opens that fold on what was archived. `narrow`: a 400px pane. */
export function BoardSummarize({ state = "press", narrow = false, open = false }: { state?: "press" | "working" | "done"; narrow?: boolean; open?: boolean }) {
  const board = state === "done" ? NIGHT_SUMMED_BOARD : NIGHT_BOARD;
  const view: FixtureView = { earlier: open, summary: state === "done" ? NIGHT_SUMMED : state === "working" ? NIGHT_SUMMING : { through: 0 } };
  const height = state === "done" && !open ? (narrow ? "h-[520px]" : "h-[420px]") : narrow ? "h-[840px]" : "h-[600px]";
  return (
    <div data-board-shot className={`flex w-full flex-col border-r border-border bg-background ${narrow ? "max-w-[400px]" : "max-w-[800px]"} ${height}`}>
      <BoardColumn board={board} view={view} />
    </div>
  );
}

/** He has looked: nothing reads new, no rule, the history behind one line. */
export function BoardNightSeen() {
  return <Frame crop={HALF} height={860} column={<BoardColumn board={NIGHT_SEEN_BOARD} />} />;
}

/** More unseen than the section lists: the newest five, the older ones behind one line. */
export function BoardWeekend() {
  return <Frame crop={HALF} height={640} column={<BoardColumn board={WEEKEND_BOARD} backlog />} />;
}

/** 150 rows from the top: what needs him and what works. */
export function BoardLarge() {
  return <Frame height={900} crop={HALF} column={<BoardColumn board={LARGE_BOARD} />} />;
}

/** The same batch further down: Waiting with the queue folded, Finished with the seen rows folded. */
export function BoardLargeLanded() {
  return <Frame height={900} crop={HALF} column={<BoardColumn board={LARGE_BOARD} list={<BoardPreview board={LARGE_BOARD} from="waiting" />} />} />;
}

/** A status the batch has moved past: the age in amber, and Ask. */
export function BoardStale() {
  return <Frame height={300} crop={HALF} column={<BoardColumn board={STALE_BOARD} />} />;
}

/** The board folded away: the chat alone, the status above the composer with the way back. */
export function BoardFolded() {
  const names = needsLine(["Enter the code Apple sent to your phone", "Watch face looks", "Fable 5.2 limit"]);
  return (
    <div data-board-shot className="flex max-w-full overflow-hidden bg-background" style={{ width: 800, height: 380 }}>
      <Chat strip={<StatusStrip status={SMALL_BOARD.status} needs={names} now={LOOK_CLOCK} onShow={noop} unseen />} />
    </div>
  );
}

/** A night board folded away, on time and late, at the chat's full width and in a narrow pane: the strip says when
 *  the batch is done ahead of the age, as the head does; with no room beside the sentence it goes under it. */
export function BoardFoldedTimes({ state = "plain", width = 800 }: { state?: "plain" | "late"; width?: number }) {
  const board = state === "late" ? NIGHT_LATE_BOARD : NIGHT_BOARD;
  const finish = board.eta?.finish;
  return (
    <div data-board-shot className="flex max-w-full overflow-hidden bg-background" style={{ width, height: 380 }}>
      <Chat strip={<StatusStrip status={board.status} needs={needsLine(["Drafts offline", "Enter the code Apple sent to your phone"])} now={board.clock ?? LOOK_CLOCK} onShow={noop} unseen finish={finish ? <FinishLine finish={finish} now={board.clock ?? LOOK_CLOCK} /> : undefined} finishLong={!!finish?.slip} />} />
    </div>
  );
}

/** The board at its narrowest, 320px: the head is still two lines, the model's column gives way. */
export function BoardNarrow() {
  return (
    <div data-board-shot className="flex h-[640px] w-[320px] flex-col border-r border-border bg-background">
      <BoardColumn board={SMALL_BOARD} />
    </div>
  );
}

/** Before `batch.board` answers: the rows paint from the store, the status is bones. */
export function BoardLoading() {
  return <Frame height={300} crop={HALF} column={<BoardColumn board={SMALL_BOARD} loaded={false} />} />;
}

/** No read of the batch answered: one red line with Retry where the status would be. */
export function BoardReadFailed() {
  return <Frame height={300} crop={HALF} column={<BoardColumn board={SMALL_BOARD} failed />} />;
}

/** The task bar's rows alone at a board width (`ui:preview
 *  …board.preview.tsx#TaskBarPreview --props '{"width":420}'`). */
export function TaskBarPreview({ width = 420 }: { width?: number }) {
  return (
    <div style={{ width, maxWidth: "100%" }}>
      <BoardPreview rows={TASK_BAR_ROWS} />
    </div>
  );
}

/** Three rows whose task lists differ in width: one bar width for all, 35%
 *  of the pane (`ui:preview …board.preview.tsx#TaskBarWidthPreview --props '{"width":900}'`). */
export function TaskBarWidthPreview({ width = 560 }: { width?: number }) {
  return (
    <div style={{ width, maxWidth: "100%" }}>
      <BoardPreview rows={TASK_BAR_WIDTH_ROWS} />
    </div>
  );
}

/** The master view's two states for `ui:preview`: an empty batch is the
 *  transcript alone; with children the board stands beside it. The chat is
 *  a stand-in for the transcript and composer. */
export function MasterPreview({ empty = false, width, collapsed = false, access = "owner" }: { empty?: boolean; width?: number; collapsed?: boolean; access?: Access }) {
  return (
    <div className="flex h-[560px] max-w-full bg-background" style={{ width: width ?? "100%" }}>
      <SplitShell board={<BoardColumn board={FIXTURE_BOARD} access={access} />} chat={<Chat />} hasBoard={!empty} collapsed={collapsed} onToggleChat={noop} title="iOS batch 2" actions={<HeaderActions access={access} />} />
    </div>
  );
}

// A key that may only read: no Batch actions, no Add thread, no Stop, no Resume all.
export function MasterReadOnly() { return <MasterPreview access="read" />; }
// The master's host away: its presses held in place.
export function MasterHeld() { return <MasterPreview access="held" />; }
export function MasterOffline() { return <BoardPreview offline />; }
export function MasterRowFailed() { return <BoardPreview failed />; }
export function MasterRevealed() { return <BoardPreview reveal />; }
export function MasterAtCap() {
  const template = FIXTURE_ROWS[0];
  const queued = ["Map the east trail", "Proof the route notes", "Check the print copy", "Draw the legend", "Proof the index"].map((title, index) => ({
    ...template, meta: { ...template.meta, id: `guide-queued-${String(index)}`, title, status: "queued" as const, activity: null }, digest: {}, agents: null,
  }));
  return <BoardPreview rows={[...FIXTURE_ROWS, ...queued]} />;
}

export function MasterFolded() { return <MasterPreview collapsed />; }

// A settled chat that never landed has nothing to say after its title: its line is the title, the model and the time.
export function MasterSettledChat() {
  const template = FIXTURE_ROWS[0];
  const chat = { ...template, meta: { ...template.meta, id: "guide-quick", title: "Quick question", status: "idle" as const, threadType: "chat" as const }, digest: {}, agents: null, landed: false };
  return <BoardPreview rows={[...FIXTURE_ROWS, chat]} />;
}

export function BoardPlanner() {
  const metas = PLANNER_BOARD.rows.map((row) => row.meta);
  const rows = foldRows(metas, metas, "m").map(({ meta, title }) => ({
    ...PLANNER_BOARD.rows.find((row) => row.meta.id === meta.id)!,
    meta: { ...meta, title },
  }));
  return <Frame title="Offline search" crop={HALF} height={520} column={<BoardColumn board={{ ...PLANNER_BOARD, rows }} />} />;
}
