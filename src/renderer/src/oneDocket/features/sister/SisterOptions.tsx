import { CLAUDE_COMPACT_CEILING } from "@shared/compaction";
import type { SisterMeter, SisterView } from "@shared/contract-sister";
import { SISTER_PROVIDERS, type SisterPick } from "@shared/sister";
import { useState } from "react";
import { ComposerBar, ComposerBarWords } from "../../../chrome/ComposerBar";
import { CompactNow, ContextMeter, type CompactOffer } from "../../../chrome/ContextMeter";
import { Lock } from "../../../chrome/icons";
import { ModelPicker } from "../../../chrome/ModelPicker";
import { SettingRow } from "../../../chrome/ModelSettings";
import { Switch } from "../../../components/ui/switch";
import { loadToast } from "../../../components/ui/toaster";
import type { ContextUsage } from "../../../lib/contextUsage";
import { mergeModelSettings, nativeModelId, resolveModel } from "../../../lib/models";
import type { HarnessId } from "../../../lib/session";
import { sisterContextCache, sisterContextKey } from "./client";

type Runs = Pick<SisterView, "pick" | "runsOn">;

/** `sister.compact`: compact her now or once her answer ends; `cancel` takes a waiting one back. */
export type CompactCall = (environmentId: string, masterId: string, cancel?: boolean) => Promise<unknown>;

/** Her compact, said when it is refused: the host's reason under the one line, and the refusal handed on. */
export function compactHer(call: CompactCall, environmentId: string, masterId: string, cancel = false): Promise<unknown> {
  return call(environmentId, masterId, cancel).catch((err: unknown) => {
    void loadToast().then((toast) => toast.error(cancel ? "Her compact is still queued" : "She did not compact", { description: err instanceof Error ? err.message : String(err) }));
    throw err;
  });
}

/** Her level as the meter reads a thread's: no window, no ring (a guess at one is worse than none). */
export const usageOf = (meter: SisterMeter | undefined): ContextUsage | undefined =>
  meter?.usage ? { used: meter.usage.used, ...(meter.usage.window ? { window: meter.usage.window } : {}) } : undefined;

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
 *
 * Before the mode's seat, the master's own context meter and Compact (chrome/ContextMeter.tsx), over her session's
 * numbers as the host carries them (`view.meter`, "Her context"): how full her window is, its popover with her
 * harness's breakdown (`sister.context`), and Compact by her state. Compact compacts now, Queue compact waits for her
 * answer's end and reads queued from the press, Compact queued takes it back. A host older than the meter sends
 * none, and the row draws neither. Her pane is often 400px wide beside the master's log: there the percent stays
 * (`roomy`) and "Answers only" gives way to its lock while Compact is in the row (`ComposerBarWords`).
 */
export function SisterOptions({
  view,
  masterId,
  environmentId,
  call,
  compact,
  busy = false,
  finalFocus,
  onClose,
}: {
  view: Runs & Pick<SisterView, "meter">;
  masterId: string;
  environmentId: string;
  /** `sister.model`. */
  call: (environmentId: string, masterId: string, pick: SisterPick) => Promise<unknown>;
  /** `sister.compact`; absent, the meter offers no Compact. */
  compact?: CompactCall;
  /** She is at work: her breakdown is read once she rests. */
  busy?: boolean;
  /** Where the focus goes when the meter's popover closes: her field. */
  finalFocus?: { current: HTMLElement | null };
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
  const { meter } = view;
  const usage = usageOf(meter);
  // A Queue compact press reads as queued at once, in the row and the popover alike, until the host says so, her
  // answer ends or the host refuses it (then it is offered again).
  const [queuing, setQueuing] = useState(false);
  if (queuing && meter?.compact !== "queue") setQueuing(false);
  const state = queuing ? "queued" : (meter?.compact ?? null);
  const offer: CompactOffer | null =
    compact && state
      ? {
          state,
          ...(queuing ? { pending: true } : {}),
          press:
            state === "now"
              ? () => compactHer(compact, environmentId, masterId)
              : state === "queue"
                ? () => {
                    setQueuing(true);
                    void compactHer(compact, environmentId, masterId).catch(() => setQueuing(false));
                    return true;
                  }
                : () => {
                    void compactHer(compact, environmentId, masterId, true).catch(() => {});
                    return true;
                  },
        }
      : null;
  const pickModel = (harness: HarnessId, id: string) => {
    const item = resolveModel(harness, id, environmentId);
    choose(pickOf(nativeModelId(item), mergeModelSettings(item, values)));
  };
  return (
    <ComposerBar
      harness="claude"
      mode={<ComposerBarWords icon={<Lock />} words="Answers only" />}
      compact={<CompactNow usage={usage} compacting={meter?.compacting} offer={offer} ceiling={CLAUDE_COMPACT_CEILING} />}
      context={
        <ContextMeter
          sessionId={sisterContextKey(environmentId, masterId)}
          cache={sisterContextCache}
          roomy
          usage={usage}
          busy={busy}
          compacting={meter?.compacting}
          compactedAt={meter?.compactedAt}
          harness="claude"
          ceiling={CLAUDE_COMPACT_CEILING}
          compact={offer}
          finalFocus={finalFocus}
        />
      }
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
