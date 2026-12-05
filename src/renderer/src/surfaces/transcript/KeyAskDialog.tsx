import { useState } from "react";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Input } from "../../components/ui/input";
import type { Link } from "../../lib/connection";
import { refusalWords } from "../../lib/settingsHome";

type Props = {
  link: Link;
  ask: { addonId: string; addon: string; name: string };
  /** The value is in the add-on's grant: the card may allow. */
  onSaved: () => void;
  onClose: () => void;
};

/**
 * An addon_key card's Enter key…: one password field for the value a thread asked for, saved straight into the
 * add-on's grant on the thread's host (addons.grant.setFields, as Settings' Add key… does). The value lives in this
 * dialog's state alone: it never reaches the thread, the card's answer or a log.
 */
export function KeyAskDialog(props: Props) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={props.onClose} title="Add key" description={props.ask.addon} size="sm" busy={pending}>
      <KeyAskForm {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function KeyAskForm({ link, ask, onSaved, onClose, pending, setPending }: Props & { pending: boolean; setPending: (pending: boolean) => void }) {
  const close = useModalClose();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!value || pending) return;
    setError(null);
    setPending(true);
    link.request("addons.grant.setFields", { id: ask.addonId, fields: { [ask.name]: value } }).then(
      () => {
        setPending(false);
        onSaved();
        if (close) close(onClose);
        else onClose();
      },
      (err: unknown) => {
        setPending(false);
        setError(refusalWords(err) || "The key was not saved");
      },
    );
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <ModalBody>
        <Field label={ask.name}>
          <Input
            type="password"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={value}
            readOnly={pending}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
          />
        </Field>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={!value} />
    </form>
  );
}
