import type { SisterView } from "@shared/contract-sister";
import { SISTER_PROVIDERS, type SisterPick } from "@shared/sister";
import { useState } from "react";
import { ComposerBar, ComposerBarWords } from "../../../chrome/ComposerBar";
import { Lock } from "../../../chrome/icons";
import { ModelPicker } from "../../../chrome/ModelPicker";
import { SettingRow } from "../../../chrome/ModelSettings";
import { Switch } from "../../../components/ui/switch";
import { loadToast } from "../../../components/ui/toaster";
import { mergeModelSettings, nativeModelId, resolveModel } from "../../../lib/models";
import type { HarnessId } from "../../../lib/session";

type Runs = Pick<SisterView, "pick" | "runsOn">;

/** What her host honours: an older one names no window or speed in `runsOn`, strips them from a pick and ignores them. */
const holds = (runsOn: SisterView["runsOn"]) => ({ context: "context1m" in runsOn, fast: "fast" in runsOn });

/** The picker's rows her host cannot honour, by setting id: not drawn. */
export function omitOf(runsOn: SisterView["runsOn"]): string[] {
  const held = holds(runsOn);
  return [...(held.context ? [] : ["context"]), ...(held.fast ? [] : ["fast", "ultrafast"])];
}

/** The picker's values for what she runs on: effort, the window and the speed, in the master's composer's ids. */
export function valuesOf(runsOn: SisterView["runsOn"]): Record<string, string> {
  const held = holds(runsOn);
  return {
    ...(runsOn.reasoning ? { effort: runsOn.reasoning } : {}),
    ...(held.context ? { context: runsOn.context1m ? "1m" : "200k" } : {}),
    ...(held.fast ? { fast: runsOn.fast ? "true" : "false" } : {}),
  };
}

/** His pick for a model and the picker's values: an option the model has no row for is not asked for. */
export function pickOf(model: string, values: Record<string, string>): SisterPick {
  return {
    same: false,
    model,
    ...(values.effort ? { reasoning: values.effort } : {}),
    ...(values.context ? { context1m: values.context === "1m" } : {}),
    ...(values.fast ? { fast: values.fast === "true" } : {}),
  };
}

/** What a pick runs on before the host says: a named one is itself; following the master waits for the host. */
const runsOfPick = (pick: SisterPick, was: Runs): Runs =>
  pick.same
    ? { pick, runsOn: was.runsOn }
    : {
        pick,
        runsOn: {
          provider: "claude",
          model: pick.model,
          reasoning: pick.reasoning ?? was.runsOn.reasoning,
          ...("context1m" in was.runsOn ? { context1m: !!pick.context1m } : {}),
          ...("fast" in was.runsOn ? { fast: !!pick.fast } : {}),
        } as SisterView["runsOn"],
      };

/**
 * The row under her field (docs/agents/sister.md "Her model"): the master's composer row, its model picker on the
 * left with the same models, effort, context and speed, Claude's alone (the one harness her wall holds), and
 * "Answers only" in the mode's seat. Follow the master is a row of the picker's foot. A pick shows at once and goes
 * back, with the host's words, if the host refuses it.
 */
export function SisterOptions({
  view,
  masterId,
  environmentId,
  call,
  onClose,
}: {
  view: Runs;
  masterId: string;
  environmentId: string;
  /** `sister.model`. */
  call: (environmentId: string, masterId: string, pick: SisterPick) => Promise<unknown>;
  /** The picker closed on a pick: the focus goes back to her field. */
  onClose?: () => void;
}) {
  // A pick in flight is shown over the view; a new view from the host (its push) replaces it.
  const [shown, setShown] = useState<{ from: Runs; runs: Runs } | null>(null);
  const runs = shown && shown.from.pick === view.pick && shown.from.runsOn === view.runsOn ? shown.runs : view;
  const values = valuesOf(runs.runsOn);
  const choose = (pick: SisterPick) => {
    const next = { from: view, runs: runsOfPick(pick, runs) };
    setShown(next);
    void call(environmentId, masterId, pick).catch((err: unknown) => {
      // Only this pick goes back: a later one still in flight stays shown.
      setShown((cur) => (cur === next ? null : cur));
      void loadToast().then((toast) => toast.error("Her model did not change", { description: err instanceof Error ? err.message : String(err) }));
    });
  };
  const pickModel = (harness: HarnessId, id: string) => {
    const item = resolveModel(harness, id, environmentId);
    choose(pickOf(nativeModelId(item), mergeModelSettings(item, values)));
  };
  return (
    <ComposerBar
      harness="claude"
      mode={<ComposerBarWords icon={<Lock />} words="Answers only" />}
      model={
        <ModelPicker
          quiet
          claimShortcut={false}
          harness="claude"
          model={runs.runsOn.model}
          environmentId={environmentId}
          providers={SISTER_PROVIDERS as readonly HarnessId[]}
          onChange={pickModel}
          onClose={onClose}
          settings={{ values, omit: omitOf(runs.runsOn), onChange: (next) => choose(pickOf(runs.runsOn.model, next)) }}
          foot={
            <SettingRow label="Follow the master">
              <Switch
                aria-label="Follow the master"
                checked={runs.pick.same}
                onCheckedChange={(on) => choose(on ? { same: true } : pickOf(runs.runsOn.model, values))}
              />
            </SettingRow>
          }
        />
      }
    />
  );
}
