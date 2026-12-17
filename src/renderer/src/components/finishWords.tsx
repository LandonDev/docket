import type { Eta } from "@server/shared/contract-eta";
import { etaWords, laterWords } from "@shared/etaWords";
import { cn } from "../lib/cn";

/**
 * "Done about 9:40 AM", the time in medium weight: when a batch or a thread
 * is expected done, wherever a line says it among its own facts (the
 * board's head, a master's row on the Masters page, a thread's own strip).
 * The host's instant on this device's 12-hour clock (etaWords.ts). While
 * a thread's forecast is weak the line says its range, with no "about":
 * "Done 2:10 to 2:50 PM".
 */
export function FinishWords({ at, now, range }: { at: number; now: number; /** a weak forecast's range, said in the instant's place (`weakRange`) */ range?: string }) {
  const { lead, time } = finishParts(at, now, range);
  return (
    <>
      {lead} <span className="font-medium">{time}</span>
    </>
  );
}

/** The line's two parts: the words before the time ("Done about", "Done" before a range) and the time itself, which a line short of room keeps whole. */
export function finishParts(at: number, now: number, range?: string): { lead: string; time: string } {
  if (range) return { lead: "Done", time: range };
  const [about, ...time] = etaWords(at, now).split(" ");
  return { lead: `Done ${about}`, time: time.join(" ") };
}

/**
 * A finish that has slipped, after its time: ", 45 min later than planned",
 * muted, in words and never in a colour (amber is for what needs him).
 * Nothing when it has not slipped. Where the line is short of room these
 * words are cut before the time is.
 */
export function FinishLate({ eta, className }: { eta: Pick<Eta, "slip">; className?: string }) {
  const later = laterWords(eta);
  return later ? (
    <span className={cn("min-w-0 truncate text-muted-foreground", className)} data-finish-late>
      , {later}
    </span>
  ) : null;
}
