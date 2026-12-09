import { useContext, useState } from "react";
import type { ReviewFinding } from "@server/shared/review";
import { ChevronRight } from "../chrome/icons";
import { BusyLabel, Button } from "../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible";
import { DISCLOSURE_CHEVRON } from "../components/ui/disclosure";
import { StatusMark } from "../components/ui/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import type { Block } from "../lib/session";
import { mergeAnyway } from "../lib/tcserver/commands";
import { modelLabel } from "../lib/threads/agents";
import type { OpenFileFn } from "../lib/search";
import { workErrorWords } from "../lib/workErrorWords";
import { SelectSessionContext } from "./AgentMarkdown";
import { useOpenAgentDetail } from "./agentDetailContext";
import { inRun, NoticeLine } from "./transcript/NoticeLine";
import { CARD_SHAPE } from "./QuestionCard";
import { Facts } from "./settings/hosts/Facts";
import { useTranscriptHost, useTranscriptSession } from "./transcriptSession";
import { useHostHeld } from "../lib/connection/degraded";
import { useLinkMay } from "../lib/linkMayCore";
import { HeldTip } from "../components/heldTip";
import { cn } from "../lib/cn";

// The gate's notice rides this chunk with the review's (transcript/NoticeRow.tsx).
export { GateCard } from "./GateCard";

type Review = NonNullable<Block["review"]>;

/**
 * A merge review's outcome (shared/review.ts). A settled outcome is one
 * notice line: who reviewed and what it found, the minor findings behind a
 * caret, the review thread on hover. A live hold is the one card: its
 * blocking findings with the file and line to open, then Merge anyway, the
 * person's override.
 */
export function ReviewCard({
  block,
  cwd,
  onOpenFile,
}: {
  block: Block;
  cwd?: string;
  onOpenFile?: OpenFileFn;
}) {
  const review = block.review;
  const openDetail = useOpenAgentDetail();
  const onSelectSession = useContext(SelectSessionContext);
  const [minorOpen, setMinorOpen] = useState(false);
  if (!review) return null;
  const open = openDetail ?? onSelectSession;
  const label = modelLabel(review.provider, review.model);
  const reviewerId = review.reviewerId;
  const openThread = reviewerId && open ? () => open(reviewerId) : null;

  if (review.outcome === "held" && !review.resolved) {
    return <HeldReview review={review} label={label} openThread={openThread} cwd={cwd} onOpenFile={onOpenFile} />;
  }

  // A merge he made over a hold (its settled hold, or the override's own row when the hold is not loaded) keeps the
  // blocking findings he overrode behind its caret, with the minor ones: no other row says them.
  const overridden = review.outcome === "merged-anyway" || review.outcome === "held";
  const folded = overridden ? [...review.blocking, ...review.minor] : review.minor;
  const which = overridden && review.blocking.length ? "findings" : "minor findings";
  // Merged here and the push failed: the line says where the work is, under the failed mark, as a landing's row does.
  const unpushed = overridden && !!review.unpushed;
  // A review that never reported is over: the muted stopped glyph, never Queued's dashed ring.
  const glyph = <StatusMark state={unpushed ? "failed" : review.outcome === "timeout" || review.outcome === "failed" ? "stopped" : "done"} word={false} />;
  return (
    <Collapsible open={minorOpen} onOpenChange={setMinorOpen}>
      <NoticeLine
        glyph={glyph}
        lead={unpushed ? "Merged but not pushed" : leadOf(review.outcome, label)}
        details={unpushed ? [`${review.branch} into ${review.target}`, `over ${plural(review.blocking.length, "blocking finding")}`] : detailOf(review)}
        // Every settled line wraps: its words are the verdict ("2 minor", "merged without it"), never cut away in a narrow column.
        wrap
        fold={folded.length ? { open: minorOpen, label: `${minorOpen ? "Hide" : "Show"} ${which}` } : undefined}
        actions={
          openThread ? (
            <Button variant="ghost" size="xs" className="-my-0.5 text-muted-foreground hover:text-foreground" onClick={openThread}>
              Review thread
            </Button>
          ) : undefined
        }
      >
        {folded.length ? <FindingList findings={folded} cwd={cwd} onOpenFile={onOpenFile} /> : null}
      </NoticeLine>
    </Collapsible>
  );
}

/** The live hold: the one review card. */
function HeldReview({
  review,
  label,
  openThread,
  cwd,
  onOpenFile,
}: {
  review: Review;
  label: string;
  openThread: (() => void) | null;
  cwd?: string;
  onOpenFile?: OpenFileFn;
}) {
  const sessionId = useTranscriptSession();
  // D5: the override goes to the thread's host. Held while it is away; not offered to a key that may not approve.
  const host = useTranscriptHost();
  const held = useHostHeld(host);
  const mayOverride = useLinkMay(host ?? "", "review.override");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minorOpen, setMinorOpen] = useState(false);
  const blocking = review.blocking.length;
  const minor = review.minor.length;

  const merge = async () => {
    if (!sessionId || pending) return;
    setPending(true);
    setError(null);
    try {
      await mergeAnyway(sessionId, review.runId);
    } catch (err) {
      setError(mergeErrorWords(err));
      setPending(false);
    }
  };

  return (
    <div data-slot="review-hold" className={`${CARD_SHAPE} min-w-0 border border-border bg-card font-sans text-[13px]`}>
      {/* Grounded: the glyph 8px from the title, and the verdict under the title on its edge, never beside it in another weight
          (in a narrow column it wrapped beside the reviewer's name and started above it). */}
      <div data-review-head className="flex min-w-0 items-start gap-2 leading-5">
        <span className="flex h-5 shrink-0 items-center">
          <StatusMark state="waiting" word={false} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="min-w-0 font-medium text-foreground">Reviewed by {label}</span>
          <Facts parts={[plural(blocking, "blocking finding"), "merge held"]} className="text-muted-foreground" />
        </span>
      </div>
      <FindingList findings={review.blocking} cwd={cwd} onOpenFile={onOpenFile} className="mt-3" strong />
      {minor ? (
        <Collapsible open={minorOpen} onOpenChange={setMinorOpen} className="mt-3">
          <CollapsibleTrigger
            render={<Button variant="ghost" size="xs" className="-ml-2 text-muted-foreground hover:text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-foreground/7" />}
          >
            {plural(minor, "minor finding")}
            <ChevronRight aria-hidden className={cn("ms-1 size-3", DISCLOSURE_CHEVRON, minorOpen && "rotate-90")} />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <FindingList findings={review.minor} cwd={cwd} onOpenFile={onOpenFile} className="pt-2" />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
        {mayOverride ? (
          <HeldTip held={held}>
            <Button size="sm" disabled={pending || !sessionId || !!held} onClick={merge}>
              <BusyLabel busy={pending} label="Merge anyway" busyLabel="Merging…" />
            </Button>
          </HeldTip>
        ) : null}
        {openThread ? (
          <Button variant="ghost" size="sm" onClick={openThread}>
            Review thread
          </Button>
        ) : null}
        {error ? <span className="min-w-0 text-xs text-destructive">{error}</span> : null}
      </div>
    </div>
  );
}

/** A refused Merge anyway in his words: a known refusal as `workErrorWords` says it, else one fixed line. */
export function mergeErrorWords(err: unknown): string {
  return workErrorWords(err, { write: true }) || "Merge anyway did not go through. Try again.";
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function leadOf(outcome: Review["outcome"], label: string): string {
  switch (outcome) {
    case "pass":
    case "held":
      return `Reviewed by ${label}:`;
    case "timeout":
      return `Review by ${label} timed out:`;
    case "failed":
      return `Review by ${label} did not run:`;
    case "merged-anyway":
      return "Merged anyway";
    case "skipped":
      return "Merged";
  }
}

/** The settled line's details, each its own part. */
export function detailOf(review: Review): string[] {
  const blocking = review.blocking.length;
  const minor = review.minor.length;
  const minorText = minor ? `${minor} minor` : "";
  const parts = (() => {
    switch (review.outcome) {
      case "pass":
        return ["no blocking findings", minorText];
      case "held":
        return [plural(blocking, "blocking finding"), minorText, review.resolved ? "merged anyway" : "merge held"];
      case "timeout":
        return [review.minutes ? `after ${review.minutes} min` : "", "merged without it"];
      case "failed":
        return [review.reason ?? "", "merged without it"];
      case "merged-anyway":
        return [`over ${plural(blocking, "blocking finding")}`];
      case "skipped":
        return [review.reason ?? ""];
    }
  })();
  return parts.filter(Boolean);
}

/** The findings as rows: the place to open, the claim, the failure. */
function FindingList({
  findings,
  cwd,
  onOpenFile,
  className,
  strong = false,
}: {
  findings: ReviewFinding[];
  cwd?: string;
  onOpenFile?: OpenFileFn;
  className?: string;
  strong?: boolean;
}) {
  return (
    <ol className={`flex min-w-0 flex-col gap-3 ${className ?? ""}`}>
      {findings.map((f, i) => {
        const where = `${f.file}${f.line ? `:${f.line}` : ""}`;
        // The file's name and line on screen; its path only in the tooltip.
        const shown = `${f.file.split("/").pop() || f.file}${f.line ? `:${f.line}` : ""}`;
        const path = cwd && !f.file.startsWith("/") ? `${cwd.replace(/\/$/, "")}/${f.file}` : f.file;
        // One comma sentence: "Plausible, <how it fails>", the reviewer's sentence set into it.
        const detailLine = f.verdict === "PLAUSIBLE" ? ["Plausible", f.failure_scenario ? inRun(f.failure_scenario) : ""].filter(Boolean).join(", ") : (f.failure_scenario ?? "");
        return (
          <li key={`${where}:${i}`} className="flex min-w-0 flex-col items-start">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={!onOpenFile}
                    className="-ml-2 h-5 max-w-full font-mono text-xs font-normal text-muted-foreground after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-[''] hover:text-foreground"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenFile?.(path, f.line ? { line: f.line } : undefined);
                    }}
                  />
                }
              >
                <span className="truncate">{shown}</span>
              </TooltipTrigger>
              <TooltipContent>{path}</TooltipContent>
            </Tooltip>
            <span className={`min-w-0 break-words text-[13px] ${strong ? "text-foreground" : "text-muted-foreground"}`}>{f.summary}</span>
            {/* Grounded: the reviewer's doubt leads the line under the summary, on its edge, never trailing it in a smaller face. */}
            {detailLine ? <span data-finding-detail className="mt-0.5 min-w-0 break-words text-xs text-muted-foreground">{detailLine}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
