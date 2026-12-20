import { useState } from "react";
import type { PictureOp } from "@shared/contract-resources-pictures";
import { DialogFooter } from "../../../../chrome/ConfirmDialog";
import { Plus } from "../../../../chrome/icons";
import { Modal, ModalBody } from "../../../../chrome/Modal";
import { Tip } from "../../../../components/tip";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { loadToast } from "../../../../components/ui/toaster";
import { registry } from "../../../../lib/connection";
import { workErrorWords } from "../../../../lib/workErrorWords";
import type { Ask } from "../model";
import { addOps, showSet, usePicturePicker } from "./PictureSet";

/** New picture set, in the Resources head: a name and the pictures he picks, filed in the scope he is looking at. */
export function NewPictureSet({ asks, refresh }: { asks: readonly Ask[]; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = usePicturePicker((more) => setFiles((had) => [...had, ...more]));
  const ask = asks[0];
  const close = () => {
    setOpen(false);
    setTitle("");
    setFiles([]);
  };
  const create = () => {
    const name = title.trim();
    if (!ask || !name || busy) return;
    setBusy(true);
    void addOps(files)
      .then((adds) => {
        const ops: PictureOp[] = adds.length ? adds : [{ op: "layout", layout: "one" }];
        return registry.linkOf(ask.environmentId).request<{ id: string }>("resources.pictures.new", { scope: ask.scope, title: name, ops }, { retry: false });
      })
      .then(
        (made) => {
          setBusy(false);
          refresh();
          showSet(ask.environmentId, made.id, name);
          close();
        },
        (err) => {
          setBusy(false);
          void loadToast().then((toast) => toast.error(workErrorWords(err) || "The set was not made."));
        },
      );
  };
  return (
    <>
      <Tip label="New picture set">
        <Button variant="ghost" size="icon-sm" aria-label="New picture set" className="text-muted-foreground" disabled={!ask} onClick={() => setOpen(true)}>
          <Plus aria-hidden />
        </Button>
      </Tip>
      {open && (
        <Modal title="New picture set" onClose={close} busy={busy}>
          {picker.field}
          <ModalBody>
            <Input
              aria-label="Name"
              placeholder="Name"
              autoFocus
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void create();
              }}
            />
            {files.length > 0 && (
              <ul className="flex flex-col gap-1">
                {files.map((f, i) => (
                  <li key={i} className="truncate text-[13px] leading-5 text-muted-foreground">
                    {f.name}
                  </li>
                ))}
              </ul>
            )}
          </ModalBody>
          <DialogFooter
            start={
              <Button variant="ghost" size="sm" disabled={busy} onClick={picker.open}>
                <Plus aria-hidden />
                {files.length ? "Add more" : "Choose pictures"}
              </Button>
            }
            onCancel={close}
            confirmLabel="Create"
            pending={busy}
            disabled={!title.trim()}
            onConfirm={() => void create()}
          />
        </Modal>
      )}
    </>
  );
}
