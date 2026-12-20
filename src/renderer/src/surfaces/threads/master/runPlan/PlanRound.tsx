import { Fragment, useState, type ReactNode } from "react";
import { Progress } from "../../../../components/ui/progress";
import { StatusMark } from "../../../../components/ui/status";
import { TableCell, TableRow } from "../../../../components/ui/table";
import { cn } from "../../../../lib/cn";
import type { RoundView, Tally } from "./planModel";
import { GroupItem, GroupLine, ThreadItem, ThreadLine } from "./PlanRow";

/**
 * One round of the run plan (look A): a heading that says what the round holds and when it starts, then its
 * threads, or past eight its groups. Once it starts, its heading holds its live counts and how far it is: the
 * threads are the board's to show. A round that begins while the card is open lands its counts with `.step-land`
 * (a fade and a 4px rise, docs/DESIGN.md "Motion"); one that had begun before the card opened shows them at once.
 */

/** A started round's states, needs first: the app's marks with their counts (the look's tally). */
export function TallyMarks({ tally, className }: { tally: Tally; className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1", className)}>
      {tally.needs ? <StatusMark state="waiting" detail={String(tally.needs)} /> : null}
      {tally.failed ? <StatusMark state="failed" detail={String(tally.failed)} /> : null}
      {tally.working ? <StatusMark state="working" still detail={String(tally.working)} /> : null}
      {tally.review ? <StatusMark state="watching" word="In review" detail={String(tally.review)} /> : null}
    </span>
  );
}

/** How far a started round is: the count over its bar, on the right edge. */
function RoundDone({ tally }: { tally: Tally }) {
  return (
    <span className="ms-auto flex w-24 shrink-0 flex-col items-end gap-1">
      <span className="text-xs leading-4 text-muted-foreground tabular-nums">
        {tally.done} of {tally.total} done
      </span>
      <Progress aria-label="Done" value={tally.done} max={Math.max(tally.total, 1)} fill="muted" className="w-full" />
    </span>
  );
}

/** Whether the round began while this card was open: only then do its counts land with motion. */
function useBeganHere(started: boolean): boolean {
  const [atMount] = useState(started);
  return started && !atMount;
}

/** The heading's words: the round, its count, its note under them; when it starts on the right edge. */
function Heading({ round, began }: { round: RoundView; began: boolean }) {
  if (round.started && round.tally) {
    return (
      <span className={cn("flex items-center gap-4", began && "step-land")} data-round-started>
        <span className="shrink-0 font-medium">{round.title}</span>
        <TallyMarks tally={round.tally} />
        <RoundDone tally={round.tally} />
      </span>
    );
  }
  return (
    <span className="flex flex-col gap-0.5">
      {/* In a column too narrow for both, when it starts goes under the round's name, never over it. */}
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1">
          <span className="min-w-0 font-medium">{round.name ? `${round.title}: ${round.name}` : round.title}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{round.count}</span>
        </span>
        <span className="ms-auto shrink-0 text-muted-foreground">{round.starts}</span>
      </span>
      {round.note ? <span className="text-muted-foreground">{round.note}</span> : null}
    </span>
  );
}

type Folds = { open: ReadonlySet<string>; toggle: (key: string) => void };

/** The round as table rows: its heading (where the plan has several rounds), then its lines. */
/** A round that lists groups lines a lone thread's glyph up with theirs. */
const listsGroups = (round: RoundView): boolean => round.rows.some((row) => row.is === "group");

export function RoundRows({ round, headed, folds }: { round: RoundView; headed: boolean; folds: Folds }) {
  const began = useBeganHere(round.started);
  const aligned = listsGroups(round);
  const lines: ReactNode[] = round.started
    ? []
    : round.rows.map((row) =>
        row.is === "thread" ? (
          <ThreadLine key={row.key} row={row.thread} aligned={aligned} />
        ) : (
          <Fragment key={row.key}>
            <GroupLine group={row.group} open={folds.open.has(row.key)} onToggle={() => folds.toggle(row.key)} />
            {folds.open.has(row.key) ? row.group.threads.map((thread) => <ThreadLine key={thread.id} row={thread} inGroup />) : null}
          </Fragment>
        ),
      );
  return (
    <>
      {headed || round.started ? (
        <TableRow data-plan-round={round.id}>
          <TableCell colSpan={4} className={cn("pr-4 pl-4 whitespace-normal first:pl-4 last:pr-4", round.started ? "h-13" : "h-10")}>
            <Heading round={round} began={began} />
          </TableCell>
        </TableRow>
      ) : null}
      {lines}
    </>
  );
}

/** The round as the narrow card's list: the heading over two-line rows. */
export function RoundList({ round, headed, folds }: { round: RoundView; headed: boolean; folds: Folds }) {
  const began = useBeganHere(round.started);
  const aligned = listsGroups(round);
  return (
    <div className="flex flex-col border-b border-border pb-1 last:border-b-0">
      {headed || round.started ? (
        <div data-plan-round={round.id} className="px-4 py-2.5">
          {round.started && round.tally ? (
            <div className={cn("flex flex-col gap-2", began && "step-land")} data-round-started>
              <span className="flex items-center gap-3">
                <span className="font-medium">{round.title}</span>
                <RoundDone tally={round.tally} />
              </span>
              <TallyMarks tally={round.tally} />
            </div>
          ) : (
            <Heading round={round} began={false} />
          )}
        </div>
      ) : null}
      {round.started
        ? null
        : round.rows.map((row) =>
            row.is === "thread" ? (
              <ThreadItem key={row.key} row={row.thread} aligned={aligned} />
            ) : (
              <div key={row.key} className="flex flex-col">
                <GroupItem group={row.group} open={folds.open.has(row.key)} onToggle={() => folds.toggle(row.key)} />
                {folds.open.has(row.key) ? row.group.threads.map((thread) => <ThreadItem key={thread.id} row={thread} inGroup />) : null}
              </div>
            ),
          )}
    </div>
  );
}
