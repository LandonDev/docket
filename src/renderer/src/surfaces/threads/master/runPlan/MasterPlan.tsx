import { useMemo } from "react";
import type { BatchStepSpec } from "@server/shared/contract-batch";
import { useEnvironments } from "../../../../lib/connection/status";
import { hostKind } from "../../../../lib/hostPlatform";
import { sessionStore } from "../../../../lib/tcserver/store";
import type { SessionMeta } from "../../../../lib/tcserver/types";
import { ChatFooter, ColumnBand, type ChatOpts, type ChatSource } from "../../chatSlots";
import { effectiveOf } from "../standingEdit";
import type { Computer, PlanFacts } from "./planModel";
import { RunPlanCard } from "./RunPlanCard";
import { usePlan } from "./usePlan";

/**
 * The run plan card on a master's page (both layouts: MasterView is shared). It reads the plan from the master's
 * host and lays it beside what the window already knows of the batch: the recipe and review bar its standing rules
 * hold, its end steps, the names of the computers. Until the work log's head slot lands (the master page's own
 * build), the card sits at the head of the master's transcript, on the transcript's column (`withPlanHead`).
 */

/** A plan thread's computer as a row names it: the master's own when it names none, Docket's pick for "any". */
export function computerNamer(masterHost: string, environments: readonly { id: string; name: string; platform?: string }[]): (computer: string | undefined) => Computer {
  return (computer) => {
    if (computer === "any") return { key: "any", name: "Docket picks", glyph: null };
    if (computer === "mac") return { key: "mac", name: "A Mac", glyph: "mac" };
    const id = !computer || computer === "box" ? (computer === "box" ? (environments.find((e) => hostKind(e.platform) === "server")?.id ?? masterHost) : masterHost) : computer;
    const env = environments.find((e) => e.id === id);
    return { key: id, name: env?.name ?? "Another computer", glyph: env ? hostKind(env.platform) : null };
  };
}

/** `expected`: the batch's planned rows say a plan is there (the host makes them from it), so its read draws bones and a failed one says so. */
export function MasterPlan({ master, masterHost, steps, held, expected }: { master: SessionMeta | null; masterHost: string; steps: readonly BatchStepSpec[]; held: string | null; expected?: boolean }) {
  const masterId = master?.id ?? "";
  const store = usePlan(masterId, masterHost);
  const environments = useEnvironments();
  const facts = useMemo((): PlanFacts => {
    const rules = master ? effectiveOf(master, (id) => sessionStore.metaOf(id)) : null;
    return { recipe: rules?.recipe ?? {}, review: rules?.review ?? null, steps, computerOf: computerNamer(masterHost, environments) };
  }, [master, steps, masterHost, environments]);
  if (!master) return null;
  return <RunPlanCard store={store} facts={facts} held={held} expected={expected} />;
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
