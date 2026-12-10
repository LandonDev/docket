import { useEffect, useRef, useState, type ReactNode } from "react";
import { threadsWords } from "@shared/hostFacts";
import { coresColumn, coresFigure, coresWords, memoryWhole, ofWords, sizeWords, tightFacts, type HostLoad } from "@shared/hostLoad";
import { Activity } from "../chrome/icons";
import { OverlayNav } from "../chrome/TitleBar";
import { WindowControls } from "../chrome/WindowControls";
import { Region } from "../components/bones";
import { ChoiceToggle } from "../components/choice-toggle";
import { Button } from "../components/ui/button";
import { indicatorShift } from "../components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { useDocumentVisible } from "../hooks/paneVisibility";
import { cn } from "../lib/cn";
import { registry } from "../lib/connection/registry";
import { useEnvironmentStatuses, useEnvironments } from "../lib/connection/status";
import { useHostFactsFeed, useInHisOrder, useThreadsFact } from "../lib/hostFacts";
import { useHostWord } from "../lib/hostState";
import { clockTime } from "../lib/duration";
import { usePageEscape } from "../lib/pageEscape";
import { computerInLine, useComputerNames, type ComputerName as Name } from "../lib/settings/computerName";
import { IS_MAC } from "../lib/platform";
import { lacksMethod } from "./settings/computers/read";

/**
 * Load (docs/agents/host-load.md "The page"): every computer he has, stacked, each with two meters, CPU and memory,
 * Docket's part marked inside what is in use, and under them its biggest costs by name, worst first. One page over the
 * thread area, like Masters; it reads each host every few seconds while it is on screen and never otherwise.
 *
 * Every text stands on an edge (docs/DESIGN.md "Grounded text"): a meter is one stack on its own left edge (what it
 * measures, the figure, the bar, Docket's share), and a cost row is three columns that repeat under two quiet
 * headings, the name with whose it is under it, cores and memory right-aligned in tabular figures. Two sizes, 13px
 * and 12px.
 */

/** What the list under each computer shows. */
export type LoadShow = "costs" | "threads" | "batches";

/** One computer as the page draws it: its answer, or why there is none. */
export type LoadHost = {
  id: string;
  name: Name;
  /** `waiting` before its first answer; `out` with no link to it; `old` on a Docket from before the read; `silent` when it did not answer. */
  state: "ok" | "waiting" | "out" | "old" | "silent";
  load?: HostLoad;
};

export interface LoadPageProps {
  hosts: readonly LoadHost[];
  show: LoadShow;
  onShow: (show: LoadShow) => void;
  /** Opens a thread on its host and leaves the page. */
  onOpenThread: (threadId: string, hostId: string) => void;
}

const COLUMN = "@container/load";
const INSET = "mx-auto w-full max-w-[720px] px-6 @max-[30rem]/load:px-4";
/** A cost row's columns: the name, cores, memory. The same on every row and under the headings. */
const ROW = "grid grid-cols-[minmax(0,1fr)_4rem_5rem] items-start gap-x-4";
/** How many rows a list shows before "Show all". */
export const LOAD_SHOWN = 5;

const SHOWS: readonly { value: LoadShow; label: string }[] = [
  { value: "costs", label: "Costs" },
  { value: "threads", label: "Threads" },
  { value: "batches", label: "Batches" },
];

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
function Meter({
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

/** A row of the list under a computer: the same three columns whatever it shows. */
type Line = { key: string; name: string; under: string | null; cpu: number | null; memory: number; threadId?: string };

/** Whose a cost is, as the line under its name. */
function costUnder(cost: HostLoad["costs"][number]): string | null {
  if (cost.threadTitle) return cost.batch ? `${cost.threadTitle}, in ${cost.batch}` : cost.threadTitle;
  if (cost.threads) return cost.threads === 1 ? "1 thread" : `${cost.threads} threads`;
  if (cost.kind === "other") return "Not Docket's";
  if (cost.kind === "cache") return "Kept by the system for Docket's files";
  if (cost.kind === "kernel") return "Held by the system for Docket's processes";
  return null;
}

export function linesOf(load: HostLoad, show: LoadShow): Line[] {
  if (show === "threads") return load.threads.map((t) => ({ key: t.threadId, name: t.title, under: t.batch ?? null, cpu: t.cpu, memory: t.memory, threadId: t.threadId }));
  if (show === "batches") return load.batches.map((b) => ({ key: b.masterId, name: b.title, under: b.threads === 1 ? "1 thread" : `${b.threads} threads`, cpu: b.cpu, memory: b.memory, threadId: b.masterId }));
  return load.costs.map((c) => ({ key: `${c.kind}:${c.threadId ?? ""}:${c.name}`, name: c.name, under: costUnder(c), cpu: c.cpu, memory: c.memory, threadId: c.threadId }));
}

const EMPTY: Record<LoadShow, string> = { costs: "Nothing running", threads: "No thread is running here", batches: "No batch is running here" };

function Lines({ host, load, show, onOpenThread }: { host: LoadHost; load: HostLoad; show: LoadShow; onOpenThread: LoadPageProps["onOpenThread"] }) {
  const [all, setAll] = useState(false);
  const lines = linesOf(load, show);
  if (lines.length === 0) return <p className="m-0 text-xs leading-4 text-muted-foreground">{EMPTY[show]}</p>;
  // One row past the few is shown, never hidden behind a press that reveals one row.
  const folds = lines.length > LOAD_SHOWN + 1;
  const shown = all || !folds ? lines : lines.slice(0, LOAD_SHOWN);
  return (
    <div className="flex flex-col">
      <div className={cn(ROW, "pb-1 text-xs leading-4 text-muted-foreground")}>
        <span />
        <span className="text-end">CPU</span>
        <span className="text-end">Memory</span>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {shown.map((line) => {
          const cells = (
            <>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13px] leading-5">{line.name}</span>
                {line.under ? <span className="truncate text-xs leading-4 text-muted-foreground">{line.under}</span> : null}
              </span>
              <span className="text-end text-[13px] leading-5 tabular-nums">{line.cpu === null ? <span className="text-muted-foreground">–</span> : coresColumn(line.cpu)}</span>
              <span className="text-end text-[13px] leading-5 tabular-nums">{sizeWords(line.memory)}</span>
            </>
          );
          return (
            <li key={line.key} data-load-line={line.name} className="border-t border-border first:border-t-0">
              {line.threadId ? (
                // The fill reaches 8px past the text on each side, so the name stays on the column's edge.
                // Its name is its own words, figures and all; "Open" goes before them for a reader alone.
                <button
                  type="button"
                  onClick={() => onOpenThread(line.threadId!, host.id)}
                  className={cn(ROW, "relative -mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-2 text-start focus-ring hover:bg-hover-fill active:bg-foreground/12 active:transition-none")}
                >
                  <span className="sr-only">Open </span>
                  {cells}
                </button>
              ) : (
                <div className={cn(ROW, "py-2")}>{cells}</div>
              )}
            </li>
          );
        })}
      </ul>
      {folds ? (
        <Button variant="link" size="xs" className="-ms-2 mt-1 self-start text-muted-foreground" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${lines.length}`}
        </Button>
      ) : null}
    </div>
  );
}

/** Docket's threads on the computer, the one line under its name: its own `threads` fact (lib/hostFacts.ts), apart
 *  from its load, so a thread starting re-renders this line alone. None until the computer has said. */
function ThreadsLine({ hostId }: { hostId: string }) {
  const threads = useThreadsFact(hostId);
  if (!threads) return null;
  return (
    <p data-load-threads className="m-0 text-xs leading-4 text-muted-foreground tabular-nums">
      {threadsWords(threads)}
    </p>
  );
}

/** Why a computer has no reading, in one line under its name (which says whose it is). With its link down, its one state
 *  says why (src/shared/hostState.ts): "Offline since 9:14 AM", "Asleep", "Signed out", "Reconnecting…". */
function awayWords(host: LoadHost, word: string | null): string {
  if (host.state === "out") return word ?? "Offline";
  if (host.state === "old") return "Update Docket here to see its load";
  return "Did not answer";
}

function HostBlock({ host, show, onOpenThread }: { host: LoadHost; show: LoadShow; onOpenThread: LoadPageProps["onOpenThread"] }) {
  const load = host.load;
  const tight = load ? tightFacts(load) : [];
  const memory = load ? memoryWhole(load) : null;
  // Nothing of what runs here could be read, Docket's part with it: the list's one line says so, and the meters say
  // nothing more (a computer that reads its processes but not Docket's cores, Windows, keeps the CPU line).
  const blind = !!load && !load.breakdown && load.docket.cpu === null && load.docket.memory === null;
  const word = useHostWord(host.state === "out" ? host.id : null, clockTime);
  return (
    <section data-load-host={host.id} aria-label={host.name.name} className="flex flex-col">
      {/* The computer's own name alone: this page is about machines, not this window. Known before its load, so its
          wait draws it as it is (`skullet-own`). */}
      <h2 skullet-own="" className="m-0 truncate text-[13px] leading-5 font-semibold">{host.name.name}</h2>
      {host.state === "out" ? null : <ThreadsLine hostId={host.id} />}
      {host.state !== "ok" || !load || !memory ? (
        <p data-load-away className="m-0 text-xs leading-4 text-muted-foreground">
          {awayWords(host, word)}
        </p>
      ) : (
        <>
          {/* The figures a meter already shows are not said again: "Memory limit nearly reached" stands over "84 of 90 GB". */}
          {tight.map((fact) => (
            <p key={fact.what} data-load-tight className="m-0 text-xs leading-4 text-warning">
              {fact.short}
            </p>
          ))}
          <div className="mt-4 grid grid-cols-2 gap-x-8 gap-y-5 @max-[30rem]/load:grid-cols-1">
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
          <div className="mt-5">
            {load.breakdown ? (
              <Lines key={show} host={host} load={load} show={show} onOpenThread={onOpenThread} />
            ) : (
              <p data-load-blind className="m-0 text-xs leading-4 text-muted-foreground">
                Could not read what is running here
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** What the memory figure is counted against, where that is a limit and not the machine; and the process slots under a cap. */
export function limitWords(load: HostLoad): string | null {
  const parts: string[] = [];
  if (load.limit?.memory) parts.push(`The limit Docket's programs run under. The whole machine: ${ofWords(load.machine.memory.used, load.machine.memory.total)}.`);
  if (load.limit?.pids) parts.push(`${load.limit.pids.used.toLocaleString("en-US")} of ${load.limit.pids.max.toLocaleString("en-US")} process slots.`);
  return parts.length ? parts.join(" ") : null;
}

const SAMPLE_LOAD: HostLoad = {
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
const SAMPLE_HOST: LoadHost = { id: "sample", name: { name: "A computer", own: false }, state: "ok", load: SAMPLE_LOAD };
const noOpen = (): void => {};

/** The page's body: the view's choice, then every computer, each over 40px of air. */
export function LoadPage({ hosts, show, onShow, onOpenThread }: LoadPageProps) {
  return (
    <div data-load-scroll className={cn("flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]", COLUMN)}>
      <div className={cn("flex flex-col py-6", INSET)}>
        <ChoiceToggle label="Show" value={show} options={SHOWS} onChange={onShow} className="self-start" />
        {/* Each computer over 40px of air: more room between two than inside one. Each waits in its own place, under
            its own name, from the first frame: the page never grows from one sample computer to all of them. */}
        <div className="mt-6 flex flex-col gap-10">
          {hosts.map((host) => (
            <Region key={host.id} loading={host.state === "waiting"} label={`Loading ${computerInLine(host.name)}'s load`} bones={() => <HostBlock host={{ ...SAMPLE_HOST, id: host.id, name: host.name }} show={show} onOpenThread={noOpen} />}>
              {host.state === "waiting" ? null : <HostBlock host={host} show={show} onOpenThread={onOpenThread} />}
            </Region>
          ))}
        </div>
      </div>
    </div>
  );
}

export function LoadHeader({ besideRail = false, onClose, onToggleSidebar }: { besideRail?: boolean; onClose?: () => void; onToggleSidebar?: () => void }) {
  return (
    <div className="flex h-10 shrink-0 items-center border-b border-border select-none" data-tauri-drag-region="deep">
      {IS_MAC && !besideRail && onClose ? <div className="w-[78px] shrink-0" /> : null}
      {besideRail || !onClose || !onToggleSidebar ? null : <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />}
      <h1 className="m-0 flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px] font-medium">
        <Activity aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">Load</span>
      </h1>
      {IS_MAC || !onClose ? null : <WindowControls />}
    </div>
  );
}

/** How often each computer is asked while the page is on screen. */
export const LOAD_POLL_MS = 5_000;
/** A reading older than this is not shown as current: its computer has stopped answering. */
export const LOAD_STALE_MS = 15_000;
const SHOW_KEY = "docket.load.show";

type Reading = { state: LoadHost["state"]; load?: HostLoad; at: number };

/**
 * Every computer this window is linked to, read every LOAD_POLL_MS while the page is on screen and the window is in
 * view, and never otherwise. One read is out per computer at a time: a computer slow to answer is not asked again until
 * it has, so a struggling machine gets no queue, and only the answer to the newest read is kept. A reading older than
 * LOAD_STALE_MS, counted from when the window last came into view if that is later, is shown as "Did not answer", and a computer out of reach drops its reading, so an old picture of a
 * machine never stands as a current one.
 */
export function useHostLoads(): LoadHost[] {
  const environments = useEnvironments();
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

const readShow = (): LoadShow => {
  const kept = window.localStorage.getItem(SHOW_KEY);
  return kept === "threads" || kept === "batches" ? kept : "costs";
};

type Props = { besideRail?: boolean; onClose: () => void; onToggleSidebar: () => void; onOpenThread: (threadId: string, hostId: string) => void };

export function LoadView({ besideRail = false, onClose, onToggleSidebar, onOpenThread }: Props) {
  const loads = useHostLoads();
  useHostFactsFeed();
  const hosts = useInHisOrder(loads);
  const [show, setShow] = useState<LoadShow>(readShow);
  usePageEscape(onClose, { fields: "blur" });
  return (
    <div role="region" aria-label="Load" data-load className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      <LoadHeader besideRail={besideRail} onClose={onClose} onToggleSidebar={onToggleSidebar} />
      <LoadPage
        hosts={hosts}
        show={show}
        onShow={(next) => {
          setShow(next);
          window.localStorage.setItem(SHOW_KEY, next);
        }}
        onOpenThread={(threadId, hostId) => {
          onClose();
          onOpenThread(threadId, hostId);
        }}
      />
    </div>
  );
}
