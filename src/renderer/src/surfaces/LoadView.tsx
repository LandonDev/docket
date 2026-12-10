import { useState } from "react";
import { threadsWords } from "@shared/hostFacts";
import { coresColumn, memoryWhole, sizeWords, tightFacts, type HostLoad } from "@shared/hostLoad";
import { Activity } from "../chrome/icons";
import { OverlayNav } from "../chrome/TitleBar";
import { WindowControls } from "../chrome/WindowControls";
import { Region } from "../components/bones";
import { ChoiceToggle } from "../components/choice-toggle";
import { Button } from "../components/ui/button";
import { cn } from "../lib/cn";
import { useHostFactsFeed, useInHisOrder, useThreadsFact } from "../lib/hostFacts";
import { useHostWord } from "../lib/hostState";
import { clockTime } from "../lib/duration";
import { usePageEscape } from "../lib/pageEscape";
import { computerInLine } from "../lib/settings/computerName";
import { Meters, SAMPLE_LOAD, useHostLoads, type LoadHost } from "./computers/hostLoads";

export { LOAD_POLL_MS, LOAD_STALE_MS, limitWords, useHostLoads, type LoadHost } from "./computers/hostLoads";
import { IS_MAC } from "../lib/platform";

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
          <Meters load={load} tight={tight} blind={blind} className="mt-4" />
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

const SHOW_KEY = "docket.load.show";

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
