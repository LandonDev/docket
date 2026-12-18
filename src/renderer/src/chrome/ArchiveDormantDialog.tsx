import { useState } from "react";
import { archiveDormant } from "../lib/archiveDormant";
import { closeDormantPick, type DormantPick } from "../lib/archiveDormantThreads";
import { dormantByType, type DormantType } from "../lib/threadStripModel";
import { DialogFooter } from "./ConfirmDialog";
import { CheckRow } from "./DialogField";
import { Modal, ModalBody } from "./Modal";

export function ArchiveDormantDialog({ roots, active }: DormantPick) {
  const groups = dormantByType(roots, true);
  const [off, setOff] = useState<Set<DormantType>>(new Set());
  const selected = groups.flatMap(g => off.has(g.type) ? [] : g.threads);
  return (
    <Modal title="Archive dormant threads" size="sm" onClose={closeDormantPick}>
      <ModalBody>
        <div>
          {groups.map(({ type, name, threads }) => (
            <CheckRow key={type} className="[&>span:last-child]:flex-1"
              label={<span className="flex justify-between gap-3">{name}<span className="tabular-nums text-muted-foreground">{threads.length}</span></span>}
              checked={!off.has(type)}
              onCheckedChange={checked => setOff(previous => {
                const next = new Set(previous);
                if (checked) next.delete(type);
                else next.add(type);
                return next;
              })}
            />
          ))}
        </div>
        {groups.some(g => g.type === "master") && (
          <p className="text-sm text-muted-foreground">Each master counts once and takes its settled threads with it.</p>
        )}
      </ModalBody>
      <DialogFooter onCancel={closeDormantPick} closeOnConfirm disabled={!selected.length}
        confirmLabel={`Archive ${selected.length}`}
        onConfirm={() => {
          closeDormantPick();
          archiveDormant(selected, active);
        }}
      />
    </Modal>
  );
}
