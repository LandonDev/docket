import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { useState } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, useModalClose } from "../../../chrome/Modal";
import { archiveCopy, type ArchiveWhich } from "./boardActions";

type Props = {
  which: ArchiveWhich;
  count: number;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
};

/**
 * "Archive 3 done threads?" / "Archive all 7 threads?" with the live
 * count. Confirm is `batch.archive`; the rows leave the board from the
 * sessions push. No clean-up checkbox (I R15): a batch archive never
 * deletes anything — a thread's worktrees, simulators and dev instances
 * are removed only from its Resources, by name.
 */
export function ArchiveBatchDialog(props: Props) {
  const [pending, setPending] = useState(false);
  const copy = archiveCopy(props.which, props.count);
  return (
    <Modal onClose={props.onCancel} busy={pending} title={copy.title} size="sm">
      <Body {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function Body({ which, count, onCancel, onConfirm, pending, setPending }: Props & { pending: boolean; setPending: (on: boolean) => void }) {
  const copy = archiveCopy(which, count);
  const close = useModalClose();
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      setPending(false);
      if (close) close(onCancel);
      else onCancel();
    } catch (err) {
      setError(dialogErrorWords(err));
      setPending(false);
    }
  };
  return (
    <>
      <div className="flex flex-col gap-4 px-5 py-4" data-archive-batch={which}>
        <p className="text-sm text-muted-foreground">{copy.body}</p>
        <ErrorLine error={error} />
      </div>
      <DialogFooter onCancel={onCancel} onConfirm={() => void confirm()} confirmLabel={copy.confirmLabel} pending={pending} disabled={count === 0} />
    </>
  );
}
