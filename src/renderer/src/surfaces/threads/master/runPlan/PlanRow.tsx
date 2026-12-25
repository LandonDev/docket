import { memo } from "react";
import type { RolePick } from "@server/shared/standingRules";
import { HarnessIcon } from "../../../../chrome/HarnessIcon";
import { HOST_ICON } from "../../../../chrome/HostGlyph";
import { ChevronRight } from "../../../../chrome/icons";
import { Button } from "../../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../../components/ui/disclosure";
import { StatusMark } from "../../../../components/ui/status";
import { cn } from "../../../../lib/cn";
import { tallyRender } from "../../../../lib/devRenders";
import { effortWord } from "../../../../lib/models";
import { asHarness } from "../../../../lib/tcserver/store";
import { modelVendor } from "../../../../lib/threads/agents";
import { modelMarkName } from "../../ModelMark";
import { TypeGlyph } from "../../TypeGlyph";
import type { Computer, GroupRow, ThreadRow } from "./planModel";
import { kindWord } from "./planWords";

/**
 * One line of the run plan. Every row, and every round's heading, stands on the same edges: the glyph (its state; the
 * kind of thread while it is still to start), the name with what it waits for after it in a quieter ink, the state's
 * word, the model, the computer. What all of a round's threads share is in its heading's cells and in no row's. Under
 * 680px of the card's own width the model and the computer go under the name, on its edge. One DOM for both shapes: a
 * container query moves the cells.
 */

/** Which facts a round's rows carry: one every thread shares is said by the round's heading instead. */
export type Cols = "none" | "model" | "computer" | "both";

/** The card's five columns, one set for every row and heading; three in a narrow card. */
export const PLAN_GRID = "grid grid-cols-[14px_minmax(0,1fr)_auto] gap-x-2 @min-[680px]/plan:grid-cols-[14px_minmax(0,1fr)_8.5rem_10rem_7.5rem]";

const LINE = cn(PLAN_GRID, "h-auto min-h-8 w-full items-center rounded-md px-2 py-1 text-left text-[13px] leading-5 font-normal aria-expanded:bg-transparent aria-expanded:hover:bg-foreground/5");

/** The model as the app writes it (ModelLine's run): the provider's mark, the short name, the effort. */
export function ModelWords({ pick }: { pick: RolePick | null }) {
  if (!pick) return <span>The master's pick</span>;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 align-middle whitespace-nowrap" data-model>
      <HarnessIcon harness={modelVendor(pick.provider ?? null, pick.model) ?? asHarness(pick.provider ?? "claude")} className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{modelMarkName(pick.provider ?? "claude", pick.model)}</span>
      {pick.reasoning ? <span className="shrink-0">{effortWord(pick.reasoning)}</span> : null}
    </span>
  );
}

export function ComputerWords({ computer }: { computer: Computer }) {
  const Glyph = computer.glyph ? HOST_ICON[computer.glyph] : null;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 align-middle">
      {Glyph ? <Glyph aria-hidden className="size-3 shrink-0" /> : null}
      <span className="min-w-0 truncate">{computer.name}</span>
    </span>
  );
}

/** The model and the computer of a row, in their columns; under the name in a narrow card. */
export function Facts({ model, computer, cols, heading }: { model: RolePick | null; computer: Computer | null; cols: Cols; /** A heading's, on its title's own edge. */ heading?: boolean }) {
  if (cols === "none") return null;
  return (
    <span className={cn("row-start-2 flex min-w-0 flex-wrap items-center gap-x-3 text-xs leading-4 text-muted-foreground @min-[680px]/plan:contents", heading ? "col-span-3 col-start-1" : "col-span-2 col-start-2")}>
      {cols !== "computer" ? (
        <span className="flex min-w-0 text-xs text-muted-foreground @min-[680px]/plan:col-start-4 @min-[680px]/plan:row-start-1">
          <ModelWords pick={model} />
        </span>
      ) : null}
      {cols !== "model" ? (
        <span className="flex min-w-0 text-xs text-muted-foreground @min-[680px]/plan:col-start-5 @min-[680px]/plan:row-start-1">
          <ComputerWords computer={computer!} />
        </span>
      ) : null}
    </span>
  );
}

/** What a press on a row opens: the thread, or the brief of one still to start. */
export type RowPress = (row: Pick<ThreadRow, "id" | "sessionId" | "title">) => void;

/** Rows are drawn anew at every answer: one that says what it said keeps its drawing. */
const sameRow = (a: ThreadRow, b: ThreadRow): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export const ThreadLine = memo(
  function ThreadLine({ row, cols, onPress, quiet, inGroup }: { row: ThreadRow; cols: Cols; onPress: RowPress; quiet?: boolean; inGroup?: boolean }) {
    tallyRender(`planRow:${row.id}`);
    const { mark } = row;
    // What stops it is read whole; what it waits for is cut before its name is.
    const stopped = mark?.state === "failed" && !row.begun;
    return (
      <Button
        variant="ghost"
        data-plan-thread={row.id}
        onClick={() => onPress(row)}
        className={cn(LINE, "whitespace-normal", inGroup && "ps-7.5")}
      >
        <span className="grid size-3.5 place-items-center">
          {mark ? <StatusMark aria-hidden state={mark.state} word={false} /> : inGroup ? null : <TypeGlyph type={row.type} className="size-3.5" />}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 flex-col items-baseline gap-x-1.5 @min-[680px]/plan:flex-row">
            <span className={cn("max-w-full min-w-0 truncate", quiet && "text-muted-foreground")}>{row.title}</span>
            {row.notes.length && !stopped ? <span className="max-w-full min-w-0 shrink-[4] truncate text-muted-foreground @max-[680px]/plan:text-xs @max-[680px]/plan:leading-4">{row.notes.join(", ")}</span> : null}
          </span>
          {stopped && row.notes.length ? <span className="text-xs leading-4 text-pretty text-muted-foreground">{row.notes.join(", ")}</span> : null}
          {row.asks.map((line) => (
            <span key={line} data-plan-asks className="text-xs leading-4 text-pretty text-muted-foreground">
              {line}
            </span>
          ))}
        </span>
        <span className="min-w-0 justify-self-end @min-[680px]/plan:justify-self-start">{mark ? <StatusMark state={mark.state} word={mark.word} glyph={false} /> : null}</span>
        <Facts model={row.model} computer={row.computer} cols={cols} />
      </Button>
    );
  },
  (a, b) => a.cols === b.cols && a.onPress === b.onPress && a.quiet === b.quiet && a.inGroup === b.inGroup && sameRow(a.row, b.row),
);

/** The threads of a long round that run the same way: the kind and the count, one press that opens it to its threads. */
export function GroupLine({ group, cols, open, onToggle }: { group: GroupRow; cols: Cols; open: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" data-plan-group={group.key} aria-expanded={open} onClick={onToggle} className={LINE}>
      <ChevronRight aria-hidden className={cn("size-3 justify-self-center text-muted-foreground", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      <span className="flex min-w-0 items-center gap-1.5">
        <TypeGlyph type={group.type} className="size-3.5" />
        <span>{kindWord(group.kind, group.threads.length)}</span>
        <span className="text-muted-foreground tabular-nums">{group.threads.length}</span>
      </span>
      <Facts model={group.model} computer={group.computer} cols={cols} />
    </Button>
  );
}

/** A quiet line that folds what is done: its words and how many threads, one press. On the rows' own edges. */
export function DoneLine({ words, count, open, onToggle }: { words: string; count: number; open: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" data-plan-done aria-expanded={open} aria-label={`${words}, ${count === 1 ? "1 thread" : `${count} threads`}`} onClick={onToggle} className={cn(LINE, "text-muted-foreground")}>
      <ChevronRight aria-hidden className={cn("size-3 justify-self-center", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      <span className="flex min-w-0 gap-1.5">
        <span className="min-w-0 truncate">{words}</span>
        <span className="tabular-nums">{count}</span>
      </span>
    </Button>
  );
}
