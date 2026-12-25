import { useEffect, useState } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Checkbox } from "../../../components/ui/checkbox";
import { Input } from "../../../components/ui/input";
import type { Desk } from "./desk";
import { faultOf } from "./ends";
import type { Pane } from "./pane";
import { joinPath } from "./paths";
import { octal, type Row } from "./rows";

const WHO = [
  ["Owner", 6],
  ["Group", 3],
  ["Everyone", 0],
] as const;
const MAY = [
  ["Read", 4],
  ["Write", 2],
  ["Run", 1],
] as const;

/** Who may do what with what he chose, and whose it is. */
export function RightsDialog({ desk, pane, rows, onClose }: { desk: Desk; pane: Pane; rows: readonly Row[]; onClose(): void }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal title="Permissions" description={rows.length === 1 ? rows[0]!.name : `${rows.length} items`} size="sm" busy={pending} onClose={onClose}>
      <RightsForm desk={desk} pane={pane} rows={rows} pending={pending} setPending={setPending} onClose={onClose} />
    </Modal>
  );
}

function RightsForm({ desk, pane, rows, pending, setPending, onClose }: { desk: Desk; pane: Pane; rows: readonly Row[]; pending: boolean; setPending(pending: boolean): void; onClose(): void }) {
  const close = useModalClose();
  const [first] = rows;
  const started = first!.file.mode & 0o7777;
  const [text, setText] = useState(octal(started));
  const [touched, setTouched] = useState(false);
  const [whose, setWhose] = useState({ owner: first!.file.owner ?? "", group: first!.file.group ?? "" });
  const [was, setWas] = useState(whose);
  const [all, setAll] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const mode = /^[0-7]{3,4}$/.test(text) ? parseInt(text, 8) : null;
  const folders = rows.some((r) => r.file.kind === "folder");
  // a listing may know the owner as a number alone; the thing itself says the name
  useEffect(() => {
    if (rows.length > 1) return;
    let over = false;
    void pane.files?.stat(joinPath(pane.now.folder, first!.name)).then(
      ({ owner, group }) => {
        if (over) return;
        const said = { owner: owner ?? "", group: group ?? "" };
        setWas((old) => (setWhose((now) => (now.owner === old.owner && now.group === old.group ? said : now)), said));
      },
      () => undefined,
    );
    return () => void (over = true);
  }, [pane, first, rows.length]);
  const set = (next: string): void => (setTouched(true), setText(next));
  const save = async (): Promise<void> => {
    setPending(true);
    setFault(null);
    const asked = { mode: touched ? mode : null, owner: whose.owner.trim() === was.owner ? "" : whose.owner.trim(), group: whose.group.trim() === was.group ? "" : whose.group.trim(), all: all && folders };
    try {
      await desk.setRights(pane, rows, asked);
    } catch (err) {
      setFault(faultOf(err).words);
      setPending(false);
      return;
    }
    close?.(onClose);
  };
  const changed = (touched && mode !== null) || whose.owner.trim() !== was.owner || whose.group.trim() !== was.group;
  return (
    <form onSubmit={(event) => (event.preventDefault(), changed && mode !== null && void save())}>
      <ModalBody>
        <div role="group" aria-label="Who may do what" className="grid grid-cols-[1fr_repeat(3,56px)] items-center gap-y-2 text-[13px] leading-5">
          <span />
          {MAY.map(([may]) => (
            <span key={may} className="text-center text-xs font-medium text-muted-foreground">
              {may}
            </span>
          ))}
          {WHO.map(([who, at]) => (
            <div key={who} className="contents">
              <span>{who}</span>
              {MAY.map(([may, bit]) => (
                <span key={may} className="grid place-items-center">
                  <Checkbox aria-label={`${who}: ${may.toLowerCase()}`} disabled={mode === null || pending} checked={mode !== null && ((mode >> at) & bit) !== 0} onCheckedChange={() => mode !== null && set(octal(mode ^ (bit << at)))} />
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Mode" error={mode === null ? "Three or four digits, 0 to 7" : undefined}>
            <Input value={text} spellCheck={false} inputMode="numeric" maxLength={4} disabled={pending} className="font-mono" onChange={(event) => set(event.target.value)} />
          </Field>
          <Field label="Owner">
            <Input value={whose.owner} spellCheck={false} disabled={pending} onChange={(event) => setWhose({ ...whose, owner: event.target.value })} />
          </Field>
          <Field label="Group">
            <Input value={whose.group} spellCheck={false} disabled={pending} onChange={(event) => setWhose({ ...whose, group: event.target.value })} />
          </Field>
        </div>
        {folders ? <CheckRow label="Change everything inside too" checked={all} onCheckedChange={setAll} disabled={pending} /> : null}
        <ErrorLine error={fault} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={!changed || mode === null} />
    </form>
  );
}
