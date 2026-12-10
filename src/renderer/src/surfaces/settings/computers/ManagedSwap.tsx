import { useEffect, useState } from "react";
import { MANAGED_LOSES } from "@server/shared/computerKind";
import type { RekeyOutcome, RekeyPreview, RekeyStart } from "@server/shared/contract-devices";
import { ChoiceSelect } from "../../../components/choice-select";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Switch } from "../../../components/ui/switch";
import { Region } from "../../../components/bones";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../../chrome/DialogField";
import { previewManaged, startManaged } from "../../../lib/devicesClient";
import { clockTime } from "../../../lib/duration";
import { refusalWords } from "../../../lib/settingsHome";
import type { KindJob } from "./kind";

/**
 * "Change to a managed computer…" (devices/rekey.ts; several-computers.md "A full key swapped in place"): on the giver's
 * page of a computer that holds an old full key. Before his press the dialog lists the keys that end and what the
 * computer loses; one switch makes its new key the narrower one. Nothing is done at the computer itself.
 */

export type ManagedSwapProps = {
  envId: string;
  name: string;
  jobs: readonly KindJob[];
  onClose: () => void;
  /** Seams for the dom test and the preview; the box through this Mac's own server otherwise. */
  preview?: (envId: string) => Promise<RekeyPreview>;
  start?: (params: RekeyStart) => Promise<RekeyOutcome>;
};

export function ManagedSwapDialog(props: ManagedSwapProps) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={props.onClose} busy={pending} title={`Change ${props.name} to a managed computer`} size="sm">
      <SwapBody {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function SwapBody({ envId, jobs, onClose, preview = previewManaged, start = startManaged, pending, setPending }: ManagedSwapProps & { pending: boolean; setPending: (on: boolean) => void }) {
  const close = useModalClose();
  const [read, setRead] = useState<{ preview: RekeyPreview } | { error: string } | null>(null);
  const [by, setBy] = useState(jobs[0]?.name ?? "");
  const [sector, setSector] = useState(jobs[0]?.sector ?? "");
  const [narrow, setNarrow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    preview(envId).then(
      (p) => live && setRead({ preview: p }),
      (err) => live && setRead({ error: refusalWords(err) }),
    );
    return () => {
      live = false;
    };
  }, [envId, preview]);
  const shown = read && "preview" in read ? read.preview : null;
  const refused = read ? ("error" in read ? read.error : (shown?.refusal ?? null)) : null;
  const ready = !!shown && !refused && !!by.trim() && !!sector && waiting === null;
  const done = (): void => (close ? close(onClose) : onClose());
  const change = async (): Promise<void> => {
    if (!ready) return;
    setPending(true);
    setError(null);
    try {
      const outcome = await start({ envId, by: by.trim(), sector, narrow });
      setPending(false);
      if (outcome.state === "done") done();
      else if (outcome.state === "waiting") setWaiting(outcome.expiresAt);
      else setError(outcome.why);
    } catch (err) {
      setError(refusalWords(err));
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) void change();
      }}
    >
      <ModalBody>
        <Field label="Managed by">
          <Input value={by} onChange={(e) => setBy(e.target.value)} placeholder="Purdue" spellCheck={false} autoComplete="off" disabled={pending || waiting !== null} />
        </Field>
        {jobs.length > 1 ? (
          <FieldRow label="Its job">
            <ChoiceSelect size="sm" label="Its job" value={sector} options={jobs.map((j) => ({ value: j.sector, label: j.name }))} onChange={setSector} />
          </FieldRow>
        ) : null}
        <FieldRow label="Its threads stop at edits" description="Its key cannot approve a thread's edits or commands">
          <Switch checked={narrow} onCheckedChange={setNarrow} disabled={pending || waiting !== null} />
        </FieldRow>
        <Region loading={read === null} label="Loading" bones={() => <Facts keys={["Purdue laptop"]} />}>
          {shown && !refused ? <Facts keys={shown.keys.map((k) => k.name)} /> : null}
        </Region>
        {waiting !== null ? (
          <p className="text-xs text-muted-foreground">It has until {clockTime(waiting)} to finish. Until then its key is unchanged.</p>
        ) : (
          <ErrorLine error={error ?? (refused ? `Not now: ${refused.charAt(0).toLowerCase()}${refused.slice(1)}.` : null)} />
        )}
      </ModalBody>
      {waiting !== null ? (
        <DialogFooter>
          <Button type="button" onClick={done}>
            Done
          </Button>
        </DialogFooter>
      ) : (
        <DialogFooter onCancel={onClose} confirmLabel="Change" pending={pending} disabled={!ready} />
      )}
    </form>
  );
}

/** The keys that end, then what it loses: two short lists, each under its label. */
function Facts({ keys }: { keys: readonly string[] }) {
  return (
    <>
      <FactList label="Keys that end" items={keys} />
      <FactList label="It loses" items={MANAGED_LOSES} />
    </>
  );
}

function FactList({ label, items }: { label: string; items: readonly string[] }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      <ul className="flex flex-col gap-0.5 text-sm">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
