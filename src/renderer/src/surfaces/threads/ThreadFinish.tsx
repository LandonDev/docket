import type { ThreadEta } from "@server/shared/contract-eta";
import { dueClock, etaHover, etaLive } from "@shared/etaWords";
import { FinishWords } from "../../components/finishWords";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { useThreadEta } from "../../lib/threadEta";

/** How many steps the hover lists before it counts the rest. */
const STEPS_SHOWN = 6;

/**
 * When a thread's result is expected, after its turn's time in the strip
 * above the composer: "Done about 3:40 PM". The hover says the range it
 * likely falls in, what it rests on, and each step left with when that one
 * should end, in the list's order. Late is the same ink: the hover says by
 * how much.
 */
/** The hover's words: the range and what the time rests on, then each step left with when it should end. */
export function FinishHover({ eta, now }: { eta: ThreadEta; now: number }) {
  // A step whose own time has passed with no new one is not listed with a time.
  const steps = (eta.steps ?? []).filter((s) => s.at !== undefined && etaLive({ at: s.at }, now));
  const more = (eta.steps?.length ?? 0) - Math.min(steps.length, STEPS_SHOWN) + (eta.more ?? 0);
  return (
    <span className="flex flex-col gap-1.5">
      <span className="text-pretty">{etaHover(eta, now)}</span>
      {steps.length ? (
        <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5" data-finish-steps>
          {steps.slice(0, STEPS_SHOWN).map((step, i) => (
            // A list's own order names a step: two tasks may share a name.
            <span key={i} className="contents">
              <span className="truncate">{step.name}</span>
              <span className="text-right tabular-nums">{dueClock(step.at!, now)}</span>
            </span>
          ))}
          {more > 0 ? <span className="col-span-2">and {more} more</span> : null}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The strip's part, in a chunk of its own (surfaces/chunks.ts `threadFinishChunk`: the time's words stay out of
 * the first paint): asks the thread's host while `on` and draws its finish once there is one.
 */
export function StripFinish({ sessionId, environmentId, on, tally, now }: { sessionId: string; environmentId: string | undefined; on: boolean; tally: string; now: number }) {
  const eta = useThreadEta(sessionId, environmentId, on, tally);
  const at = now || Date.now();
  // A time that outlived its moment (a sleep, a silent link) is no time: nothing until the host answers again.
  return eta && etaLive(eta, at) ? <ThreadFinish eta={eta} now={at} /> : null;
}

export function ThreadFinish({ eta, now }: { eta: ThreadEta; now: number }) {
  const hover = etaHover(eta, now);
  return (
    <Tooltip>
      {/* The range and what the time rests on are a screen reader's too: a hover is the pointer's alone. */}
      <TooltipTrigger render={<span className="ms-2 shrink-0 text-xs whitespace-nowrap text-foreground tabular-nums" aria-description={hover} data-thread-finish data-late={eta.late ? true : undefined} />}>
        <FinishWords at={eta.at} now={now} />
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-80">
        <FinishHover eta={eta} now={now} />
      </TooltipContent>
    </Tooltip>
  );
}
