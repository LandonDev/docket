import { cn } from "../../../lib/cn";

/**
 * The board's columns, the same on every row and under every heading (docs/LAYOUT.md "Master", "The rows";
 * docs/DESIGN.md "Grounded text"). Landon: "I don't like things next to each other that is different fonts/sizes
 * without being grounded to something … All text should be grounded to right/left/top/under/etc." So every text
 * sits on a column edge that repeats down the board, what belongs with it stacks under it on that edge, and a row
 * uses two sizes (13px and 12px) with emphasis by weight and ink.
 *
 * The lead column (72px, the Updates list's time column, so every title on the board starts on the edge its
 * sentences do): a row's glyphs, and under them when its status was said. Then the thread, the Model column (the
 * provider's mark and the model's name; the mark alone under 38rem), Done (the percent, its bar, the tally; under
 * the thread's status in a pane under 28rem) and Done by (the finish and how late, on the board's right edge).
 * Literal classes: Tailwind reads no built ones.
 */
export const LEAD_GRID_CLASS = "grid-cols-[72px_minmax(0,1fr)] @max-[28rem]:grid-cols-[16px_minmax(0,1fr)]";
/** The columns after the lead, on a Working row: the thread, Model, Done, Done by. */
export const COLUMNS_CLASS = "grid-cols-[minmax(0,1fr)_124px_112px_96px] @max-[38rem]:grid-cols-[minmax(0,1fr)_16px_112px_96px] @max-[28rem]:grid-cols-[minmax(0,1fr)_16px_96px]";
/** The gap between those columns, on every row and heading. */
export const COLUMN_GAP_CLASS = "gap-x-3";
export const MODEL_COLUMN_CLASS = "flex w-[124px] shrink-0 items-center @max-[38rem]:w-4";
/** The model's name and effort give way under 38rem; its mark never does. */
export const MODEL_NAME_CLASS = "@max-[38rem]:hidden";
/** The Done and Done by columns' widths, alone: the board's head stands its own two figures on them (boardTimes.tsx `HeadCells`). */
export const DONE_WIDTH_CLASS = "w-[112px]";
export const CLOCK_WIDTH_CLASS = "w-24";
export const DONE_COLUMN_CLASS = cn(DONE_WIDTH_CLASS, "shrink-0 @max-[28rem]:hidden");
/** The 12px of a wait or a past time rides the title's 20px line, so the two share a baseline across the row. */
export const CLOCK_COLUMN_CLASS = cn(CLOCK_WIDTH_CLASS, "shrink-0 text-right text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums");
/** A row's strong figure (its percent, its finish): the row's 13px in semibold, never a third size. */
export const FIGURE_CLASS = "text-[13px] leading-5 font-semibold whitespace-nowrap tabular-nums";
/** The clock as a finish time, a fact he reads: a figure in the foreground, on the column's right edge. */
export const DUE_CLOCK_CLASS = cn("flex justify-end text-foreground", FIGURE_CLASS);
/** The finish of a thread whose command has gone quiet (the row's amber fact): it may well be later, so it keeps
 *  the figure's weight in the muted ink and is no fact to read against the others. */
export const DUE_UNSURE_CLASS = cn("flex justify-end", FIGURE_CLASS);
