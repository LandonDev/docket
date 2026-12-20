import { useState } from "react";
import { coresColumn, sizeWords, tightFacts, type HostLoad } from "@shared/hostLoad";
import { Region } from "../../components/bones";
import { ChoiceToggle } from "../../components/choice-toggle";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { openHostThread } from "../../lib/hostThreadOpen";
import { runningPort } from "../../lib/runningPort";
import { shell } from "../../stores/shell";
import { SettingSection } from "../settings/parts/SettingRow";
import { Meters, SAMPLE_LOAD, useHostLoads, type LoadHost } from "./hostLoads";

/**
 * A computer's Load section (docs/agents/host-load.md "The page"): its two meters, CPU and memory, Docket's part marked
 * inside what is in use, and under them what runs there by name, worst first: its costs, its threads or its batches.
 * Read every few seconds while the page is on screen and never otherwise. Overview keeps the meters alone; the lists
 * are here, on the computer's own page (this computer's is Settings › Threads on {mac}).
 *
 * Every text stands on an edge (docs/DESIGN.md "Grounded text"): a cost row is three columns that repeat under two
 * quiet headings, the name with whose it is under it, cores and memory right-aligned in tabular figures. Two sizes,
 * 13px and 12px.
 */

/** What the list under the meters shows. */
export type LoadShow = "costs" | "threads" | "batches";

/** A cost row's columns: the name, cores, memory. The same on every row and under the headings. */
const ROW = "grid grid-cols-[minmax(0,1fr)_4rem_5rem] items-start gap-x-4";
/** How many rows a list shows before "Show all". */
export const LOAD_SHOWN = 5;

const SHOWS: readonly { value: LoadShow; label: string }[] = [
  { value: "costs", label: "Costs" },
  { value: "threads", label: "Threads" },
  { value: "batches", label: "Batches" },
];

/** A row of the list: the same three columns whatever it shows. */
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

function Lines({ load, show, onOpenThread }: { load: HostLoad; show: LoadShow; onOpenThread: (threadId: string) => void }) {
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
                  onClick={() => onOpenThread(line.threadId!)}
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

/** Why a computer has no reading, in one line. */
function Away({ children }: { children: string }) {
  return (
    <p data-load-away className="m-0 text-xs leading-4 text-muted-foreground">
      {children}
    </p>
  );
}

const SHOW_KEY = "docket.load.show";

const readShow = (): LoadShow => {
  const kept = window.localStorage.getItem(SHOW_KEY);
  return kept === "threads" || kept === "batches" ? kept : "costs";
};

/** The section's body for one reading: the meters, then the choice of list, then the list. `show` is the list it
 *  starts on (a preview's); else the one he last chose. */
export function LoadBody({ host, show: first, onOpenThread, sample = false }: { host: LoadHost; show?: LoadShow; onOpenThread: (threadId: string) => void; /** The bones' sample: it asks no computer. */ sample?: boolean }) {
  const [show, setShow] = useState<LoadShow>(() => first ?? readShow());
  const load = host.load;
  // A page never draws the section for a computer out of reach (LoadSection); a preview of the body alone may.
  if (host.state === "out") return <Away>Offline</Away>;
  if (host.state === "old") return <Away>Update Docket here to see its load</Away>;
  if (host.state !== "ok" || !load) return <Away>Did not answer</Away>;
  const tight = tightFacts(load);
  // Nothing of what runs here could be read, Docket's part with it: the list's one line says so, and the meters say
  // nothing more (a computer that reads its processes but not Docket's cores, Windows, keeps the CPU line).
  const blind = !load.breakdown && load.docket.cpu === null && load.docket.memory === null;
  const Running = sample ? null : runningPort.parts?.Computer;
  // What runs here by name, as the page has always said it: its costs, its threads or its batches.
  const breakdown = load.breakdown ? (
    <>
      <ChoiceToggle
        label="Show"
        value={show}
        options={SHOWS}
        onChange={(next) => {
          setShow(next);
          window.localStorage.setItem(SHOW_KEY, next);
        }}
        className="mt-6 self-start"
      />
      <div className="mt-3">
        <Lines key={show} load={load} show={show} onOpenThread={onOpenThread} />
      </div>
    </>
  ) : (
    <p data-load-blind className="mt-5 mb-0 text-xs leading-4 text-muted-foreground">
      Could not read what is running here
    </p>
  );
  return (
    <div data-load-host={host.id} className="@container/load flex flex-col">
      {/* The figures a meter already shows are not said again: "Memory limit nearly reached" stands over "84 of 90 GB". */}
      {tight.map((fact) => (
        <p key={fact.what} data-load-tight className="m-0 text-xs leading-4 text-warning">
          {fact.short}
        </p>
      ))}
      <Meters load={load} tight={tight} blind={blind} className={tight.length ? "mt-4" : undefined} />
      {Running ? <Running environmentId={host.id} onOpenThread={onOpenThread} fallback={breakdown} /> : breakdown}
    </div>
  );
}

const noOpen = (): void => {};

/** A press on a row: Settings closes and the thread opens on its host. */
function openFromPage(threadId: string, hostId: string): void {
  shell.closeSettings();
  openHostThread(threadId, hostId);
}

/**
 * The section on a computer's page: `here.load` on this computer's, `pc.load` on another's. It waits in its own place,
 * in the shape it lands in, until the first answer, and asks no computer but its own.
 */
export function LoadSection({ environmentId, of, onOpenThread = openFromPage }: { environmentId: string; of: "here.load" | "pc.load"; onOpenThread?: (threadId: string, hostId: string) => void }) {
  const host = useHostLoads(environmentId)[0];
  // With no link to it the page's own line says its state, and nothing of its load is known.
  if (!host || host.state === "out") return null;
  return (
    <SettingSection of={of}>
      <Region loading={host.state === "waiting"} label="Loading Load" bones={() => <LoadBody host={{ ...host, state: "ok", load: SAMPLE_LOAD }} onOpenThread={noOpen} sample />}>
        {host.state === "waiting" ? null : <LoadBody host={host} onOpenThread={(threadId) => onOpenThread(threadId, host.id)} />}
      </Region>
    </SettingSection>
  );
}
