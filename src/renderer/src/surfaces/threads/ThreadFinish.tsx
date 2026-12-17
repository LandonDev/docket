import type { EtaPast, ThreadEta } from "@server/shared/contract-eta";
import { percentWords } from "@shared/etaPercent";
import { PERSISTENT_ALLOWANCE, afterWords, dueClock, etaHover, etaLive, pastFinish, pastSentence, stageWords, weakRange } from "@shared/etaWords";
import { FinishWords } from "../../components/finishWords";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/cn";
import { useNow } from "../../lib/duration";
import { useThreadEta, useThreadPast } from "../../lib/threadEta";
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
 * how much. In a strip too narrow for it the finish is what cuts, at its
 * end: the turn's time and Stop stay whole.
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
  const hover = etaHover(eta, now);
  // Where its job stands, before the finish: "In review · Done about 3:40 PM". Nothing while it builds.
  const stage = stageWords(eta.job?.now);
  return (
    <Tooltip>
      {/* The range and what the time rests on are a screen reader's too: a hover is the pointer's alone. */}
      <TooltipTrigger render={<span className={cn("ms-2 min-w-0 truncate text-xs text-foreground tabular-nums", className)} aria-description={hover} data-thread-finish data-late={eta.slip ? true : undefined} />}>
        {eta.finishing ? (
          <>Finishing · {dueClock(eta.at, now)}</>
        ) : (
          <>
            {stage ? `${stage} · ` : null}
            <FinishWords at={eta.at} now={now} range={weakRange(eta, eta.job?.weak, now)} />
          </>
        )}
        {eta.progress ? (
          <span className="text-muted-foreground" data-finish-percent>
            , {percentWords(eta.progress, eta.asOf, now)}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-80">
        <FinishHover eta={eta} now={now} />
      </TooltipContent>
    </Tooltip>
  );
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

/** The strip's part: asks the thread's host once while `on`, and draws nothing until it answers. Between the
 *  turns of a job still open (in review, waiting to land) its live finish stands here with its stage, asked each
 *  minute as a working thread's is. */
export function StripPast({ sessionId, environmentId, on }: { sessionId: string; environmentId: string | undefined; on: boolean }) {
  const eta = useThreadEta(sessionId, environmentId, on, "");
  const past = useThreadPast(sessionId, environmentId, on);
  const now = Date.now();
  if (eta?.job?.between && etaLive(eta, now)) return <ThreadFinish eta={eta} now={now} className={BETWEEN_CLASS} />;
  return past ? <ThreadPast past={past} now={now} /> : null;
}

/** On the strip's word column (WorkingStrip.tsx `HELD_WORD`), where the turn's time stood. */
const BETWEEN_CLASS = "ms-9";
