import { useState } from "react";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field } from "../../chrome/DialogField";
import { Modal, ModalBody } from "../../chrome/Modal";
import { Input } from "../../components/ui/input";
import { wordsOf } from "../../lib/servers";

/** One name, asked for: a group's, a tab's, a web app's. */
export function NameDialog({ title, confirm, was, taken, onSave, onClose }: { title: string; confirm: string; was: string; taken?: (name: string) => boolean; onSave: (name: string) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(was);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const said = name.trim();
  const has = !!said && !!taken?.(said);
  return (
    <Modal title={title} size="sm" busy={busy} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!said || has || busy) return;
          if (said === was) return onClose();
          setBusy(true);
          setError(null);
          onSave(said).then(onClose, (err: unknown) => {
            setError(wordsOf(err));
            setBusy(false);
          });
        }}
      >
        <ModalBody>
          <Field label="Name" error={has ? "Another group has this name" : null}>
            <Input autoFocus value={name} maxLength={80} spellCheck={false} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setName(event.target.value)} />
          </Field>
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter onCancel={onClose} confirmLabel={confirm} pending={busy} disabled={!said || has} />
      </form>
    </Modal>
  );
}
