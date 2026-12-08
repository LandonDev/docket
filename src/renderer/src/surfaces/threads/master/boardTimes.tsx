import type { BatchEta, Eta } from "@server/shared/contract-eta";
import { dueClock, etaHover, etaLive, etaTitle, etaWords, noFinishParts, noFinishWords } from "@shared/etaWords";
import { FinishLate, FinishWords } from "../../../components/finishWords";
import { percentOf } from "@shared/etaPercent";
import { CircleDashed, Terminal } from "../../../chrome/icons";
import { CutTip } from "../../../components/cutTip";
import { Item } from "../../../components/ui/item";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { DONE_BY, type ComingRow } from "./boardModel";
import { useLiveFade } from "./boardMotion";
import { CLOCK_COLUMN_CLASS, COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, DUE_CLOCK_CLASS, LEAD_GRID_CLASS, MODEL_COLUMN_CLASS } from "./columns";

/**
 * The board's expected times (docs/agents/etas.md "What he sees"): when the
 * whole batch will be done, in the head, and a row for each thing that has
 * not started. Every time is the host's instant said on a 12-hour clock in
 * this device's own zone (src/shared/etaWords.ts), in one way (`dueClock`):
 * the head's finish and the last row under it are the same instant in the
 * same words. A finish that has slipped is the same ink, and says by how
 * much in words after it. The hover says the range and what the time rests
 * on. With no time from the host nothing is said, and a time whose moment
 * has passed with no new one is no time (`etaLive`): a wrong time is worse
 * than none.
 */

/** A time's hover: the range it likely falls in and what it rests on. */
const HOVER = "max-w-72 text-pretty";

/**
 * The batch's finish as a line says it, ahead of the update's age in the
 * head and in the folded strip: "Done about 9:40 AM", the time in medium
 * weight and never cut, then how far it has slipped (", 45 min later than
 * planned", muted, cut first). `tip`: the hover with the range, where the
 * line is not itself a press.
 */
export function FinishLine({ finish, now, tip = false }: { finish: Eta; now: number; tip?: boolean }) {
  const hover = etaTitle(finish, now);
  const time = "shrink-0 whitespace-nowrap text-foreground";
  // A finish that moves while he looks fades its new time in, in place (boardMotion.ts): nothing travels.
  const line = useLiveFade(etaWords(finish.at, now));
  return (
    <span ref={line} className="flex min-w-0 items-baseline text-xs tabular-nums" data-finish-line>
      {tip ? (
        <Tooltip>
          {/* The range and what the time rests on are a screen reader's too: a hover is the pointer's alone. */}
          <TooltipTrigger render={<span className={time} aria-description={hover} data-finish data-late={finish.slip ? true : undefined} />}>
            <FinishWords at={finish.at} now={now} />
          </TooltipTrigger>
          <TooltipContent className={HOVER}>{hover}</TooltipContent>
        </Tooltip>
      ) : (
        <span className={time} data-finish data-late={finish.slip ? true : undefined}>
          <FinishWords at={finish.at} now={now} />
        </span>
      )}
      <FinishLate eta={finish} />
    </span>
  );
}

/**
 * What the head says of when the batch is done, first on its second line:
 * its finish; with none on a host that says why, what holds it, in one
 * muted phrase where the finish would stand ("No finish yet: iPad layout
 * has no estimate"); else nothing.
 */
export function HeadFinish({ eta, now }: { eta: BatchEta; now: number }) {
  if (eta.finish) {
    if (!etaLive(eta.finish, now)) return null;
    // How far through its work the batch is leads its finish, as a fact of its own in the finish's size and the
    // time's weight: the host's number (`percentOf` over `BatchEta.progress`), only there with a finish.
    return (
      <>
        {eta.progress ? (
          <span className="shrink-0 text-xs font-medium whitespace-nowrap text-foreground tabular-nums" data-head-percent>
            {percentOf(eta.progress, eta.finish.asOf, now)}%<span className="sr-only"> done</span>
          </span>
        ) : null}
        <FinishLine finish={eta.finish} now={now} tip />
      </>
    );
  }
  if (!eta.heldBy) return null;
  const { lead, title, tail } = noFinishParts(eta.heldBy);
  return (
    // A long name gives way, never what happened to it; cut, the whole phrase is its tooltip.
    <span className="flex min-w-0 text-xs whitespace-pre text-muted-foreground" data-no-finish>
      <span className="shrink-0">{lead}</span>
      <CutTip text={noFinishWords(eta.heldBy)}>
        <span className="min-w-0 truncate">{title}</span>
      </CutTip>
      {tail ? <span className="shrink-0">{tail}</span> : null}
    </span>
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
  const eta = etaLive(coming.eta, now) ? coming.eta : undefined;
  const due = eta ? dueClock(eta.at, now) : "";
  const dueWords = useLiveFade(due);
  return (
    // A waiting thread row's own box (Item, as MasterRow lays it out), so the glyphs, the titles and the lines stand
    // under each other at every width.
    <Item size="xs" className={cn("grid cursor-default items-start gap-x-2 gap-y-0 rounded-md px-2 py-1.5", LEAD_GRID_CLASS)} data-coming={coming.kind} data-dense>
      <span className="flex h-5 items-center text-muted-foreground">
        {coming.kind === "step" ? <Terminal aria-hidden className="size-4" /> : <CircleDashed aria-hidden className="size-4" />}
      </span>
      <span className={cn("flex min-w-0 items-start", COLUMN_GAP_CLASS)}>
        {/* The title, and under it on the same left edge what it waits for. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <CutTip text={coming.title}>
            <span className="min-w-0 truncate text-[13px] leading-5 font-medium text-foreground" data-row-title>
              {coming.title}
            </span>
          </CutTip>
          <CutTip text={coming.cause}>
            <span className="min-w-0 truncate text-xs leading-4 text-muted-foreground @max-[32rem]:line-clamp-2 @max-[32rem]:whitespace-normal" data-row-status>
              {coming.cause}
            </span>
          </CutTip>
        </span>
        {/* The same three columns as a thread's row, on the same edges: no model, nothing done yet, its finish. */}
        <span className={cn("flex shrink-0 items-start", COLUMN_GAP_CLASS)}>
          <span className={MODEL_COLUMN_CLASS} />
          <span className={DONE_COLUMN_CLASS} />
          {eta ? (
            <Tooltip>
              <TooltipTrigger render={<span className={cn(CLOCK_COLUMN_CLASS, DUE_CLOCK_CLASS)} aria-description={etaHover(eta, now)} data-clock data-due />}>
                <span className="sr-only">{DONE_BY} </span>
                <span ref={dueWords}>{due}</span>
              </TooltipTrigger>
              <TooltipContent className={HOVER}>{etaHover(eta, now)}</TooltipContent>
            </Tooltip>
          ) : (
            <span className={CLOCK_COLUMN_CLASS} data-clock />
          )}
        </span>
      </span>
    </Item>
  );
}
