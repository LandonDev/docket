import { publishLines } from "@shared/work/meet";
import { GenericActView } from "../acts/GenericActView";
import { shown } from "../acts/kindRows";
import type { ActViewProps } from "../acts/registry";
import { cn } from "../../lib/cn";

/**
 * A held `meet.publish` in the Outbox (docs/agents/work-meet.md "The hold"): the poll or booking page in words, as the
 * host wrote them from the very row his press publishes: its days or lengths, who is asked, the gate, what it may do by
 * itself, and its address. Shown whole and in the host's order as the definition grid the task sheet and Routines use:
 * a line's own name ("Length", "Asked") muted in its column with no colon, its words on their own edge, a question
 * under its line's words; a second line of the same name leaves its name cell empty, and a sentence has none. The ids
 * and the revision stay the host's. A payload with no words takes the generic view.
 */

/** "Length: 30 minutes, …" → its name and its words, a note's line breaks and all; a sentence has no name. */
const NAMED = /^([A-Z][A-Za-z' ]{0,20}): (.+)$/s;

/** One fact of the card: its name (none for a sentence), its words, and the questions indented under it. */
type Entry = { name: string | null; words: string; under: string[] };

/** The host's lines as the grid's entries: an indented line (a question) joins the line above it. */
function entriesOf(lines: readonly string[]): Entry[] {
  const entries: Entry[] = [];
  for (const line of lines) {
    const last = entries.at(-1);
    if (/^\s/.test(line) && last) {
      last.under.push(line.trim());
      continue;
    }
    const named = NAMED.exec(line);
    entries.push(named ? { name: named[1]!, words: named[2]!, under: [] } : { name: null, words: line.trim(), under: [] });
  }
  return entries;
}

/** A time never breaks from its unit ("12 hr", "30 min", "1 hr 30 min", "4 a day", "5:00 PM", "Dec 18", "10,000 bookings" whole), nor a number's "-minute" at its
 *  hyphen: drawn with non-breaking spaces and hyphen, the words unchanged. Never in the address, a value he may copy. */
const whole = (words: string): string =>
  words
    .replace(/(\d+) hr (\d+) min\b/g, "$1\u00a0hr\u00a0$2\u00a0min")
    .replace(/(\d)-minute\b/g, "$1\u2011minute")
    .replace(/(\d) (min|minutes?|hr|hours?|days?)\b/g, "$1\u00a0$2")
    .replace(/(\d) a day\b/g, "$1\u00a0a\u00a0day")
    .replace(/(\d) (bookings?)\b/g, "$1\u00a0$2")
    .replace(/(\d:\d\d) (AM|PM)\b/g, "$1\u00a0$2")
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d)/g, "$1\u00a0$2");

/** Words that stand on their own edge start as a sentence does ("Guests book right away."), but an address or a
 *  calendar's mail as written ("esports@example.com"). */
const opening = (words: string): string => (/^[a-z]+(?=[\s,;:]|$)/.test(words) ? words.charAt(0).toUpperCase() + words.slice(1) : words);

/** Each line wraps evenly, anywhere only when it must, a note's line breaks kept. */
const LINE = "min-w-0 text-pretty whitespace-pre-line [overflow-wrap:anywhere]";

export function View(props: ActViewProps) {
  const lines = publishLines(props.item.payload);
  if (!lines.length) return <GenericActView {...props} />;
  const entries = entriesOf(lines);
  return (
    <dl data-slot="act-payload" className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm leading-[22px] text-foreground">
      {entries.map((entry, i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{entry.name !== null && entry.name !== entries[i - 1]?.name ? entry.name : null}</dt>
          <dd className="min-w-0">
            <p className={LINE}>{entry.name === "Address" ? shown(entry.words) : whole(opening(shown(entry.words)))}</p>
            {/* A question hangs its number on the words' edge, its wrap under its own words. */}
            {entry.under.map((question, q) => (
              <p key={q} className={cn(LINE, "ps-4 -indent-4")}>
                {whole(shown(question))}
              </p>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
