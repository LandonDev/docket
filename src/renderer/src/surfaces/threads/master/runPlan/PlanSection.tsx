import { Fragment } from "react";
import { cn } from "../../../../lib/cn";
import type { Section } from "./planModel";
import { DoneLine, Facts, GroupLine, PLAN_GRID, ThreadLine, type Cols, type RowPress } from "./PlanRow";

/**
 * One round of the run plan: its heading (the round, the model and the computer its threads share, how far it is or
 * when it starts), then its threads. While it runs, what was done before the card opened is one folded line at its end.
 */

export type Folds = { open: ReadonlySet<string>; toggle: (key: string) => void };

const colsOf = (section: Section): Cols => (section.model ? (section.computer ? "none" : "computer") : section.computer ? "model" : "both");

/** The heading's own cells: what the rows leave to it. */
const SHARES: Record<Cols, Cols> = { none: "both", both: "none", model: "computer", computer: "model" };

export function PlanSection({ section, folds, onPress, quiet }: { section: Section; folds: Folds; onPress: RowPress; quiet?: boolean }) {
  const cols = colsOf(section);
  const doneKey = `done:${section.id}`;
  return (
    <section className="border-b border-border p-1 last:border-b-0" data-plan-round={section.id}>
      {section.title ? (
        <header className={cn(PLAN_GRID, "min-h-8 items-center px-2 py-1")}>
          <h4 className={cn("col-span-2 min-w-0 truncate text-[13px] leading-5 font-medium", quiet && "text-muted-foreground")}>{section.title}</h4>
          <span className="min-w-0 text-xs leading-4 text-pretty text-muted-foreground tabular-nums">{section.aside}</span>
          <Facts model={section.model} computer={section.computer} cols={SHARES[cols]} heading />
        </header>
      ) : null}
      {section.note ? <p className="px-2 pb-1.5 text-[13px] leading-5 text-pretty text-muted-foreground">{section.note}</p> : null}
      {section.rows.map((row) =>
        row.is === "thread" ? (
          <ThreadLine key={row.key} row={row.thread} cols={cols} onPress={onPress} quiet={quiet} />
        ) : (
          <Fragment key={row.key}>
            <GroupLine group={row.group} cols={cols} open={folds.open.has(row.key)} onToggle={() => folds.toggle(row.key)} />
            {folds.open.has(row.key) ? row.group.threads.map((thread) => <ThreadLine key={thread.id} row={thread} cols="none" onPress={onPress} inGroup />) : null}
          </Fragment>
        ),
      )}
      {section.done.length ? (
        <>
          <DoneLine words="Finished" count={section.done.length} open={folds.open.has(doneKey)} onToggle={() => folds.toggle(doneKey)} />
          {folds.open.has(doneKey) ? section.done.map((row) => <ThreadLine key={row.id} row={row} cols={cols} onPress={onPress} quiet />) : null}
        </>
      ) : null}
    </section>
  );
}
