import type { SessionStatus } from "../lib/tcserver/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { deleteThreadWords } from "./deleteThreadWords";

/** A thread menu's Delete… (chrome/useThreadMenu.tsx), in the dialogs chunk:
 *  it names the thread and says what happens to one still at work. */
export function DeleteThreadDialog({
  title,
  status,
  onCancel,
  onConfirm,
  onDone,
}: {
  title: string;
  status: SessionStatus | undefined;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  /** The delete landed: runs once the dialog's exit has played. */
  onDone: () => void;
}) {
  const words = deleteThreadWords(title, status);
  return (
    <ConfirmDialog
      title={words.title}
      body={words.body}
      confirmLabel={words.action}
      danger
      onCancel={onCancel}
      onConfirm={onConfirm}
      onDone={onDone}
    />
  );
}
