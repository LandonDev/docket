import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import type { MasterStatus } from "@server/shared/contract-batch";
import type { BatchEta } from "@server/shared/contract-eta";
import { ArrowDownLong, ArrowUpLong, ChevronRight, PanelLeft } from "../../../chrome/icons";
import { Region } from "../../../components/bones";
import { HeldTip } from "../../../components/heldTip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { ItemButton } from "../../../components/ui/item";
import { ROW_PRESS } from "../../../components/ui/press";
import { reveal } from "../../../components/ui/reveal";
import { StatusMark } from "../../../components/ui/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { useHeldWord } from "../../../lib/heldWord";
import { MorphText } from "../../../motion/MorphText";
import { LIVE_HOLD_MS } from "./liveLine";
import { ageWords, isStale, NARROW_PERCENT_WORD, nextNarrowSort, nextSort, sortBy, SORT_NAME, type SortBy, type WorkingSort } from "./boardModel";
import { arrive, riseIn } from "./boardMotion";
import { CutTip } from "../../../components/cutTip";
import { HeadCells } from "./boardTimes";
import { COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, MODEL_COLUMN_CLASS } from "./columns";

/**
 * The parts of the master board that are not rows (docs/LAYOUT.md
 * "Master"): the head (the master's newest update in its own words, its
 * age and when the batch will be done), a group's heading, a fold's line,
 * and the strip that stands in for the folded board above the composer.
 * The Masters page and the board's actions build on these.
 */

/** "Updated 2 min ago", muted, whole at every width (the head's figures stand under it, not beside it, in a narrow
 *  board). A status the batch has moved past
 *  (`data-stale`) keeps the tone: a status is posted when something happens, so an old one is no call on him, and
 *  amber is kept for what needs him. */
export function StatusAge({ status, now, className }: { status: Pick<MasterStatus, "at" | "movedAt" | "summary">; now: number; className?: string }) {
  return (
    <span className={cn("min-w-0 truncate text-xs text-muted-foreground tabular-nums", className)} data-status-age data-stale={isStale(status, now) || undefined} data-summary={status.summary || undefined}>
      {/* A summary he asked for says so in the one word that changes: it stands for the updates before it. */}
      {status.summary ? "Summarized " : "Updated "}
      {ageWords(now - status.at)}
    </span>
  );
}

/** The sentence's sizes: the head's, the board's largest text, at the title's 16px on 24px with its tracking (`lead`);
 *  a row's 13px for the strip above the composer (`line`); the transcript's 14px on 22px (`prose`). */
const WORDS_SIZE = {
  line: "text-[13px] leading-5",
  prose: "text-sm leading-[22px] text-pretty",
  // A long word (an identifier in a status) breaks where it must, so a sentence inside the cap is never cut by one.
  lead: "text-base leading-6 tracking-[-0.01em] text-pretty [overflow-wrap:anywhere]",
} as const;

/** The master's own words. `unseen`: a step heavier, as a row of its own says unread. The head's sentence (`lead`)
 *  leads the board by its size and by medium weight once he has seen it, so it is the first thing read on every
 *  return; while he has not, it is the title's semibold. */
export function StatusWords({ text, size = "prose", unseen = false, className, ref, ...props }: { text: string; size?: keyof typeof WORDS_SIZE; unseen?: boolean; className?: string; ref?: Ref<HTMLSpanElement> } & Omit<ComponentProps<"span">, "children">) {
  const weight = size === "lead" ? (unseen ? "font-semibold" : "font-medium") : unseen ? "font-medium" : undefined;
  return (
    // The rest are a tooltip trigger's (CutTip), where the words themselves are the trigger.
    <span ref={ref} {...props} className={cn("block min-w-0 text-foreground", WORDS_SIZE[size], weight, className)} data-status-words data-unseen={unseen || undefined}>
      {text}
    </span>
  );
}

// The bones' sample, at a fixed clock: a status as masters write them (two lines at the board's usual widths) two
// minutes old, and a batch at work, halfway through with its finish 40 minutes out, so the rows under the head land
// where they wait.
const SAMPLE_NOW = Date.UTC(2026, 0, 5, 15);
const SAMPLE_STATUS: MasterStatus = { line: "Four of nine parts are done and the tests are running on the result. Two parts wait for review. Nothing needs you.", at: SAMPLE_NOW - 2 * 60_000, movedAt: null, stale: false };
const SAMPLE_LIVE = "Reading a report";
const SAMPLE_ETA: BatchEta = {
  finish: { at: SAMPLE_NOW + 40 * 60_000, low: SAMPLE_NOW + 30 * 60_000, high: SAMPLE_NOW + 55 * 60_000, asOf: SAMPLE_NOW, basis: { from: "history", samples: 9 } },
  progress: { worked: 1_800_000, total: 3_600_000, rate: 0 },
  coming: [],
};

/**
 * The board's head: the master's newest update, then one line: when the
 * whole batch will be done, when the host can say it (`finish`, the ETA
 * lane's: one short span in the foreground, never cut), then the update's
 * age, muted. The sentence is the first thing he reads and looks it (his
 * word: the status line did "not look very good or commanding"): the
 * title's 16px on 24px, the board's one step up from its 13px rows, in
 * medium weight, with 12px over it and 6px to the line under it. The update is
 * whole at every width: two lines, three in a board under 32rem and four
 * under 22rem, so a
 * sentence of the cap's hundred characters is never cut (a cut one can say
 * the opposite of the whole one, and a phone has no hover); an older,
 * longer one is whole in its tooltip. While he has not seen it, it reads in
 * the title's semibold (`unseen`) and its row is watched (`watch`): on screen long
 * enough, it is seen. A stale status keeps its words and its tone,
 * and Ask sends the master for a new one. Before the first answer
 * the whole head is bones, figures and all; a board no read answered for says so, with Retry.
 */
export function StatusHead({
  status,
  now,
  unseen = false,
  finish,
  finishLong = false,
  cells,
  needs = false,
  watch,
  onShowUnseen,
  onAsk,
  held = null,
  loaded = true,
  failed = false,
  refreshFailed = false,
  onRetry,
  live,
}: {
  status: MasterStatus | null;
  now: number;
  /** He has not seen this update. */
  unseen?: boolean;
  /** When the batch will be done ("Done about 9:40 AM"), ahead of the age. */
  finish?: ReactNode;
  /** The finish says more than a time (how late it is, or why there is none): it has the line, and the age is not
   *  drawn after it (the update's age is still in Updates). */
  finishLong?: boolean;
  /** Watch the head while its update is unseen, until the answer is called (feedSeen.ts). */
  watch?: (el: Element, at: number) => () => void;
  /** Bring what he has not seen under the head into view; passed only while it is off screen or folded. */
  onShowUnseen?: () => void;
  /** The batch's figures (boardTimes.tsx `HeadCells`): its percent and its finish, on the rows' Done and Done by columns. */
  cells?: ReactNode;
  /** Something on the board waits on him: the bones' sample finish says so too, as the answer's will. */
  needs?: boolean;
  /** Ask the master for a new status (a stale one); absent for a key that may not send. */
  onAsk?: () => Promise<unknown>;
  /** The master's host away: Ask is held, this its tooltip. */
  held?: string | null;
  /** False until the board's first answer. */
  loaded?: boolean;
  /** No read of the batch answered. */
  failed?: boolean;
  /** The newest read failed after one answered: what is held stays, with one red line and Retry under it. */
  refreshFailed?: boolean;
  onRetry?: () => Promise<void>;
  /** What the master is doing this moment, from the host's record (liveLine.ts), under its sentence; null with none
   *  to say. Absent where the head has no master to watch (a summary's page, a test). */
  live?: string | null;
}) {
  const stale = !!status && isStale(status, now);
  const [asking, setAsking] = useState(false);
  const ask = () => {
    if (asking || !onAsk) return;
    setAsking(true);
    void onAsk()
      .catch(() => undefined)
      .finally(() => setAsking(false));
  };
  const at = status?.at;
  const root = useRef<HTMLDivElement | null>(null);
  const seenWhenShown = useCallback(
    (el: HTMLDivElement | null) => {
      root.current = el;
      const off = el && unseen && watch && at !== undefined ? watch(el, at) : undefined;
      return () => {
        root.current = null;
        off?.();
      };
    },
    [watch, unseen, at],
  );
  // A new update arriving while he looks is the one change on the board allowed to be noticed across the room: the
  // sentence comes in on the one entrance and the head wears the arrival mark, which fades by itself (boardMotion.ts).
  // Nothing at the head's first paint, for an update that came while he was away, or for one his own press brought;
  // and the status as it is first read from the host is where the head starts, however late that answer came.
  const saidAt = useRef<number | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (!loaded) return;
    const was = saidAt.current;
    saidAt.current = at ?? null;
    if (was === undefined || at === undefined || was === at || !root.current) return;
    riseIn(root.current.querySelector("[data-status-words]"));
    arrive(root.current);
  }, [at, loaded]);
  // Ask and Show unseen: the answer's alone, never in the bones.
  const ends = (
    <>
      {stale && onAsk ? (
        <HeldTip held={held}>
          <Tooltip>
            <TooltipTrigger render={<Button variant="secondary" size="xs" className="h-5 shrink-0" onClick={ask} disabled={asking || !!held} aria-busy={asking || undefined} aria-label="Ask for an update" data-ask />}>
              <BusyLabel busy={asking} label="Ask" />
            </TooltipTrigger>
            <TooltipContent>Ask for an update</TooltipContent>
          </Tooltip>
        </HeldTip>
      ) : null}
      {onShowUnseen ? (
        // The one way from the head to the rest of what is new. With no figures beside the line, and under 28rem where
        // they stand under it, it ends the line, its word on the clock column's edge. Beside the figures (from 28rem)
        // it follows the age and Ask on their edge, so when the line wraps its word starts under "Updated", never
        // alone at the end of a track nothing else ends on.
        <Button variant="ghost" size="xs" className={cn("h-5 shrink-0 font-normal text-muted-foreground", cells ? "-ms-2 @max-[28rem]/head:ms-auto @max-[28rem]/head:-me-2" : "ms-auto -me-2")} onClick={onShowUnseen} data-show-unseen>
          Show unseen
        </Button>
      ) : null}
    </>
  );
  return (
    <div ref={seenWhenShown} className="@container/head relative shrink-0 border-b border-border px-3 pt-3 pb-2.5" data-status-head data-stale={stale || undefined}>
      {/* In a very wide pane the head's words keep the rows' measure and stand on their left edge (MasterView's BOARD_MEASURE_CLASS, less the rows' own 8px each side). */}
      <div className="mx-auto w-full max-w-[1104px]">
      {loaded && failed ? (
        <BoardReadFailed onRetry={onRetry} />
      ) : (
        <>
          {/* The bones are the head itself drawn from a sample: the sentence, the age's line and the batch's figures
              (a batch at work has a finish), so the rows under it stand where the answer puts them at every width.
              A batch with no finish gives the figures' room up in the same frame (`snap`). */}
          <Region
            loading={!loaded}
            snap
            label="Loading the status"
            className="min-w-0"
            bones={() => (
              <HeadGrid
                sentence={<StatusWords text={SAMPLE_STATUS.line} size="lead" className={cn(headClamp(true), "max-w-[768px]")} />}
                live={live === undefined ? undefined : <LiveWords line={SAMPLE_LIVE} />}
                age={<StatusAge status={SAMPLE_STATUS} now={SAMPLE_NOW} className="shrink-0" />}
                cells={<HeadCells eta={SAMPLE_ETA} now={SAMPLE_NOW} needs={needs} />}
              />
            )}
          >
            {!loaded ? null : (
              <HeadGrid
                sentence={
                  status?.line ? (
                    <CutTip text={status.line}>
                      <StatusWords text={status.line} size="lead" unseen={unseen} className={cn(headClamp(!!cells), "max-w-[768px]")} />
                    </CutTip>
                  ) : (
                    <StatusWords text="No status yet" size="lead" className="font-normal text-muted-foreground" />
                  )
                }
                live={live === undefined ? undefined : <LiveLine line={live} />}
                // The second line stands for a master with no status too, while it holds the way to what he has not seen or the batch's finish.
                age={
                  status?.line || onShowUnseen || finish ? (
                    <>
                      {unseen ? <span className="sr-only">Not seen yet</span> : null}
                      {finish}
                      {/* Beside a finish the age gives way first: the finish is never cut. After a finish that ends in muted
                          words it is not drawn at any width: two muted facts parted by space alone read as one. */}
                      {status?.line && !(finish && finishLong) ? <StatusAge status={status} now={now} className={finish ? "shrink-[999]" : "shrink-0"} /> : null}
                      {ends}
                    </>
                  ) : null
                }
                cells={cells}
              />
            )}
          </Region>
          {loaded && refreshFailed ? (
            <div className="mt-1.5">
              <BoardReadFailed onRetry={onRetry} words="Couldn't refresh the batch" />
            </div>
          ) : null}
        </>
      )}
      </div>
    </div>
  );
}

/** At the title's size a sentence of the cap's hundred characters is two lines, three in a board under 32rem and four
 *  in the narrowest, so it is never cut. Beside the figures (40rem and up) it has their 244px less: a third line under
 *  50rem. */
function headClamp(cells: boolean): string {
  return cn("line-clamp-2 @max-[32rem]/head:line-clamp-3 @max-[22rem]/head:line-clamp-4", cells ? "@max-[50rem]/head:line-clamp-3 @max-[40rem]/head:line-clamp-2" : null);
}

/**
 * The head's grid, for the answer and for its bones alike. The sentence leads; the batch's two figures stand beside
 * it on the columns the rows keep, so the eye runs down from the batch's percent and finish to each row's. From 40rem
 * the figures span the sentence's row, the age's and the live line's, and the last row takes what the figures need
 * past the sentence (`1fr`): the age stands 6px under its sentence however tall the figures are (a late finish that waits on
 * him is four lines). Under 40rem the sentence has the width: the figures go under it, still on the rows' two
 * columns, beside the age's line. Under 28rem, where the rows have no Done column, they are the last line, the
 * percent on the left edge and the finish on the right. The age is under the sentence at every width, and the live
 * line under the age: the age dates the sentence, never what the master does this moment.
 */
function HeadGrid({ sentence, live, age, cells }: { sentence: ReactNode; live?: ReactNode; age: ReactNode; cells?: ReactNode }) {
  return (
    <div className={cn("grid min-w-0 grid-rows-[auto_auto_1fr] items-start", cells ? "grid-cols-[minmax(0,1fr)_auto] gap-x-6 @max-[28rem]/head:grid-cols-1" : "grid-cols-1")} data-head-grid>
      <div className="col-start-1 row-start-1 min-w-0 @max-[40rem]/head:col-span-full">{sentence}</div>
      {cells ? (
        <div className="col-start-2 row-start-1 flex min-w-0 @min-[40rem]/head:row-[1/span_3] @max-[40rem]/head:row-start-2 @max-[40rem]/head:mt-2 @max-[28rem]/head:col-start-1 @max-[28rem]/head:row-start-4 @max-[28rem]/head:mt-1.5" data-head-figures>
          {cells}
        </div>
      ) : null}
      {/* The age leads its line; where the track has no room for Ask and Show unseen beside it (a stale status with the
          figures beside it, between 28rem and 40rem), they wrap under it in the track, which takes their height:
          nothing runs into the figures. */}
      {age ? <div className={cn("row-start-2 mt-1.5 flex min-h-5 min-w-0 flex-wrap items-center gap-x-3 gap-y-1", cells ? "col-span-1 col-start-1" : "col-span-full")} data-head-line>{age}</div> : null}
      {live ? <div className={cn("row-start-3 min-w-0", cells ? "col-span-1 col-start-1" : "col-span-full")}>{live}</div> : null}
    </div>
  );
}

/**
 * The master's live line under its sentence's age: what it does this moment, in the host's words (liveLine.ts). The
 * status says what and why in the master's own words; this line fills the minutes between them at no cost to the
 * master, so it is the quieter of the two: the age's size and tone, one line, on the sentence's left edge, 4px under
 * the age as a secondary line stands under its detail. A line once drawn
 * stays LIVE_HOLD_MS, so a tool call of a moment never flashes past, and the next takes its place where it stands
 * (MorphText): the head never jumps. The line keeps its height with nothing to say, so what is under the head stays put.
 */
function LiveLine({ line }: { line: string | null }) {
  const held = useHeldWord(line ?? "", LIVE_HOLD_MS);
  return <LiveWords line={held} />;
}

function LiveWords({ line }: { line: string }) {
  return (
    <div className="mt-1 flex h-5 min-w-0 max-w-[768px] text-xs leading-5 text-muted-foreground" data-live-line>
      <MorphText state={line} className="min-w-0 truncate">
        {line}
      </MorphText>
    </div>
  );
}

/** No read of the batch answered: one red line with Retry (DESIGN "Loading and empty states"); Retry spins until its read settles. */
function BoardReadFailed({ onRetry, words = "Couldn't load the batch" }: { onRetry?: () => Promise<void>; /** What could not be read: the batch at first, a refresh after. */ words?: string }) {
  const [busy, setBusy] = useState(false);
  const retry = () => {
    if (busy || !onRetry) return;
    setBusy(true);
    void onRetry().finally(() => setBusy(false));
  };
  return (
    <div className="flex min-h-6 items-center gap-2" data-board-read-failed>
      <span role="alert" className="min-w-0 flex-1 text-xs text-destructive">
        {words}
      </span>
      {onRetry ? (
        <Button variant="ghost" size="xs" className="-me-2 shrink-0" onClick={retry} disabled={busy} aria-busy={busy || undefined}>
          {/* The word stays on the board's right edge; the spinner joins it on its left. */}
          <BusyLabel busy={busy} label="Retry" align="end" />
        </Button>
      ) : null}
    </div>
  );
}

/** The heading's press takes no pointer until it shows (`overlay`): a click on the heading's bare end sends nothing. */
const HEADING_REVEALS = reveal("", { overlay: true });

/** A group's heading: the state's word once, no count. 32px with its words on the last 16px (the first 28px); the list
 *  keeps the current one at its top. `action`: the group's own press, at the line's end on the board's right edge,
 *  shown while the pointer is on the heading or the keyboard on the press (Working's End review and land), or always
 *  (`atRest`: Updates' Show thread lines, the one way to the threads' lines). `times`: one quiet word over the rows'
 *  clock column, saying what the times under it are ("Done by"); the ETA lane sets it where its times show. `sort`:
 *  the word is also the press that orders the rows under it by those times (`SortPress`). */
export function GroupHeading({ label, first = false, id, action, atRest = false, times, sort, heads = false }: { label: string; first?: boolean; id?: string; action?: ReactNode; atRest?: boolean; times?: string; sort?: { value: WorkingSort; onChange: (next: WorkingSort) => void }; /** The rows under it have the Model and Done columns: each gets its quiet word, on its column's own edge. */ heads?: boolean }) {
  // A section's word stands 36px under what is above it: the air parts the sections, and nothing else does.
  const box = cn("flex items-end bg-background px-2 pb-1 text-xs leading-4 font-medium text-muted-foreground", first ? "h-7" : "h-14");
  // Each column's word stands on the edge its column keeps on every row under it (MasterRow.tsx, the columns): Model
  // and Done on their left edges, Done by on the board's right edge. The words follow their columns as a pane narrows.
  // With no times to say (a host that keeps none) the Model and Done words still stand over their columns, the Done
  // by column's place kept empty.
  const column = !times && !heads ? null : (
    <span className={cn("flex shrink-0 items-end font-normal", COLUMN_GAP_CLASS)} data-group-columns>
      {heads ? (
        <>
          <span className={MODEL_COLUMN_CLASS} data-group-head="model">
            <span className="@max-[38rem]:hidden">Model</span>
          </span>
          {/* Under 28rem, where the rows have no Done column, it goes with its column, press or plain word: over the
              model marks it would name what is not under it. The one press on the Done by edge sorts by percent there. */}
          <span className={cn(DONE_COLUMN_CLASS, "flex")} data-group-head="done">
            {times && sort ? <SortPress word="Done" by="percent" value={sort.value} onChange={sort.onChange} /> : "Done"}
          </span>
        </>
      ) : null}
      <span className="flex w-24 shrink-0 justify-end">
        {!times ? null : sort ? (
          <>
            {/* From 28rem "Done by" sorts by finish and "Done" by percent; under it this one press goes through every order. */}
            <span className="flex @max-[28rem]:hidden">
              <SortPress word={times} by="finish" value={sort.value} onChange={sort.onChange} />
            </span>
            <span className="hidden @max-[28rem]:flex">
              <NarrowSortPress word={times} value={sort.value} onChange={sort.onChange} />
            </span>
          </>
        ) : (
          <span className="shrink-0" data-group-times>
            {times}
          </span>
        )}
      </span>
    </span>
  );
  if (!action)
    return (
      <h3 className={cn(box, column && "gap-2")} aria-label={column ? label : undefined} data-group-header={id}>
        {column ? <span className="min-w-0 flex-1">{label}</span> : label}
        {column}
      </h3>
    );
  return (
    // Named by its word alone: the press inside is its own control, not part of the heading's name.
    <h3 className={cn("group gap-2", box)} aria-label={label} data-group-header={id}>
      <span className="min-w-0 flex-1">{label}</span>
      {/* A 24px press on a 16px line: 4px of its own above and under; with no columns after it its word ends on the board's right edge. */}
      <span className={cn("-my-1 flex shrink-0", column ? "" : "-me-2", atRest ? "" : HEADING_REVEALS)} data-group-action>
        {action}
      </span>
      {column}
    </h3>
  );
}

/**
 * A heading's word as the press that orders the rows under it by its column: "Done by" by their finish (soonest
 * first, latest first, then the board's own order again), "Done" by how far along they are (most done first, least
 * done first, then the board's order). It is the word itself, where a table's sort lives, and no control beside it:
 * at rest it reads as it did, and while its sort is on an arrow stands on the word's far side from its column's edge
 * (before "Done by", after "Done"), so the word keeps that edge. Up is the small end first (soonest; least done),
 * down the large (latest; most done). One sort at a time: a press on the other word starts that word's. Its name
 * says the order that is on, its tooltip the one a press gives.
 */
function SortPress({ word, by, value, onChange }: { word: string; by: SortBy; value: WorkingSort; onChange: (next: WorkingSort) => void }) {
  const next = nextSort(value, by);
  const on = sortBy(value) === by;
  const Arrow = !on ? null : value === "soonest" || value === "least" ? ArrowUpLong : ArrowDownLong;
  const arrow = Arrow ? <Arrow aria-hidden className="size-3" /> : null;
  const finish = by === "finish";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // A 24px press on the heading's 16px line, its word on its column's edge as the plain word is.
          <Button
            variant="ghost"
            size="xs"
            className={cn("-my-1 h-6 shrink-0 gap-1 px-2 font-normal text-muted-foreground", finish ? "-me-2" : "-ms-2")}
            onClick={() => onChange(next)}
            aria-label={`${word}: ${on || value === "board" ? SORT_NAME[value].toLowerCase() : `sorted by ${finish ? "percent done" : "finish"} instead`}`}
            {...(finish ? { "data-group-times": "" } : { "data-group-done": "" })}
            data-sort={on || value === "board" ? value : undefined}
          />
        }
      >
        {finish ? arrow : null}
        {word}
        {finish ? null : arrow}
      </TooltipTrigger>
      <TooltipContent>{next === "board" ? "Back to the board's order" : `Sort by ${finish ? "finish" : "percent done"}: ${SORT_NAME[next].toLowerCase()}`}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The heading's one sort press in a pane under 28rem, on the Done by edge, where the rows have no Done column: each
 * press gives the next order (the board's, soonest first, latest first, most done first, least done first, then the
 * board's again), and the press says the order in force: "Done by" with its arrow while the rows go by their finish,
 * "Most done" or "Least done" while they go by percent (never "Done" over the finish column), "Done by" alone in the
 * board's order. Its name says the order that is on, its tooltip the one a press gives.
 */
function NarrowSortPress({ word, value, onChange }: { word: string; value: WorkingSort; onChange: (next: WorkingSort) => void }) {
  const next = nextNarrowSort(value);
  const Arrow = sortBy(value) !== "finish" ? null : value === "soonest" ? ArrowUpLong : ArrowDownLong;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            className="-my-1 -me-2 h-6 shrink-0 gap-1 px-2 font-normal text-muted-foreground"
            onClick={() => onChange(next)}
            aria-label={`Sort: ${SORT_NAME[value].toLowerCase()}`}
            data-group-sort=""
            data-sort={value}
          />
        }
      >
        {Arrow ? <Arrow aria-hidden className="size-3" /> : null}
        {NARROW_PERCENT_WORD[value] ?? word}
      </TooltipTrigger>
      <TooltipContent>{next === "board" ? "Back to the board's order" : `Sort: ${SORT_NAME[next].toLowerCase()}`}</TooltipContent>
    </Tooltip>
  );
}

/** What a group folds away, one quiet line on the rows' grid: "64 earlier", "57 more in the queue". `lead`: the
 *  column its words start after, the rows' glyph column or (`time`) the Updates' time column, so they start where
 *  the lines it opens do; the chevron stands where a row's glyph does in both, on the board's left edge. */
export function FoldLine({ label, open, onToggle, name, lead = "glyph", ref }: { label: string; open: boolean; onToggle: () => void; name?: string; lead?: "glyph" | "time"; ref?: Ref<HTMLButtonElement> }) {
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="xs"
      aria-expanded={open}
      onClick={onToggle}
      className={cn("grid h-7 w-full justify-start gap-x-2 px-2 text-left font-normal text-muted-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-foreground/7", lead === "time" ? "grid-cols-[72px_1fr]" : "grid-cols-[72px_1fr] @max-[28rem]:grid-cols-[16px_1fr]")}
      data-fold={name}
    >
      <span className="flex w-4 justify-center">
        <ChevronRight aria-hidden className={cn("size-3", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      </span>
      <span className="tabular-nums">{label}</span>
    </Button>
  );
}

/**
 * The folded board, above the composer: the status on one line with its
 * age ("No status yet" before the master wrote one), and under it what
 * needs him by name, in amber by its word alone. The whole strip is one
 * press that brings the board back, and the one stop the keyboard makes;
 * the glyph at its end says so to the pointer. The status is whole on two
 * lines. Ahead of the age comes when the batch will be done, as the head
 * says it (`finish`): folded, "when is it done" stays in sight; in a strip
 * with no room for it beside the sentence it goes under it, with the age
 * where the two fit on one line and alone where they do not, so the
 * sentence is never squeezed. With no finish, the age stands beside the
 * sentence where both fit and on the line under it, on its edge, where
 * they do not. It is drawn whatever it has to say: nothing else can bring
 * the board back.
 */
export function StatusStrip({
  status,
  needs,
  now,
  onShow,
  unseen = false,
  finish,
  finishLong = false,
}: {
  status: MasterStatus | null;
  needs: string;
  now: number;
  onShow: () => void;
  /** The master said something he has not seen. */
  unseen?: boolean;
  /** When the batch will be done, ahead of the age, in the head's own words. */
  finish?: ReactNode;
  /** The finish ends in muted words (how late it is): as in the head, the age is not drawn after it. */
  finishLong?: boolean;
}): ReactNode {
  // Always drawn while the board is folded: with the board's header gone, this is the one way back.
  return (
    <div className="@container/strip mb-1 flex items-start gap-1" data-status-strip>
      <ItemButton size="xs" onClick={onShow} className={cn("-ms-1.5 min-w-0 flex-1 flex-col flex-nowrap items-stretch gap-0.5 rounded-md border-0 px-1.5 py-1", ROW_PRESS)} data-strip-press>
        <span className="sr-only">Show the board. {unseen ? "Not seen yet: " : ""}</span>
        {status?.line ? (
          // The sentence keeps the width that holds it whole on two lines: where the finish and the age have no room
          // beside it they go under it. The age gives way where it has no room beside the finish: it would take a
          // line of its own, so it wraps out of the one line this holds and is not seen.
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            {/* Whole in a narrow pane too, as the head is: a third line under 24rem, where a status of the cap's hundred characters needs it.
                The sentence keeps 22rem before anything stands beside it: in a narrower strip the age goes under it, on its edge. */}
            <StatusWords text={status.line} size="line" unseen={unseen} className="line-clamp-2 flex-1 basis-[22rem] @max-[24rem]/strip:line-clamp-3" />
            {finish ? (
              <span className="flex h-4 max-w-full min-w-0 flex-wrap items-baseline gap-x-2 overflow-hidden" data-strip-times>
                {finish}
                {finishLong ? null : <StatusAge status={status} now={now} className="shrink-0" />}
              </span>
            ) : (
              <StatusAge status={status} now={now} className="shrink-0" />
            )}
          </span>
        ) : (
          <span className="flex min-w-0 items-baseline gap-2">
            <StatusWords text="No status yet" size="line" className="flex-1 text-muted-foreground" />
            {finish}
          </span>
        )}
        {needs ? <StatusMark state="waiting" detail={needs} className="h-4 min-w-0" data-strip-needs /> : null}
      </ItemButton>
      <Tooltip>
        {/* The strip itself is the keyboard's stop and says the same: this one is the pointer's. */}
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-hidden tabIndex={-1} className="mt-1 shrink-0" onClick={onShow} />}>
          <PanelLeft />
        </TooltipTrigger>
        <TooltipContent>Show the board</TooltipContent>
      </Tooltip>
    </div>
  );
}
