import { useState, type JSX } from "react";
import { CheckRow } from "./DialogField";
import { DialogFooter } from "./ConfirmDialog";
import { Modal } from "./Modal";
import { useSessionMetas } from "../lib/tcserver/store";
import {
  batchTargets,
  cancelThreadBatch,
  confirmThreadBatch,
  isQueued,
  resourcesHeldBy,
  useBatchPending,
  type BatchRequest,
} from "../lib/threadBatch";
import { useBatchSelection } from "../lib/threadBatchSelection";
import { batchConfirm } from "../lib/threadBatchCopy";

/**
 * The confirm behind Pause all, Stop all and Archive done: "Pause 15
 * running threads on the box?", the count read from the store as it
 * shows. The verb plays the dialog's exit, then starts the batch; the
 * toast reports when it lands.
 */
export function ThreadBatchDialog(): JSX.Element | null {
  const pending = useBatchPending();
  if (!pending) return null;
  return <Confirm key={`${pending.action}:${JSON.stringify(pending.scope)}`} request={pending} />;
}

function Confirm({ request }: { request: BatchRequest }): JSX.Element {
  const sel = useBatchSelection(request.scope);
  const metas = useSessionMetas();
  const targets = batchTargets(request.action, metas, sel);
  const ids = targets.map((t) => t.id);
  const resources = request.action === "archiveDone" ? resourcesHeldBy(ids) : null;
  const queued = targets.filter(isQueued).map((t) => t.id);
  const copy = batchConfirm(request.action, targets.length, request.scope, resources, queued.length);
  const [cleanup, setCleanup] = useState(true);
  const confirm = () => {
    // The threads the count stands for, as he read it: one that qualifies only since is not swept in, and one
    // counted as "remove from the queue" is never stopped if it has started since.
    void confirmThreadBatch(sel, copy.cleanup && cleanup ? { cleanup: true } : {}, ids, queued);
  };
  return (
    <Modal onClose={cancelThreadBatch} title={copy.title} size="sm">
      <div className="flex flex-col gap-4 px-5 py-4" data-batch-confirm={request.action}>
        <p className="text-sm text-muted-foreground">{copy.body}</p>
        {copy.cleanup ? (
          <CheckRow label={copy.cleanup} checked={cleanup} onCheckedChange={setCleanup} />
        ) : null}
      </div>
      <DialogFooter
        onCancel={cancelThreadBatch}
        onConfirm={confirm}
        closeOnConfirm
        confirmLabel={copy.confirmLabel}
        danger={copy.danger || (!!copy.cleanup && cleanup)}
        disabled={targets.length === 0}
      />
    </Modal>
  );
}
