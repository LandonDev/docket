import { useEffect, useState } from "react";
import type { RevealedSeat } from "@shared/contract-modelTests";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Loaded } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { CONSOLE } from "../../../components/ui/console";
import { cn } from "../../../lib/cn";
import { refusalWords } from "../../../lib/settingsHome";
import { useModelName } from "./parts";
import { attemptRecord } from "./store";

/** What a record looks like while it is read: its bones are drawn from these lines. */
const SAMPLE = { text: ["Read: the brief and the files it names", "Bash: the checks the repo runs", "Edit: the file it changed", "Bash: the checks again"].join("\n") };

/**
 * What one attempt's thread did, a line per tool call, as the host kept it
 * (`tests.attempt.get`): the record of a thread nobody watched. It opens from
 * a revealed letter's row and from nowhere else: the host answers it only
 * after Reveal, and it names the model.
 */
export function RecordDialog({ letter, seat, onClose }: { letter: string; seat: RevealedSeat; onClose: () => void }) {
  /** `{ text: null }` once the host answered that it kept none. */
  const [record, setRecord] = useState<{ text: string | null } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const name = useModelName(seat.provider, seat.model);
  useEffect(() => {
    let live = true;
    setFailed(null);
    attemptRecord(seat.attemptId).then(
      (text) => live && setRecord({ text }),
      (err) => live && setFailed(refusalWords(err) || "It could not be read."),
    );
    return () => {
      live = false;
    };
  }, [seat.attemptId, turn]);
  return (
    <Modal title={`What ${letter} did`} description={seat.fenced ? `${name}, fenced` : name} size="lg" onClose={onClose}>
      <ModalBody>
        <Loaded
          data={record}
          sample={SAMPLE}
          label="Loading what it did"
          failed={
            failed && !record ? (
              <div role="alert" className="flex min-h-7 items-center gap-3">
                <span className="min-w-0 flex-1 text-muted-foreground">{failed}</span>
                <Button variant="ghost" size="sm" className="-me-2.5" onClick={() => setTurn(turn + 1)}>
                  Retry
                </Button>
              </div>
            ) : null
          }
        >
          {({ text }) =>
            text ? (
              <pre tabIndex={0} aria-label={`What ${letter} did`} className={cn(CONSOLE, "m-0 max-h-[min(60vh,32rem)] overflow-x-hidden overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]")}>
                {text}
              </pre>
            ) : (
              <p className="m-0 text-muted-foreground">No record was kept.</p>
            )
          }
        </Loaded>
      </ModalBody>
      <DialogFooter confirmLabel="Done" onConfirm={onClose} closeOnConfirm />
    </Modal>
  );
}
