import { useState } from "react";
import { sectorLabel, type SectorAccount, type SectorChange, type SectorSnapshot, sameAccount } from "@shared/work/sectors";
import { Field } from "../../../chrome/DialogField";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { PageError, PageRow } from "../../../components/page";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceCombobox } from "../../../components/choice-combobox";
import { sectorName, SECTORS } from "../../../work/shell/actions";
import { useLifeosQuery, useLifeosSession } from "../../../work/shell/lifeos";
import { useSectors, type Directory } from "./useSectors";

export type Selection = { key: string | null; account?: SectorAccount };
type Props = {
  environmentId: string;
  value: string | null;
  onChange: (selection: Selection) => void;
  disabled: boolean;
  directory: Directory;
};

export function selectable(d: Directory, selection: Selection) {
  if (d.busy || d.pending) return false;
  if (!selection.key && !selection.account) return true;
  if (d.state === "ready" && !d.canManage) return false;
  if (d.state === "legacy") return !selection.account && !!selection.key && SECTORS.includes(selection.key);
  return (
    !!d.account &&
    !!selection.account &&
    sameAccount(d.account, selection.account) &&
    (!selection.key || d.data!.rows.some((r) => r.key === selection.key && r.archivedAt === null))
  );
}

export function sectorText(d: Directory, key: string) {
  const row = d.data?.rows.find((r) => r.key === key);
  return row
    ? row.label + (row.archivedAt === null ? "" : " (archived)")
    : SECTORS.includes(key)
      ? sectorName(key)
      : "Unavailable sector (" + key + ")";
}

function Legacy({ environmentId, value, onChange, disabled }: Props) {
  const session = useLifeosSession(environmentId, null);
  const result = useLifeosQuery<{ key: string; label: string }[]>(session, "sectors:list", {});
  const names = new Map(result.status === "ready" ? result.value.map((s) => [s.key, s.label] as const) : []);
  return (
    <Field label="LifeOS sector">
      <ChoiceSelect
        label="LifeOS sector"
        value={value ?? ""}
        className="w-full"
        disabled={disabled}
        options={[{ value: "", label: "None" }, ...SECTORS.map((key) => ({ value: key, label: sectorName(key, names) }))]}
        onChange={(key) => {
          if (!key || SECTORS.includes(key)) onChange({ key: key || null });
        }}
      />
    </Field>
  );
}

function Unavailable({ directory: d }: { directory: Directory }) {
  if (d.state === "loading") return <p role="status">Loading sectors…</p>;
  if (d.state === "denied") return <p role="status" className="text-muted-foreground">Sign in as the owner to use LifeOS sectors.</p>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
      <span role="status">{d.state === "offline" ? "Offline. Sectors may be out of date." : "Couldn’t verify the sector list."}</span>
      <Button type="button" size="sm" variant="secondary" onClick={d.retry}>
        Retry
      </Button>
    </div>
  );
}

export function SectorPicker(props: Props) {
  const { directory: d, value, onChange, disabled } = props;
  const [created, setCreated] = useState<string>();
  if (d.state === "legacy") return <Legacy {...props} />;
  if (!d.data) return <Unavailable directory={d} />;
  const active = d.data.rows.filter((r) => r.archivedAt === null);
  const Picker = active.length > 10 ? ChoiceCombobox : ChoiceSelect;
  const available = !value || active.some((r) => r.key === value);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Field label="LifeOS sector" hint={created && created === value ? "Sector created. It has no workspace access yet." : undefined}>
        <Picker
          label="LifeOS sector"
          className="w-full"
          value={available ? (value ?? "") : ""}
          disabled={disabled || d.busy || !!d.pending}
          options={[{ value: "", label: "None" }, ...active.map((r) => ({ value: r.key, label: r.label }))]}
          onChange={(key) => onChange({ key: key || null, account: d.account })}
        />
      </Field>
      {!available && <p className="break-words text-xs text-muted-foreground">{sectorText(d, value!)}. Choose an active sector.</p>}
      {d.canManage && (
        <Manage
          key={JSON.stringify(d.account)}
          directory={d}
          initial={value}
          disabled={disabled}
          created={(key) => {
            setCreated(key);
            onChange({ key, account: d.account });
          }}
        />
      )}
    </div>
  );
}

export function JobSector({ environmentId, sector }: { environmentId: string; sector: string }) {
  const d = useSectors(environmentId);
  return (
    <PageRow title={sectorText(d, sector)} description="This workspace keeps its sector.">
      {d.canManage && <Manage key={JSON.stringify(d.account)} directory={d} initial={sector} disabled={false} />}
    </PageRow>
  );
}

const reasons: Record<string, string> = {
  conflict: "The list changed. Review the latest version and submit again.",
  "duplicate-label": "That name is in use. Check archived sectors too.",
  "invalid-label": "Use a visible name of up to 80 characters.",
  "operation-reused": "This request was used for a different edit. Review the list.",
  "invalid-order": "The order changed. Review the list before moving this sector.",
  limit: "LifeOS allows 128 sectors, including archives.",
  storage: "Couldn’t save a retry on this device. Check local storage.",
  unreachable: "LifeOS didn’t confirm this change. Retry the same request.",
};

function Manage({
  directory: d,
  initial,
  disabled,
  created,
}: {
  directory: Directory;
  initial: string | null;
  disabled: boolean;
  created?: (key: string) => void;
}) {
  const [open, setOpen] = useState<"create" | "manage" | null>(null);
  const [selected, setSelected] = useState(initial);
  const [draft, setDraft] = useState("");
  const [archive, setArchive] = useState(false);
  const [error, setError] = useState("");
  const snapshot = d.data!;
  const [reviewed, setReviewed] = useState(snapshot.revision);
  const rows = snapshot.rows;
  const active = rows.filter((r) => r.archivedAt === null);
  const item = rows.find((r) => r.key === selected);
  const index = active.findIndex((r) => r.key === selected);
  const creating = open === "create";
  const pending = d.pending;
  const locked = disabled || d.busy || !!pending;
  const name = draft.trim().normalize("NFC");
  const valid = sectorLabel.safeParse(draft).success;
  const choose = (row?: SectorSnapshot["rows"][number]) => {
    setReviewed(snapshot.revision);
    setSelected(row?.key ?? null);
    setDraft(row?.label ?? "");
    setArchive(false);
    setError("");
  };
  const close = () => {
    setOpen(null);
    setError("");
    setArchive(false);
  };
  const send = async (change: SectorChange) => {
    if (d.busy || disabled || snapshot.revision === null || !d.account) return;
    if (!pending && reviewed !== snapshot.revision) {
      setReviewed(snapshot.revision);
      setError(reasons.conflict);
      return;
    }
    setError("");
    const answer = await d.apply(
      pending ?? {
        version: 1,
        account: d.account,
        operationId: crypto.randomUUID(),
        baseRevision: snapshot.revision,
        change,
      },
    );
    if (!answer) return;
    if (answer.revision !== undefined) setReviewed(answer.revision);
    if (!answer.ok) {
      setError(reasons[answer.code] ?? "LifeOS couldn’t make that change. Check the sector and try again.");
      return;
    }
    if (change.kind === "create" && answer.key) created?.(answer.key);
    if (change.kind !== "reorder") close();
  };
  const move = (by: number) => {
    const keys = active.map((r) => r.key);
    const [key] = keys.splice(index, 1);
    keys.splice(index + by, 0, key);
    void send({ kind: "reorder", keys });
  };
  const verb = creating ? "Create sector" : archive ? "Archive sector" : item?.archivedAt != null ? "Restore sector" : "Rename sector";
  const confirm = () => {
    if (locked) return;
    if (creating && valid) return void send({ kind: "create", label: name });
    if (!item) return;
    if (archive) void send({ kind: "archive", key: item.key });
    else if (item.archivedAt !== null) void send({ kind: "restore", key: item.key });
    else if (valid && name !== item.label) void send({ kind: "rename", key: item.key, label: name });
  };
  const Picker = rows.length > 10 ? ChoiceCombobox : ChoiceSelect;
  const recovering = pending && !d.busy;
  const retry = recovering && (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <span role="status">{reasons.unreachable}</span>
      <Button size="sm" variant="secondary" type="button" disabled={disabled} onClick={() => void send(pending.change)}>
        Retry edit
      </Button>
    </div>
  );
  return (
    <>
      <span className="flex flex-wrap items-center gap-1 -ms-2">
        {created && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={locked}
            onClick={() => {
              choose();
              setOpen("create");
            }}
          >
            New sector…
          </Button>
        )}
        {!!rows.length && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={locked}
            onClick={() => {
              choose(rows.find((r) => r.key === initial) ?? rows[0]);
              setOpen("manage");
            }}
          >
            Manage sectors…
          </Button>
        )}
      </span>
      {!open && retry}
      {open && (
        <Modal size="sm" title={creating ? "New sector" : archive ? "Archive sector?" : "Manage sectors"} busy={d.busy} onClose={close}>
          <ModalBody>
            {creating && <p className="text-[13px]">Create a sector in LifeOS. Link it separately to give a workspace access.</p>}
            {!creating && !archive && (
              <Field label="Sector">
                <Picker
                  label="Sector"
                  className="w-full"
                  value={selected ?? ""}
                  disabled={locked}
                  options={rows.map((r) => ({ value: r.key, label: r.label, group: r.archivedAt === null ? "Active" : "Archived" }))}
                  onChange={(key) => choose(rows.find((r) => r.key === key))}
                />
              </Field>
            )}
            {archive ? (
              <p className="break-words">
                Archiving {item?.label} stops new links and filing. Existing access, drafts, feeds and scheduled work continue.
              </p>
            ) : item?.archivedAt != null ? (
              <p>Restore this sector at the end of the list. Revoked access stays revoked.</p>
            ) : (
              <Field label="Sector name" error={draft && !valid ? reasons["invalid-label"] : undefined}>
                <Input
                  autoFocus
                  value={draft}
                  disabled={locked}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.stopPropagation();
                      confirm();
                    }
                  }}
                />
              </Field>
            )}
            {!creating && !archive && index >= 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" type="button" variant="secondary" disabled={locked || index === 0} onClick={() => move(-1)}>
                  Move up
                </Button>
                <Button
                  size="sm"
                  type="button"
                  variant="secondary"
                  disabled={locked || index === active.length - 1}
                  onClick={() => move(1)}
                >
                  Move down
                </Button>
                {!item?.builtIn && (
                  <Button size="sm" type="button" variant="ghost" disabled={locked} onClick={() => setArchive(true)}>
                    Archive…
                  </Button>
                )}
              </div>
            )}
            {error && !recovering && <PageError>{error}</PageError>}
            {retry}
          </ModalBody>
          <DialogFooter
            pending={d.busy}
            onCancel={close}
            confirmLabel={verb}
            onConfirm={confirm}
            disabled={
              locked || (creating ? !valid : !item || (!archive && item.archivedAt === null && (!valid || name === item.label)))
            }
          />
        </Modal>
      )}
    </>
  );
}
