import type { EtaPast } from "@server/shared/contract-eta";
import { PAST_NOT_KEPT, pastLines, pastSentence } from "@shared/etaWords";
import type { MenuRow } from "../../../chrome/menuRows";
import { cn } from "../../../lib/cn";

/**
 * A finished thread's expected times beside the truth (docs/agents/etas.md
 * "The history of a thread's times"): what was first said and when, each
 * told move with its cause, and when it finished with how far off the first
 * and the last times said were. A short list in time order, the reader's
 * zone, the words of src/shared/etaWords.ts (`pastLines`). The times are
 * tabular in a column of their own; the end is in the foreground, what led
 * to it muted. No colour says late or early: the words do.
 *
 * It is drawn in two places from the one field (`EtaPast`): a Landed row's
 * menu on the master board ("Expected times", `pastMenuRows`), since the
 * row's clock gives way to its actions under the pointer and can hold no
 * hover; and the thread's own strip, where its finish stood (ThreadFinish.tsx
 * `StripPast`).
 */
export function PastList({ past, now }: { past: EtaPast | undefined; now: number }) {
  const lines = past ? pastLines(past, now) : [];
  // A host that kept nothing for the thread says so, never an empty list.
  if (!lines.length) return <span data-past-times="none">{PAST_NOT_KEPT}</span>;
  return (
    <span role="list" className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs" data-past-times>
      {lines.map((line, i) => (
        // A list's own order names a line: two moves may share a minute.
        <span key={i} role="listitem" className="contents">
          <span className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{line.when}</span>
          <span className={cn("text-pretty", line.end ? "text-foreground" : "text-muted-foreground")} data-past-end={line.end || undefined}>
            {line.text}
          </span>
        </span>
      ))}
    </span>
  );
}

/** Whether there is anything to open for a thread at rest: a history, or the word that none was kept. A thread no time was ever said for has neither. */
export const pastShown = (past: EtaPast | undefined): boolean => !past || (!!past.first && past.finish !== undefined);

/**
 * A Landed row's menu rows for its times: one submenu, "Expected times", that holds the list. Nothing for a
 * thread no time was ever said for.
 */
export function pastMenuRows(past: EtaPast | undefined, now: number): MenuRow[] {
  if (!pastShown(past)) return [];
  return [
    { kind: "sep" },
    {
      kind: "sub",
      id: "past-times",
      label: "Expected times",
      items: [{ kind: "note", id: "past-times-list", content: <span className={cn("flex max-w-full", past && "w-72")}><PastList past={past} now={now} /></span> }],
    },
  ];
}

/** A Landed row's clock described for a reader with no pointer: "Expected 7:40 AM at first; finished 8:12 AM, 32 min later". Undefined with no history. */
export const pastDescription = (past: EtaPast | undefined, now: number): string | undefined => (past ? pastSentence(past, now) || undefined : undefined);
