/**
 * Reviews over time, behind the Reviews page's "By model and kind": the period's sums as plain tables (look A, no
 * charts). By kind of review; by reviewer, with its first and last scores and its mean score each week, which is how
 * a model's scores move over time; and by the model that built. A mean with no score heard reads "No score".
 */
import { useMemo, type ReactNode } from "react";
import { byBuilder, byKind, byReviewer, scoreFigure, type ReviewerRow } from "@shared/reviewHistory";
import type { ReviewHistoryItem as ReviewDetail } from "@shared/contract-reviewHistory";
import { durationOf } from "@shared/work/duration";
import { HarnessIcon, type MarkId } from "../../../chrome/HarnessIcon";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { cn } from "../../../lib/cn";
import { asHarness } from "../../../lib/tcserver/store";
import { modelMarkName } from "../../../surfaces/threads/ModelMark";
import { markOf } from "./ReviewSection";

const WEEK = 7 * 86_400_000;
/** A column that gives way when the dialog is narrow: the scores and the result stay (DESIGN "Spacing": the least fact first). */
const WIDE = "@max-[36rem]/overtime:hidden";
/** The newest weeks a narrow dialog keeps. */
const NARROW_WEEKS = 2;
const minutes = (ms: number | null): string => (ms === null ? "No time" : durationOf(Math.max(1, Math.round(ms / 60_000))));
const toPass = (n: number | null): string => (n === null ? "None passed" : (Math.round(n * 10) / 10).toFixed(1));

/** A score cell: the figure, or "No score" muted where none was heard. */
function Score({ value, className }: { value: number | null; className?: string }) {
  const text = scoreFigure(value);
  return <TableCell className={cn("text-end", value === null && "text-muted-foreground", className)}>{text === "no score" ? "No score" : text}</TableCell>;
}

/** A model with its mark, one size: the mark 8px from its name (DESIGN "Grounded text": an inline pair). */
function Model({ mark, name }: { mark: MarkId | null; name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {mark && <HarnessIcon harness={mark} className="size-3.5 shrink-0" />}
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A reviewer's model by its catalog name ("Opus 5.5"); its short name where this window's catalog lacks the model. */
const reviewerName = (row: ReviewerRow): string => {
  const provider = markOf(row.label);
  const name = provider && row.model ? modelMarkName(provider, row.model) : "";
  return name && name !== row.model ? name : row.label;
};

/** A table under its 12px muted heading, 8px to its rows (as a page section). */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

const weekLabel = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function OverTime({
  open,
  onOpenChange,
  reviews,
  from,
  now,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reviews: readonly ReviewDetail[];
  from: number;
  now: number;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-h-[calc(100vh-4rem)] gap-6 overflow-x-hidden overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Reviews over time</DialogTitle>
          <DialogDescription>Last 30 days</DialogDescription>
        </DialogHeader>
        {open && <OverTimeTables reviews={reviews} from={from} now={now} />}
      </DialogContent>
    </Dialog>
  );
}

/** The dialog's tables, each under its heading, 24px apart. */
export function OverTimeTables({ reviews, from, now }: { reviews: readonly ReviewDetail[]; from: number; now: number }) {
  const kinds = useMemo(() => byKind(reviews, now), [reviews, now]);
  const reviewers = useMemo(() => byReviewer(reviews, from, now), [reviews, from, now]);
  const builders = useMemo(() => byBuilder(reviews), [reviews]);
  const weeks = reviewers[0]?.weeks.length ?? Math.ceil((now - from) / WEEK);
  // Newest week first; a reviewer that never scored has no trend to draw, and its skips are in the table above.
  const order = Array.from({ length: weeks }, (_, i) => weeks - 1 - i);
  const trends = reviewers.filter((row) => row.weeks.some((week) => week !== null));
  return (
    <div className="@container/overtime flex min-w-0 flex-col gap-6">
        <Part title="By kind">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kind</TableHead>
                <TableHead className={cn("text-end", WIDE)}>Reviews</TableHead>
                <TableHead className="text-end">First score</TableHead>
                <TableHead className="text-end">Rounds to pass</TableHead>
                <TableHead className={cn("text-end", WIDE)}>Time in review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {kinds.map((row) => (
                <TableRow key={row.kind}>
                  <TableCell className="max-w-48 truncate">{row.kind}</TableCell>
                  <TableCell className={cn("text-end", WIDE)}>{row.reviews}</TableCell>
                  <Score value={row.firstScore} />
                  <TableCell className={cn("text-end", row.roundsToPass === null && "text-muted-foreground")}>{toPass(row.roundsToPass)}</TableCell>
                  <TableCell className={cn("text-end", WIDE, row.tookMs === null && "text-muted-foreground")}>{minutes(row.tookMs)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Part>
        {reviewers.length > 0 && (
          <Part title="By reviewer">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reviewer</TableHead>
                  <TableHead className={cn("text-end", WIDE)}>Reviews</TableHead>
                  <TableHead className={cn("text-end", WIDE)}>First score</TableHead>
                  <TableHead className="text-end">Last score</TableHead>
                  <TableHead className={cn("text-end", WIDE)}>Reads in</TableHead>
                  <TableHead className={cn("text-end", WIDE)}>Skipped</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reviewers.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="max-w-48">
                      <Model mark={markOf(row.label)} name={reviewerName(row)} />
                    </TableCell>
                    <TableCell className={cn("text-end", WIDE)}>{row.reviews}</TableCell>
                    <Score value={row.firstScore} className={WIDE} />
                    <Score value={row.lastScore} />
                    <TableCell className={cn("text-end", WIDE, row.readMs === null && "text-muted-foreground")}>{minutes(row.readMs)}</TableCell>
                    <TableCell className={cn("text-end", WIDE, !row.skipped && "text-muted-foreground")}>{row.skipped || "None"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Part>
        )}
        {trends.length > 0 && (
          <Part title="Scores by week">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reviewer</TableHead>
                  {order.map((week, i) => (
                    <TableHead key={week} className={cn("text-end", i >= NARROW_WEEKS && WIDE)}>
                      {weekLabel(from + week * WEEK)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {trends.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="max-w-48">
                      <Model mark={markOf(row.label)} name={reviewerName(row)} />
                    </TableCell>
                    {order.map((week, i) => (
                      <Score key={week} value={row.weeks[week]} className={i >= NARROW_WEEKS ? WIDE : undefined} />
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Part>
        )}
        {builders.length > 0 && (
          <Part title="By builder">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Built by</TableHead>
                  <TableHead className={cn("text-end", WIDE)}>Reviews</TableHead>
                  <TableHead className="text-end">First score</TableHead>
                  <TableHead className="text-end">Rounds to pass</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {builders.map((row) => (
                  <TableRow key={row.model}>
                    <TableCell className="max-w-48">
                      <Model mark={asHarness(row.provider) as MarkId} name={modelMarkName(row.provider, row.model) || row.model} />
                    </TableCell>
                    <TableCell className={cn("text-end", WIDE)}>{row.reviews}</TableCell>
                    <Score value={row.firstScore} />
                    <TableCell className={cn("text-end", row.roundsToPass === null && "text-muted-foreground")}>{toPass(row.roundsToPass)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Part>
        )}
    </div>
  );
}
