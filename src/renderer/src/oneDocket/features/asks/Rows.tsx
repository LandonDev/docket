import { memo, type ReactNode } from "react";
import { timesWords, type Ask, type AskPicture, type AskPlace, type AskRelease, type AskThread } from "@shared/askList";
import { Button } from "../../../components/ui/button";
import { ItemButton } from "../../../components/ui/item";
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../../components/ui/press";
import { STATUS_COLUMN, StatusMark } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { askName, proposalWords, STATE_MARK, sinceWords } from "./words";
import "./asks.css";

/** What the page is given to draw the parts that belong to the window around it: a workspace's mark and name, a picture a host keeps. */
export type AskParts = {
  /** A workspace's own mark, by its key; nothing where the window does not know it. */
  mark(place: AskPlace): ReactNode;
  /** The workspace's name as its tab says it. */
  nameOf(place: AskPlace): string;
  picture(picture: AskPicture, alt: string, small: boolean): ReactNode;
  /** The thread's own state, now; nothing for a thread this window cannot see. */
  threadState(thread: AskThread): ReactNode;
};

const CURRENT = "rounded-md aria-[current=true]:bg-muted aria-[current=true]:hover:bg-muted";
const ROW = cn("asks-row min-h-9 px-2 py-1", ROW_HOLDS, CURRENT);

export function AskMark({ ask, detail, className }: { ask: Ask; detail?: ReactNode; className?: string }) {
  const mark = STATE_MARK[ask.state];
  return <StatusMark state={mark.state} still word={mark.word} detail={detail} className={className} />;
}

/** Where an ask belongs: its project in one workspace's list; the workspace's mark, its name and the project across all. */
export function PlaceCell({ ask, all, parts, className }: { ask: Ask; all: boolean; parts: AskParts; className?: string }) {
  const place = ask.place;
  if (!place) return <span data-cell="place" className={className} />;
  const project = place.project?.name;
  return (
    <span data-cell="place" className={cn("flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}>
      {all && parts.mark(place)}
      <span className="truncate">{all ? [parts.nameOf(place), project].filter(Boolean).join(", ") : project}</span>
    </span>
  );
}

function ThreadCell({ ask }: { ask: Ask }) {
  return (
    <span data-cell="thread" className={cn("truncate text-xs text-muted-foreground", ROW_SHOWS)}>
      {ask.thread?.title}
    </span>
  );
}

function Times({ ask }: { ask: Ask }) {
  return (
    <span aria-hidden data-cell="times" className={cn("text-end text-xs font-medium", ROW_SHOWS)}>
      {timesWords(ask.times)}
    </span>
  );
}

type RowProps = { ask: Ask; all: boolean; current: boolean; now: number; parts: AskParts; onOpen: (id: string) => void };

/** An ask not out yet: where it stands, his words, where it belongs, who has it, how often he has said it, since when. */
export const OpenRow = memo(function OpenRow({ ask, all, current, now, parts, onOpen }: RowProps) {
  return (
    <li aria-current={current || undefined} className={ROW}>
      <ItemButton data-row-open="" aria-label={askName(ask)} className={ROW_OPEN} onClick={() => onOpen(ask.id)} />
      <span aria-hidden data-cell="lead" className={cn("flex min-w-0", ROW_SHOWS)}>
        <AskMark ask={ask} className={STATUS_COLUMN} />
      </span>
      <span aria-hidden data-cell="words" data-stack={ask.proposal ? "" : undefined} className={cn("min-w-0", ask.proposal ? "flex flex-col gap-0.5" : "truncate", ROW_SHOWS)}>
        {ask.proposal ? (
          <>
            <span className="truncate">{ask.words}</span>
            <span className="flex min-w-0 gap-1 text-xs">
              <span className="max-w-1/2 shrink-0 truncate font-medium text-warning">
                {proposalWords(ask.proposal)}
                {ask.proposal.why ? ":" : ""}
              </span>
              {ask.proposal.why ? <span className="truncate text-muted-foreground">{ask.proposal.why}</span> : null}
            </span>
          </>
        ) : (
          ask.words
        )}
      </span>
      <PlaceCell ask={ask} all={all} parts={parts} className={ROW_SHOWS} />
      <ThreadCell ask={ask} />
      <Times ask={ask} />
      <span data-cell="end" className={cn("text-end text-xs tabular-nums text-muted-foreground", ROW_SHOWS)}>
        {sinceWords(ask.since, now)}
      </span>
    </li>
  );
});

/** An ask that went out in a release: the picture that proves it first, and Still wrong at the row's end. */
export const ShippedRow = memo(function ShippedRow({ ask, all, current, parts, onOpen, onWrong, newest }: Omit<RowProps, "now"> & { onWrong?: (ask: Ask) => void; /** in its workspace's newest release */ newest: boolean }) {
  return (
    <li aria-current={current || undefined} data-pictured={ask.picture ? "" : undefined} className={cn(ROW, ask.picture && "py-2")}>
      <ItemButton data-row-open="" aria-label={askName(ask)} className={ROW_OPEN} onClick={() => onOpen(ask.id)} />
      <span aria-hidden data-cell="lead" className={cn("min-w-0", ROW_SHOWS)}>
        {ask.picture ? <span className="block aspect-[8/5] w-22 max-w-full overflow-hidden rounded-md">{parts.picture(ask.picture, ask.words, true)}</span> : null}
      </span>
      <span aria-hidden data-cell="words" className={cn("truncate", ROW_SHOWS)}>
        {ask.words}
      </span>
      <PlaceCell ask={ask} all={all} parts={parts} className={ROW_SHOWS} />
      <ThreadCell ask={ask} />
      <Times ask={ask} />
      <span data-cell="end" className="flex justify-end">
        {onWrong ? (
          <Button variant="ghost" size="sm" data-quiet={newest ? undefined : ""} className={cn("-me-2 text-muted-foreground", ROW_CONTROLS)} onClick={() => onWrong(ask)}>
            Still wrong
          </Button>
        ) : null}
      </span>
    </li>
  );
});

/** An ask that was dropped: his words, and under them why. */
export const DroppedRow = memo(function DroppedRow({ ask, all, current, now, parts, onOpen }: RowProps) {
  return (
    <li aria-current={current || undefined} className={ROW}>
      <ItemButton data-row-open="" aria-label={askName(ask)} className={ROW_OPEN} onClick={() => onOpen(ask.id)} />
      <span aria-hidden data-cell="words" data-stack="" className={cn("col-span-2 flex min-w-0 flex-col gap-0.5", ROW_SHOWS)}>
        <span className="truncate">{ask.words}</span>
        {ask.why ? <span className="truncate text-xs text-muted-foreground">{ask.why}</span> : null}
      </span>
      <PlaceCell ask={ask} all={all} parts={parts} className={ROW_SHOWS} />
      <ThreadCell ask={ask} />
      <Times ask={ask} />
      <span data-cell="end" className={cn("text-end text-xs tabular-nums text-muted-foreground", ROW_SHOWS)}>
        {sinceWords(ask.since, now)}
      </span>
    </li>
  );
});

const QUIET = "text-xs font-normal text-muted-foreground";

/**
 * A section's heading on the rows' own columns: its name over the words, and at the end what the end column
 * holds under it (Since, or a release's day). The first heading of the page also names the columns between.
 */
export function SectionHead({ id, name, note, lead, end, columns, all }: { id: string; name: string; note?: string; lead?: ReactNode; end?: string; columns: boolean; all: boolean }) {
  return (
    <div id={id} data-head-row="" className="asks-row scroll-mt-2 items-end border-b border-border px-2 pb-1.5">
      <h3 data-cell="words" className="col-span-2 flex min-w-0 items-center gap-1.5 font-normal">
        {lead}
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-semibold tabular-nums">{name}</span>
          {note ? <span className={QUIET}>{note}</span> : null}
        </span>
      </h3>
      {/* The columns' names are for the eye: a row read aloud says each fact in its own words. */}
      <span aria-hidden data-cell="place" data-head="" className={QUIET}>{columns ? (all ? "Workspace" : "Project") : null}</span>
      <span aria-hidden data-cell="thread" data-head="" className={QUIET}>{columns ? "Thread" : null}</span>
      <span aria-hidden data-cell="times" data-head="" className={cn(QUIET, "text-end")}>{columns ? "Asked" : null}</span>
      <span aria-hidden={end === "Since" || undefined} data-cell="end" className={cn(QUIET, "text-end tabular-nums")}>{end}</span>
    </div>
  );
}

export const releaseId = (release: AskRelease): string => "asks-release-" + (release.place?.key ?? "") + "-" + release.name;
export const backWords = (back: number): string | undefined => (back ? `${back} came back` : undefined);
