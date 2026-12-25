import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BatchState } from "@server/shared/contract-batch";
import { balanceOn, type HostsState } from "@shared/hostOrder";
import { fencedSession, protectedBatchThread } from "@shared/work/ids";
import { registry } from "../../../../lib/connection";
import { useHostRead } from "../../../../lib/connection/hostRead";
import { useEnvironments, useEnvironmentStatuses } from "../../../../lib/connection/status";
import { hostKind } from "../../../../lib/hostPlatform";
import { sessionStore, useSessionMeta } from "../../../../lib/tcserver/store";
import type { SessionMeta } from "../../../../lib/tcserver/types";
import { ChatFooter, ColumnBand, type ChatOpts, type ChatSource } from "../../chatSlots";
import { rowStateOf } from "../rowState";
import { effectiveOf } from "../standingEdit";
import { agentAsks, landingsOf, standInMeta, type BoardDigests, type LayoutFacts } from "../useMasterModel";
import { BriefDialog } from "./BriefDialog";
import { standsOf, type Computer, type PlanFacts, type RowMark, type Stands } from "./planModel";
import type { RowPress } from "./PlanRow";
import { RunPlanCard } from "./RunPlanCard";
import { usePlan } from "./usePlan";

/**
 * The run plan on a master's page (both layouts: MasterView is shared). It reads the plan from the master's host and
 * lays it beside what the window already knows of the batch: the board's own reading of each thread, the recipe its
 * standing rules hold, the names of the computers. One Docket's page draws it in its slot under the board's head
 * (`MasterPlanSlot`); Classic, at the head of the master's transcript, on the transcript's column (`withPlanHead`).
 */

/**
 * A plan thread's computer as a row names it: the master's own when it names none, Docket's pick for "any", and
 * Docket's pick too for a build the app places by load (`placed`, planModel.ts `placedByLoad`) while his setting
 * "Balance across my computers" is on (`balance`).
 */
export function computerNamer(
  masterHost: string,
  environments: readonly { id: string; name: string; platform?: string }[],
  balance = false,
  /** The window's environment a computer's real id names (store.ts `attachedEnvironmentFor`): this window's own
   *  computer is listed as `local`, and a build the app placed on it is recorded under its real id. */
  attached: (hostId: string) => string | undefined = () => undefined,
): (computer: string | undefined, placed?: boolean) => Computer {
  return (computer, placed) => {
    if (computer === "any" || (balance && placed && !computer)) return { key: "any", name: "Docket picks", glyph: null };
    if (computer === "mac") return { key: "mac", name: "A Mac", glyph: "mac" };
    // `here` is the master's own computer, as naming none is.
    const id = !computer || computer === "here" || computer === "box" ? (computer === "box" ? (environments.find((e) => hostKind(e.platform) === "server")?.id ?? masterHost) : masterHost) : computer;
    const env = environments.find((e) => e.id === id) ?? environments.find((e) => e.id === attached(id));
    return { key: id, name: env?.name ?? "Another computer", glyph: env ? hostKind(env.platform) : null };
  };
}

/**
 * Whether the app places this master's unnamed builds by load, as far as the window can know (apptools.ts
 * `placeBatchStart` decides at the start): his switch on, more than one computer to pick between (Settings shows no
 * switch with one), and a master whose builds are placed at all: not one that carries a plan its builds inherit, one
 * in a job's own folder, whose threads stay at the job's home, or a plain protected one. Unknown until the set is read: then the master's own computer is named, as before.
 */
export function placesBuilds(master: SessionMeta | null, hosts: HostsState | undefined): boolean {
  if (!master || !hosts || hosts.computers.length < 2 || !balanceOn(hosts.settings)) return false;
  return !master.planPath && master.scope !== "work" && (fencedSession(master) || !protectedBatchThread(master));
}

/** What the board beside the plan knows of the batch: what the plan's states are read from. */
export type PlanBoard = { digests: BoardDigests; view: Pick<BatchState, "landed" | "landedAt" | "finishedAt" | "blocked">; onOpen: (sessionId: string) => void };

/** What the master's page knows of the batch, for the plan in One Docket's slot (whose props are the master's ids alone). */
export type PlanSlotFacts = { master: SessionMeta | null; held: string | null; expected: boolean; board: PlanBoard };
export const PlanSlotContext = createContext<PlanSlotFacts | null>(null);

const AT_REST: ReadonlySet<string> = new Set(["idle", "done"]);

type StatesFrom = Pick<PlanBoard, "digests" | "view"> & { stands: readonly Stands[]; statuses: ReturnType<typeof useEnvironmentStatuses>; masterHost: string; masterId: string; held: string | null };

/** The read under `useStates`: it keeps the marks it last gave, so it stands outside the hook. */
function statesReader({ digests, view, stands, statuses, masterHost, masterId, held }: StatesFrom): () => ReadonlyMap<string, RowMark> {
  const facts: LayoutFacts = { landed: view.landed, landedAt: view.landedAt, finishedAt: view.finishedAt, blocked: view.blocked, hostIdOf: (slot) => sessionStore.hostIdOf(slot), asks: agentAsks };
  const landingOf = landingsOf(facts.landed, facts.hostIdOf);
  const drawn = new Map<string, { meta: SessionMeta | null; digest: unknown; mark: RowMark | null }>();
  let last: ReadonlyMap<string, RowMark> = new Map();
  const markOf = (thread: Stands, stored: SessionMeta | null, digest: ReturnType<BoardDigests["get"]>): RowMark | null => {
    const env = thread.host === "here" ? masterHost : (sessionStore.attachedEnvironmentFor(thread.host) ?? thread.host);
    const reached = env === masterHost ? !held : statuses.get(env)?.transport === "open";
    const meta = stored && (reached || !thread.status) ? stored : thread.status ? { ...(stored ?? standInMeta({ sessionId: thread.sessionId, environmentId: env, title: thread.title, threadType: thread.threadType }, masterId)), status: thread.status, archived: !!thread.archived } : null;
    if (!meta) return null;
    const down = (env === masterHost ? !!held : !reached && !!thread.stale) && !AT_REST.has(meta.status);
    const { group, state, word, why } = rowStateOf(meta, digest, facts, { down }, landingOf);
    const finished = group === "landed";
    return { state, word: finished && thread.landed ? "Landed" : word, ...(why ? { why } : {}), ...(finished ? { finished: true } : {}) };
  };
  return (): ReadonlyMap<string, RowMark> => {
    const next = new Map<string, RowMark>();
    let same = true;
    for (const thread of stands) {
      const meta = sessionStore.metaOf(thread.sessionId);
      const digest = digests.get(thread.sessionId);
      const had = drawn.get(thread.sessionId);
      // A thread that asks through a subagent moves with no row of its own: a live one is judged each time.
      const settled = had && had.meta === meta && had.digest === digest && had.mark?.finished;
      const mark = settled ? had.mark : markOf(thread, meta, digest);
      const kept = had?.mark && mark && had.mark.state === mark.state && had.mark.word === mark.word && had.mark.why === mark.why && had.mark.finished === mark.finished ? had.mark : mark;
      drawn.set(thread.sessionId, { meta, digest, mark: kept });
      if (kept) next.set(thread.sessionId, kept);
      if (last.get(thread.sessionId) !== (kept ?? undefined)) same = false;
    }
    if (same && last.size === next.size) return last;
    last = next;
    return next;
  };
}

/**
 * Each thread that began, as the board says it (rowState.ts): from this window's own row of it, which moves with
 * every push, so a state shows here in the same moment as on the board. A thread this window holds no row of, or only
 * an old one from a computer it cannot reach, is read from what the master's host last said. One whose computer
 * nobody reaches says so. The same map while nothing it says moved.
 */
function useStates(master: SessionMeta | null, masterHost: string, stands: readonly Stands[], board: PlanBoard, held: string | null): ReadonlyMap<string, RowMark> {
  const statuses = useEnvironmentStatuses();
  const { digests, view } = board;
  const masterId = master?.id ?? "";
  const { landed, landedAt, finishedAt, blocked } = view;
  const read = useMemo(
    () => statesReader({ digests, view: { landed, landedAt, finishedAt, blocked }, stands, statuses, masterHost, masterId, held }),
    [stands, digests, landed, landedAt, finishedAt, blocked, statuses, masterHost, masterId, held],
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = [sessionStore.onMetaChange(listener), digests.subscribeFacts(listener)];
      return () => offs.forEach((off) => off());
    },
    [digests],
  );
  return useSyncExternalStore(subscribe, read);
}

/** `expected`: a plan is known to be there (the host said so, or this window read one): the first read draws bones and a failed one says so. Planned rows alone never say it. */
export function MasterPlan({ master, masterHost, held, expected, board }: PlanSlotFacts & { masterHost: string }) {
  const masterId = master?.id ?? "";
  const store = usePlan(masterId, masterHost);
  const environments = useEnvironments();
  // His setting on the master's computer: a build with nothing named is Docket's to place only while it is on.
  // Until it is read the card names the master's computer, as it did.
  const link = masterHost ? registry.link(masterHost) : null;
  const hosts = useHostRead(link, () => link!.request<HostsState>("hosts.get", {}), masterHost);
  // His hosts set moved on the master's computer (the switch, his order): read again, keeping what is drawn meanwhile.
  const setHosts = hosts.set;
  useEffect(() => {
    if (!link) return;
    const again = (): void => void link.request<HostsState>("hosts.get", {}).then(setHosts, () => undefined);
    // A flip made while the link was down sent no push here: a new socket reads it again too.
    const offs = [link.onPush((push) => (push.push === "hosts-order" ? again() : undefined)), link.onOpen(again)];
    return () => offs.forEach((off) => off());
  }, [link, setHosts]);
  const balance = placesBuilds(master, hosts.value);
  const stands = useMemo(() => standsOf(store.answer), [store.answer]);
  const states = useStates(master, masterHost, stands, board, held);
  // An archived one comes a moment after the page (`useBoardLayout` asks for it, and its answer brings those above it).
  const above = useSessionMeta(master?.masterId);
  const facts = useMemo((): PlanFacts => {
    const rules = master ? effectiveOf(master, (id) => (id === above?.id ? above : sessionStore.metaOf(id))) : null;
    return { recipe: rules?.recipe ?? {}, computerOf: computerNamer(masterHost, environments, balance, (id) => sessionStore.attachedEnvironmentFor(id)), stateOf: (thread) => states.get(thread.sessionId) ?? null };
  }, [master, above, masterHost, environments, states, balance]);
  const [brief, setBrief] = useState<{ id: string; title: string } | null>(null);
  // One function for the card's life, so a row it was handed to never draws again for it.
  const open = useRef(board.onOpen);
  useEffect(() => {
    open.current = board.onOpen;
  });
  const press = useCallback<RowPress>((row) => (row.sessionId ? open.current(row.sessionId) : setBrief({ id: row.id, title: row.title })), []);
  if (!master) return null;
  return (
    <>
      <RunPlanCard key={masterId} store={store} facts={facts} held={held} expected={expected} onPress={press} />
      {brief ? <BriefDialog masterId={masterId} environmentId={masterHost} item={brief} onClose={() => setBrief(null)} /> : null}
    </>
  );
}

/**
 * The plan in One Docket's slot under the board's head (`bindRunPlan`, oneDocket/features/master/faces.tsx): the same
 * plan, its batch's facts from the page around it (`PlanSlotContext`, MasterView.tsx). Nothing outside a master's page.
 */
export function MasterPlanSlot({ environmentId }: { masterId: string; environmentId: string }) {
  const facts = useContext(PlanSlotContext);
  if (!facts) return null;
  return <MasterPlan {...facts} masterHost={environmentId} />;
}

/**
 * The chat column with a band at its head, on the transcript's column: the card above the transcript, the footer
 * below it, all three on one set of edges. A pane that did not split its chat has no head to give: the band rides
 * the composer's top edge instead, so the card is still in view.
 */
export function withPlanHead(source: ChatSource, opts: ChatOpts | undefined, head: React.ReactNode) {
  if (!source.renderSlots) return source.renderChat({ ...opts, topSlot: opts?.topSlot ? [opts.topSlot, head] : head });
  const slots = source.renderSlots(opts);
  return (
    <>
      <ColumnBand placement={slots.placement ?? "hidden"} className="pt-2" data-plan-head="">
        {head}
      </ColumnBand>
      {slots.transcript}
      <ChatFooter slots={slots} />
    </>
  );
}
