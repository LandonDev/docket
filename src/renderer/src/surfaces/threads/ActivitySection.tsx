import { memo, useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { TaskLog } from "@server/shared/contract";
import { sessionStore } from "../../lib/tcserver/store";
import { loadToast } from "../../components/ui/toaster";
import { useLinkMay } from "../../lib/linkMayCore";
import { useHostHeld } from "../../lib/connection/degraded";
import { HeldTip } from "../../components/heldTip";
import { Button } from "@renderer/components/ui/button";
import { Item, ItemActions, ItemButton, ItemContent, ItemMedia } from "@renderer/components/ui/item";
import { ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "@renderer/components/ui/press";
import { ToggleGroup, ToggleGroupItem } from "@renderer/components/ui/toggle-group";
import { TruncateTip, useTruncated } from "@renderer/components/tip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { cn } from "@renderer/lib/cn";
import { Bot, Clock, Eye, Globe, Laptop, Layers, Square, SquareMousePointer, Terminal, Workflow } from "../../chrome/icons";
import { usePaneVisible } from "../../hooks/paneVisibility";
import { activityPick, leadRow, pickedRow, rowFact, rowStale, sourceOf, stopActivity, useActivity, useActivityPick, useLogFallback, type ActivityKind, type ActivityRow, type RowFact } from "../../lib/activity";
import { devPane } from "../../lib/devPane";
import { taskLog } from "../../lib/tcserver/commands";
import type { SessionMeta } from "../../lib/tcserver/types";
import { minuteAge } from "../../lib/duration";
import { useSlowClock } from "../../lib/turnClock";
import { terminalChunk } from "../chunks";
import type { RunConsoleSource } from "../RunConsole";
import { SurfaceSkeleton } from "../SurfaceSkeleton";
import { ComputerLines } from "./ComputerLines";

/**
 * The right panel's Activity section: what a thread is running, whether it
 * is alive, and what it prints (docs/agents/background-work-and-watching.md
 * "What a thread is running"; docs/DESIGN.md "Panels"). No heading, no card.
 *
 * One thing running, the one the thread's own line names (nine waits in
 * ten): no list. Where its output is read from, Find, Copy and Stop sit on
 * the output's own row, and the output fills the section. Its one fact shows
 * only when the moving output cannot say it (quiet, never started, or last
 * printed a while ago): the thread's line already has the count.
 *
 * Several things: a row each, the output of the chosen one under them. A
 * command or a monitor says under its name the one fact the host has seen
 * of its life ("Last output 4m ago", "Watches gate.log", and the count its
 * tool printed), in amber only when it has gone quiet past what is normal
 * for it or never started; what just ended says how ("Failed 3m ago", red)
 * and stays a few minutes, its output still there to read. The row the
 * thread's line names is chosen until the reader presses another; a press
 * on a command picks it, never folds it, and a press on the thread's line
 * picks the item the line names. A dev server opens the dev servers
 * pane; a computer session this desktop cannot draw says its window and app
 * and the tier of its last action, and opens in place onto what it waits on
 * (ComputerLines). A session it can draw is the Computer section's and has
 * no row here; subagents are the Agents section's alone.
 *
 * Nothing here moves: a row comes and goes when its push says so, an age is
 * whole minutes on the half-minute clock, and the output is the only thing
 * that grows.
 */

const GLYPH: Record<ActivityKind, ComponentType<{ className?: string }>> = {
  shell: Terminal,
  monitor: Eye,
  agent: Bot,
  workflow: Workflow,
  cron: Clock,
  other: Clock,
  batch: Layers,
  dev: Globe,
  mac: Laptop,
  computer: SquareMousePointer,
};

const FACT_TONE: Record<RowFact["tone"], string> = {
  muted: "text-muted-foreground",
  warning: "text-warning",
  danger: "text-destructive",
};

/** The output console: xterm, in the terminal's chunk, loaded when a row with output is first shown. */
const RunConsole = terminalChunk.surface("RunConsole", <SurfaceSkeleton kind="terminal" label="Loading the output" />);

type ConsoleProps = {
  source: RunConsoleSource;
  active: boolean;
  onOwn?: () => void;
  dated?: number;
  datedFrom?: string;
  lead?: ReactNode;
  trailing?: ReactNode;
  read?: (sessionId: string, taskId: string, from?: number, source?: number) => Promise<TaskLog>;
};

export function ActivitySection({ threadId }: { threadId: string }) {
  const { rows, meta } = useActivity(threadId);
  // D5: Stop asks the thread's host (session.stopTask, devServer.stop: operate); a key that may not has no Stop.
  const host = sessionStore.environmentOf(threadId);
  const mayStop = useLinkMay(host ?? "", "session.stopTask");
  // Round 2: one read of the host's link for the section, handed to each row's Stop (no subscription per row).
  const held = useHostHeld(host);
  const shown = useMemo(() => (mayStop ? rows : rows.map((row) => (row.stop ? { ...row, stop: undefined } : row))), [rows, mayStop]);
  if (!meta) return null;
  return <ActivityRows threadId={threadId} rows={shown} meta={meta} held={held} />;
}

/** The rows and the chosen one's output, given the join (ActivitySection; tests). */
export const ActivityRows = memo(function ActivityRows({
  threadId,
  rows,
  meta,
  initialOpen = null,
  readLog = taskLog,
  held = null,
  Console = RunConsole,
  at,
}: {
  threadId: string;
  rows: ActivityRow[];
  /** The thread's host away (D5): every Stop is held, this its tooltip. */
  held?: string | null;
  meta: Pick<SessionMeta, "status" | "background"> & Partial<Pick<SessionMeta, "busyWith">>;
  /** The row chosen at mount (a fixture's), in place of the one the thread's line names. */
  initialOpen?: string | null;
  readLog?: typeof taskLog;
  /** The console drawn for the chosen row (a test's stand-in for xterm). */
  Console?: ComponentType<ConsoleProps>;
  /** A fixed clock (a fixture). */
  at?: number;
}) {
  const shown = usePaneVisible();
  const ticking = useSlowClock(at === undefined && shown && rows.length > 0);
  const now = at ?? ticking;
  // The reader's pick, kept for the thread (lib/activity.ts `activityPick`): a row's press, or the thread's line's.
  const picked = useActivityPick(threadId) ?? (initialOpen ? { key: initialOpen } : null);
  // A computer row's lines, open in place.
  const [linesKey, setLinesKey] = useState<string | null>(initialOpen);
  // Which of an item's sources its console reads, by the item (its call, else its task): the choice holds when its
  // row changes, a command moving to the background or ending.
  const [sources, setSources] = useState<Record<string, number>>({});
  const itemOf = (row: ActivityRow): string => row.callId ?? row.taskId ?? row.key;
  const lead = leadRow(rows, meta.busyWith?.item);
  // What the reader was shown stays when it ends: its row is then the ended one of the same item, and the output
  // they were reading does not give way to another row's because the command finished. It gives way when the
  // thread's line names something new, or the reader picks.
  const [reading, setReading] = useState<{ key: string; taskId?: string; callId?: string } | null>(null);
  const same = (r: ActivityRow): boolean => !!reading && ((!!reading.taskId && r.taskId === reading.taskId) || (!!reading.callId && r.callId === reading.callId));
  const kept = reading && !rows.some((r) => !r.ended && same(r)) ? rows.find((r) => !!r.ended && r.open === "log" && same(r)) : undefined;
  const named = meta.busyWith?.item ? rows.find((r) => r.taskId === meta.busyWith?.item && !r.ended) : undefined;
  const chosen = pickedRow(rows, picked) ?? named ?? kept ?? lead;
  if (chosen && chosen.open === "log" && reading?.key !== chosen.key) setReading({ key: chosen.key, ...(chosen.taskId ? { taskId: chosen.taskId } : {}), ...(chosen.callId ? { callId: chosen.callId } : {}) });
  // The one thing the thread's line names, and nothing else: its row would say the line again.
  const alone = rows.length === 1 && !!chosen && !chosen.ended && chosen.taskId === meta.busyWith?.item;

  const activate = (row: ActivityRow): void => {
    if (row.open === "log") activityPick.set(threadId, { key: row.key, ...(row.callId ? { callId: row.callId } : {}) });
    else if (row.open === "lines") setLinesKey(linesKey === row.key ? null : row.key);
    else if (row.open === "dev") devPane.open(row.devKey);
  };

  // The place meant (his pick, else the host's), and whether "Output" stands in for it: the host read the item's own
  // output in place of that log, and until it is back his pick stays his (lib/activity.ts `useLogFallback`).
  const meant = chosen ? sourceOf(chosen, sources[itemOf(chosen)]) : null;
  const { standIn, fall, clear } = useLogFallback({
    sessionId: threadId,
    taskId: chosen?.taskId,
    item: chosen ? itemOf(chosen) : null,
    opens: chosen ? chosen.opens ?? 0 : null,
    index: meant && !meant.own ? meant.index : undefined,
    active: shown,
    read: readLog,
  });
  const picks = chosen && meant ? (standIn ? sourceOf(chosen, (chosen.sources?.length ?? 1) - 1) : meant) : null;
  const fact = chosen ? rowFact(chosen, now) : null;
  const several = !!chosen?.sources && chosen.sources.length > 1;
  // Alone, the item has no row. Its Stop stands on the output's own row. Its one fact shows only when the output
  // under it cannot say it: it has gone quiet, never started, or last printed a while ago. While it prints, the
  // thread's line has the count and the output is moving in front of the reader. The fact stands on the output's
  // row, or on a line over it when that row holds the choice of where the output is read from.
  const said = alone && fact && !fact.fresh ? fact : null;
  // Whether anything on screen says when the item last printed: its row (every row but a lone item's, which has
  // none), or the lone item's fact over its output. Alone and printing, the thread's line gives a count and no
  // time, so nothing dates the log and the console says its write time itself.
  const timed = !alone || !!said;
  const output =
    chosen && chosen.taskId && picks ? (
      <Console
        // One console per item and source: another starts clean.
        key={`${chosen.callId ?? chosen.taskId}:${picks.index}`}
        source={{ sessionId: threadId, taskId: chosen.taskId, ...(picks.own ? {} : { source: picks.index }), command: chosen.detail ?? null }}
        active={shown}
        read={readLog}
        // The host read its own output in place of the log asked for: "Output" stands in for that log, shown as
        // chosen, and the reader's own pick stays his.
        onOwn={fall}
        // What its row or its fact says of its last output, while it runs: the console dates the log only where
        // that is another time, and always where nothing on screen says one.
        dated={chosen.ended || !timed ? undefined : chosen.life?.lastOutputAt}
        datedFrom={chosen.ended || !timed ? undefined : chosen.life?.lastFrom}
        trailing={alone ? <StopButton row={chosen} held={held} /> : null}
        lead={
          alone && !several ? (
            said ? <Fact fact={said} /> : null
          ) : chosen.sources && several ? (
            <ToggleGroup
              aria-label="Output from"
              size="xs"
              spacing={0.5}
              value={[String(picks.index)]}
              onValueChange={(next) => {
                const to = (next as string[])[0];
                if (to === undefined) return;
                const item = itemOf(chosen);
                setSources((prev) => ({ ...prev, [item]: Number(to) }));
                // A press is his fresh word: the place he pressed is read again, whatever fell before.
                clear();
              }}
              className="-ms-1.5 w-auto min-w-0"
            >
              {chosen.sources.map((name, i) => (
                <ToggleGroupItem key={name + i} value={String(i)} className="min-w-0 shrink px-1.5 font-normal">
                  <span className="truncate">{name}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null
        }
      />
    ) : null;

  // No TooltipProvider round the scroller: each row's one Stop keeps its own delay.
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="activity-section">
      {alone ? null : (
        <div className={cn("overflow-x-hidden overflow-y-auto", output ? "max-h-[45%] shrink-0 border-b border-border" : "min-h-0 flex-1")} data-slot="activity-scroller">
          <div className={cn("flex flex-col px-1 pt-3", output ? "pb-2" : "pb-3")}>
            {rows.map((row) => (
              <Row
                key={row.key}
                row={row}
                now={now}
                fact={row.open === "log" || row.ended ? rowFact(row, now) : null}
                // Against an older host, which says nothing of a row's life: the age of an old row of a stale watch, in amber.
                stale={!row.life && now > 0 && rowStale(row, meta, now)}
                selected={row.open === "log" ? chosen?.key === row.key : undefined}
                expanded={row.open === "lines" && linesKey === row.key}
                onActivate={row.open ? () => activate(row) : undefined}
                held={held}
              />
            ))}
          </div>
        </div>
      )}
      {several && said ? (
        <div data-slot="run-alone" className="flex h-8 shrink-0 items-end ps-3 pe-2">
          <span className="flex h-6 min-w-0 flex-1 items-center">
            <Fact fact={said} />
          </span>
        </div>
      ) : null}
      {output}
    </div>
  );
});

/** A row's one fact, in its tone, with the count its tool printed after it. */
function Fact({ fact, className }: { fact: RowFact; className?: string }) {
  return (
    <span data-slot="run-fact" className={cn("min-w-0 truncate text-xs leading-4 tabular-nums", FACT_TONE[fact.tone], className)}>
      {fact.text}
      {fact.count ? <span className="text-muted-foreground">, {fact.count}</span> : null}
    </span>
  );
}

/** A row's Stop: its own request, a toast when it fails, held with the link's words while the host is away. */
function StopButton({ row, held, className }: { row: ActivityRow; held: string | null; className?: string }) {
  const [stopping, setStopping] = useState(false);
  if (!row.stop) return null;
  const stop = (): void => {
    if (stopping) return;
    setStopping(true);
    stopActivity(row)
      .catch(() => loadToast().then((toast) => toast.error("Couldn't stop it", { description: row.label })))
      .finally(() => setStopping(false));
  };
  if (held)
    return (
      <HeldTip held={held} className={cn("pointer-events-auto", className)}>
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Stop" disabled>
          <Square className="size-2.5 fill-current" />
        </Button>
      </HeldTip>
    );
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-xs" className={cn("pointer-events-auto text-muted-foreground hover:text-foreground", className)} aria-label="Stop" disabled={stopping} onClick={stop} />
        }
      >
        <Square className="size-2.5 fill-current" />
      </TooltipTrigger>
      <TooltipContent>Stop</TooltipContent>
    </Tooltip>
  );
}

function Row({
  row,
  now,
  fact,
  stale,
  selected,
  expanded,
  onActivate,
  held,
}: {
  held: string | null;
  row: ActivityRow;
  now: number;
  stale: boolean;
  /** A command's or a monitor's one fact, under its name. */
  fact: RowFact | null;
  /** A row with output: it is the one whose output shows. */
  selected?: boolean;
  /** A computer row's lines are open under it. */
  expanded: boolean;
  onActivate?: () => void;
}) {
  const Glyph = GLYPH[row.kind];
  // A row that opens (a command's output, a dev server's pane) is a plain
  // container with its open control laid over it and Stop beside it, so no
  // button holds a button (press.ts ROW_HOLDS).
  const opens = !!onActivate;
  const { ref: labelRef, cut } = useTruncated(row.label);
  const label = (
    <span ref={opens ? labelRef : undefined} className={cn("block truncate text-[13px] leading-5", row.ended ? "text-muted-foreground" : "text-foreground")}>
      {row.label}
    </span>
  );
  // A computer row's tier sits 4px after the label, muted and a size down; the label gives way first.
  const words = row.tierWords ? (
    <span data-slot="activity-tier" className="ms-1 shrink-0 text-xs leading-5 text-muted-foreground">
      {row.tierWords}
    </span>
  ) : null;
  const item = (
    <Item
      size="xs"
      data-kind={row.kind}
      data-ended={row.ended ? "" : undefined}
      // One line is 28px; a row with its fact under its name is 44px, its glyph, age and Stop on the name's line.
      className={cn("flex-nowrap", fact ? "min-h-11 items-start py-1" : "min-h-7 py-0", opens && ROW_HOLDS, (selected || expanded) && "bg-muted hover:bg-muted")}
    >
      {opens ? (
        // Always the same tree, the tooltip off while the label fits.
        <Tooltip disabled={!cut}>
          <TooltipTrigger
            render={
              <ItemButton
                data-row-open
                aria-label={row.tierWords ? `${row.label}, ${row.tierWords}` : fact ? `${row.label}, ${fact.text}` : row.label}
                aria-expanded={row.open === "lines" ? expanded : undefined}
                aria-pressed={selected}
                onClick={onActivate}
                className={ROW_OPEN}
              />
            }
          />
          {cut ? <TooltipContent>{row.label}</TooltipContent> : null}
        </Tooltip>
      ) : null}
      <ItemMedia className={cn(fact && "h-5", opens && ROW_SHOWS)}>
        <Glyph className="size-3.5 text-muted-foreground" />
      </ItemMedia>
      <ItemContent className={cn("min-w-0", words && "flex-row items-baseline", opens && ROW_SHOWS)}>
        {opens ? label : <TruncateTip text={row.label}>{label}</TruncateTip>}
        {words}
        {fact ? <Fact fact={fact} /> : null}
      </ItemContent>
      <ItemActions className={cn("gap-1", fact && "h-5", opens && ROW_SHOWS)}>
        {/* How long it has run, in whole minutes. An expected time ("usually 8 min", lane T1) goes right after it. */}
        {now > 0 && !row.ended ? (
          <span data-slot="row-age" className={cn("pointer-events-none text-xs leading-5 tabular-nums", stale ? "text-warning" : "text-muted-foreground")}>
            {minuteAge(now - row.since)}
          </span>
        ) : null}
        {row.stop ? <StopButton row={row} held={held} /> : <span className="size-6 shrink-0" aria-hidden="true" />}
      </ItemActions>
    </Item>
  );
  if (row.open === "lines" && row.computer) {
    // In place, no fold animation: one status line.
    return (
      <div data-slot="computer-row">
        {item}
        {expanded ? <ComputerLines row={row.computer.row} /> : null}
      </div>
    );
  }
  return item;
}
