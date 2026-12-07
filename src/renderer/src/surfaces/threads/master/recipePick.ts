import type { Reasoning } from "@server/shared/catalog";
import type { RolePick } from "@server/shared/standingRules";
import { mergeModelSettings, modelsFor, nativeModelId, resolveModel, type AgentModel } from "../../../lib/models";
import { HARNESSES, type HarnessId } from "../../../lib/session";

/**
 * A recipe row (standingRules.ts RolePick) as the model picker holds it,
 * and back: the rules dialog's rows and the add sheet's first choice read
 * a row through here, so both name the same model for it.
 */

/** The harness that serves a row's model on a host: the one the row names, else whichever lists the id. */
function harnessOf(pick: RolePick, environmentId: string, fallback: HarnessId): HarnessId {
  if (pick.provider && (HARNESSES as readonly string[]).includes(pick.provider)) return pick.provider as HarnessId;
  return HARNESSES.find((h) => modelsFor(h, environmentId).some((m) => nativeModelId(m) === pick.model)) ?? fallback;
}

/**
 * A row for the picker on a host: its harness, the model the host lists
 * for it and its settings. `listed` is false when the host has no such
 * model (one only another host serves) and `model` is then the nearest the
 * picker would fall back to, which a caller must not show as the row's.
 */
export function pickerOf(pick: RolePick, environmentId: string, fallback: HarnessId): { harness: HarnessId; model: AgentModel; settings: Record<string, string>; listed: boolean } {
  const harness = harnessOf(pick, environmentId, fallback);
  const model = resolveModel(harness, pick.model, environmentId);
  const settings = mergeModelSettings(model, { ...(pick.reasoning ? { effort: pick.reasoning } : {}), context: pick.context1m ? "1m" : "200k" });
  return { harness, model, settings, listed: nativeModelId(model) === pick.model };
}

/** The picker's choice as a row: the model's own id, its effort where it has a ladder, its window where it has the choice. */
export function pickOf(harness: HarnessId, modelId: string, values: Record<string, string>, environmentId: string): RolePick {
  const model = resolveModel(harness, modelId, environmentId);
  const merged = mergeModelSettings(model, values);
  const has = (setting: string) => (model.settings ?? []).some((s) => s.id === setting);
  return {
    provider: harness,
    model: nativeModelId(model),
    ...(has("effort") && merged.effort ? { reasoning: merged.effort as Reasoning } : {}),
    ...(has("context") ? { context1m: merged.context === "1m" } : {}),
  };
}
