import { useState } from "react";
import type { WorkspaceCatalog, CatalogChange } from "@shared/contract-oneDocket";
import { useSectors } from "./useSectors";
import { keyOf } from "@shared/oneDocket/identity";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Input } from "../../../components/ui/input";
import { ChoiceSelect } from "../../../components/choice-select";
import { PageError, PageSection } from "../../../components/page";
import { linkMay } from "../../../lib/linkMay";
import { createWorkWorkspace } from "../../../work/shell/actions";
import type { CatalogSnapshot } from "../catalog/types";
import type { CatalogSync } from "../catalogSync/client";
import { useChanges } from "./useChanges";
import { repositories, patch, usable, type Workspace, type Row } from "./model";
import { SectorPicker, selectable, type Selection } from "./SectorPicker";

export type Edit = { row: Row } | { parent: Workspace } | { create: true };
export type Context = { sync: CatalogSync; layout: WorkspaceCatalog; snapshot: CatalogSnapshot; writable: boolean };
type Props = Context & { edit: Edit; close: () => void; select: (id: string) => void };

export function Editor(props: Props) {
  const actions = useChanges(props.sync, props.layout, props.writable);
  const { edit } = props;
  const title =
    "row" in edit ? ("workspaceKey" in edit.row ? "Edit project" : "Edit workspace") : "parent" in edit ? "New project" : "New workspace";
  return (
    <Modal title={title} className="data-[nested-dialog-open]:invisible" onClose={props.close} busy={actions.busy}>
      <Form {...props} actions={actions} />
    </Modal>
  );
}

function Form({ edit, layout, snapshot, actions, close, select, writable }: Props & { actions: ReturnType<typeof useChanges> }) {
  const exit = useModalClose()!;
  const row = "row" in edit ? edit.row : undefined;
  const parent = "parent" in edit ? edit.parent : undefined;
  const [label, setLabel] = useState(row?.label ?? "");
  const [archived, setArchived] = useState(!!row?.archived);
  const [host, setHost] = useState(row?.defaultHost ?? "");
  const [repos, setRepos] = useState(row?.repoKeys ?? []);
  const [selection, setSector] = useState<Selection>({ key: null });
  const [operation, setOperation] = useState(() => crypto.randomUUID());
  const sector = selection.key;
  const [created, setCreated] = useState<Extract<CatalogChange, { type: "workspace.create" }> | null>(null);
  const [attempted, setAttempted] = useState(false);
  const hosts = snapshot.hosts.filter(usable);
  const work = hosts.filter((h) => h.workEnabled && linkMay(h.environmentId, "workspace.create", { kind: "work" }));
  const target = work.find((h) => h.host === host);
  const directory = useSectors("create" in edit ? target?.environmentId ?? "" : "");
  const active = selectable(directory, selection);
  const latest = row && [...layout.workspaces, ...layout.projects].find((r) => keyOf(r.key) === keyOf(row.key));
  const changed = !!row && JSON.stringify(latest) !== JSON.stringify(row);
  const newWork = "create" in edit && !!host;
  const disabled = actions.blocked || !!created || attempted;
  const name = label.trim();
  const choices = row ? repositories(layout, snapshot, row) : [];
  const selected = new Set(repos.map(keyOf));
  const removed = choices.filter((c) => !selected.has(c.id) && row?.repoKeys?.some((r) => keyOf(r) === c.id));
  const done = (answer: { key?: Row["key"] }) => {
    actions.finish();
    exit(() => {
      if (answer.key?.[0] === "workspace") select(keyOf(answer.key));
      close();
    });
  };
  const submit = () => {
    if (actions.retry) return actions.retry();
    if (!name || changed || actions.blocked || (newWork && name.length > 200)) return;
    if (created) return actions.save(created, done);
    if (row)
      return actions.save(
        patch(row, { label: name, ...(host !== (row.defaultHost ?? "") && { defaultHost: host || null }), archived, repoKeys: repos }),
        done,
      );
    if (parent) return actions.save({ type: "project.create", label: name, workspaceKey: parent.key }, done);
    if (!newWork) return actions.save({ type: "workspace.create", label: name }, done);
    if (!target || attempted || !active) return;
    return actions.save(async () => {
      setAttempted(true);
      const binding = sector && selection.account ? { sectorAccount: selection.account, sectorOperation: operation } : {};
      const native = await createWorkWorkspace(target.environmentId, { name, sector, ...binding }).catch(error => {
        if (binding.sectorOperation) setAttempted(false);
        throw error;
      });
      const add: Extract<CatalogChange, { type: "workspace.create" }> = {
        type: "workspace.create",
        label: name,
        source: ["job", target.host, native.id],
      };
      setCreated(add);
      return add;
    }, done);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <ModalBody>
        <Field label="Name">
          <Input maxLength={newWork ? 200 : 500} value={label} disabled={disabled} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        {"create" in edit && (
          <>
            <Field
              label="Workspace type"
              hint={
                newWork
                  ? "Creates a Work folder on the chosen computer with the usual Work permissions. The sector stays fixed."
                  : "Group projects and repos without creating a folder or granting access."
              }
            >
              <ChoiceSelect
                label="Workspace type"
                disabled={disabled}
                value={host}
                className="w-full"
                options={[{ value: "", label: "Shared group" }, ...work.map((h) => ({ value: h.host, label: "Work on " + h.name }))]}
                onChange={(value) => {
                  setHost(value);
                  setSector({ key: null });
                  setOperation(crypto.randomUUID());
                }}
              />
            </Field>
            {target && (
              <SectorPicker
                key={target.host}
                environmentId={target.environmentId}
                value={sector}
                directory={directory}
                onChange={s => { setSector(s); setOperation(crypto.randomUUID()); }}
                disabled={disabled}
              />
            )}
            {created && !actions.busy && !actions.closing && (
              <p role="status" className="text-[13px]">
                The Work workspace exists. Add it to the shared list to manage it here.
              </p>
            )}
            {attempted && !created && !actions.busy && (
              <p className="text-[13px]">Check the computer’s list before creating another workspace. You can add an existing one here.</p>
            )}
          </>
        )}
        {row && (
          <>
            <Field label="Default computer">
              <ChoiceSelect
                label="Default computer"
                className="w-full"
                disabled={disabled}
                value={host}
                options={[
                  { value: "", label: "No preference" },
                  ...hosts.map((h) => ({ value: h.host, label: h.name })),
                  ...(host && !hosts.some((h) => h.host === host) ? [{ value: host, label: "Unavailable computer" }] : []),
                ]}
                onChange={setHost}
              />
            </Field>
            <PageSection title="Repositories" description="Adding a repo grants no access.">
              {!choices.length && (
                <p className="text-xs text-muted-foreground">
                  {"workspaceKey" in row ? "Add a repo to the workspace first." : "No repositories available."}
                </p>
              )}
              {choices.map((c) => (
                <CheckRow
                  key={c.id}
                  checked={selected.has(c.id)}
                  disabled={disabled || !!c.reason}
                  label={
                    <span className="break-words">
                      {c.label}
                      {c.locations && " on " + c.locations}
                      {c.reason && " (" + c.reason + ")"}
                    </span>
                  }
                  onCheckedChange={(on) => setRepos(on ? [...repos, c.source] : repos.filter((r) => keyOf(r) !== c.id))}
                />
              ))}
              {removed.length > 0 && (
                <p role="status" className="break-words text-xs text-muted-foreground">
                  Removing {removed.map((c) => c.label).join(", ")} here leaves all links, other workspaces and threads intact.
                </p>
              )}
            </PageSection>
            <CheckRow checked={archived} disabled={disabled} onCheckedChange={setArchived} label="Archive in One Docket" />
            {archived && <p className="text-xs text-muted-foreground">Folders, threads and access links stay in place.</p>}
          </>
        )}
        {changed && !actions.retry && !actions.busy && !actions.closing && (
          <PageError>
            The saved version changed to {latest?.label ?? "an unavailable item"}. Your edits are still here. Reopen to edit the latest
            version.
          </PageError>
        )}
        {!writable && !actions.busy && !actions.closing && <PageError>Editing is paused. Wait for the box to reconnect.</PageError>}
        {actions.error && <PageError>{actions.error}</PageError>}
      </ModalBody>
      <DialogFooter
        onCancel={close}
        pending={actions.busy}
        confirmLabel={actions.retry ? "Retry" : created && !actions.busy && !actions.closing ? "Add to list" : row ? "Save" : sector && selection.account ? "Create and link" : "Create"}
        disabled={
          !writable || (!actions.retry && (!name || changed || (!created && newWork && (!target || attempted || !active || name.length > 200))))
        }
      />
    </form>
  );
}
