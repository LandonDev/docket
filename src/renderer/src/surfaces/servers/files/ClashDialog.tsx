import { useEffect, useState } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { CheckRow } from "../../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Button } from "../../../components/ui/button";
import { copyName, placeName, type Copy, type Names } from "./copyWords";
import { faultOf, type Call } from "./ends";
import { nameOf } from "./paths";

const SHOWN = 6;

interface Clash {
  copy: Copy;
  others: readonly Copy[];
  names: Names;
  call: Call;
  /** it was answered, here or in another window */
  over: boolean;
  onClose(): void;
}

/** Names that are taken where a copy goes: asked once for all of them, and for the other copies that wait on the same if he says so. */
export function ClashDialog(props: Clash) {
  const [pending, setPending] = useState(false);
  const { clashes } = props.copy;
  return (
    <Modal title={clashes.length === 1 ? `“${clashes[0]}” is already there` : `${clashes.length === 100 ? "100 or more" : clashes.length} names are already there`} busy={pending} onClose={props.onClose}>
      <ClashBody {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function ClashBody({ copy, others, names, call, over, onClose, pending, setPending }: Clash & { pending: boolean; setPending(pending: boolean): void }) {
  const close = useModalClose();
  const [same, setSame] = useState(others.length > 0);
  const [fault, setFault] = useState<string | null>(null);
  const { clashes } = copy;
  useEffect(() => {
    if (over) close?.(onClose);
  }, [over, close, onClose]);
  const answer = async (clash: "replace" | "both" | "skip" | null): Promise<void> => {
    setPending(true);
    setFault(null);
    const all = same ? [copy, ...others] : [copy];
    const say = async (): Promise<void> => {
      for (const { id } of all) await call("servers.transfers.act", clash ? { id, act: "answer", clash } : { id, act: "stop" });
    };
    try {
      await say();
    } catch (err) {
      setFault(faultOf(err).words);
      setPending(false);
      return;
    }
    close?.(onClose);
  };
  const where = `“${nameOf(copy.to.file)}” on ${placeName(copy.to, names)}`;
  return (
    <>
      <ModalBody>
        <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
          In {where}, for the copy of “{copyName(copy)}”. Replace puts the new files over the old and keeps what else a folder holds.
        </p>
        {clashes.length > 1 ? (
          <ul className="flex flex-col text-[13px] leading-6">
            {clashes.slice(0, SHOWN).map((name) => (
              <li key={name} className="truncate">
                {name}
              </li>
            ))}
            {clashes.length > SHOWN ? <li className="text-muted-foreground">and {clashes.length - SHOWN} more</li> : null}
          </ul>
        ) : null}
        {others.length ? <CheckRow label={others.length === 1 ? "Do the same for the other copy that asks" : `Do the same for the other ${others.length} copies that ask`} checked={same} onCheckedChange={setSame} disabled={pending} /> : null}
        <ErrorLine error={fault} />
      </ModalBody>
      <DialogFooter
        start={
          <Button variant="ghost" disabled={pending} onClick={() => void answer(null)}>
            Stop the copy
          </Button>
        }
        pending={pending}
        confirmLabel="Replace"
        onConfirm={() => void answer("replace")}
      >
        <Button variant="secondary" disabled={pending} onClick={() => void answer("skip")}>
          Skip
        </Button>
        <Button variant="secondary" disabled={pending} onClick={() => void answer("both")}>
          Keep both
        </Button>
      </DialogFooter>
    </>
  );
}
