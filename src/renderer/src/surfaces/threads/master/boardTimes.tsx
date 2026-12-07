import type { Eta } from "@server/shared/contract-eta";
import { clockShort, etaHover } from "@shared/etaWords";
import { FinishWords } from "../../../components/finishWords";
import { CircleDashed, Terminal } from "../../../chrome/icons";
import { CutTip } from "../../../components/cutTip";
import { Item } from "../../../components/ui/item";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { DONE_BY, type ComingRow } from "./boardModel";
import { CLOCK_COLUMN_CLASS, DUE_CLOCK_CLASS, MODEL_COLUMN_CLASS, TITLE_COLUMN_CLASS } from "./MasterRow";

/**
 * The board's expected times (docs/agents/etas.md "What he sees"): when the
 * whole batch will be done, in the head, and a row for each thing that has
 * not started. Every time is the host's instant said on a 12-hour clock in
 * this device's own zone (src/shared/etaWords.ts). A time that is late is
 * the same ink: the hover says by how much, the range and what the time
 * rests on. With no time from the host nothing is said: a wrong time is
 * worse than none.
 */

/** A time's hover: late first, then the range it likely falls in and what it rests on. */
const HOVER = "max-w-72 text-pretty";

/** The head's finish, first on its second line: "Done about 9:40 AM", the time in medium weight, never cut. */
export function HeadFinish({ finish, now }: { finish: Eta; now: number }) {
  const hover = etaHover(finish, now);
  return (
    <Tooltip>
      {/* The range and what the time rests on are a screen reader's too: a hover is the pointer's alone. */}
      <TooltipTrigger render={<span className="shrink-0 text-xs whitespace-nowrap text-foreground tabular-nums" aria-description={hover} data-finish data-late={finish.late ? true : undefined} />}>
        <FinishWords at={finish.at} now={now} />
      </TooltipTrigger>
      <TooltipContent className={HOVER}>{hover}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A thing that has not started, on a waiting row's grid: a thread the
 * master said it will start (a dashed circle) or one of the batch's own
 * steps (the step's glyph), why it waits, and in the clock column when it
 * is expected done. It opens nothing, so it takes no press and no hover
 * fill. In a pane under 32.5rem the cause goes under the title, whole, as a
 * waiting thread's does.
 */
export function ComingRowView({ coming, now }: { coming: ComingRow; now: number }) {
  const due = coming.eta ? clockShort(coming.eta.at, now) : "";
  return (
    // A waiting thread row's own box (Item, as MasterRow lays it out), so the glyphs, the titles and the lines stand
    // under each other at every width.
    <Item size="xs" className="grid cursor-default grid-cols-[16px_1fr] items-start gap-x-2 gap-y-0 rounded-md px-2 py-1" data-coming={coming.kind} data-dense>
      <span className="flex h-6 items-center justify-center text-muted-foreground">
        {coming.kind === "step" ? <Terminal aria-hidden className="size-4" /> : <CircleDashed aria-hidden className="size-4" />}
      </span>
      <span className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 @min-[32.5rem]:flex-nowrap">
        <span className={cn("flex min-w-0 items-center", TITLE_COLUMN_CLASS, "@max-[32.5rem]:w-auto @max-[32.5rem]:flex-1 @max-[32.5rem]:shrink")}>
          <CutTip text={coming.title}>
            <span className="min-w-0 truncate text-[13px] font-medium text-foreground" data-row-title>
              {coming.title}
            </span>
          </CutTip>
        </span>
        <CutTip text={coming.cause}>
          <span
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground @max-[32.5rem]:order-last @max-[32.5rem]:line-clamp-2 @max-[32.5rem]:basis-full @max-[32.5rem]:pb-1 @max-[32.5rem]:whitespace-normal"
            data-row-status
          >
            {coming.cause}
          </span>
        </CutTip>
        <span className={MODEL_COLUMN_CLASS} />
        {coming.eta ? (
          <Tooltip>
            <TooltipTrigger render={<span className={cn(CLOCK_COLUMN_CLASS, DUE_CLOCK_CLASS)} aria-description={etaHover(coming.eta, now)} data-clock data-due />}>
              <span className="sr-only">{DONE_BY} </span>
              {due}
            </TooltipTrigger>
            <TooltipContent className={HOVER}>{etaHover(coming.eta, now)}</TooltipContent>
          </Tooltip>
        ) : (
          <span className={CLOCK_COLUMN_CLASS} data-clock />
        )}
      </span>
    </Item>
  );
}
