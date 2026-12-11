import { useState } from "react";
import type { Caller } from "@shared/computerKind";
import { planUpdate, type FleetWants, type FleetWhen, type Hold, type PlanComputer, type PlanRow } from "@shared/fleetWant";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../chrome/Modal";
import { ChoiceToggle } from "../../components/choice-toggle";
import { PageError } from "../../components/page";
import { registry } from "../../lib/connection";
import { refusalWords } from "../../lib/settingsHome";
import { itemName, pausesWords } from "../../lib/updatesView";

/**
 * Update all… and a row's Update… (docs/DESIGN.md "Computers", "Updates"): what each computer will change, what is
 * skipped and why, how many running threads pause and where, and the one choice of when Docket installs. Its primary,
 * Update, writes the wants on the box (`fleet.update.run`); each computer then brings itself there. Nothing on screen
 * names a version that is not the newest, and nothing sent can.
 */

const WHEN: readonly { value: FleetWhen; label: string }[] = [
  { value: "idle", label: "When idle" },
  { value: "now", label: "Now" },
];

/** One computer's line of changes: "Docket 1.0.512 → 1.0.515, Codex 0.40.1 → 0.41.0". */
function changesWords(row: PlanRow): string {
  return row.changes.map((c) => `${itemName(c.item)} ${c.from ?? ""}${c.to ? ` → ${c.to}` : row.later ? "" : " → newest"}`.replace(/\s+/g, " ").trim()).join(", ");
}

export function UpdateAllDialog({
  computers,
  caller,
  holds,
  only,
  onClose,
  onDone,
}: {
  computers: readonly PlanComputer[];
  caller: Caller;
  holds: readonly Hold[];
  /** A row's Update…: that computer alone. */
  only?: string;
  onClose: () => void;
  onDone: (wants: FleetWants) => void;
}) {
  const [when, setWhen] = useState<FleetWhen>("idle");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = planUpdate(computers, { caller, when, holds, ...(only ? { only } : {}) });
  const rows = plan.rows.filter((r) => r.changes.length || r.skipped.length);
  const docket = plan.targets.some((t) => t.docket);
  const pauses = pausesWords(plan.rows);
  const name = only ? computers.find((c) => c.environmentId === only)?.name : undefined;
  const update = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      onDone(await registry.primary().request<FleetWants>("fleet.update.run", { targets: plan.targets }));
      onClose();
    } catch (err) {
      setError(refusalWords(err));
      setPending(false);
    }
  };
  return (
    <Modal onClose={onClose} busy={pending} title={name ? `Update ${name}` : "Update all"} size="sm" data-update-all="">
      <ModalBody className="gap-5">
        {error ? <PageError>{error}</PageError> : null}
        <ul className="flex flex-col gap-4">
          {rows.map((row) => (
            <li key={row.environmentId} data-update-row={row.environmentId} className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-[13px] leading-5 font-medium">{row.name}</span>
              {row.changes.length ? (
                <span className="text-xs leading-4 tabular-nums">
                  {changesWords(row)}
                  {row.later ? <span className="text-muted-foreground">, when it is back</span> : null}
                </span>
              ) : null}
              {row.skipped.map((s) => (
                <span key={s.item} className="text-xs leading-4 text-muted-foreground">
                  {`${itemName(s.item)}: ${s.why}`}
                </span>
              ))}
            </li>
          ))}
        </ul>
        {pauses ? <p className="text-xs leading-4 text-muted-foreground">{pauses}</p> : null}
        {docket ? (
          <div className="flex items-center justify-between gap-4">
            <span id="update-when" className="text-[13px] leading-5">
              Docket installs
            </span>
            <ChoiceToggle label="Docket installs" aria-labelledby="update-when" value={when} options={WHEN} onChange={setWhen} />
          </div>
        ) : null}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Update" onConfirm={() => void update()} pending={pending} disabled={!plan.targets.length} />
    </Modal>
  );
}
