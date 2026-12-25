import type { SisterExchange } from "@shared/contract-sister";
import { ChevronRight, Forward, X } from "../../../chrome/icons";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useState, type ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { StatusMark } from "../../../components/ui/status";
import { WorkingMark } from "../../../components/ui/working-mark";
import { cn } from "../../../lib/cn";
import { copyText } from "../../../lib/clipboard";
import { clockTime } from "../../../lib/duration";
import { threadMentionsToTitles, useThreadTitles } from "../../../lib/threadMentions";
import { workOpenPort } from "../../../lib/workSwitch";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { LinksOutContext, SelectSessionContext } from "../../../surfaces/markdownContext";
import { RevealTurnContext, useTurnRevealing } from "../../../surfaces/revealDrain";
import { useArmOnIntent } from "../../../surfaces/transcript/IconAction";
import { MessageMenu } from "../../../surfaces/transcript/MessageMenu";
import { GLYPH_SLOT } from "../../../surfaces/transcript/stepLine";
import { CopyTurnButton } from "../../../surfaces/transcript/TurnEnd";
import { answerParts, leadOf } from "./answer";
import { answerCopy } from "./copy";
import { dayShown, isOpen, OPEN_NEWEST, toggled, type Day, type Folds, type OpenRule } from "./living";
import { sisterMarkdown } from "./markdown";
import { Compactions } from "./Compactions";
import { MadeResources } from "./MadeResource";
import { SENT_ID } from "./sent";
import { SisterPageBlock } from "./SisterPage";
import { isLive, WorkHistory } from "./WorkHistory";

/**
 * How a row arrives on a page he is looking at: the app's one entrance, a fade and a 4px rise over `--dur-base`
 * (components.css `.step-land`: a transition from `@starting-style`, so nothing restarts it; reduced motion keeps the
 * fade alone). His question at the press, a question asked from another window, and the foot of a section once her
 * words are all shown. Never a row the page opened with, and never one his own press opens or folds
 * (docs/DESIGN.md "Motion values").
 */
export const LAND = "step-land";

/** A message of her page has no thread to be sent on from: its menu is Copy message alone (MessageMenu.tsx). */
const NO_SOURCE = () => null;
/** A thread's link in her words opens the thread, as a thread her history names does (WorkHistory.tsx). */
const openThread = (id: string) => void workOpenPort.get()?.(id);

/** What a day's rows need from the page: its open rule, each row's key, and whether the page was drawn before them. */
export type PageRows = {
  rule: OpenRule;
  keyOf: (e: SisterExchange) => string;
  /** The page has been drawn once: a section that mounts at work now has just arrived, and lands; the rows of the
   *  first draw, and any his press opens or folds, stand still. */
  land: boolean;
  /** The reveal's seed lead for her host (surfaces/smoothText.ts). */
  leadMs?: number;
  /** His question that did not go: send it again, or take it off the page. */
  onRetry?: () => void;
  onDrop?: () => void;
  /** The parked section has settled: its runway may retire, and the page is no longer parked. */
  onSettled?: () => void;
  /** The row the page is parked on: his question, sent from this page (SisterFace.tsx). */
  parked?: string;
  /** The height that lets that row's head reach the pane's top, where there is a page over it to ride past. */
  runway?: { px: number; retiring?: boolean };
};

/** One day of the page: today's answers, or an earlier day behind one row until he opens it. */
export function DaySection({ day, alone, folds, rows, onFolds, onTell, told = null }: { day: Day; alone: boolean; folds: Folds; rows: PageRows; onFolds: (f: Folds) => void; onTell: (e: SisterExchange) => void; told?: number | null }) {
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
            const open = isOpen(e, rows.rule, folds);
            const foldable = rank >= OPEN_NEWEST;
            const set = (on: boolean) => onFolds({ ...folds, opened: toggled(folds.opened, e.id, on), folded: toggled(folds.folded, e.id, !on) });
            const key = rows.keyOf(e);
            return open ? (
              <Answer
                key={key}
                exchange={e}
                told={told === e.id}
                land={rows.land}
                leadMs={rows.leadMs}
                runway={rows.parked === key ? rows.runway : undefined}
                onSettled={rows.parked === key ? rows.onSettled : undefined}
                onFold={foldable ? () => set(false) : undefined}
                onTell={onTell}
                onRetry={e.id === SENT_ID ? rows.onRetry : undefined}
                onDrop={e.id === SENT_ID ? rows.onDrop : undefined}
              />
            ) : (
              <Folded key={`${key}:folded`} exchange={e} onOpen={() => set(true)} />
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
 * One open section: his question as its title with the time on the right edge, her working history under it (each
 * read a row while she works, one folded line once she ends), then her answer in its forms. When she could not know,
 * one muted line says what would settle it.
 *
 * Her words land the way a thread's do (surfaces/AgentMarkdown.tsx, the app's one reveal): a section that came to the
 * page at work, with no word yet, reveals from its first word however the words arrive, since her model's answer
 * often reaches the host whole. Until the last of them is shown the section is not settled: her line keeps working,
 * and what ends a section (what would settle it, Tell the master, Fold) waits, as a turn's closing line does.
 */
export function Answer({
  exchange: e,
  told,
  land = false,
  leadMs,
  runway,
  onSettled,
  onFold,
  onTell,
  onRetry,
  onDrop,
}: {
  exchange: SisterExchange;
  told: boolean;
  land?: boolean;
  leadMs?: number;
  /** The runway: his question rides to the pane's top, and her answer grows into the room under it. `retiring`:
   *  the section has settled, and the room it did not use closes over `--dur-base`. */
  runway?: { px: number; retiring?: boolean };
  onSettled?: () => void;
  onFold?: () => void;
  onTell: (e: SisterExchange) => void;
  onRetry?: () => void;
  onDrop?: () => void;
}) {
  const live = isLive(e);
  // It came to a page he is looking at, at work: an arrival. One his own press opened is never live, and stands still.
  const [landing] = useState(land && live);
  const [born] = useState(() => live && !e.answer);
  const turn = useId();
  const revealing = useTurnRevealing(turn);
  // Words that came in this pass report their reveal once they are drawn: until then they count as landing, so no
  // pass between her end and their first step reads as settled.
  const [seen, setSeen] = useState(e.answer.length);
  const [arriving, setArriving] = useState(false);
  if (seen !== e.answer.length) {
    setSeen(e.answer.length);
    if (born) setArriving(true);
  }
  useEffect(() => {
    if (arriving) setArriving(false);
  }, [arriving]);
  const wordsLanding = revealing || arriving;
  const ended = !live;
  const settled = ended && !wordsLanding;
  const sayItSettled = useEffectEvent(() => onSettled?.());
  useEffect(() => {
    if (settled) sayItSettled();
  }, [settled]);
  const { blocks, tell } = answerParts(e.answer, ended);
  const lastWords = blocks.findLastIndex((b) => b.kind === "words");
  const notSent = e.state === "failed" && !!onRetry;
  // What Copy takes: her words as she wrote them, a thread named by its title, as a thread's message copies.
  const words = answerCopy(blocks);
  const copy = threadMentionsToTitles(words, useThreadTitles(words));
  const tellable = e.state === "done" && blocks.length > 0;
  const [armed, intent] = useArmOnIntent();
  return (
    <li className={cn("flex scroll-mt-3 flex-col gap-3 py-4 first:pt-0", landing && LAND, runway?.retiring && "transition-[min-height] duration-(--dur-base) ease-(--ease-out)")} data-exchange={e.id} data-settled={settled ? "" : undefined} style={runway ? { minHeight: runway.retiring ? 0 : runway.px } : undefined}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4">
          <MessageMenu source={NO_SOURCE} onCopy={() => void copyText(e.question).catch(() => {})}>
            <h3 className="min-w-0 text-base font-semibold leading-6 tracking-[-0.01em] text-pretty text-foreground">{e.question}</h3>
          </MessageMenu>
          <span className="text-xs text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</span>
        </div>
        <WorkHistory exchange={e} wordsLanding={ended && wordsLanding} />
        <Compactions exchange={e} during />
      </div>
      {blocks.length > 0 ? (
        <LinksOutContext.Provider value={false}>
          <SelectSessionContext.Provider value={openThread}>
            <RevealTurnContext.Provider value={turn}>
              {/* Her answer is one message, as a thread's reply is: a right-click copies it whole, and words selected
                  inside it may be added to her field once it has settled (surfaces/transcript/TranscriptBlock.tsx). */}
              <MessageMenu source={NO_SOURCE} onCopy={() => void copyText(copy).catch(() => {})}>
                <div data-answer className="flex min-w-0 flex-col gap-3" data-selectable-agent-response={settled ? `sister:${e.id}` : undefined}>
                  {blocks.map((b, i) =>
                    b.kind === "words" ? (
                      <AgentMarkdown key={i} text={sisterMarkdown(b.text)} streaming={e.state === "answering" && i === lastWords} revealFromStart={born} leadMs={leadMs} />
                    ) : b.kind === "page" ? (
                      <div key={i} className={born ? LAND : undefined}>
                        <SisterPageBlock page={b.page} />
                      </div>
                    ) : (
                      <p key={i} className="flex items-center gap-2 text-[13px]/[20px] text-muted-foreground">
                        <WorkingMark />
                        <span>Drawing the page</span>
                      </p>
                    ),
                  )}
                </div>
              </MessageMenu>
            </RevealTurnContext.Provider>
          </SelectSessionContext.Provider>
        </LinksOutContext.Provider>
      ) : null}
      {settled && e.unknown?.settle ? <SettleLine settle={e.unknown.settle} className={born ? LAND : undefined} /> : null}
      {e.state === "stopped" && !e.answer ? <EndLine state="stopped">Stopped before she answered.</EndLine> : null}
      {notSent ? (
        // His question that did not go: it keeps his words, says why on the row itself, and one press sends it again.
        <div className="flex min-w-0 items-start justify-between gap-4" data-not-sent>
          <EndLine state="failed">Not sent. {e.error}</EndLine>
          <span className="-me-2 mt-0.5 flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="xs" onClick={onRetry}>
              Try again
            </Button>
            {onDrop ? (
              <Button variant="ghost" size="icon-xs" aria-label="Take it off the page" onClick={onDrop}>
                <X />
              </Button>
            ) : null}
          </span>
        </div>
      ) : e.state === "failed" ? (
        <EndLine state="failed">{e.error ?? "She could not answer."}</EndLine>
      ) : null}
      <MadeResources exchange={e} />
      {settled && (tellable || copy || onFold) ? (
        <div className={cn("-mx-2 flex min-w-0 items-center justify-between gap-2", born && LAND)} {...intent}>
          {tellable ? (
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
          {/* The row's end, on the page's right edge under the time: Fold, then the transcript's own Copy. The row
              bleeds 8px so a button's words sit on the column's edge; Copy's 14px glyph sits 5px inside its 24px
              button, so 3px brings the glyph onto that edge too. */}
          <span className={cn("flex shrink-0 items-center gap-1", copy && "me-[3px]")}>
            {onFold ? (
              <Button variant="ghost" size="xs" className="shrink-0 text-muted-foreground aria-expanded:bg-transparent hover:aria-expanded:bg-foreground/7" aria-expanded aria-label={`Fold ${e.question}`} onClick={onFold}>
                Fold
              </Button>
            ) : null}
            {copy ? <CopyTurnButton text={copy} armed={armed} /> : null}
          </span>
        </div>
      ) : null}
      <Compactions exchange={e} />
    </li>
  );
}

/**
 * How a section ended when it did not end in her words: the state's mark in the transcript's 14px slot, then the
 * reason on the transcript's 13/20 line, which wraps. A failure is said aloud.
 */
function EndLine({ state, children }: { state: "failed" | "stopped"; children: ReactNode }) {
  return (
    <p role={state === "failed" ? "alert" : undefined} data-end={state} className={cn("flex min-h-7 min-w-0 items-start gap-1 py-1 text-[13px] leading-5", state === "failed" ? "text-destructive" : "text-muted-foreground")}>
      <span className={cn(GLYPH_SLOT, "mt-[3px]")}>
        <StatusMark state={state} word={false} aria-hidden />
      </span>
      <span className="min-w-0 text-pretty">{children}</span>
    </p>
  );
}

/** What would settle it, in two lines at most; the whole of it on hover only while it is cut. */
function SettleLine({ settle, className }: { settle: string; className?: string }) {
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
    <p ref={ref} className={cn("line-clamp-2 text-[13px]/[20px] text-muted-foreground", className)} data-unknown>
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
