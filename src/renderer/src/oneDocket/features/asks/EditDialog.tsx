import { useState } from "react";
import { ASK_WORDS_MAX, type Ask } from "@shared/askList";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";

const ALONE = "";

/** What he changed in the dialog: new words, another ask this one is the same as, or the ask deleted. */
export type AskEdit = { words?: string; into?: string; remove?: boolean };

/**
 * An ask, edited by him: reword its line, say it is the same as another ask (the two become one line, every time
 * he said either kept), or delete it. Delete asks once more in place, since it cannot be taken back.
 */
export function EditDialog({ ask, others, onClose, onSave }: { ask: Ask; others: readonly Ask[]; onClose: () => void; onSave: (edit: AskEdit) => Promise<void> }) {
  const [words, setWords] = useState(ask.words);
  const [into, setInto] = useState(ALONE);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const said = words.trim();
  const reworded = !!said && said !== ask.words;
  // A save that failed leaves the dialog open with what he typed (the caller has said why).
  const run = (edit: AskEdit) => {
    setBusy(true);
    void onSave(edit).then(
      () => setBusy(false),
      () => setBusy(false),
    );
  };
  if (deleting) {
    return (
      <Modal title="Delete this ask?" size="sm" busy={busy} onClose={onClose}>
        <ModalBody>
          <p className="text-pretty text-muted-foreground">“{ask.words}” leaves the list on every computer, with each time you said it.</p>
        </ModalBody>
        <DialogFooter onCancel={onClose} confirmLabel="Delete" danger pending={busy} onConfirm={() => run({ remove: true })} />
      </Modal>
    );
  }
  return (
    <Modal title="Edit ask" size="sm" busy={busy} onClose={onClose}>
      <ModalBody>
        <Field label="Ask">
          <Input value={words} maxLength={ASK_WORDS_MAX} onChange={(event) => setWords(event.target.value)} />
        </Field>
        {others.length > 0 && (
          <Field label="Same as">
            <ChoiceSelect
              label="Same as"
              className="w-full"
              value={into}
              onChange={setInto}
              options={[{ value: ALONE, label: "No other ask" }, ...others.map((other) => ({ value: other.id, label: other.words }))]}
            />
          </Field>
        )}
      </ModalBody>
      <DialogFooter
        onCancel={onClose}
        confirmLabel="Save"
        pending={busy}
        disabled={!reworded && !into}
        onConfirm={() => run({ ...(reworded ? { words: said } : {}), ...(into ? { into } : {}) })}
        start={
          <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={busy} onClick={() => setDeleting(true)}>
            Delete…
          </Button>
        }
      />
    </Modal>
  );
}
