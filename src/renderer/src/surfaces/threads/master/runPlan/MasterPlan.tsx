import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { threadStateOf } from "../../../../components/ui/status";
import type { BatchStepSpec } from "@server/shared/contract-batch";
import { balanceOn, type HostsState } from "@shared/hostOrder";
import { fencedSession, protectedBatchThread } from "@shared/work/ids";
import { registry } from "../../../../lib/connection";
import { useHostRead } from "../../../../lib/connection/hostRead";
import { useEnvironments } from "../../../../lib/connection/status";
import { hostKind } from "../../../../lib/hostPlatform";
import { sessionStore } from "../../../../lib/tcserver/store";
import type { SessionMeta, SessionStatus } from "../../../../lib/tcserver/types";
import { ChatFooter, ColumnBand, type ChatOpts, type ChatSource } from "../../chatSlots";
import { effectiveOf } from "../standingEdit";
import { liveOf, type Computer, type PlanFacts } from "./planModel";
import { RunPlanCard } from "./RunPlanCard";
import { usePlan } from "./usePlan";

/**
 * The run plan card on a master's page (both layouts: MasterView is shared). It reads the plan from the master's
 * host and lays it beside what the window already knows of the batch: the recipe and review bar its standing rules
 * hold, its end steps, the names of the computers. One Docket's page draws it in its slot under the board's head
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

/** `expected`: the host has said a plan is there (its `plan` need, a `run-plan` push, or a plan this window read): the first read draws bones and a failed one says so. Planned rows alone never say it. */
export function MasterPlan({ master, masterHost, steps, held, expected }: { master: SessionMeta | null; masterHost: string; steps: readonly BatchStepSpec[]; held: string | null; expected?: boolean }) {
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
  // The plan's started threads as this window's rows have them: a thread that failed counts as failed, one that asks
  // as needing him, though the host's word for both is that they are not at rest. Redrawn when one of them moves.
  const sessions = useMemo(() => (store.answer?.plan?.threads ?? []).flatMap((t) => t.runs.slice(-1).map((run) => run.sessionId)), [store.answer]);
  const states = useSyncExternalStore(sessionStore.subscribe, () => sessions.map((id) => sessionStore.metaOf(id)?.status ?? "").join(","));
  const facts = useMemo((): PlanFacts => {
    const rules = master ? effectiveOf(master, (id) => sessionStore.metaOf(id)) : null;
    const statusOf = new Map(sessions.map((id, at) => [id, states.split(",")[at] ?? ""]));
    const stateOf = (sessionId: string) => {
      const status = statusOf.get(sessionId);
      return status ? liveOf(threadStateOf(status as SessionStatus, { settled: true })) : null;
    };
    return { recipe: rules?.recipe ?? {}, review: rules?.review ?? null, steps, computerOf: computerNamer(masterHost, environments, balance, (id) => sessionStore.attachedEnvironmentFor(id)), stateOf };
  }, [master, steps, masterHost, environments, sessions, states, balance]);
  if (!master) return null;
  return <RunPlanCard store={store} facts={facts} held={held} expected={expected} />;
}

/** What the master's page knows of the batch, for the card in One Docket's slot (whose props are the master's ids alone). */
export type PlanSlotFacts = { master: SessionMeta | null; steps: readonly BatchStepSpec[]; held: string | null; expected: boolean };
export const PlanSlotContext = createContext<PlanSlotFacts | null>(null);

/**
 * The card in One Docket's slot under the board's head (`bindRunPlan`, oneDocket/features/master/faces.tsx): the same
 * card, its batch's facts from the page around it (`PlanSlotContext`, MasterView.tsx). Nothing outside a master's page.
 */
export function MasterPlanSlot({ environmentId }: { masterId: string; environmentId: string }) {
  const facts = useContext(PlanSlotContext);
  if (!facts) return null;
  return <MasterPlan master={facts.master} masterHost={environmentId} steps={facts.steps} held={facts.held} expected={facts.expected} />;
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
