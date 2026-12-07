import { memo, useMemo } from "react";
import { MessageSquare } from "../../../chrome/icons";
import { Region } from "../../../components/bones";
import { BusyLabel, Button } from "../../../components/ui/button";
import { ItemButton } from "../../../components/ui/item";
import { ROW_PRESS } from "../../../components/ui/press";
import { StatusMark } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { timelineDays, timelineLines, type TimelineLine } from "./timelineModel";
import type { TimelineState } from "./useTimeline";
import { CutTip } from "../../../components/cutTip";

/**
 * The master's timeline (docs/LAYOUT.md "Master"): newest first under day
 * headings, each line led by its time in the app's clock. A status is the
 * master's sentence as it wrote it, two lines at most and whole on hover;
 * a fact is one line, its word in its tone and what it was about after it:
 * Landed, a step that passed or failed, Failed, Limit, You. A fact about a
 * thread the board still lists opens that thread. "You left" marks where he turned Away on, with
 * what happened since above it. The list ends in Earlier while older pages
 * exist. Its first read is bones; a read that never answered says so.
 */

/** The time's column, then the line: every line of the timeline on one grid. */
const TIME_COLUMN = "grid grid-cols-[60px_1fr] gap-x-2 px-2";

function Stamp({ at }: { at: number }) {
  return <time className="text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums">{clockTime(at)}</time>;
}

/** One thing that happened: its time, then its word in its tone and what it was about. */
const Fact = memo(function Fact({ line, onOpen, opens }: { line: Extract<TimelineLine, { kind: "fact" }>; onOpen?: (sessionId: string) => void; opens: boolean }) {
  const body = (
    <>
      <Stamp at={line.at} />
      <span className="flex h-5 min-w-0 items-center">
        <CutTip text={line.detail}>
          {/* A landing's title is the news, so it reads in the foreground after the quiet word. */}
          <StatusMark state={line.state} word={line.word} detail={line.detail || undefined} className={cn("min-w-0", line.word === "Landed" && "**:data-[slot=status-detail]:text-foreground")} />
        </CutTip>
      </span>
    </>
  );
  const open = line.sessionId && onOpen && opens ? line.sessionId : null;
  if (!open) return <div className={cn(TIME_COLUMN, "py-0.5")} data-event={line.state}>{body}</div>;
  return (
    <ItemButton size="xs" onClick={() => onOpen?.(open)} className={cn(TIME_COLUMN, "items-start gap-y-0 rounded-md border-0 py-0.5", ROW_PRESS)} data-event={line.state}>
      {body}
    </ItemButton>
  );
});

const Line = memo(function Line({ line, onOpen, opens = false }: { line: TimelineLine; onOpen?: (sessionId: string) => void; opens?: boolean }) {
  if (line.kind === "fact") return <Fact line={line} onOpen={onOpen} opens={opens} />;
  if (line.kind === "you")
    return (
      <div className={cn(TIME_COLUMN, "py-0.5")} data-event="you">
        <Stamp at={line.at} />
        {/* His own message, on the status mark's grid: glyph, word, what he said. */}
        <span className="inline-flex h-5 min-w-0 items-baseline gap-2 text-xs text-foreground">
          <span className="grid size-3.5 shrink-0 place-items-center self-center">
            <MessageSquare aria-hidden className="size-3.5" />
          </span>
          <span className="shrink-0 font-medium">You</span>
          <CutTip text={line.text}>
            <span className="-ms-1 min-w-0 truncate">{line.text}</span>
          </CutTip>
        </span>
      </div>
    );
  if (line.kind === "left")
    return (
      <div className={cn(TIME_COLUMN, "items-center py-1")} data-event="left">
        <Stamp at={line.at} />
        <span className="flex min-w-0 items-center gap-2 ps-[22px] text-xs font-medium text-muted-foreground">
          <span className="shrink-0">You left</span>
          <span aria-hidden className="h-px min-w-0 flex-1 bg-border" />
        </span>
      </div>
    );
  return (
    <div className={cn(TIME_COLUMN, "py-1")} data-event="status">
      <Stamp at={line.at} />
      {/* Past the facts' glyph slot (14px and its 8px), so words and sentences share one edge. */}
      <CutTip text={line.text}>
        <span className="line-clamp-2 min-w-0 ps-[22px] text-[13px] leading-5 text-pretty text-foreground">{line.text}</span>
      </CutTip>
    </div>
  );
});

const SAMPLE: TimelineLine[] = [
  { kind: "fact", key: "s1", at: 0, state: "done", word: "Landed", detail: "Design tokens" },
  { kind: "you", key: "s2", at: 0, text: "Use Opus for the review rounds" },
  { kind: "status", key: "s3", at: 0, text: "Eight threads are started, two at a time. The first gate passed and nothing needs you." },
  { kind: "fact", key: "s4", at: 0, state: "done", word: "Gate passed", detail: "in 4m 12s" },
];

export function Timeline({
  state,
  shownAt,
  now,
  onEarlier,
  onRetry,
  onOpen,
  openable,
  className,
}: {
  state: TimelineState;
  /** The status the board's head shows: not said again here. */
  shownAt?: number | null;
  now: number;
  onEarlier: () => void;
  onRetry: () => void;
  /** Open the thread a fact is about. */
  onOpen?: (sessionId: string) => void;
  /** The threads a fact may open, by the id the fact carries: one about any other thread is plain text. Absent, every fact about a thread opens it. */
  openable?: { has(sessionId: string): boolean };
  className?: string;
}) {
  const { pages, loading, failed, busy } = state;
  const days = useMemo(() => timelineDays(timelineLines(pages.entries, { shownAt, now }), now), [pages, shownAt, now]);
  return (
    <div className={cn("flex flex-col", className)} data-timeline>
      <Region
        loading={loading}
        label="Loading the timeline"
        bones={() => (
          <section>
            <DayHeading label="Today" first />
            {SAMPLE.map((line) => (
              <Line key={line.key} line={line} />
            ))}
          </section>
        )}
      >
        {loading ? null : failed ? (
          <div className="flex min-h-7 items-center gap-2 px-2" data-timeline-failed>
            <span role="alert" className="min-w-0 flex-1 text-xs text-destructive">
              Couldn't load the timeline
            </span>
            <Button variant="ghost" size="xs" className="shrink-0" onClick={onRetry}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            {days.length === 0 && pages.before == null ? (
              <p className="px-2 py-1 text-xs text-muted-foreground" data-timeline-empty>
                Nothing has happened yet
              </p>
            ) : null}
            {days.map((day, i) => (
              <section key={day.label} data-day={day.label}>
                <DayHeading label={day.label} first={i === 0} />
                {day.lines.map((line) => (
                  <Line key={line.key} line={line} onOpen={onOpen} opens={line.kind === "fact" && !!line.sessionId && (openable ? openable.has(line.sessionId) : true)} />
                ))}
              </section>
            ))}
            {/* While older pages remain, whatever shows: a page may hold only what the timeline leaves out. */}
            {pages.before != null ? (
              <Button variant="ghost" size="xs" className="mt-1 ms-[60px] w-fit font-normal text-muted-foreground" onClick={onEarlier} disabled={busy} aria-busy={busy || undefined} data-earlier>
                <BusyLabel busy={busy} label="Earlier" />
              </Button>
            ) : null}
          </>
        )}
      </Region>
    </div>
  );
}

/** A day's heading, kept at the timeline's top while its lines pass under it. */
function DayHeading({ label, first = false }: { label: string; first?: boolean }) {
  return <h3 className={cn("sticky top-0 z-10 flex items-end bg-background px-2 pb-1 text-xs leading-4 font-medium text-muted-foreground", first ? "h-7" : "h-8")}>{label}</h3>;
}
