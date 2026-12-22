import { useEffect, useState } from "react";
import type { BatchState } from "@server/shared/contract-batch";
import type { RunPlanResult } from "@server/shared/contract-runplan";
import { ownAfterEdit, type EffectiveRules } from "@server/shared/standingRules";
import { registry } from "../../../lib/connection";
import { useEnvironmentStatus } from "../../../lib/connection/status";
import { useLinkMay } from "../../../lib/linkMay";
import { setThreadRules } from "../../../lib/tcserver/commands";
import { sessionStore } from "../../../lib/tcserver/store";
import { useMetaById } from "../../../lib/threads/agents";
import { isWorkThread } from "../../../lib/workRow";
import { RulesDialog, type RulesTab } from "./RulesDialog";
import { rereadPlan } from "./runPlan/usePlan";
import { effectiveOf, inheritedBy } from "./standingEdit";
import { setBatchRules, type Rules } from "./useMasterModel";

/**
 * The rules dialog of one master (the thread menu's Batch rules… and the
 * board menu's When done…): its standing rules from its own row, saved through
 * `session.setThreadRules`, and its batch's steps, which the board hands
 * over or the host is asked for once (`batch.get`). A key that may set
 * neither part is not offered it; a host that does not answer for the steps
 * leaves the standing rules alone in the dialog.
 */
export function MasterRulesDialog({
  masterId,
  rules: given,
  onSaveRules,
  tab,
  onClose,
}: {
  masterId: string;
  /** The steps as the board holds them; absent, the dialog reads them. */
  rules?: Rules;
  onSaveRules?: (rules: Partial<Rules>) => Promise<void>;
  tab?: RulesTab;
  onClose: () => void;
}) {
  const master = useMetaById(masterId);
  const host = master?.environmentId ?? "";
  // A host from before the standing rules would take the save and keep nothing of it: only one whose hello lists them is offered the part.
  const features = useEnvironmentStatus(host).lastHello?.features;
  const keeps = features?.includes("rules.standing") ?? false;
  const mayStanding = useLinkMay(host, "session.setThreadRules") && keeps;
  const maySteps = useLinkMay(host, "batch.setRules");
  // Asked once when the board did not hand the steps over: `null` while it waits, `none` when the host did not answer.
  const [asked, setAsked] = useState<Rules | "none" | null>(null);
  const ask = !given && maySteps && !!master;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    const link = registry.link(host);
    if (!link) return setAsked("none");
    link.request<BatchState>("batch.get", { masterId }).then(
      (state) => live && setAsked(state.rules),
      () => live && setAsked("none"),
    );
    return () => {
      live = false;
    };
  }, [ask, host, masterId]);

  // How this master's run plan begins is the host's to say: its line of starters decides as much as its rules.
  const asksPlans = mayStanding && !!master && (features?.includes("rules.askPlan") ?? false);
  const [plans, setPlans] = useState<"starts" | "asks" | "none" | null>(null);
  useEffect(() => {
    if (!asksPlans) return;
    let live = true;
    const link = registry.link(host);
    if (!link) return setPlans("none");
    link.request<RunPlanResult>("runPlan.get", { masterId }).then(
      (answer) => live && setPlans(answer.begins ? (answer.begins === "ask" ? "asks" : "starts") : "none"),
      () => live && setPlans("none"),
    );
    return () => {
      live = false;
    };
  }, [asksPlans, host, masterId]);

  const steps = given ?? (asked === "none" ? null : asked);
  const waiting = ask && asked === null;
  const showSteps = maySteps && (!!steps || waiting);
  // Neither part to show (an older host that did not answer for its steps): there is no dialog to open.
  const nothing = !!master && !showSteps && !mayStanding;
  useEffect(() => {
    if (nothing) onClose();
  }, [nothing, onClose]);
  // A master this window holds no row for (a board drawn from the host's answer alone): the steps it was handed, as before.
  if (!master) return given && onSaveRules ? <RulesDialog rules={given} onSave={onSaveRules} onClose={onClose} /> : null;
  if (nothing) return null;
  const metaOf = (id: string) => sessionStore.metaOf(id);
  const saveStanding = async (edited: EffectiveRules, opened: EffectiveRules) => {
    // Read at the save, not at the open: the fields he changed go on the master's rules as they stand now, so what the
    // master set meanwhile stays. The tune beside them stays as it is; an empty `standing` clears (sessions.ts setThreadRules).
    const live = sessionStore.metaOf(masterId) ?? master;
    const { standing: own, ...tune } = live.threadRules ?? {};
    await setThreadRules(masterId, { ...tune, standing: ownAfterEdit(own, inheritedBy(live, metaOf), opened, edited) ?? {} });
    // How the plan begins may have moved with no write to the plan, so no push says so: the open card reads it again.
    if (!!edited.askPlan !== !!opened.askPlan) rereadPlan(masterId);
  };
  return (
    <RulesDialog
      {...(showSteps ? { rules: steps ?? null, loading: !steps, onSave: onSaveRules ?? ((rules: Partial<Rules>) => setBatchRules(host, masterId, rules)) } : {})}
      {...(mayStanding ? { standing: { inherited: inheritedBy(master, metaOf), effective: effectiveOf(master, metaOf), master, work: isWorkThread(master), ...(asksPlans && plans !== "none" ? { plans } : {}), onSave: saveStanding } } : {})}
      tab={tab}
      onClose={onClose}
    />
  );
}
