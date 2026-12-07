import { useState, type ComponentProps, type ReactNode, type Ref } from "react";
import type { MasterStatus } from "@server/shared/contract-batch";
import { ChevronRight, PanelLeft } from "../../../chrome/icons";
import { Region } from "../../../components/bones";
import { HeldTip } from "../../../components/heldTip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { ItemButton } from "../../../components/ui/item";
import { ROW_PRESS } from "../../../components/ui/press";
import { reveal } from "../../../components/ui/reveal";
import { StatusMark, statusToneClass } from "../../../components/ui/status";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { ageWords, isStale } from "./boardModel";
import { CutTip } from "../../../components/cutTip";

/**
 * The parts of the master board that are not rows (docs/LAYOUT.md
 * "Master"): the head (the master's status in its own words, its age, and
 * the Threads and Timeline switch), a group's heading, a fold's line, and
 * the strip that stands in for the folded board above the composer. The
 * Masters page and the board's actions build on these.
 */

export type BoardMode = "threads" | "timeline";

/** "Updated 2 min ago": muted, amber once the status is stale. */
export function StatusAge({ status, now, className }: { status: Pick<MasterStatus, "at" | "movedAt">; now: number; className?: string }) {
  return (
    <span className={cn("min-w-0 truncate text-xs tabular-nums", isStale(status, now) ? statusToneClass("waiting") : "text-muted-foreground", className)} data-status-age data-stale={isStale(status, now) || undefined}>
      Updated {ageWords(now - status.at)}
    </span>
  );
}

/** The master's own words, the board's largest text: the transcript's 14px on 22px (`line`: a row's 13px, for the strip above the composer). */
export function StatusWords({ text, size = "prose", className, ref, ...props }: { text: string; size?: "line" | "prose"; className?: string; ref?: Ref<HTMLSpanElement> } & Omit<ComponentProps<"span">, "children">) {
  return (
    // The rest are a tooltip trigger's (CutTip), where the words themselves are the trigger.
    <span ref={ref} {...props} className={cn("block min-w-0 text-foreground", size === "line" ? "text-[13px] leading-5" : "text-sm leading-[22px] text-pretty", className)} data-status-words>
      {text}
    </span>
  );
}

/** The switch between the board's two readings. */
export function ModeSwitch({ mode, onMode }: { mode: BoardMode; onMode: (mode: BoardMode) => void }) {
  return (
    <Tabs value={mode} onValueChange={(value) => onMode(value as BoardMode)} className="shrink-0">
      <TabsList aria-label="Board view" className="relative bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-6">
        <TabsIndicator className="bg-foreground/7" />
        <TabsTrigger value="threads" className={cn("h-6 px-2 text-xs", TABS_PILL_TRIGGER)}>
          Threads
        </TabsTrigger>
        <TabsTrigger value="timeline" className={cn("h-6 px-2 text-xs", TABS_PILL_TRIGGER)}>
          Timeline
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

const SAMPLE_STATUS = "Four of nine have landed and the gate runs on the merged tree. Nothing needs you.";

/**
 * The board's head: the status sentence, its age, and the switch. Two lines
 * at every width. From 32rem the sentence takes up to two lines beside the
 * switch and the age under it; narrower, it is one line over them. A cut
 * sentence is whole in its tooltip, and a press on it opens the timeline,
 * where every status is written out. A stale status keeps its words: the
 * age turns amber and Ask sends the master for a new one. `both` is the
 * wide board, which shows the timeline beside the rows and needs no switch.
 * Before the first answer the sentence is bones; a board no read answered
 * for says so, with Retry.
 */
export function StatusHead({
  status,
  now,
  mode,
  both = false,
  onMode,
  onAsk,
  held = null,
  loaded = true,
  failed = false,
  onRetry,
}: {
  status: MasterStatus | null;
  now: number;
  mode: BoardMode;
  /** The timeline shows beside the rows: no switch. */
  both?: boolean;
  onMode: (mode: BoardMode) => void;
  /** Ask the master for a new status (a stale one); absent for a key that may not send. */
  onAsk?: () => Promise<unknown>;
  /** The master's host away: Ask is held, this its tooltip. */
  held?: string | null;
  /** False until the board's first answer. */
  loaded?: boolean;
  /** No read of the batch answered. */
  failed?: boolean;
  onRetry?: () => Promise<void>;
}) {
  const stale = !!status && isStale(status, now);
  const [asking, setAsking] = useState(false);
  const ask = () => {
    if (asking || !onAsk) return;
    setAsking(true);
    void onAsk()
      .catch(() => undefined)
      .finally(() => setAsking(false));
  };
  const CLAMP = "line-clamp-2 @max-[32rem]/head:line-clamp-1";
  const words = (text: string) => (
    <CutTip text={text}>
      {both ? (
        <StatusWords text={text} className={cn(CLAMP, "max-w-[768px]")} />
      ) : (
        // One press, the words its label: it opens the timeline, where a cut sentence is whole.
        <ItemButton size="xs" onClick={() => onMode("timeline")} className={cn("-mx-2 -my-1 block w-[calc(100%+1rem)] min-w-0 rounded-md border-0 px-2 py-1", ROW_PRESS)} data-status-press>
          <StatusWords text={text} className={CLAMP} />
        </ItemButton>
      )}
    </CutTip>
  );
  return (
    <div className="@container/head shrink-0 border-b border-border px-3 py-2" data-status-head data-stale={stale || undefined}>
      {loaded && failed ? (
        <BoardReadFailed onRetry={onRetry} />
      ) : (
        <div className="flex min-w-0 items-start gap-3 @max-[32rem]/head:flex-col @max-[32rem]/head:items-stretch @max-[32rem]/head:gap-1">
          <Region loading={!loaded} label="Loading the status" className="min-w-0 flex-1" bones={() => <StatusWords text={SAMPLE_STATUS} className="line-clamp-2 @max-[32rem]/head:line-clamp-1" />}>
            {!loaded ? null : status?.line ? (
              words(status.line)
            ) : (
              <StatusWords text="No status yet" className="text-muted-foreground" />
            )}
          </Region>
          {/* Beside the words: the switch over the age. Under them, in a narrow board: the age, then the switch at the line's end. */}
          <div className="flex shrink-0 flex-col items-end gap-1 @max-[32rem]/head:flex-row-reverse @max-[32rem]/head:items-center @max-[32rem]/head:justify-between @max-[32rem]/head:gap-2">
            {both ? null : <ModeSwitch mode={mode} onMode={onMode} />}
            {loaded && status?.line ? (
              <span className="flex h-4 min-w-0 items-center gap-2">
                <StatusAge status={status} now={now} />
                {stale && onAsk ? (
                  <HeldTip held={held}>
                    <Tooltip>
                      <TooltipTrigger
                        render={<Button variant="secondary" size="xs" className="-my-0.5 h-5 shrink-0" onClick={ask} disabled={asking || !!held} aria-busy={asking || undefined} aria-label="Ask for an update" data-ask />}
                      >
                        <BusyLabel busy={asking} label="Ask" />
                      </TooltipTrigger>
                      <TooltipContent>Ask for an update</TooltipContent>
                    </Tooltip>
                  </HeldTip>
                ) : null}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

/** No read of the batch answered: one red line with Retry (DESIGN "Loading and empty states"); Retry spins until its read settles. */
function BoardReadFailed({ onRetry }: { onRetry?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const retry = () => {
    if (busy || !onRetry) return;
    setBusy(true);
    void onRetry().finally(() => setBusy(false));
  };
  return (
    <div className="flex min-h-6 items-center gap-2" data-board-read-failed>
      <span role="alert" className="min-w-0 flex-1 text-xs text-destructive">
        Couldn't load the batch
      </span>
      {onRetry ? (
        <Button variant="ghost" size="xs" className="-me-2 shrink-0" onClick={retry} disabled={busy} aria-busy={busy || undefined}>
          <BusyLabel busy={busy} label="Retry" />
        </Button>
      ) : null}
    </div>
  );
}

/** The heading's press takes no pointer until it shows (`overlay`): a click on the heading's bare end sends nothing. */
const HEADING_REVEALS = reveal("", { overlay: true });

/** A group's heading: the state's word once, no count. 32px with its words on the last 16px (the first 28px); the list
 *  keeps the current one at its top. `action`: the group's own press, at the line's end on the board's right edge,
 *  shown while the pointer is on the heading or the keyboard on the press (Working's End review and land). */
export function GroupHeading({ label, first = false, id, action }: { label: string; first?: boolean; id?: string; action?: ReactNode }) {
  const box = cn("flex items-end bg-background px-2 pb-1 text-xs leading-4 font-medium text-muted-foreground", first ? "h-7" : "h-8");
  if (!action)
    return (
      <h3 className={box} data-group-header={id}>
        {label}
      </h3>
    );
  return (
    // Named by its word alone: the press inside is its own control, not part of the heading's name.
    <h3 className={cn("group", box)} aria-label={label} data-group-header={id}>
      <span className="min-w-0 flex-1">{label}</span>
      {/* A 24px press on a 16px line: 4px of its own above and under; its word ends on the clock column's edge. */}
      <span className={cn("-my-1 -me-2 flex shrink-0", HEADING_REVEALS)} data-group-action>
        {action}
      </span>
    </h3>
  );
}

/** What a group folds away, one quiet line on the rows' grid: "64 earlier", "57 more in the queue". */
export function FoldLine({ label, open, onToggle, name }: { label: string; open: boolean; onToggle: () => void; name?: string }) {
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-expanded={open}
      onClick={onToggle}
      className="grid h-7 w-full grid-cols-[16px_1fr] justify-start gap-x-2 px-2 text-left font-normal text-muted-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-foreground/7"
      data-fold={name}
    >
      <span className="flex justify-center">
        <ChevronRight aria-hidden className={cn("size-3", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      </span>
      <span className="tabular-nums">{label}</span>
    </Button>
  );
}

/**
 * The folded board, above the composer: the status on one line with its
 * age ("No status yet" before the master wrote one), and under it what
 * needs him by name, in amber by its word alone. The whole strip is one
 * press that brings the board back; the button at its end says so. It is
 * drawn whatever it has to say: nothing else can bring the board back.
 */
export function StatusStrip({ status, needs, now, onShow }: { status: MasterStatus | null; needs: string; now: number; onShow: () => void }): ReactNode {
  // Always drawn while the board is folded: with the board's header gone, this is the one way back.
  return (
    <div className="mb-1 flex items-start gap-1" data-status-strip>
      <ItemButton size="xs" onClick={onShow} className={cn("-ms-1.5 min-w-0 flex-1 flex-col flex-nowrap items-stretch gap-0.5 rounded-md border-0 px-1.5 py-1", ROW_PRESS)} data-strip-press>
        {status?.line ? (
          <span className="flex min-w-0 items-baseline gap-2">
            <StatusWords text={status.line} size="line" className="flex-1 truncate" />
            <StatusAge status={status} now={now} className="shrink-0" />
          </span>
        ) : (
          <StatusWords text="No status yet" size="line" className="text-muted-foreground" />
        )}
        {needs ? <StatusMark state="waiting" detail={needs} className="h-4 min-w-0" data-strip-needs /> : null}
      </ItemButton>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Show the board" className="mt-1 shrink-0" onClick={onShow} />}>
          <PanelLeft />
        </TooltipTrigger>
        <TooltipContent>Show the board</TooltipContent>
      </Tooltip>
    </div>
  );
}
