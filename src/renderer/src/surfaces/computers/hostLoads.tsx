import { useEffect, useRef, useState, type ReactNode } from "react";
import { coresFigure, coresWords, memoryWhole, ofWords, sizeWords, type HostLoad, type TightFact } from "@shared/hostLoad";
import { indicatorShift } from "../../components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { useDocumentVisible } from "../../hooks/paneVisibility";
import { cn } from "../../lib/cn";
import { registry } from "../../lib/connection/registry";
import { useEnvironmentStatuses, useEnvironments } from "../../lib/connection/status";
import { useComputerNames, type ComputerName as Name } from "../../lib/settings/computerName";
import { lacksMethod } from "../settings/computers/read";

/**
 * A computer's load as Overview and a computer's Load section draw it (docs/agents/host-load.md "The page"): each
 * computer read with `load.get` every few seconds while a page that shows it is on screen, and its two meters, CPU and
 * memory, Docket's part marked inside what is in use.
 */

/** One computer as the page draws it: its answer, or why there is none. */
export type LoadHost = {
  id: string;
  name: Name;
  /** `waiting` before its first answer; `out` with no link to it; `old` on a Docket from before the read; `silent` when it did not answer. */
  state: "ok" | "waiting" | "out" | "old" | "silent";
  load?: HostLoad;
};

/** A figure's fuller account, a hover away. */
function Told({ tip, children }: { tip: string | null; children: ReactNode }) {
  if (!tip) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className="cursor-default rounded-sm focus-ring" />}>{children}</TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * One meter: what is in use of the whole, with Docket's part inside it. The bar's two fills start at the same left
 * edge, Docket's over the whole's, so the line under the bar ("Docket 13.1 cores") stands under the part it names.
 * Each fill is full width and slid by a transform, as `Progress` does (`indicatorShift`): a new reading never
 * relayouts. Two fills are why it is not `Progress` itself, and 6px, not 4, so the two read apart.
 */
export function Meter({
  label,
  figure,
  tip,
  used,
  docket,
  docketWords,
  tight,
}: {
  label: string;
  figure: string;
  tip: string | null;
  /** What is in use, of the whole; null where the computer cannot say. */
  used: number | null;
  /** Docket's part, of the whole; null where it is not measured. */
  docket: number | null;
  /** The key line under the bar; null where the list's one line already says why Docket's part is unknown. */
  docketWords: string | null;
  tight: boolean;
}) {
  const shift = (fraction: number): string => `translateX(${indicatorShift(Math.min(1, Math.max(0, fraction)))}%)`;
  const fill = "absolute inset-y-0 start-0 w-full rounded-full transition-transform duration-(--dur-slow) ease-(--ease-out) motion-reduce:transition-none";
  const ink = tight ? "bg-warning" : "bg-primary";
  return (
    <div data-load-meter={label} className="flex min-w-0 flex-col">
      <span className="text-xs leading-4 text-muted-foreground">{label}</span>
      <span className="mt-0.5 text-[13px] leading-5 font-medium tabular-nums">
        <Told tip={tip}>{figure}</Told>
      </span>
      <div
        role="meter"
        aria-label={[`${label}: ${used === null ? figure : `${figure} in use`}`, docketWords].filter(Boolean).join(", ")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={used === null ? undefined : Math.round(Math.min(1, Math.max(0, used)) * 100)}
        className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        {used === null ? null : <div data-load-fill="used" className={cn(fill, tight ? "bg-warning/50" : "bg-muted-foreground/60")} style={{ transform: shift(used) }} />}
        {used === null || docket === null ? null : <div data-load-fill="docket" className={cn(fill, ink)} style={{ transform: shift(Math.min(used, docket)) }} />}
      </div>
      {/* The key's dot hangs in the gutter, so the words stand on the meter's own edge; with no fill to name, no dot. */}
      {docketWords === null ? null : (
        <span className="relative mt-2 text-xs leading-4 text-muted-foreground tabular-nums">
          {used === null || docket === null ? null : <span aria-hidden className={cn("absolute -start-3 top-1/2 size-1.5 -translate-y-1/2 rounded-full", ink)} />}
          {docketWords}
        </span>
      )}
    </div>
  );
}

/** The two meters side by side, one above the other in a narrow column (the `load` container). */
export function Meters({ load, tight, blind, className }: { load: HostLoad; tight: readonly TightFact[]; blind: boolean; className?: string }) {
  const memory = memoryWhole(load);
  return (
    <div data-load-meters className={cn("grid grid-cols-2 gap-x-8 gap-y-5 @max-[30rem]/load:grid-cols-1", className)}>
      <Meter
        label="CPU"
        figure={load.machine.cpu === null ? `${load.machine.cores} cores` : `${coresFigure(load.machine.cpu)} of ${load.machine.cores} cores`}
        tip={load.machine.load === null ? null : `Load average ${load.machine.load.toFixed(1)}`}
        used={load.machine.cpu === null ? null : load.machine.cpu / Math.max(1, load.machine.cores)}
        docket={load.docket.cpu === null ? null : load.docket.cpu / Math.max(1, load.machine.cores)}
        docketWords={blind ? null : load.docket.cpu === null ? "Docket's CPU not measured here" : `Docket ${coresWords(load.docket.cpu)}`}
        tight={tight.some((fact) => fact.what === "cpu" || fact.what === "load")}
      />
      <Meter
        label={load.limit?.memory ? "Memory limit" : "Memory"}
        figure={ofWords(memory.used, memory.total)}
        tip={limitWords(load)}
        used={memory.total > 0 ? memory.used / memory.total : 0}
        docket={load.docket.memory === null || memory.total <= 0 ? null : load.docket.memory / memory.total}
        docketWords={blind ? null : load.docket.memory === null ? "Docket's memory not measured here" : `Docket ${sizeWords(load.docket.memory)}`}
        tight={tight.some((fact) => fact.what === "memory")}
      />
    </div>
  );
}

/** What the memory figure is counted against, where that is a limit and not the machine; and the process slots under a cap. */
export function limitWords(load: HostLoad): string | null {
  const parts: string[] = [];
  if (load.limit?.memory) parts.push(`The limit Docket's programs run under. The whole machine: ${ofWords(load.machine.memory.used, load.machine.memory.total)}.`);
  if (load.limit?.pids) parts.push(`${load.limit.pids.used.toLocaleString("en-US")} of ${load.limit.pids.max.toLocaleString("en-US")} process slots.`);
  return parts.length ? parts.join(" ") : null;
}

export const SAMPLE_LOAD: HostLoad = {
  at: 0,
  platform: "linux",
  machine: { cores: 32, load: 12, cpu: 12.4, memory: { total: 128 * 1024 ** 3, used: 60 * 1024 ** 3 } },
  limit: null,
  docket: { cpu: 8.2, memory: 40 * 1024 ** 3 },
  breakdown: true,
  parts: [],
  costs: [
    { name: "Agent apps", kind: "harness", cpu: 1.2, memory: 9 * 1024 ** 3, threads: 30 },
    { name: "Typecheck", kind: "job", cpu: 3.1, memory: 4 * 1024 ** 3, threadId: "s", threadTitle: "A thread at work on something" },
    { name: "Docket itself", kind: "docket", cpu: 0.6, memory: 2 * 1024 ** 3 },
  ],
  threads: [],
  batches: [],
};

/** How often each computer is asked while the page is on screen. */
export const LOAD_POLL_MS = 5_000;
/** A reading older than this is not shown as current: its computer has stopped answering. */
export const LOAD_STALE_MS = 15_000;

type Reading = { state: LoadHost["state"]; load?: HostLoad; at: number };

/**
 * Every computer this window is linked to, read every LOAD_POLL_MS while the page is on screen and the window is in
 * view, and never otherwise. One read is out per computer at a time: a computer slow to answer is not asked again until
 * it has, so a struggling machine gets no queue, and only the answer to the newest read is kept. A reading older than
 * LOAD_STALE_MS, counted from when the window last came into view if that is later, is shown as "Did not answer", and a computer out of reach drops its reading, so an old picture of a
 * machine never stands as a current one.
 */
export function useHostLoads(only?: string): LoadHost[] {
  const all = useEnvironments();
  // One computer's page reads that computer alone.
  const environments = only === undefined ? all : all.filter((environment) => environment.id === only);
  const statuses = useEnvironmentStatuses();
  const nameOf = useComputerNames();
  const visible = useDocumentVisible();
  const [readings, setReadings] = useState<ReadonlyMap<string, Reading>>(new Map());
  const [now, setNow] = useState(() => performance.now());
  /** When the window last came into view: no computer has gone quiet for longer than he has been looking. */
  const [shownAt, setShownAt] = useState(0);
  /** The read out to each computer, by its number. */
  const out = useRef(new Map<string, number>());
  const asked = useRef(0);
  const ids = environments.map((environment) => environment.id).join("\0");
  useEffect(() => {
    if (!visible) return;
    let live = true;
    const pending = out.current;
    // the clock for "Did not answer" starts again when he comes back: a reading kept while the window was hidden is not
    // a computer that stopped answering
    setShownAt(performance.now());
    const settle = (id: string, mine: number, reading: Omit<Reading, "at">): void => {
      if (pending.get(id) !== mine) return;
      pending.delete(id);
      if (live) setReadings((before) => new Map(before).set(id, { ...reading, at: performance.now() }));
    };
    const ask = (): void => {
      setNow(performance.now());
      const gone: string[] = [];
      for (const id of ids ? ids.split("\0") : []) {
        const link = registry.link(id);
        if (!link || registry.statusOf(id).transport !== "open") {
          pending.delete(id);
          gone.push(id);
          continue;
        }
        if (pending.has(id)) continue;
        const mine = ++asked.current;
        pending.set(id, mine);
        link.request<HostLoad>("load.get", {}).then(
          (load) => settle(id, mine, { state: "ok", load }),
          (error: unknown) => settle(id, mine, { state: lacksMethod(error instanceof Error ? error.message : String(error)) ? "old" : "silent" }),
        );
      }
      if (gone.length) setReadings((before) => (gone.some((id) => before.has(id)) ? new Map([...before].filter(([id]) => !gone.includes(id))) : before));
    };
    ask();
    const timer = window.setInterval(ask, LOAD_POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
      pending.clear();
    };
  }, [visible, ids]);
  return environments.map((environment) => {
    const open = statuses.get(environment.id)?.transport === "open";
    const reading = readings.get(environment.id);
    const state: LoadHost["state"] = !open ? "out" : !reading ? "waiting" : reading.state === "ok" && now - Math.max(reading.at, shownAt) > LOAD_STALE_MS ? "silent" : reading.state;
    return { id: environment.id, name: nameOf(environment.id), state, ...(state === "ok" && reading?.load ? { load: reading.load } : {}) };
  });
}
