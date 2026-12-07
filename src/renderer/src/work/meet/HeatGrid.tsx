import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { AnswerRow, PollReport } from "@shared/work/meet";
import { ramp } from "@aliax/charts/palette";
import { ChevronLeft, ChevronRight } from "../../chrome/icons";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { answerAt, cellWords, type Grid } from "./report";

/**
 * A poll's answers by time (docs/DESIGN.md "Scheduling"): a column a day, a row a slot. Each cell's fill is the
 * neutral series' ramp, darker as more people are free; his own busy time, in any job, is hatched over it. With a
 * person picked the cells are theirs instead (free, if needed, can't). A best time picked rings its cells. The
 * steps are never told apart by colour alone: the legend numbers them, each cell names its count and its people to
 * a reader, and a press names them under the grid. One tab stop; the arrows move.
 */

export type GridLight = { kind: "run"; cells: readonly number[] } | { kind: "person"; answer: AnswerRow } | null;

/** How many of the answers are free in a cell, and "if needed". */
export function countAt(answers: readonly AnswerRow[], i: number): { free: number; ifNeeded: number } {
  let free = 0;
  let ifNeeded = 0;
  for (const a of answers) {
    if (a.cells[i] === "1") free++;
    else if (a.cells[i] === "2") ifNeeded++;
  }
  return { free, ifNeeded };
}

/** The ramp's step for `free` of `total`: every count its own step up to five, else five even steps. */
export const stepFor = (free: number, total: number): { step: number; steps: number } => (total <= 5 ? { step: free, steps: Math.max(total, 1) } : { step: Math.ceil((free / total) * 5), steps: 5 });

const DAYS_A_PAGE = 7;

/**
 * His own busy time: a hatch over whatever the cell holds, so a time he is busy in any job reads as busy without
 * hiding who answered it; the foreground at a quarter, a 1.5px line every 6px at 135 degrees. The one pattern the
 * report draws, and the legend names it.
 */
export const BUSY_HATCH = "bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--foreground)_26%,transparent)_0_1.5px,transparent_1.5px_6px)]";

export function HeatGrid({ report, grid, light, pressed, onPress, follow, onPage }: { report: PollReport; grid: Grid; light: GridLight; pressed: number | null; onPress: (cell: number) => void; /** the first cell of the best time chosen, whose page the grid turns to */ follow?: number; /** a press of Earlier or Later days */ onPage?: () => void }) {
  const { answers, poll, busy } = report;
  const total = answers.length;
  const pages = Math.max(1, Math.ceil(grid.columns.length / DAYS_A_PAGE));
  // The page follows the best time chosen: one on a later week turns to it, and a press of Earlier or Later days holds
  // until another is chosen. A cell pressed or cleared, or a person pressed, never moves it.
  const pageOf = (cell: number | undefined): number => {
    const at = cell === undefined ? -1 : grid.columns.findIndex((c) => c.cells.includes(cell));
    return at < 0 ? 0 : Math.floor(at / DAYS_A_PAGE);
  };
  const [page, setPage] = useState(() => pageOf(follow));
  const [followed, setFollowed] = useState(follow);
  if (followed !== follow) {
    setFollowed(follow);
    if (follow !== undefined) setPage(pageOf(follow));
  }
  const columns = grid.columns.slice(page * DAYS_A_PAGE, page * DAYS_A_PAGE + DAYS_A_PAGE);
  const [focus, setFocus] = useState<{ col: number; row: number }>({ col: 0, row: 0 });
  // The one tab stop: the cell he was on where this page has it, else the page's first real cell.
  const real = (col: number, row: number): boolean => columns[col]?.cells[row] != null;
  const firstReal = (): { col: number; row: number } => {
    for (let row = 0; row < grid.rows.length; row++) for (let col = 0; col < columns.length; col++) if (real(col, row)) return { col, row };
    return { col: 0, row: 0 };
  };
  const stop = real(focus.col, focus.row) ? focus : firstReal();
  const body = useRef<HTMLDivElement>(null);
  const days = poll.mode === "days";
  const lit = new Set(light?.kind === "run" ? light.cells : []);
  const person = light?.kind === "person" ? light.answer : null;

  const fillOf = (i: number): { className: string; style?: CSSProperties; words: string } => {
    if (person) {
      const at = answerAt(person, [i]);
      if (at === "free") return { className: "bg-primary", words: "free" };
      if (at === "if-needed") return { className: "bg-primary/35", words: "if needed" };
      return { className: "ring-1 ring-border ring-inset", words: "not free" };
    }
    const { free, ifNeeded } = countAt(answers, i);
    const words = total === 0 ? "no answers yet" : `${free} of ${total} free${ifNeeded ? `, ${ifNeeded} if needed` : ""}`;
    if (free === 0) return { className: "ring-1 ring-border ring-inset", words };
    const { step, steps } = stepFor(free, total);
    return { className: "", style: { backgroundColor: ramp(step, steps) }, words };
  };

  const move = (e: KeyboardEvent<HTMLDivElement>): void => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!delta) return;
    e.preventDefault();
    // Step over a gap (an hour a spring-forward skips) to the next real cell that way; at the edge, stay.
    let { col, row } = stop;
    do {
      col += delta[0]!;
      row += delta[1]!;
    } while (col >= 0 && row >= 0 && col < columns.length && row < grid.rows.length && !real(col, row));
    if (!real(col, row)) return;
    setFocus({ col, row });
    body.current?.querySelector<HTMLElement>(`[data-at="${col}:${row}"]`)?.focus();
  };

  const range = columns.length ? `${columns[0]!.date ? shortDate(columns[0]!.date) : columns[0]!.weekday} to ${columns.at(-1)!.date ? shortDate(columns.at(-1)!.date!) : columns.at(-1)!.weekday}` : "";
  return (
    <div data-heat-grid className="flex min-w-0 flex-col">
      {pages > 1 ? (
        <div className="mb-2 flex h-6 items-center gap-1">
          <span className="flex-1 text-xs text-muted-foreground tabular-nums">{range}</span>
          <Tip label="Earlier days">
            <Button variant="ghost" size="icon-xs" aria-label="Earlier days" disabled={page === 0} onClick={() => (setPage(page - 1), onPage?.())}>
              <ChevronLeft />
            </Button>
          </Tip>
          <Tip label="Later days">
            <Button variant="ghost" size="icon-xs" aria-label="Later days" disabled={page >= pages - 1} onClick={() => (setPage(page + 1), onPage?.())}>
              <ChevronRight />
            </Button>
          </Tip>
        </div>
      ) : null}
      <div
        ref={body}
        role="group"
        aria-label="Answers by time"
        onKeyDown={move}
        className="grid gap-x-1"
        style={{ gridTemplateColumns: `${days ? "" : "3.25rem "}repeat(${columns.length}, minmax(0, 1fr))` }}
      >
        {days ? null : <span aria-hidden />}
        {/* A weekly column has no date: its weekday alone, with no empty line above it. */}
        {columns.map((c) => (
          <span key={c.key} aria-hidden className={cn("flex flex-col items-center justify-end pb-1.5 text-xs leading-4 text-muted-foreground", c.date ? "h-10" : "h-6")}>
            {c.weekday}
            {c.date ? <b className="text-[13px] leading-[18px] font-medium text-foreground tabular-nums">{Number(c.date.slice(8))}</b> : null}
          </span>
        ))}
        {grid.rows.map((row, r) => {
          // A whole hour opens with 4px more above it, so the hours read as groups.
          const hour = row.minute !== null && row.minute % 60 === 0 && r > 0;
          return (
            <div key={row.key} className="contents">
              {days ? null : (
                <span aria-hidden className={cn("flex h-5 items-center text-xs whitespace-nowrap text-muted-foreground tabular-nums", hour && "mt-1")}>
                  {row.minute !== null && row.minute % 60 === 0 ? row.label.replace(":00", "") : ""}
                </span>
              )}
              {columns.map((c, col) => {
                const i = c.cells[r];
                if (i === null || i === undefined) return <span key={c.key} aria-hidden className={cn(days ? "h-10" : "h-5", hour && "mt-1")} />;
                const cell = report.cells[i]!;
                const mine = busy[i] === "1";
                const fill = fillOf(i);
                const label = `${cellWords(cell, poll)}, ${fill.words}${mine ? ", you are busy" : ""}`;
                return (
                  <button
                    key={c.key}
                    type="button"
                    data-cell={i}
                    data-at={`${col}:${r}`}
                    data-busy={mine ? "" : undefined}
                    tabIndex={stop.col === col && stop.row === r ? 0 : -1}
                    aria-label={label}
                    aria-pressed={pressed === i}
                    onFocus={() => setFocus({ col, row: r })}
                    onClick={() => onPress(i)}
                    style={fill.style}
                    className={cn(
                      "relative mb-0.5 rounded-[4px]",
                      days ? "h-10" : "h-5",
                      hour && "mt-1",
                      fill.className,
                      mine && BUSY_HATCH,
                      (lit.has(i) || pressed === i) && "z-10 outline-2 outline-accent -outline-offset-1",
                    )}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
      <Legend total={total} person={person} hatched={busy.includes("1")} />
    </div>
  );
}

const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortDate = (date: string): string => SHORT.format(Date.parse(`${date}T12:00:00Z`));

/** What the fills mean: the ramp's steps numbered from none to all (none while no one has answered), or a person's three, and the hatch only when a cell in the grid is hatched. */
function Legend({ total, person, hatched }: { total: number; person: AnswerRow | null; hatched: boolean }) {
  const swatch = "inline-block h-2.5 w-4 rounded-[3px]";
  return (
    <div data-heat-legend className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
      {person ? (
        <>
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden className={cn(swatch, "bg-primary")} />
            Free
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden className={cn(swatch, "bg-primary/35")} />
            If needed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden className={cn(swatch, "ring-1 ring-border ring-inset")} />
            Not free
          </span>
        </>
      ) : total === 0 ? null : (
        // No answers, no ramp to read: every cell is empty, and saying "0 to 0 free" would key nothing.
        <span className="inline-flex items-center gap-1" aria-label={`Lighter to darker: none to all ${total} free`}>
          0
          <i aria-hidden className={cn(swatch, "ms-0.5 ring-1 ring-border ring-inset")} />
          {Array.from({ length: stepFor(total, total).steps }, (_, k) => (
            <i key={k} aria-hidden className={swatch} style={{ backgroundColor: ramp(k + 1, stepFor(total, total).steps) }} />
          ))}
          <span className="ms-0.5">{total} free</span>
        </span>
      )}
      {hatched ? (
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden className={cn(swatch, BUSY_HATCH, "ring-1 ring-border ring-inset")} />
          You are busy, in any job
        </span>
      ) : null}
    </div>
  );
}
