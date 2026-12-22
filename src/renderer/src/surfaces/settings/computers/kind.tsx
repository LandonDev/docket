import { useId } from "react";
import type { SetupKind } from "@server/shared/contract-devices";
import { ChoiceSelect } from "../../../components/choice-select";
import { Input } from "../../../components/ui/input";
import { RadioChoice, RadioGroup } from "../../../components/ui/radio-group";
import { Field, FieldRow } from "../../../chrome/DialogField";
import { ChoiceField } from "./frame";
import { layoutWords } from "../../../lib/layoutWords";

/**
 * A computer's kind as his press names it (docs/agents/pc-setup.md "One of his own computers"): given, one of his own,
 * or managed by someone else, the last with who manages it and the one Work job it serves. The setup link's dialog and
 * a computer's Kind dialog draw it; the box holds the answer (`devices.kind`).
 */

/** What the choice holds while it is being made: managed's two fields may still be empty. */
export type KindDraft = { kind: "given" } | { kind: "own" } | { kind: "managed"; by: string; sector: string };

export const GIVEN: KindDraft = { kind: "given" };

/** The draft as the box takes it, or null while managed lacks who or which job. */
export function kindOfDraft(draft: KindDraft): SetupKind | null {
  if (draft.kind !== "managed") return draft;
  const by = draft.by.trim();
  return by && draft.sector ? { kind: "managed", by, sector: draft.sector } : null;
}

/** One Work job a managed computer may serve: its workspace's sector. */
export type KindJob = { sector: string; name: string };

export function KindChoice({ value, onChange, jobs }: { value: KindDraft; onChange: (next: KindDraft) => void; jobs: readonly KindJob[] }) {
  const id = useId();
  return (
    <ChoiceField label="Kind" id={id}>
      <RadioGroup
        aria-labelledby={id}
        value={value.kind}
        onValueChange={(next) => onChange(next === "managed" ? { kind: "managed", by: "", sector: jobs[0]?.sector ?? "" } : { kind: next as "given" | "own" })}
      >
        <RadioChoice value="given" label="Given" description="Uses the accounts you give it, and nothing more" />
        <RadioChoice value="own" label="One of my own computers" description="Changes skills, rules and memory for every thread, and runs threads on your other computers" />
        <RadioChoice value="managed" label="Managed by someone else" description={layoutWords().managedLine} disabled={jobs.length === 0} />
      </RadioGroup>
      {value.kind === "managed" ? (
        <div className="flex flex-col gap-3 ps-6 pt-1">
          <Field label="Managed by">
            <Input value={value.by} onChange={(e) => onChange({ ...value, by: e.target.value })} placeholder="Purdue" spellCheck={false} autoComplete="off" />
          </Field>
          {jobs.length > 1 ? (
            <FieldRow label="Its job">
              <ChoiceSelect size="sm" label="Its job" value={value.sector} options={jobs.map((j) => ({ value: j.sector, label: j.name }))} onChange={(sector) => onChange({ ...value, sector })} />
            </FieldRow>
          ) : null}
        </div>
      ) : null}
    </ChoiceField>
  );
}
