import { useState } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { Modal, useModalClose } from "../../../chrome/Modal";
import { Textarea } from "../../../components/ui/textarea";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { modOrCtrl } from "../../../lib/keys";

/**
 * An order that takes his words (docs/LAYOUT.md "Master", "The orders"):
 * Start another like this… (his one line as the new thread's task) and Plan
 * each… / Build each… (a list, one a line, or the things' name). One field
 * and one verb; ⌘↩ sends. The verb sends the master his message
 * (boardOrders.ts); a refusal stays in the dialog as its red line.
 */
type Props = {
  title: string;
  /** The field's label, and what an empty field stands for. */
  label: string;
  hint?: string;
  placeholder?: string;
  /** The verb for what is typed ("Plan 4"). */
  confirmLabel: (text: string) => string;
  /** The verb rests until something is typed. */
  required?: boolean;
  onSend: (text: string) => Promise<unknown>;
  onClose: () => void;
};

export function OrderDialog(props: Props) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={props.onClose} busy={pending} title={props.title} size="md" data-order-dialog="">
      <OrderForm {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function OrderForm({ label, hint, placeholder, confirmLabel, required = false, onSend, onClose, pending, setPending }: Props & { pending: boolean; setPending: (on: boolean) => void }) {
  const close = useModalClose();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ready = !required || text.trim().length > 0;
  const send = async () => {
    if (!ready || pending) return;
    setPending(true);
    setError(null);
    try {
      await onSend(text);
      setPending(false);
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(dialogErrorWords(err));
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        <Field label={label} hint={hint}>
          <Textarea
            autoFocus
            value={text}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && modOrCtrl(e)) {
                e.preventDefault();
                void send();
              }
            }}
            // Read-only while it sends, never disabled: a disabled field drops the keyboard's focus to the page.
            readOnly={pending}
            aria-busy={pending || undefined}
            className="max-h-60 min-h-24 resize-none"
          />
        </Field>
        {/* A refusal is said as it arrives, not only drawn. */}
        <div role="alert">
          <ErrorLine error={error} />
        </div>
      </div>
      <DialogFooter onCancel={onClose} confirmLabel={confirmLabel(text)} pending={pending} disabled={!ready} />
    </form>
  );
}
