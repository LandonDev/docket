import { memo, useState, type ReactNode } from "react";
import { coresColumn, sizeWords } from "@shared/hostLoad";
import type { RunningKind, RunningScope, RunningService, RunningThing } from "@shared/running";
import { detailWords, endedLine } from "@shared/runningWords";
import { confirmAction } from "../../../chrome/confirmQueue";
import { AppWindow, Bot, ChevronRight, Globe, Laptop, Server, Smartphone, Square, SquareMousePointer, Terminal, type IconComponent } from "../../../chrome/icons";
import { Button } from "../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { ItemButton } from "../../../components/ui/item";
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../../components/ui/press";
import { reveal } from "../../../components/ui/reveal";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { stopRunning } from "./useRunning";

/**
 * The rows the Running screens share (docs/agents/what-is-running.md "The screens"): a thing, a thread with its
 * things under it, and a line of Docket's own. Every row is the same four columns, so the eye runs down each: the
 * name with its one detail line under it, a Stop that shows under the pointer, cores busy and memory, right-aligned
 * in tabular figures under two quiet headings. Two sizes, 13px and 12px.
 *
 * In a list narrower than 24rem (the `running` container: the panel at its usual width) a name takes the whole row
 * and the figures drop to the line under it, still in their columns. Narrower than 17rem (the panel at its
 * narrowest) a thing's detail takes a row of its own too, so it is never cut to nothing.
 */

/** What a row draws: a thread's thing, or a service, which no thread holds. */
export type RowThing = RunningService & Partial<RunningThing>;

/** "Build in Checkout page"; a service is its name alone. */
const inThread = (thing: RowThing): string => (thing.threadTitle === undefined ? thing.name : `${thing.name} in ${thing.threadTitle}`);

/** Name, Stop, CPU, Memory: the same on every row and under the headings. */
export const COLUMNS = "grid grid-cols-[minmax(0,1fr)_1.5rem_2.75rem_4rem] items-start gap-x-2";

export const KIND_GLYPH: Record<RunningKind, IconComponent> = {
  server: Server,
  command: Terminal,
  window: AppWindow,
  browser: Globe,
  simulator: Smartphone,
  vm: Laptop,
  computer: SquareMousePointer,
  agent: Bot,
};

/** The two quiet headings over the figures. A reader hears each figure's unit on its own row instead. */
export function Headings({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn(COLUMNS, "px-2 pb-1 text-xs leading-4 text-muted-foreground", className)}>
      <span className="col-start-3 text-end">CPU</span>
      <span className="col-start-4 text-end">Memory</span>
    </div>
  );
}

/** Cores busy, with its unit for a reader who cannot see the heading; an en dash where it is not known. */
function Cores({ cpu, className }: { cpu: number | null; className?: string }) {
  return (
    <span className={cn("text-end text-[13px] leading-5 tabular-nums", className)}>
      {cpu === null ? (
        <span className="text-muted-foreground">
          <span aria-hidden>–</span>
          <span className="sr-only">CPU not known</span>
        </span>
      ) : (
        <>
          {coresColumn(cpu)}
          <span className="sr-only"> cores busy</span>
        </>
      )}
    </span>
  );
}

/** Memory held, which says its own unit; an en dash for a thing that has ended. */
function Memory({ memory, className }: { memory: number | null; className?: string }) {
  return (
    <span className={cn("text-end text-[13px] leading-5 tabular-nums", className)}>
      {memory === null ? <span aria-hidden className="text-muted-foreground">–</span> : sizeWords(memory)}
    </span>
  );
}

/** What a Stop will end, as the confirm says it: the thing, its thread where it has one and its computer, then its detail and its processes. */
export function stopAsk(thing: RowThing, hostName: string, now: number): { title: string; body: string } {
  const detail = detailWords(thing, now);
  const ends = thing.processes === 1 ? "Its process ends now." : `Its ${thing.processes} processes end now.`;
  return { title: `Stop ${inThread(thing)} on ${hostName}?`, body: detail ? `${detail}. ${ends}` : ends };
}

/**
 * His Stop on one thing. It asks first (the app's one confirm): the title names the thing, its thread and its
 * computer, the line under it what ends. The stop runs inside the confirm, so a refusal is the confirm's own red
 * line and nothing is stopped by a press alone.
 */
function StopButton({ thing, hostId, hostName, now, scope, onStopped }: { thing: RowThing; hostId: string; hostName: string; now: number; scope: RunningScope; onStopped: () => void }) {
  const [asking, setAsking] = useState(false);
  const stop = (): void => {
    if (asking) return;
    setAsking(true);
    void confirmAction({
      ...stopAsk(thing, hostName, now),
      action: "Stop",
      danger: true,
      run: async () => {
        const answer = await stopRunning(hostId, thing.id, scope).catch(() => ({ stopped: false as const, why: `${hostName} did not answer` }));
        if (!answer.stopped) throw new Error(answer.why);
      },
    })
      .then((stopped) => {
        if (stopped) onStopped();
      })
      .finally(() => setAsking(false));
  };
  // Under the pointer or the keyboard alone (the kit's hover reveal): a list of Stops would shout.
  return (
    <span className={cn(ROW_CONTROLS, "flex", asking ? "opacity-100" : reveal("row", { row: true }))}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              // Its thread too: on a computer's page many things share a name.
              aria-label={`Stop ${inThread(thing)}`}
              disabled={asking}
              onClick={stop}
              className="-my-0.5 text-muted-foreground hover:text-foreground"
            />
          }
        >
          <Square className="size-2.5 fill-current" />
        </TooltipTrigger>
        <TooltipContent>Stop</TooltipContent>
      </Tooltip>
    </span>
  );
}

/** A thing's line under its name: why it ended, that it is stopping, else its detail. */
export const thingUnder = (thing: RowThing, now: number): string =>
  thing.state === "ended" ? endedLine(thing, now) : thing.state === "stopping" ? "Stopping" : detailWords(thing, now);

type ThingRowProps = {
  thing: RowThing;
  /** The host's clock at its answer: ages are read against it. */
  now: number;
  hostId: string;
  hostName: string;
  scope: RunningScope;
  mayStop: boolean;
  selected?: boolean;
  /** Opens the thing's output under the list; given its id, so the caller's function can stay the same one. */
  onOpen?: (thingId: string) => void;
  onStopped: () => void;
  /** Under a thread's line: the glyph stands where the thread's name does. */
  indent?: boolean;
};

/** Everything a thing's row draws, as one string: two readings that give the same string draw the same row. */
export function thingDrawn(thing: RowThing, now: number): string {
  const ended = thing.state === "ended";
  return [
    thing.id,
    thing.kind,
    thing.name,
    thing.threadTitle,
    thing.state,
    thingUnder(thing, now),
    ended || thing.cpu === null ? "" : coresColumn(thing.cpu),
    ended ? "" : sizeWords(thing.memory),
    thing.stop,
    thing.ended?.bad ?? false,
    thing.processes,
    !!thing.taskId && thing.tail,
  ].join("\u0000");
}

/** Whether a row would draw the same: a reading that moved none of its figures redraws nothing. The two functions
 *  are left out: each caller passes ones that do the same thing whatever render made them. */
export function sameThingRow(a: ThingRowProps, b: ThingRowProps): boolean {
  return (
    a.hostId === b.hostId &&
    a.hostName === b.hostName &&
    a.mayStop === b.mayStop &&
    !!a.selected === !!b.selected &&
    !!a.indent === !!b.indent &&
    !a.onOpen === !b.onOpen &&
    JSON.stringify(a.scope) === JSON.stringify(b.scope) &&
    thingDrawn(a.thing, a.now) === thingDrawn(b.thing, b.now)
  );
}

/**
 * One thing: its glyph, its name, its detail line (or, ended badly, why, in red), its Stop and its cost. A thing with
 * output to read opens it under the list; the row is then a plain container with its open control laid over it, so
 * no button holds the Stop.
 */
export const ThingRow = memo(function ThingRow({ thing, now, hostId, hostName, scope, mayStop, selected = false, onOpen, onStopped, indent = false }: ThingRowProps) {
  const Glyph = KIND_GLYPH[thing.kind];
  const ended = thing.state === "ended";
  const bad = ended && thing.ended?.bad;
  const under = thingUnder(thing, now);
  const opens = !!onOpen && !!thing.taskId && thing.tail;
  // The figures sit on the name's line; in a list narrower than 17rem they drop to the detail's.
  // The figures sit on the name's line. In a list narrower than 24rem the name takes the row and they drop to the
  // detail's line; narrower than 17rem the detail takes its own row too and they stand under it.
  const figure = "row-start-1 @min-[17rem]/running:@max-[24rem]/running:row-start-2 @max-[17rem]/running:row-start-3";
  return (
    <li
      data-running-thing={thing.kind}
      data-ended={ended ? "" : undefined}
      className={cn("group/row rounded-md px-2 py-1.5", COLUMNS, opens && ROW_HOLDS, selected && "bg-muted hover:bg-muted")}
    >
      {opens ? <ItemButton data-row-open aria-label={`${thing.name}, ${under}`} aria-pressed={selected} onClick={() => onOpen?.(thing.id)} className={ROW_OPEN} /> : null}
      <span className={cn("col-start-1 row-start-1 flex min-w-0 items-start gap-2 @max-[24rem]/running:col-span-3", indent && "ps-[1.375rem]", opens && ROW_SHOWS)}>
        <Glyph aria-hidden className="mt-[3px] size-3.5 shrink-0 text-muted-foreground" />
        <span className={cn("truncate text-[13px] leading-5", ended ? "text-muted-foreground" : "text-foreground")}>{thing.name}</span>
      </span>
      {under ? (
        // On the name's edge, past the glyph, the whole row wide. Between 17rem and 24rem it shares its line with
        // the figures, on their line height. A bad end's reason is never cut.
        <span
          className={cn(
            "col-start-1 row-start-2 min-w-0 ps-[1.375rem] text-xs leading-4",
            indent && "ps-[2.75rem]",
            bad
              ? "col-span-4 text-destructive"
              : "col-span-4 truncate text-muted-foreground @min-[17rem]/running:@max-[24rem]/running:col-span-2 @min-[17rem]/running:@max-[24rem]/running:leading-5",
            opens && ROW_SHOWS,
          )}
        >
          {under}
        </span>
      ) : null}
      {/* The Stop stays on the name's line: in its own column, or at the line's end once the name takes the row. */}
      <span className="col-start-2 row-start-1 flex justify-center @max-[24rem]/running:col-start-4 @max-[24rem]/running:justify-end">
        {thing.stop && mayStop && !ended ? <StopButton thing={thing} hostId={hostId} hostName={hostName} now={now} scope={scope} onStopped={onStopped} /> : null}
      </span>
      {ended ? (
        // It costs nothing now: a dash in each column, as look A draws it, and nothing for a reader to hear.
        <>
          <Memory memory={null} className="col-start-3 row-start-1" />
          <Memory memory={null} className="col-start-4 row-start-1" />
        </>
      ) : (
        <>
          <Cores cpu={thing.cpu} className={cn("col-start-3", figure, opens && ROW_SHOWS)} />
          <Memory memory={thing.memory} className={cn("col-start-4", figure, opens && ROW_SHOWS)} />
        </>
      )}
    </li>
  );
}, sameThingRow);

/**
 * A thread's line with its things folded under it: a chevron that folds, the thread's name with one line under it,
 * and its cost; the line itself opens the thread, or folds where it is no thread's (the services). `aside` is a
 * computer's name in a master's roll-up: under the memory, or after the line's words where the list is narrow.
 */
export function ThreadLine({
  title,
  under,
  bad,
  cpu,
  memory,
  aside,
  open,
  onFold,
  onOpenThread,
  children,
}: {
  title: string;
  under: string;
  bad: boolean;
  cpu: number | null;
  memory: number;
  aside?: string;
  open: boolean;
  onFold: () => void;
  onOpenThread?: () => void;
  children: ReactNode;
}) {
  // The figures sit on the title's line; in a list narrower than 24rem the title takes the row and they drop under it.
  const figure = "row-start-1 @max-[24rem]/running:row-start-2";
  return (
    <li className="border-t border-border pt-1 first:border-t-0 first:pt-0">
      <div data-running-thread={title} className={cn("rounded-md px-2 py-1.5", COLUMNS, ROW_HOLDS)}>
        {onOpenThread ? (
          <ItemButton data-row-open aria-label={`Open ${title}`} onClick={onOpenThread} className={ROW_OPEN} />
        ) : (
          // The chevron says it to a keyboard and a reader: the same act twice would be a second stop. A press leaves focus alone.
          <ItemButton data-row-open aria-hidden tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={onFold} className={ROW_OPEN} />
        )}
        {/* A thread's line has no Stop: its name takes that column too. */}
        <span className="col-span-2 col-start-1 row-start-1 flex min-w-0 gap-1 @max-[24rem]/running:col-span-4">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={open ? `Fold ${title}` : `Unfold ${title}`}
            aria-expanded={open}
            onClick={onFold}
            // A fold, not a menu: unfolded says itself by the chevron's turn, not by the kit's open fill.
            className={cn(ROW_CONTROLS, "-ms-1.5 -mt-0.5 shrink-0 text-muted-foreground hover:text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-foreground/7")}
          >
            <ChevronRight className={cn("size-3.5", DISCLOSURE_CHEVRON, open && "rotate-90")} />
          </Button>
          <span className={cn("truncate text-[13px] leading-5 font-medium text-foreground", ROW_SHOWS)}>{title}</span>
        </span>
        <span className={cn("col-span-2 col-start-1 row-start-2 truncate ps-[1.375rem] text-xs leading-4 @max-[24rem]/running:leading-5", bad ? "text-destructive" : "text-muted-foreground", ROW_SHOWS)}>
          {under}
          {aside ? <span className="hidden @max-[24rem]/running:inline">, on {aside}</span> : null}
        </span>
        <Cores cpu={cpu} className={cn("col-start-3", figure, ROW_SHOWS)} />
        <Memory memory={memory} className={cn("col-start-4", figure, ROW_SHOWS)} />
        {aside ? <span className={cn("col-span-2 col-start-3 row-start-2 truncate text-end text-xs leading-4 text-muted-foreground @max-[24rem]/running:hidden", ROW_SHOWS)}>{aside}</span> : null}
      </div>
      {open ? <ul className="m-0 flex list-none flex-col p-0 pb-1">{children}</ul> : null}
    </li>
  );
}

/** A line that is no thread's: Docket itself, other programs. */
export function PlainLine({ name, cpu, memory }: { name: string; cpu: number | null; memory: number }) {
  return (
    <li data-running-line={name} className={cn("border-t border-border px-2 py-2", COLUMNS)}>
      {/* On the thread names' edge, past the chevron's column. */}
      <span className="col-span-2 truncate ps-[1.375rem] text-[13px] leading-5 font-medium">{name}</span>
      <Cores cpu={cpu} />
      <Memory memory={memory} />
    </li>
  );
}
