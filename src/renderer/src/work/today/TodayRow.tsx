import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BusyLabel, Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { ItemButton } from "../../components/ui/item";
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../components/ui/press";
import { reveal, yields } from "../../components/ui/reveal";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { useTruncated } from "../../components/tip";
import { SectorDot } from "../../chrome/WorkspaceGlyph";
import { cn } from "../../lib/cn";
import { glideHeight, stopGlide } from "../../lib/heightGlide";
import type { TodayAct, TodayRow } from "./types";

/**
 * The page's one row grid (docs/DESIGN.md "Today"): a 16px lead, the title
 * over an optional second line, the job (its dot and its name), then the
 * trailing fact. Every title on the page starts at one left edge. In a
 * column under 480px (the window at its least beside the rail and the Chats
 * column) the gaps narrow and the job's track goes: its dot and name lead the
 * second line as one sentence with the detail ("● UnifyPlatforms, November
 * hosting", `NARROW_JOB`), so a title is never cut to make room for a job cut
 * to four letters; the fact's track is 72px, which still holds "Sun 9:14 PM".
 * There the second line runs under the fact too (`NARROW_WORDS`), up to two
 * lines, so the job's name never leaves the reason to act a word or two: the
 * fact stands over the title's line, which keeps clear of it (`NARROW_TITLE`).
 * `TODAY_COLUMN` names the container they measure.
 */
export const ROW_GRID = "grid grid-cols-[16px_minmax(0,1fr)_112px_80px] gap-x-3 @max-[30rem]/today:grid-cols-[16px_minmax(0,1fr)_72px] @max-[30rem]/today:gap-x-2";
/** The job's column, its dot and its name: gone under 480px, where both lead the second line instead. */
const WIDE_JOB = "@max-[30rem]/today:hidden";
/** The job's dot and name at the head of the second line, under 480px alone: one weight with the detail, a comma before it, one sentence (grounded text: two weights share a line only in columns). */
const NARROW_JOB = "hidden @max-[30rem]/today:inline";
/** The dot on that line: its ink on the title's edge, 8px before the name, as a glyph sits before its first word. */
const NARROW_DOT = "-ms-1 me-1 inline-grid align-top";
/** Under 480px a row with a job: its words span the fact's track too, on the first row of the grid. */
const NARROW_WORDS = "@max-[30rem]/today:col-start-2 @max-[30rem]/today:col-span-2 @max-[30rem]/today:row-start-1";
/** The title keeps clear of the fact that stands over its line: its track and gap (72 + 8). */
const NARROW_TITLE = "@max-[30rem]/today:pe-[80px]";
/** The second line wraps there, to two lines at most; beside a fact's own second line ("Leave 5:10 PM", wider than its track) it keeps the title's clearance. */
const NARROW_LINE = "@max-[30rem]/today:line-clamp-2 @max-[30rem]/today:whitespace-normal";
/** The fact, placed over the words' first line under 480px. */
const NARROW_FACT = "@max-[30rem]/today:col-start-3 @max-[30rem]/today:row-start-1";
/** Where a title starts, for a line that is not a row (a fold, an empty line): the row's inset, the lead and the gap. */
export const TITLE_EDGE = "ps-10 @max-[30rem]/today:ps-9";
/** The page's column: the container the grid measures, and the inset that narrows with it. */
export const TODAY_COLUMN = "@container/today";
export const TODAY_INSET = "mx-auto w-full max-w-[720px] px-6 @max-[30rem]/today:px-3";
/** A row's place in its list: rows sit 2px apart, each carrying the gap under it, so a place that closes leaves nothing behind. */
export const ROW_SLOT = "pb-0.5";

/**
 * The tick at rest: the circle is the only sign that a Due row has a second
 * act, and on the page's own ground the field border (`input`) is too faint
 * to find, so its ring takes the muted ink. Ticked, it is the Checkbox's own.
 */
const TICK_REST = "data-unchecked:border-muted-foreground";

/** How long a ticked row holds so the tick reads, before its task completes (the Tasks view's own). */
export const TICK_HOLD_MS = 350;

/** Where a row is on its way out by his own act: fading where it stands, then its place closing. */
export type RowPhase = "leaving" | "closing" | undefined;

/**
 * A row's place in its list. While the row leaves by his own act it fades
 * over `--dur-fast`, inert; then its place closes over `--dur-base` on
 * `--ease-out` (lib/heightGlide.ts), so the rows under it glide up by its
 * height. Under reduced motion the fade stays and the list steps. A row
 * that arrived while he was looking lands with `.step-land`.
 */
export const TodayRowSlot = memo(function TodayRowSlot({ row, job, phase, lands, current, tickHeld }: { tickHeld?: boolean; row: TodayRow; job: string | null; phase: RowPhase; lands: boolean; current: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const drawn = useRef(0);
  const closing = phase === "closing";
  // The height the row is drawn at, kept while it stands.
  useLayoutEffect(() => {
    if (!closing && box.current) drawn.current = box.current.offsetHeight;
  });
  // The place closes from that height, once. A row that comes back mid-close (Undo, an act that failed) stands whole at once.
  useLayoutEffect(() => {
    if (!box.current) return;
    if (closing) glideHeight(box.current, "base", drawn.current);
    else stopGlide(box.current);
  }, [closing]);
  return (
    <div ref={box} data-today-slot={phase ?? "in"} inert={phase ? true : undefined} className={cn("overflow-hidden", closing ? "" : ROW_SLOT, lands && !phase && "step-land")}>
      {closing ? null : <TodayRowView tickHeld={tickHeld} row={row} job={job} leaving={phase === "leaving"} current={current} />}
    </div>
  );
});

/**
 * One row. The whole of it opens its thing; its tick and its verbs are its
 * own controls over that. The verbs show on hover and on focus, in place of
 * the job and the fact; none is drawn at rest. Space ticks a task from the
 * row. Memoised: a row redraws only when its own facts change.
 */
export const TodayRowView = memo(function TodayRowView({ row, job, leaving = false, current = false, tickHeld = false }: { tickHeld?: boolean; row: TodayRow; job: string | null; leaving?: boolean; current?: boolean }) {
  const [ticked, setTicked] = useState(false);
  const lead = row.lead;
  const tick = lead?.kind === "tick" ? lead : null;
  const run = useRef(tick?.run);
  run.current = tickHeld ? undefined : tick?.run;
  // The tick he made and that has not run yet: it holds a moment so it reads and he may take it back.
  const pending = useRef<number | null>(null);
  // He left the page inside the hold (a key, another row's press): the tick he saw struck through still completes.
  // Declared first, so at unmount its cleanup runs before the hold's own, which then finds nothing left to stop.
  useEffect(
    () => () => {
      if (pending.current === null) return;
      window.clearTimeout(pending.current);
      pending.current = null;
      void run.current?.().catch(() => {});
    },
    [],
  );
  useEffect(() => {
    if (!ticked) return;
    if (tickHeld) return setTicked(false);
    // A tick that failed (its own toast says so) puts the row back as it was.
    pending.current = window.setTimeout(() => {
      pending.current = null;
      void run.current?.().catch(() => setTicked(false));
    }, TICK_HOLD_MS);
    return () => {
      if (pending.current !== null) window.clearTimeout(pending.current);
      pending.current = null;
    };
  }, [ticked, tickHeld]);
  const acts = row.acts?.slice(0, 2) ?? [];
  const heldWhen = row.actsOn && acts.length ? row.actsOn : null;
  const gives = acts.length > 0 ? yields("row") : "";
  const Glyph = lead?.kind === "glyph" ? lead.glyph : null;
  // One tab stop for the whole list: only the row the arrows are on takes Tab, and its own controls with it.
  const stop = current ? 0 : -1;
  // A title, a second line or a job name the columns cut is said whole on hover and focus, only while one is cut.
  const words = useTruncated(`${row.title}\n${job ?? ""}\n${row.detail ?? ""}\n${row.detailAfter ?? ""}`);
  // The second line's words as one plain string (the row's name, its tip): a mark's note, then the row's own place and people it would have covered.
  const detail = [row.detail, row.detailAfter].filter(Boolean).join(", ");
  const wideJob = useTruncated(job ?? "");
  // The row's name is its title and second line; its job and its time are read after it, as he sees them.
  const id = useId();
  const timed = !!(row.when || row.whenLine);
  // A row whose verbs act on a time is described by that time in full ("Dec 8, 10:00 AM"), the column's short one
  // ("Dec 8") then hidden from a reader, so the time is read once and whole.
  const told = [job ? `${id}-job` : "", heldWhen ? `${id}-held` : timed ? `${id}-when` : ""].filter(Boolean).join(" ");
  return (
    <div
      role="listitem"
      data-today-row={row.key}
      className={cn(
        "group/row min-h-8 items-start rounded-md px-3 py-1.5",
        ROW_GRID,
        ROW_HOLDS,
        // The fade is the row's own: its exit is --dur-fast on --ease-out, kept under reduced motion.
        "transition-[background-color,opacity] motion-reduce:transition-opacity",
        leaving && "opacity-0 duration-(--dur-fast)",
      )}
    >
      {/* The open control lies over the whole row, so the keyboard's ring is the row's; the tick and the verbs sit above it. */}
      <Tooltip disabled={!words.cut && !wideJob.cut}>
        <TooltipTrigger
          render={
      <ItemButton
        data-row-open
        data-roving-key={row.key}
        tabIndex={stop}
        aria-label={detail ? `${row.title}, ${detail}` : row.title}
        aria-describedby={told || undefined}
        onClick={row.open}
        onKeyDown={
          tick
            ? (event) => {
                if (event.key !== " ") return;
                event.preventDefault();
                if (!tickHeld) setTicked((was) => !was);
              }
            : undefined
        }
        // Space ticked the task on the way down: its release must not also open the row.
        onKeyUp={tick ? (event) => event.key === " " && event.preventDefault() : undefined}
        className={ROW_OPEN}
      />
          }
        />
        <TooltipContent side="top" align="start">
          {row.title}
          {/* The second line as the narrow row reads it: the job's whole name, then the detail, one sentence. */}
          {job || row.detail ? (
            <span data-tip-detail className="block">
              {[job, detail].filter(Boolean).join(", ")}
            </span>
          ) : null}
        </TooltipContent>
      </Tooltip>
      <span className={cn("flex h-5 items-center justify-center", tick ? ROW_CONTROLS : ROW_SHOWS)}>
        {tick ? <Checkbox shape="round" tabIndex={stop} checked={ticked} disabled={tickHeld} onCheckedChange={setTicked} aria-label={tick.label} className={TICK_REST} /> : Glyph ? <Glyph className="size-3.5 text-muted-foreground" /> : null}
      </span>
      {/* A row with no job and no time (Also's) gives the title their tracks, so it is never cut beside blank room (under 480px the job has no track). */}
      <span ref={words.ref} className={cn("flex min-w-0 flex-col", ROW_SHOWS, !job ? (timed ? "col-span-2 @max-[30rem]/today:col-span-1" : "col-span-3 @max-[30rem]/today:col-span-2") : NARROW_WORDS)}>
        <span data-row-title className={cn("truncate text-[13px] leading-5 transition-colors duration-(--dur-fast) motion-reduce:transition-none", job && NARROW_TITLE, ticked ? "text-muted-foreground line-through" : row.past ? "text-muted-foreground" : "text-foreground")}>
          {row.title}
        </span>
        {row.detail || job ? (
          // Under 480px the job's dot and name lead this line; a row with no detail has the line only there.
          <span data-row-detail className={cn("truncate text-xs leading-4 text-muted-foreground", !row.detail && "hidden @max-[30rem]/today:block", job && NARROW_LINE, job && row.whenLine && NARROW_TITLE, heldWhen && NARROW_TITLE)}>
            {job ? (
              <span aria-hidden data-row-job className={NARROW_JOB}>
                <SectorDot sector={row.sector} className={NARROW_DOT} />
                {job}
                {row.detail ? ", " : null}
              </span>
            ) : null}
            {row.detail ? <span className={row.detailTone === "warning" ? "text-warning" : row.detailLate ? "text-destructive" : undefined}>{row.detail}</span> : null}
            {/* The row's own line after a mark's note, one comma sentence: the comma and the place in the line's muted ink ("Overlaps Staff sync, Studio B, with Priya Nair"). */}
            {row.detailAfter ? `, ${row.detailAfter}` : null}
          </span>
        ) : null}
      </span>
      {job ? (
        <span className={cn("flex h-5 min-w-0 items-center gap-1 text-xs text-muted-foreground", WIDE_JOB, ROW_SHOWS, gives)}>
          <SectorDot sector={row.sector} className="-ms-1" />
          <span ref={wideJob.ref} id={`${id}-job`} className="min-w-0 truncate">{job}</span>
        </span>
      ) : null}
      {timed || job ? (
        <span id={`${id}-when`} aria-hidden={heldWhen ? true : undefined} className={cn("flex min-w-0 flex-col items-end text-xs tabular-nums", job && NARROW_FACT, ROW_SHOWS, gives)}>
          {row.when ? <span className={cn("leading-5 whitespace-nowrap", row.late ? "text-destructive" : "text-muted-foreground")}>{row.when}</span> : null}
          {row.whenLine ? <span className="leading-4 font-medium whitespace-nowrap text-foreground">{row.whenLine}</span> : null}
        </span>
      ) : null}
      {heldWhen ? (
        // The time the verbs act on, at the second line's end while they show (the column's own yields to them): the
        // row's description and each verb's, so the press that acts on it says which time it is.
        <span id={`${id}-held`} data-when-held className={cn("pointer-events-none absolute top-[26px] right-3 text-xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums", reveal("row", { row: true }))}>
          {heldWhen}
        </span>
      ) : null}
      {acts.length > 0 ? (
        // The last verb's label ends on the facts' edge: the verb lands where the fact stood.
        <span className={cn("absolute top-1 right-1 flex items-center gap-1", reveal("row", { row: true, overlay: true }))}>
          {acts.map((act) => (
            <Verb key={act.label} act={act} tabIndex={stop} describedBy={heldWhen ? `${id}-held` : undefined} />
          ))}
        </span>
      ) : null}
    </div>
  );
});

/** A row's verb: a ghost button that spins in place while its act runs. */
function Verb({ act, tabIndex, describedBy }: { act: TodayAct; tabIndex: number; describedBy?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost"
      tabIndex={tabIndex}
      aria-describedby={describedBy}
      disabled={busy}
      onClick={() => {
        const done = act.run();
        if (!(done instanceof Promise)) return;
        setBusy(true);
        void done.catch(() => {}).finally(() => setBusy(false));
      }}
    >
      <BusyLabel busy={busy} label={act.label} align="end" />
    </Button>
  );
}
