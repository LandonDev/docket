import type { SectorKey } from "@shared/work";
import { Field } from "../../../chrome/DialogField";
import { ChoiceSelect } from "../../../components/choice-select";
import { sectorName, SECTORS } from "../../../work/shell/actions";
import { useLifeosQuery, useLifeosSession } from "../../../work/shell/lifeos";

// Offer only the built-in keys on the current directory. 23 can extend the
// directory here without coupling sector creation to a workspace or grant.
export function SectorPicker({
  environmentId,
  value,
  onChange,
  disabled,
}: {
  environmentId: string;
  value: SectorKey | null;
  onChange: (value: SectorKey | null) => void;
  disabled: boolean;
}) {
  const session = useLifeosSession(environmentId, null);
  const result = useLifeosQuery<{ key: string; label: string }[]>(session, "sectors:list", {});
  const names = new Map(result.status === "ready" ? result.value.map((s) => [s.key, s.label] as const) : []);
  return (
    <Field label="LifeOS sector">
      <ChoiceSelect
        label="LifeOS sector"
        value={value ?? ""}
        className="w-full"
        disabled={disabled}
        options={[{ value: "", label: "None" }, ...SECTORS.map((key) => ({ value: key, label: sectorName(key, names) }))]}
        onChange={(key) => {
          if (!key || SECTORS.includes(key)) onChange(key || null);
        }}
      />
    </Field>
  );
}
