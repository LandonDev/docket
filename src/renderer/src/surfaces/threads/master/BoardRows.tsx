import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { NeedsYou } from "@server/shared/contract-batch";
import { Clock, Terminal, X, ChevronRight } from "../../../chrome/icons";
import { HeldTip } from "../../../components/heldTip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Collapsible, CollapsibleContent } from "../../../components/ui/collapsible";
import { CONSOLE } from "../../../components/ui/console";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { Item } from "../../../components/ui/item";
import { ROW_PRESS } from "../../../components/ui/press";
import { reveal, yields } from "../../../components/ui/reveal";
import { StatusMark } from "../../../components/ui/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { tallyRender } from "../../../lib/devRenders";
import { useNow } from "../../../lib/duration";
import { clockOf, DONE_BY, type LimitRow } from "./boardModel";
import { useLiveFade } from "./boardMotion";
import { CLOCK_COLUMN_CLASS, DUE_CLOCK_CLASS, LEAD_GRID_CLASS, useBusy } from "./MasterRow";
import { consoleLines, hasConsole, nearBottom, stepDetail, stepState, stepTime, stepWord, type LiveStep } from "./steps";
import type { Rules } from "./useMasterModel";
import { CutTip } from "../../../components/cutTip";

/**
 * The board's rows that are not threads (docs/LAYOUT.md "Master"), each on
 * a thread row's grid so its edges are the list's: a step of the batch, a
 * thing the master raised for him, and a model's limit.
 *
 * A step is a row while it runs (under Working) or once it failed (under
 * Needs you). Running: its name and its time on line one, its progress on
 * line two with Stop at the line's end where the host can stop it (a shell
 * step, the Mac's publish), and its console open under it,
 * newest line at the bottom and following until he scrolls up. Failed: the
 * failure in red on line two with Run again at rest; a press on the row
 * opens its log. A needs-you item is its title, the detail under it, and on
 * hover Reply and Dismiss. A limit is the model's name, what waits on it
 * and until when, with its one press at rest.
 */

const ROW = cn("group relative grid items-start gap-x-2 gap-y-0 rounded-md border-0 px-2 py-1.5", LEAD_GRID_CLASS);
const REVEALS = reveal("", { row: true, overlay: true });
const YIELDS = yields("");
const TONED = "**:data-[slot=status-detail]:text-current";
/** A failed step's words are its only explanation when it has no log: the word and its detail run on as one
 *  sentence that wraps on the word's own edge, up to four lines (the rest on hover), and the row grows; Run again
 *  keeps the first line's right edge. */
const FAILED_WRAP =
  "line-clamp-4 break-words whitespace-normal [&>[data-slot]]:inline [&>[data-slot=status-word]+[data-slot=status-detail]]:ms-1 [&>[data-slot=status-detail]]:overflow-visible [&>[data-slot=status-detail]]:whitespace-normal";
const LEAD = "flex h-5 items-center text-muted-foreground";
const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
/** A word button in a 16px line: 20px tall with 2px of its own above and under, so the row keeps its 48px. */
const LINE_BUTTON = "-my-0.5 h-5 shrink-0";

/** A failure's words that already end in the word ("Tests failed"): the row does not lead them with "Failed". */
const SAYS_FAILED = /\bfailed$/i;

// ── a step ──────────────────────────────────────────────────────────────

const LOG_LINES = 200;

/** A step's own facts, by value: the steps are rebuilt on every batch push. The log is bounded (200 lines), so it is read whole. */
function sameStep(a: LiveStep, b: LiveStep): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.name === b.name &&
      a.kind === b.kind &&
      a.run === b.run &&
      a.status === b.status &&
      a.detail === b.detail &&
      a.startedAt === b.startedAt &&
      a.endedAt === b.endedAt &&
      JSON.stringify(a.progress) === JSON.stringify(b.progress) &&
      a.log.length === b.log.length &&
      a.log.every((line, i) => line === b.log[i]))
  );
}

type StepRowProps = {
  step: LiveStep;
  rules: Pick<Rules, "land">;
  /** Stop the running step; absent for a key that may not (batch.stopStep). */
  onStop?: (id: string) => Promise<unknown>;
  /** Ask for this failed step again; absent for a key that may not send the master a message. */
  onRerun?: (id: string) => Promise<unknown>;
  /** The master's host away: Stop and Run again are held, this their tooltip. */
  held?: string | null;
  /** A fixed instant for a preview of an in-flight step. */
  clock?: number;
  /** Its group's heading says "Done by": the running step's clock is this, when it will be done ("" with no time), not how long it has run. */
  due?: string;
  /** A preview's failed step with its log open. */
  defaultOpen?: boolean;
};

const sameRow = (a: StepRowProps, b: StepRowProps): boolean =>
  a.onStop === b.onStop && a.onRerun === b.onRerun && a.held === b.held && a.clock === b.clock && a.due === b.due && a.rules.land === b.rules.land && sameStep(a.step, b.step);

export const StepRow = memo(function StepRow({ step, rules, onStop, onRerun, held = null, clock, due, defaultOpen = false }: StepRowProps) {
  tallyRender("stepRow");
  const running = step.status === "running";
  const failed = step.status === "failed";
  // A running step's finish that moves while he looks fades its new time in, as a row's does (boardMotion.ts).
  const dueWords = useLiveFade(running ? (due ?? "") : "");
  const liveNow = useNow(clock === undefined);
  const now = clock ?? (liveNow || Date.now());
  const detail = stepDetail(step, rules);
  const words = [detail.text, detail.label].filter(Boolean).join(", ");
  const log = hasConsole(step);
  // The console is behind the row's own press, running or failed: at rest the row says the step and how far it is,
  // and the commands and file names a console holds are his to open.
  const [opened, setOpened] = useState(defaultOpen);
  const open = (running || failed) && opened && log;
  // The host can stop a shell step's process and the Mac's publish job, and no other kind (batch.ts `stopStep`).
  const stops = onStop && (step.kind === "shell" || step.kind === "publish") ? onStop : undefined;
  const stopping = useBusy(stops ? () => stops(step.id) : undefined);
  const again = useBusy(onRerun ? () => onRerun(step.id) : undefined);
  const toggles = (running || failed) && log;
  const toggle = () => setOpened((v) => !v);
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || !toggles) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  };
  return (
    <Item
      size="xs"
      {...(toggles ? { role: "button", tabIndex: 0, "aria-expanded": open, onClick: toggle, onKeyDown: onKey } : {})}
      className={cn(ROW, "cursor-default", toggles && cn(ROW_PRESS, "[&:has(button:active)]:bg-foreground/5"))}
      data-step={step.id}
      data-step-status={step.status}
      data-kind="step"
    >
      <span className={LEAD}>
        <Terminal aria-hidden className="size-4" />
      </span>
      <span className="flex h-5 min-w-0 items-center gap-2">
        <span className="flex min-w-16 flex-1 items-center gap-2">
          <span className="min-w-0 truncate text-[13px] font-medium text-foreground" data-row-title>
            {stepWord(step.name)}
          </span>
          {toggles ? <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground", DISCLOSURE_CHEVRON, open && "rotate-90")} /> : null}
        </span>
        {running && due !== undefined ? (
          <span className={cn(CLOCK_COLUMN_CLASS, DUE_CLOCK_CLASS)} data-clock data-due>
            {due ? <span className="sr-only">{DONE_BY} </span> : null}
            <span ref={dueWords}>{due}</span>
          </span>
        ) : (
          <span className={CLOCK_COLUMN_CLASS} data-clock>
            {running ? (stepTime(step, now) ?? "") : clockOf(step.endedAt, now)}
          </span>
        )}
      </span>

      <span className="flex h-4 items-center">
        <StatusMark state={stepState(step.status)} word={false} aria-hidden />
      </span>
      <span className={cn("flex min-w-0 gap-2", failed ? "min-h-4 items-start" : "h-4 items-center")} data-step-detail>
        {/* A failure cut at its clamp, on a row with no log to open, is a tab stop: focus opens the whole of it, as
            hover does. A row with a log is itself the press that opens it, and holds no tab stop of the reason's. */}
        <CutTip text={words} focusable={failed && !toggles}>
          <StatusMark state={stepState(step.status)} glyph={false} word={failed && !SAYS_FAILED.test(words) ? "Failed" : false} detail={words || undefined} className={cn("min-w-0 flex-1", failed && cn(TONED, FAILED_WRAP), failed && !toggles && "focus-ring rounded-sm")} />
        </CutTip>
        {running && stops ? (
          // The word alone, as every Stop; the spinner joins it in its reserved slot while the stop runs.
          <HeldTip held={held}>
            <Button variant="secondary" size="xs" className={LINE_BUTTON} onClick={stopping.press} onKeyDown={stop} disabled={stopping.busy || !!held} aria-busy={stopping.busy || undefined}>
              <BusyLabel busy={stopping.busy} label="Stop" />
            </Button>
          </HeldTip>
        ) : null}
        {failed && onRerun ? (
          <HeldTip held={held}>
            <Button variant="secondary" size="xs" className={LINE_BUTTON} onClick={again.press} onKeyDown={stop} disabled={again.busy || !!held} aria-busy={again.busy || undefined} data-fix>
              <BusyLabel busy={again.busy} label="Run again" />
            </Button>
          </HeldTip>
        ) : null}
      </span>

      <span />
      <Collapsible open={open} className="min-w-0">
        {/* The panel unmounts the console once its close has run, so the fold never collapses an empty box. */}
        <CollapsibleContent>
          <Console step={step} />
        </CollapsibleContent>
      </Collapsible>
    </Item>
  );
}, sameRow);

/** A step's console lines, oldest first, following the newest while he has
 *  not scrolled up. A failed step's failure is its row's detail, never
 *  repeated here. */
function Console({ step }: { step: LiveStep }) {
  const lines = consoleLines(step, LOG_LINES);
  const logRef = useRef<HTMLPreElement>(null);
  const follow = useRef(true);

  useLayoutEffect(() => {
    follow.current = true;
  }, [step.id]);
  // By the text, not the count: at the cap a new line takes an old one's place, and may wrap to more lines than it.
  const text = lines.join("\n");
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [text, step.id]);
  // A box that gets shorter (a shorter window) keeps its newest line in view too, unless he scrolled up.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <pre
      ref={logRef}
      onScroll={(e) => {
        follow.current = nearBottom(e.currentTarget);
      }}
      onClick={stop}
      onKeyDown={stop}
      data-console={step.id}
      data-log
      tabIndex={0}
      className={cn(CONSOLE, "mt-1.5 mb-0.5 max-h-[min(8rem,20vh)] min-h-10 overflow-x-hidden overflow-y-auto whitespace-pre-wrap")}
    >
      {lines.length > 0 ? text : "Starting…"}
    </pre>
  );
}

// ── what the master raised ──────────────────────────────────────────────

function HoverAction({ label, onClick, held = null, children }: { label: string; onClick: () => void; held?: string | null; children: ReactNode }) {
  // Held: the link's words are the tooltip, on a wrapper, since a disabled button takes no pointer.
  if (held)
    return (
      <HeldTip held={held}>
        <Button variant="ghost" size="icon-xs" aria-label={label} disabled>
          {children}
        </Button>
      </HeldTip>
    );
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
              onClick();
            }}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A thing only he can do, raised by the master (`needs_you`): the title
 * says what, the detail under it where it has one. A press on the row
 * answers the master (its composer); on hover Reply and Dismiss, which
 * clears the item (`batch.clearNeed`). Without a detail the row is its
 * title's line alone.
 */
export const NeedRow = memo(function NeedRow({
  need,
  clock,
  onReply,
  onDismiss,
  held = null,
}: {
  need: Pick<NeedsYou, "id" | "title" | "detail">;
  /** How long ago the master raised it. */
  clock: string;
  onReply: () => void;
  /** Absent for a key that may not clear one. */
  onDismiss?: (id: string) => void;
  /** The master's host away: Dismiss is held, this its tooltip. */
  held?: string | null;
}) {
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onReply();
    }
  };
  return (
    <Item size="xs" role="button" tabIndex={0} onClick={onReply} onKeyDown={onKey} className={cn(ROW, "cursor-default", ROW_PRESS, "[&:has(button:active)]:bg-foreground/5")} data-need={need.id} data-kind="need">
      {/* The ask is his: the amber mark leads it in the state glyph's slot, under the mark of a thread that asks
          (a thread's type glyph is 16px and its gap 6px); in a pane under 28rem the lead is one glyph wide. */}
      <span className="flex h-5 items-center ps-[22px] @max-[28rem]:ps-0">
        <StatusMark state="waiting" word={false} aria-hidden />
      </span>
      {/* In a pane under 32rem the ask and its detail take a second line: the part a narrow pane cuts is the part he must answer. */}
      <span className="flex min-h-5 min-w-0 items-center gap-2 @max-[32rem]:items-start">
        <CutTip text={need.title}>
          <span className="min-w-16 flex-1 truncate text-[13px] leading-5 font-medium text-foreground @max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal" data-row-title>
            {need.title}
          </span>
        </CutTip>
        <span className={cn(CLOCK_COLUMN_CLASS, YIELDS)} data-clock>
          {clock}
        </span>
      </span>
      {need.detail ? (
        <>
          <span />
          <CutTip text={need.detail}>
            <span className="min-h-4 min-w-0 truncate text-xs leading-4 text-muted-foreground @max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal" data-need-detail>
              {need.detail}
            </span>
          </CutTip>
        </>
      ) : null}
      <span data-actions onKeyDown={stop} className={`absolute top-1 right-2 flex gap-0.5 ${REVEALS}`}>
        {onDismiss ? (
          <HoverAction label="Dismiss" held={held} onClick={() => onDismiss(need.id)}>
            <X />
          </HoverAction>
        ) : null}
      </span>
    </Item>
  );
});

// ── a limit ─────────────────────────────────────────────────────────────

/**
 * A usage limit as one row: what is out and until when, how many threads
 * stopped on it, and its presses at rest, the limits strip's own (Resume all
 * while the model has room, Resume as Opus for the Fable threads it has none
 * for; chrome/LimitStrip.tsx). The threads it holds sit under Waiting with
 * the limit as their cause, so the time is said here alone. A limit its host
 * clears by itself (`quiet`) asks nothing: the same row with no amber.
 */
/** A press of the limit's row, with why it alone is held. */
export type LimitFix = { label: string; run: () => Promise<unknown>; held?: string | null };

export const LimitRowView = memo(function LimitRowView({
  limit,
  clock,
  fix,
  also,
  held = null,
}: {
  limit: Pick<LimitRow, "key" | "title" | "detail" | "quiet">;
  /** Since the first of its threads stopped. */
  clock: string;
  /** The press that clears it ("Resume all"); none for a key that may not. Its own `held` when no host of its threads answers. */
  fix?: LimitFix;
  /** A second way on beside it ("Resume 2 as Opus"), when the threads split. */
  also?: LimitFix;
  /** Why every press of the row is held. */
  held?: string | null;
}) {
  const press = useBusy(fix?.run);
  const second = useBusy(also?.run);
  // Amber is a row that waits for him; one the host clears by itself wears the queue's muted mark.
  const state = limit.quiet ? "queued" : "waiting";
  return (
    <Item size="xs" className={cn(ROW, "cursor-default")} data-limit={limit.key} data-kind="limit" data-quiet={limit.quiet || undefined}>
      <span className={LEAD}>
        <Clock aria-hidden className="size-4" />
      </span>
      {/* The title is the fact and ends in the time: it takes the line up to the clock, with no empty model column in
          its way. In a pane under 32rem it takes a second line, as a Needs you row's ask does, so the when is never cut. */}
      <span className="flex min-h-5 min-w-0 items-center gap-2 @max-[32rem]:items-start">
        <CutTip text={limit.title}>
          <span className="min-w-16 flex-1 truncate text-[13px] leading-5 font-medium text-foreground @max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal" data-row-title>
            {limit.title}
          </span>
        </CutTip>
        <span className={cn(CLOCK_COLUMN_CLASS, "leading-5")} data-clock>
          {clock}
        </span>
      </span>
      <span className="flex h-4 items-center">
        <StatusMark state={state} word={false} aria-hidden />
      </span>
      {/* Under 32rem the fact keeps the whole line and the presses go under it (R1-S15): "3 threads stopped" is what
          says whether he is needed, and two presses beside it cut it. */}
      <span className="flex min-h-4 min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <CutTip text={limit.detail}>
          <StatusMark state={state} glyph={false} word={false} detail={limit.detail} className={cn("h-4 min-w-0 flex-1", (fix || also) && "@max-[32rem]:basis-full", TONED)} />
        </CutTip>
        {fix ? (
          <HeldTip held={fix.held ?? held}>
            <Button variant="secondary" size="xs" className={LINE_BUTTON} onClick={press.press} disabled={press.busy || second.busy || !!(fix.held ?? held)} aria-busy={press.busy || undefined} data-fix>
              <BusyLabel busy={press.busy} label={fix.label} />
            </Button>
          </HeldTip>
        ) : null}
        {also ? (
          <HeldTip held={also.held ?? held}>
            <Button variant="ghost" size="xs" className={LINE_BUTTON} onClick={second.press} disabled={press.busy || second.busy || !!(also.held ?? held)} aria-busy={second.busy || undefined} data-fix-also>
              <BusyLabel busy={second.busy} label={also.label} />
            </Button>
          </HeldTip>
        ) : null}
      </span>
    </Item>
  );
});
