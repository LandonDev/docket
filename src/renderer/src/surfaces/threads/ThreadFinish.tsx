import type { EtaPast, ThreadEta } from "@server/shared/contract-eta";
import { percentWords } from "@shared/etaPercent";
import { PERSISTENT_ALLOWANCE, afterWords, dueClock, etaHover, etaLive, pastFinish, pastSentence, stageWords, weakRange } from "@shared/etaWords";
import { useLayoutEffect, useRef, useState } from "react";
import { finishParts } from "../../components/finishWords";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/cn";
import { useNow } from "../../lib/duration";
import { useThreadEta, useThreadTimes } from "../../lib/threadEta";
import { PastList, pastShown } from "./master/pastTimes";

/** How many steps the hover lists before it counts the rest. */
const STEPS_SHOWN = 6;

/**
 * When a thread's result is expected, after its turn's time in the strip
 * above the composer: "Done about 3:40 PM", then how far through its
 * expected work it is, muted, once the host can stand behind a percent
 * (", 62%": `percentOf`, counted on at each tick of the strip's clock). The hover says the range it
 * likely falls in, what it rests on, and each step left with when that one
 * should end, in the list's order. Late is the same ink: the hover says by
 * how much. In a strip too narrow for it the finish is what gives, and
 * never its time (`useGiven`): the turn's time and Stop stay whole.
 */
/** The hover's words: the range and what the time rests on, then each step left with when it should end. */
export function FinishHover({ eta, now }: { eta: ThreadEta; now: number }) {
  // A step whose own time has passed with no new one is not listed with a time.
  const steps = (eta.steps ?? []).filter((s) => s.at !== undefined && etaLive({ at: s.at }, now));
  const more = (eta.steps?.length ?? 0) - Math.min(steps.length, STEPS_SHOWN) + (eta.more ?? 0);
  // Its review and its landing end the same list, after the thread's own tasks, in the same ink: the landing's
  // time is the finish itself, and a muted clock in this family says a time is unsure.
  const after = (eta.after ?? []).filter((s) => s.at !== undefined && etaLive({ at: s.at }, now));
  return (
    <span className="flex flex-col gap-1.5">
      <span className="text-pretty">{etaHover(eta, now)}</span>
      {steps.length || after.length ? (
        <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5" data-finish-steps>
          {steps.slice(0, STEPS_SHOWN).map((step, i) => (
            // A list's own order names a step: two tasks may share a name.
            <span key={i} className="contents">
              <span className="truncate">{step.name}</span>
              <span className="text-right tabular-nums">{dueClock(step.at!, now)}</span>
            </span>
          ))}
          {steps.length > 0 && more > 0 ? <span className="col-span-2">and {more} more</span> : null}
          {after.map((step) => (
            <span key={step.kind} className="contents">
              <span className="truncate" data-finish-after>
                {afterWords(step)}
              </span>
              <span className="text-right tabular-nums">{dueClock(step.at!, now)}</span>
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The strip's part, in a chunk of its own (surfaces/chunks.ts `threadFinishChunk`: the time's words stay out of
 * the first paint): asks the thread's host while `on` and draws its finish once there is one.
 */
export function StripFinish({ sessionId, environmentId, on, tally, now, persistent, closed }: { persistent?: boolean; closed?: boolean; sessionId: string; environmentId: string | undefined; on: boolean; tally: string; now: number }) {
  const eta = useThreadEta(sessionId, environmentId, on, tally);
  const at = now || Date.now();
  // A time that outlived its moment (a sleep, a silent link) is no time: nothing until the host answers again.
  if (eta && !eta.basis.budget && etaLive(eta, at)) return <ThreadFinish eta={eta} now={at} />;
  if (!on || !persistent) return null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="ms-2 truncate text-xs text-muted-foreground" aria-description={PERSISTENT_ALLOWANCE} data-thread-finish />}>
        {closed ? "Finishing" : "Estimating"}
      </TooltipTrigger>
      <TooltipContent>{PERSISTENT_ALLOWANCE}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A subagent's finish in its detail's header (fleet/AgentDetailHeader.tsx), after its status word: the strip's own
 * words and hover, "Done about 3:40 PM, 62%", counted on by the shared second hand. Nothing for a time that
 * outlived its moment.
 */
export function DetailFinish({ eta }: { eta: ThreadEta }) {
  const now = useNow(true) || Date.now();
  // After a status word the detail is muted, as every status detail is: the word leads, the time's weight marks it.
  return etaLive(eta, now) ? <ThreadFinish eta={eta} now={now} className="ms-0 text-muted-foreground" /> : null;
}

export function ThreadFinish({ eta, now, className }: { eta: ThreadEta; now: number; /** where it follows a word on its own gap, not the strip's time */ className?: string }) {
  // Where its job stands, before the finish: "In review · Done about 3:40 PM". Nothing while it builds.
  const stage = eta.finishing ? "Finishing" : stageWords(eta.job?.now);
  const range = eta.finishing ? undefined : weakRange(eta, eta.job?.weak, now);
  const { lead, time } = eta.finishing ? { lead: "", time: dueClock(eta.at, now) } : finishParts(eta.at, now, range);
  const percent = eta.progress ? percentWords(eta.progress, eta.asOf, now) : "";
  const { ref, given } = useGiven(`${stage} ${lead} ${time} ${percent}`);
  // A range the line had no room for is the hover's to say, as for any forecast: "Likely 3:30 to 4:10 PM".
  const said = range && given >= GIVEN.range && eta.job ? { ...eta, job: { ...eta.job, weak: false } } : eta;
  const hover = etaHover(said, now);
  return (
    <Tooltip>
      {/* The range and what the time rests on are a screen reader's too: a hover is the pointer's alone. */}
      <TooltipTrigger
        render={<span ref={ref} className={cn("ms-2 flex min-w-0 overflow-hidden text-xs whitespace-pre text-foreground tabular-nums", className)} aria-description={hover} data-thread-finish data-given={given || undefined} data-late={eta.slip ? true : undefined} />}
      >
        {stage && given < GIVEN.stage ? <span className="shrink-0">{stage} · </span> : null}
        {lead && given < GIVEN.lead ? <span className="shrink-0">{lead} </span> : null}
        <span className={cn("shrink-0", eta.finishing ? undefined : "font-medium")} data-finish-time>
          {range && given >= GIVEN.range ? finishParts(eta.at, now).time : time}
        </span>
        {percent ? (
          // Whole while a word before the time can still go; after that it is what cuts.
          <span className={cn("text-muted-foreground", given < GIVEN.stage ? "shrink-0" : "min-w-0 truncate")} data-finish-percent>
            , {percent}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-80">
        <FinishHover eta={said} now={now} />
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * What the finish has given up at each step, in order, so the time never pays for a word: "Done about" first,
 * then the stage (the hover still says it), and last a weak forecast's range, the widest time, for the one time.
 */
const GIVEN = { lead: 1, stage: 2, range: 3 } as const;

/**
 * How many of those steps a line short of room has taken: one more each time its words overflow it, none again
 * once its row is wider than when it last gave one up, or its words change. `ref` goes on the line. Read before
 * paint, so no cut line is ever drawn on the way.
 */
export function useGiven(text: string): { ref: (el: HTMLElement | null) => void; given: number } {
  const [el, ref] = useState<HTMLElement | null>(null);
  const [given, setGiven] = useState(0);
  const tight = useRef({ text, width: 0 });
  useLayoutEffect(() => {
    const row = el?.parentElement;
    if (!el || !row) return;
    const measure = () => {
      if (el.scrollWidth > el.clientWidth) {
        tight.current.width = row.clientWidth;
        setGiven((n) => Math.min(GIVEN.range, n + 1));
      } else if (row.clientWidth > tight.current.width) {
        tight.current.width = row.clientWidth;
        setGiven(0);
      }
    };
    if (tight.current.text !== text) {
      tight.current = { text, width: 0 };
      setGiven(0);
    }
    measure();
    // With no observer to tell it (or the tests' stand-in, which tells nothing: test/domSetup.ts), it has read once.
    if (typeof ResizeObserver === "undefined" || "inert" in ResizeObserver) return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [el, text, given]);
  return { ref, given };
}

/**
 * A batch thread at rest, where its finish stood while it worked: when it finished and how far that was from the
 * time first said ("Finished 8:12 AM, 32 min later than first said"), quiet, in the strip's own type and on the
 * strip's word column. A press opens the whole account (master/pastTimes.tsx `PastList`): each time said, each
 * move with its cause, the end. A thread its host kept no times for says when it finished, and its press says
 * none were kept. Nothing for a thread no time was ever said for.
 */
export function ThreadPast({ past, now, defaultOpen }: { past: EtaPast; now: number; defaultOpen?: boolean }) {
  const kept = past.kept ? past : undefined;
  const line = pastShown(kept) ? pastFinish(past, now) : "";
  if (!line) return null;
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            // Its words start where the turn's time did (the strip's word column), whatever the button's own padding.
            className="ms-7 min-w-0 shrink font-normal text-muted-foreground tabular-nums transition-opacity duration-(--dur-fast) ease-(--ease-out) starting:opacity-0 motion-reduce:transition-none"
            aria-description={pastSentence(past, now) || undefined}
            data-thread-past
          />
        }
      >
        <span className="truncate">{line}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 max-w-[calc(100vw-2rem)] text-xs text-muted-foreground" aria-label="Expected times">
        <PastList past={kept} now={now} />
      </PopoverContent>
    </Popover>
  );
}

/** The strip's part: asks the thread's host while `on` (one ask for its past and its time), and draws nothing until it answers. Between the
 *  turns of a job still open (in review, waiting to land) its live finish stands here with its stage, asked each
 *  minute as a working thread's is. */
export function StripPast({ sessionId, environmentId, on }: { sessionId: string; environmentId: string | undefined; on: boolean }) {
  const { eta, past } = useThreadTimes(sessionId, environmentId, on, "");
  const now = Date.now();
  if (eta?.job?.between && etaLive(eta, now)) return <ThreadFinish eta={eta} now={now} className={BETWEEN_CLASS} />;
  return past ? <ThreadPast past={past} now={now} /> : null;
}

/** On the strip's word column (WorkingStrip.tsx `HELD_WORD`), where the turn's time stood. */
const BETWEEN_CLASS = "ms-9";
