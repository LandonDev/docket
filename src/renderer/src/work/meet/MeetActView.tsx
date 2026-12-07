import { publishLines } from "@shared/work/meet";
import { GenericActView } from "../acts/GenericActView";
import { shown } from "../acts/kindRows";
import type { ActViewProps } from "../acts/registry";
import { cn } from "../../lib/cn";

/**
 * A held `meet.publish` in the Outbox (docs/agents/work-meet.md "The hold"): the poll or booking page in words, as the
 * host wrote them from the very row his press publishes: its days or lengths, who is asked, the gate, what it may do by
 * itself, and its address. Shown whole and in the host's order, a fact a line: a line's own name ("Lengths",
 * "Asked") muted before its words, a question indented under the gate. The ids and the revision stay the host's. A
 * payload with no words takes the generic view.
 */

/** "Length: 30 minutes, …" → its name and its words, a note's line breaks and all; a sentence has no name. */
const NAMED = /^([A-Z][A-Za-z' ]{0,20}): (.+)$/s;

/** A time never breaks from its unit ("12 hours", "30 min", "1 h 30 min", "4 a day", "5:00 PM", "Dec 18", "10,000 bookings" whole), nor a number's "-minute" at its
 *  hyphen: drawn with non-breaking spaces and hyphen, the words unchanged. Never in the address, a value he may copy. */
const whole = (words: string): string =>
  words
    .replace(/(\d+) h (\d+) min\b/g, "$1\u00a0h\u00a0$2\u00a0min")
    .replace(/(\d)-minute\b/g, "$1\u2011minute")
    .replace(/(\d) (min|minutes?|hours?|days?)\b/g, "$1\u00a0$2")
    .replace(/(\d) a day\b/g, "$1\u00a0a\u00a0day")
    .replace(/(\d) (bookings?)\b/g, "$1\u00a0$2")
    .replace(/(\d:\d\d) (AM|PM)\b/g, "$1\u00a0$2")
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d)/g, "$1\u00a0$2");

export function View(props: ActViewProps) {
  const lines = publishLines(props.item.payload);
  if (!lines.length) return <GenericActView {...props} />;
  return (
    <div data-slot="act-payload" className="flex min-w-0 flex-col gap-1.5 text-sm leading-[22px] text-foreground">
      {lines.map((line, i) => {
        const under = /^\s/.test(line);
        const named = under ? null : NAMED.exec(line);
        return (
          <p key={i} className={cn("min-w-0 text-pretty whitespace-pre-line [overflow-wrap:anywhere]", under && "-mt-1.5 ps-8 -indent-4")}>
            {named ? (
              <>
                <span className="text-muted-foreground">{named[1]}:</span> {named[1] === "Address" ? shown(named[2]!) : whole(shown(named[2]!))}
              </>
            ) : (
              whole(shown(line.trim()))
            )}
          </p>
        );
      })}
    </div>
  );
}
