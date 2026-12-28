import { useMemo, type ReactNode } from "react";
import { useStore } from "zustand";
import { threadsWords } from "@shared/hostFacts";
import { tightFacts, type HostLoad } from "@shared/hostLoad";
import { hostWords, ownWord, type HostState } from "@shared/hostState";
import type { WinvmStateName } from "@shared/contract-work-winvm";
import { HostMarkIcon } from "../../chrome/HostGlyph";
import { Desktop } from "../../chrome/icons";
import { Region } from "../../components/bones";
import { cn } from "../../lib/cn";
import { useEnvironmentStatuses, useSlowEnvironments } from "../../lib/connection/status";
import { driftOf, useDeployMaster } from "../../lib/deployDrift";
import { clockTime } from "../../lib/duration";
import { hostFactsStore, useHostFactsFeed, useInHisOrder } from "../../lib/hostFacts";
import { diskWords, heldBackNow } from "../../lib/holdBack";
import { hostKind } from "../../lib/hostPlatform";
import { useHostStates } from "../../lib/hostState";
import { useSetupLines } from "../../lib/setupRuns";
import { isWebMode } from "../../lib/nativeWeb";
import { useUpdateSnapshot } from "../../lib/updateStore";
import { useVmStates, type VmState } from "../../lib/winvmWake";
import { BarSentence } from "../threads/computer/ComputerBar";
import { ComputerMenu } from "./ComputerMenu";
import { Meters, SAMPLE_LOAD, useHostLoads, type LoadHost } from "./hostLoads";

/**
 * Overview, the Computers place's first view (docs/DESIGN.md "Computers", "Overview"): every computer he has, in his
 * order with this one first, 40px apart in one 720px column. A computer is three lines on one left edge: its glyph and
 * name, the whole line a press to its page, with "Update ready" at the line's end only when one is; one 12px sentence of
 * facts that drop whole from its end when they do not fit; and Load's two meters while it answers. An offline computer
 * keeps its name and its sentence and draws no meters: nothing stands in as a value. A right-click on a computer opens its
 * menu (ComputerMenu.tsx). The Windows VM sits under the
 * box that holds it, in by its glyph's width, with no meters of its own (the box's already count it).
 */

/** One computer as Overview draws it. */
export type OverviewHost = {
  id: string;
  name: string;
  platform?: string;
  /** Load's read of it (`useHostLoads`): `waiting` draws its bones. */
  state: LoadHost["state"];
  load?: HostLoad;
  /** The sentence under its name, fact by fact. */
  facts: string[];
  /** The line's end, said only when true: "Update ready". */
  end?: string | null;
  /** The Windows VM it holds: its sentence. */
  vm?: { facts: string[] };
};

const COLUMN = "@container/load";
/** Room at the start for the glyphs that hang there. */
const INSET = "mx-auto w-full max-w-[720px] ps-12 pe-6 @max-[30rem]/load:ps-10 @max-[30rem]/load:pe-4";

/** "1 release behind", "2 releases behind". */
const behindWords = (n: number): string => `${n} ${n === 1 ? "release" : "releases"} behind`;

/**
 * The sentence under a computer's name, its facts in the order they matter: whose it is ("This Mac"), its state when
 * it is not plain online ("Offline since 9:14 AM", "Asleep", "Slow to answer") or "In use" when he is at another computer,
 * how far its setup has got ("Setting up, 7 of 12"), what it runs, how far it is behind master, and why its load is
 * missing while its link is up.
 */
export function overviewFacts(input: {
  own: boolean;
  platform?: string;
  state: Pick<HostState, "name" | "own" | "platform" | "link" | "at" | "threads"> | null;
  load: LoadHost["state"];
  behind?: number | null;
  /** Its link is open but its answers are late (lib/connection/link.ts health), as this window sees it. */
  slow?: boolean;
  /** Its setup checklist while one runs (src/shared/setupRun.ts `runLine`). */
  setup?: string | null;
  /** He holds it back from new starts. */
  held?: boolean;
  /** Free space on its disk (`diskWords`), while its link is up. */
  disk?: string | null;
  time?: (at: number) => string;
}): string[] {
  const { state } = input;
  const facts: string[] = [];
  if (input.own) facts.push(ownWord(input.platform));
  if (state && state.link.is !== "online") {
    const words = hostWords(state, undefined, input.time);
    if (words.detail ?? words.word) facts.push((words.detail ?? words.word)!);
  } else if (!state && input.load === "out") facts.push("Offline");
  else {
    if (input.slow) facts.push("Slow to answer");
    if (state?.at && !input.own) facts.push("In use");
  }
  if (input.setup) facts.push(input.setup);
  if (input.held) facts.push("No new threads");
  if (state?.threads) facts.push(threadsWords(state.threads));
  if (input.disk && input.load === "ok") facts.push(input.disk);
  if (input.behind && input.behind > 0) facts.push(behindWords(input.behind));
  if (input.load === "silent") facts.push("Did not answer");
  if (input.load === "old") facts.push("Update Docket here to see its load");
  return facts;
}

const VM_WORDS: Record<WinvmStateName, string> = {
  none: "Not set up",
  "setting-up": "Setting up",
  asleep: "Asleep",
  waking: "Waking",
  awake: "Awake",
  "going-to-sleep": "Going to sleep",
};

/** The Windows VM's sentence: its state in the keeper's words. */
export const vmFacts = (vm: Pick<VmState, "state">): string[] => [VM_WORDS[vm.state] ?? "Not set up"];

/** The glyph hangs in the gutter, 8px before the name, so the name, the sentence and the meters share one edge. */
function NameLine({ glyph, name, end, onOpen }: { glyph: ReactNode; name: string; end?: string | null; onOpen?: () => void }) {
  const line = (
    <>
      <span className="absolute top-1/2 flex -translate-y-1/2 text-muted-foreground" style={{ insetInlineStart: onOpen ? 8 : -22 }}>
        {glyph}
      </span>
      <span skullet-own="" className="min-w-0 flex-1 truncate text-[13px] leading-5 font-semibold">
        {name}
      </span>
      {end ? <span className="shrink-0 text-xs leading-5 text-muted-foreground">{end}</span> : null}
    </>
  );
  // The fill reaches 8px past the glyph and the line's end, so the text stays on the column's edge.
  return onOpen ? (
    <button type="button" onClick={onOpen} className="relative -ms-[30px] -me-2 flex w-[calc(100%+38px)] items-center gap-2 rounded-md ps-[30px] pe-2 text-start focus-ring hover:bg-hover-fill active:bg-foreground/12 active:transition-none">
      {line}
    </button>
  ) : (
    <div className="relative flex items-center gap-2">{line}</div>
  );
}

function Sentence({ facts }: { facts: string[] }) {
  return facts.length ? (
    <div className="mt-0.5 flex min-w-0">
      <BarSentence parts={facts} words={facts} />
    </div>
  ) : null;
}

function HostBlock({ host, onOpen }: { host: OverviewHost; onOpen?: (host: OverviewHost) => void }) {
  const load = host.state === "ok" ? host.load : undefined;
  const tight = load ? tightFacts(load) : [];
  const blind = !!load && !load.breakdown && load.docket.cpu === null && load.docket.memory === null;
  return (
    <section data-overview-host={host.id} data-menu-id={host.id} aria-label={host.name} className="flex flex-col">
      <NameLine glyph={<HostMarkIcon environmentId={host.id} kind={hostKind(host.platform)} className="size-3.5" />} name={host.name} end={host.end} onOpen={onOpen ? () => onOpen(host) : undefined} />
      <Sentence facts={host.facts} />
      {load ? <Meters load={load} tight={tight} blind={blind} className="mt-4" /> : null}
    </section>
  );
}

function VmBlock({ host, vm, onOpenVm }: { host: OverviewHost; vm: { facts: string[] }; onOpenVm?: (hostId: string) => void }) {
  // In by the glyph and its gap: its glyph stands on its holder's name's edge.
  return (
    <section data-overview-vm={host.id} aria-label="Windows VM" className="flex flex-col ps-[22px]">
      <NameLine glyph={<Desktop aria-hidden className="size-3.5" />} name="Windows VM" onOpen={onOpenVm ? () => onOpenVm(host.id) : undefined} />
      <Sentence facts={vm.facts} />
    </section>
  );
}

const SAMPLE: OverviewHost = { id: "sample", name: "A computer", state: "ok", load: SAMPLE_LOAD, facts: ["3 of 8 threads running"] };

export interface OverviewPageProps {
  hosts: readonly OverviewHost[];
  /** A computer's line: its page. */
  onOpen?: (host: OverviewHost) => void;
  /** The Windows VM's line: its page. */
  onOpenVm?: (hostId: string) => void;
  /** Set: each computer's block has its menu (ComputerMenu.tsx), whose Add workspace here… calls this. */
  onAddWorkspace?: (environmentId: string) => void;
}

/** The view's body: every computer over 40px of air, each waiting in its own place from the first frame. */
export function OverviewPage({ hosts, onOpen, onOpenVm, onAddWorkspace }: OverviewPageProps) {
  const column = (
    <div className={cn("flex flex-col gap-10 py-6", INSET)}>
        {hosts.map((host) => (
          <div key={host.id} className="flex flex-col gap-6">
            <Region loading={host.state === "waiting"} label={`Loading ${host.name}`} bones={() => <HostBlock host={{ ...SAMPLE, id: host.id, name: host.name, platform: host.platform }} />}>
              {host.state === "waiting" ? null : <HostBlock host={host} onOpen={onOpen} />}
            </Region>
            {host.vm ? <VmBlock host={host} vm={host.vm} onOpenVm={onOpenVm} /> : null}
          </div>
        ))}
    </div>
  );
  return (
    <div data-computers-overview className={cn("flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]", COLUMN)}>
      {onAddWorkspace ? <ComputerMenu onAddWorkspace={onAddWorkspace}>{column}</ComputerMenu> : column}
    </div>
  );
}

/** Every computer this window holds, as Overview draws it: Load's reads, each one's state, its drift and the VM. */
export function useOverview(): OverviewHost[] {
  useHostFactsFeed();
  const loads = useInHisOrder(useHostLoads());
  const states = useHostStates();
  const facts = useStore(hostFactsStore);
  const statuses = useEnvironmentStatuses();
  const slow = useSlowEnvironments();
  const master = useDeployMaster();
  const update = useUpdateSnapshot();
  const vms = useVmStates();
  const web = isWebMode();
  const setups = useSetupLines(web);
  return useMemo(() => {
    const byId = new Map(states.map((state) => [state.id, state]));
    // This computer first, the rest in his order.
    const ordered = [...loads.filter((h) => h.name.own), ...loads.filter((h) => !h.name.own)];
    return ordered.map((host): OverviewHost => {
      const state = byId.get(host.id) ?? null;
      const drift = driftOf(statuses.get(host.id)?.lastHello?.build, master);
      const ready = !web && host.name.own && (update.phase === "available" || update.phase === "ready");
      const vm = vms[host.id];
      return {
        id: host.id,
        name: host.name.name,
        ...(state?.platform ? { platform: state.platform } : {}),
        state: host.state,
        ...(host.load ? { load: host.load } : {}),
        facts: overviewFacts({ own: host.name.own, platform: state?.platform, state, load: host.state, behind: drift.kind === "box" ? drift.behind : null, slow: slow.has(host.id), setup: setups.get(host.id), held: heldBackNow(host.id) === true, disk: diskWords(host.id), time: clockTime }),
        end: ready ? "Update ready" : null,
        ...(vm ? { vm: { facts: vmFacts(vm) } } : {}),
      };
    });
    // The feed's own state is what `heldBackNow` and `diskWords` read.
  }, [loads, facts, states, statuses, slow, master, update.phase, vms, web, setups]);
}
