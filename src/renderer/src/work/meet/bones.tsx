import type { ReactNode } from "react";
import { Bone, Bones } from "../../components/bones";

/**
 * Scheduling's shape before it lands (docs/agents/loading-bones.md "Samples"): its column, a section's heading and
 * rows of the list's own type, a mark, a title over its line, the time at the end. Drawn from sample words in the
 * rows' own classes, since the frame draws them while the view's chunk is on its way and the list's own wait draws
 * the same.
 */

const SAMPLE = [
  { title: "Spring planning call", line: "4 of 6 answered, closes Fri", when: "Tue" },
  { title: "Captains check-in", line: "Everyone has answered, pick a time", when: "Today" },
  { title: "Budget review", line: "Set for Tue, Dec 8, 2:00 PM", when: "Nov 30" },
] as const;

/** The list's column: the 720px measure People's list keeps, sections 24px apart. */
export const LIST_COLUMN = "mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-5";
/** A section's heading, People's 12px medium muted. */
export const SECTION_HEADING = "mb-1 text-xs font-medium text-muted-foreground";
/** A row's box: two lines beside a 14px mark, the time at its end; inset so its words start on the heading's edge. */
export const ROW_BOX = "-mx-2 flex min-h-11 w-[calc(100%+16px)] min-w-0 items-start gap-3 rounded-md px-2 py-1.5 text-start";

/**
 * The time stands on the title's line alone; the state line under them runs the row's whole width and wraps, never
 * cut: in a narrow window "pick a time" is still said whole.
 */
export function RowWords({ mark, title, line, when, tone, whenClass }: { mark: ReactNode; title: ReactNode; line: string; when: string; tone?: "warning"; /** the time's own classes: it gives way to the row's ⋯ */ whenClass?: string }) {
  return (
    <>
      <span className="flex h-5 shrink-0 items-center">{mark}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground">{title}</span>
          <span className={`shrink-0 text-xs leading-5 text-muted-foreground tabular-nums ${whenClass ?? ""}`}>{when}</span>
        </span>
        <span data-row-line={tone ?? ""} className={tone === "warning" ? "text-xs text-pretty text-warning" : "text-xs text-pretty text-muted-foreground"}>
          {line}
        </span>
      </span>
    </>
  );
}

export function SchedulingDrawing() {
  return (
    <div className={LIST_COLUMN}>
      <section>
        <h2 className={SECTION_HEADING}>Polls</h2>
        {SAMPLE.map((row) => (
          <div key={row.title} data-bone-row className={ROW_BOX}>
            <RowWords mark={<Bone className="size-3.5 rounded-full" />} title={row.title} line={row.line} when={row.when} />
          </div>
        ))}
      </section>
    </div>
  );
}

export function SchedulingSkeleton() {
  return (
    <Bones label="Loading Scheduling">
      <SchedulingDrawing />
    </Bones>
  );
}
