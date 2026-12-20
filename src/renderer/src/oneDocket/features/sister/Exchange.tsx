import type { SisterExchange } from "@shared/contract-sister";
import { ChevronRight, Forward } from "../../../chrome/icons";
import { useLayoutEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { WorkingMark } from "../../../components/ui/working-mark";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { LinksOutContext } from "../../../surfaces/markdownContext";
import { answerParts, leadOf } from "./answer";
import { dayShown, isOpen, OPEN_NEWEST, toggled, type Day, type Folds } from "./living";
import { sisterMarkdown } from "./markdown";
import { MadeResources } from "./MadeResource";
import { SisterPageBlock } from "./SisterPage";
import { WorkHistory } from "./WorkHistory";

/** One day of the page: today's answers, or an earlier day behind one row until he opens it. */
export function DaySection({ day, alone, folds, onFolds, onTell, told = null }: { day: Day; alone: boolean; folds: Folds; onFolds: (f: Folds) => void; onTell: (e: SisterExchange) => void; told?: number | null }) {
  const shown = dayShown(day, folds);
  const n = day.exchanges.length;
  return (
    <section className="flex flex-col gap-2" aria-label={day.label}>
      {day.today ? (
        alone ? null : <p className="text-xs font-medium text-muted-foreground">{day.label}</p>
      ) : (
        <div className="-mx-2 flex">
          <Button variant="ghost" size="xs" aria-expanded={shown} onClick={() => onFolds({ ...folds, days: toggled(folds.days, day.key, !shown) })}>
            {/* Its words on the page's left edge with Today and the questions; the chevron after, as on her history line. */}
            <span className="font-medium">{day.label}</span>
            <span className="text-muted-foreground tabular-nums">
              {n} {n === 1 ? "answer" : "answers"}
            </span>
            <ChevronRight className={cn("size-3", DISCLOSURE_CHEVRON, shown && "rotate-90")} />
          </Button>
        </div>
      )}
      {shown ? (
        <ol className="flex flex-col gap-2">
          {day.exchanges.map((e, i) => {
            const rank = day.today ? n - 1 - i : Number.POSITIVE_INFINITY;
            const open = isOpen(e, rank, folds);
            const foldable = rank >= OPEN_NEWEST;
            const set = (on: boolean) => onFolds({ ...folds, opened: toggled(folds.opened, e.id, on), folded: toggled(folds.folded, e.id, !on) });
            return open ? (
              <Answer key={e.id} exchange={e} told={told === e.id} onFold={foldable ? () => set(false) : undefined} onTell={onTell} />
            ) : (
              <Folded key={e.id} exchange={e} onOpen={() => set(true)} />
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

/** An answer folded to two lines: his question, and her answer in one line. A press opens it. */
function Folded({ exchange: e, onOpen }: { exchange: SisterExchange; onOpen: () => void }) {
  const line = e.state === "failed" ? "She could not answer." : e.state === "stopped" && !e.answer ? "Stopped before she answered." : e.unknown ? "Not known" : leadOf(e.answer);
  return (
    <li data-exchange={e.id} className="scroll-mt-3">
      <h3>
        <Button variant="ghost" aria-expanded={false} className="-mx-2 grid h-auto w-[calc(100%+1rem)] grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0 px-2 py-1.5 text-start font-normal" onClick={onOpen}>
          <span className="min-w-0 truncate text-[13px]/[20px] font-medium text-foreground">{e.question}</span>
          <span className="text-xs/5 text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</span>
          <span className="col-span-2 min-w-0 truncate text-[13px]/[20px] text-muted-foreground">{line}</span>
        </Button>
      </h3>
    </li>
  );
}

/**
 * One open section: his question as its heading with the time on the right edge, her working history under it (each
 * read a row while she works, one folded line once she ends), then her answer in its forms. When she could not know,
 * one muted line says what would settle it.
 */
export function Answer({ exchange: e, told, onFold, onTell }: { exchange: SisterExchange; told: boolean; onFold?: () => void; onTell: (e: SisterExchange) => void }) {
  const ended = e.state === "done" || e.state === "stopped" || e.state === "failed";
  const { blocks, tell } = answerParts(e.answer, ended);
  const lastWords = blocks.findLastIndex((b) => b.kind === "words");
  return (
    <li className="flex scroll-mt-3 flex-col gap-3 py-3 first:pt-0" data-exchange={e.id}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4">
          <h3 className="min-w-0 text-[15px]/[22px] font-semibold text-pretty text-foreground">{e.question}</h3>
          <span className="text-xs text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</span>
        </div>
        <WorkHistory exchange={e} />
      </div>
      {blocks.length > 0 ? (
        <LinksOutContext.Provider value={false}>
          {blocks.map((b, i) =>
            b.kind === "words" ? (
              <AgentMarkdown key={i} text={sisterMarkdown(b.text)} streaming={e.state === "answering" && i === lastWords} />
            ) : b.kind === "page" ? (
              <SisterPageBlock key={i} page={b.page} />
            ) : (
              <p key={i} className="flex items-center gap-2 text-[13px]/[20px] text-muted-foreground">
                <WorkingMark />
                <span>Drawing the page</span>
              </p>
            ),
          )}
        </LinksOutContext.Provider>
      ) : null}
      {e.unknown?.settle ? <SettleLine settle={e.unknown.settle} /> : null}
      {e.state === "stopped" && !e.answer ? <p className="text-[13px]/[20px] text-muted-foreground">Stopped before she answered.</p> : null}
      {e.state === "failed" ? (
        <p className="text-[13px]/[20px] text-destructive" role="alert">
          {e.error ?? "She could not answer."}
        </p>
      ) : null}
      <MadeResources exchange={e} />
      {(e.state === "done" && blocks.length > 0) || (ended && onFold) ? (
        <div className="-mx-2 flex min-w-0 items-center justify-between gap-2">
          {e.state === "done" && blocks.length > 0 ? (
            // What it will draft is on the control before the press: her order for the master, when she wrote one.
            <Button variant="ghost" size="xs" className="min-w-0 shrink" aria-label={tell ? `Tell the master: ${tell}` : undefined} onClick={() => onTell(e)}>
              <Forward />
              <span className="shrink-0">Tell the master</span>
              {tell && !told ? (
                <span className="min-w-0 truncate font-normal text-muted-foreground" data-tell aria-hidden>
                  {tell}
                </span>
              ) : null}
            </Button>
          ) : (
            <span />
          )}
          {told ? (
            <span role="status" className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-told>
              In the master's field
            </span>
          ) : null}
          {ended && onFold ? (
            <Button variant="ghost" size="xs" className="shrink-0 text-muted-foreground aria-expanded:bg-transparent hover:aria-expanded:bg-foreground/7" aria-expanded aria-label={`Fold ${e.question}`} onClick={onFold}>
              Fold
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** What would settle it, in two lines at most; the whole of it on hover only while it is cut. */
function SettleLine({ settle }: { settle: string }) {
  const [el, ref] = useState<HTMLParagraphElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, settle]);
  const line = (
    <p ref={ref} className="line-clamp-2 text-[13px]/[20px] text-muted-foreground" data-unknown>
      Would settle it: {settle}
    </p>
  );
  if (!cut) return line;
  return (
    <Tooltip>
      <TooltipTrigger render={line} />
      <TooltipContent>
        <span className="min-w-0 break-words">{settle}</span>
      </TooltipContent>
    </Tooltip>
  );
}
