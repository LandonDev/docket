import { useState, type ReactNode } from "react";
import { WORKSPACE_NAME_MAX } from "@shared/domain";
import { headlessOf } from "@shared/linkHomes";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Input } from "../../../components/ui/input";
import { registry, useEnvironmentStatuses, type EnvironmentStatus } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { capsMay } from "../../../lib/linkMayCore";
import { useWorkHosts } from "../../../lib/workSwitch";
import { createWorkWorkspace } from "../../../work/shell/actions";
import type { WorkspaceActions } from "../../navigation/workspaceRail";
import type { JobKey, WorkspaceIdentity } from "../../identity";
import type { WorkspaceLinks } from "../combine";
import { ChoiceSelect } from "../../../components/choice-select";
import { SectorPicker, selectable, sectorText, type Selection } from "./SectorPicker";
import { useSectors } from "./useSectors";

export function creationHome(primary: string, hosts: ReadonlySet<string>, statuses: ReadonlyMap<string, EnvironmentStatus>) {
  for (const [id, status] of statuses) {
    if (hosts.has(id) && status.transport === "open" && headlessOf(status.lastHello?.build)) return id;
  }
  return hosts.has(primary) && statuses.get(primary)?.transport === "open" ? primary : null;
}

type Props = {
  rail: WorkspaceActions; identity: WorkspaceIdentity; close(): void;
  /** With both, a code folder may name a project: its Add code dialog opens on the folder dialog. */
  links?: WorkspaceLinks; addCode?(job: JobKey): void;
  /** The kind it opens on; by itself, a project where one can be made, else a code folder. */
  start?: Kind;
};

export function NewWorkspace({ rail, identity, close, links, addCode, start }: Props) {
  const hosts = useWorkHosts();
  const statuses = useEnvironmentStatuses();
  const home = creationHome(registry.primaryEnvironmentId, hosts, statuses);
  const allowed = home && registry.holds(home) && capsMay(statuses.get(home)?.lastHello, "workspace.create");
  const [pending, setPending] = useState(false);
  // Only where Add code would offer the folder dialog: this window may make a workspace.
  const mayAdd = capsMay(statuses.get(registry.primaryEnvironmentId)?.lastHello, "workspace.create");
  const jobs = links?.pickFolder && addCode && mayAdd
    ? links.identity.tabs.flatMap(tab => tab.job && links.state(tab.job) === "ready" ? [tab.job] : [])
    : [];
  return (
    <WorkspaceDialog home={home} start={start ?? (allowed ? "job" : "code")} pending={pending} close={close} jobs={jobs}
      chooseFolder={job => job && addCode ? addCode(job) : rail.onOpenProject?.(undefined, "Add workspace")}>
      {home && allowed && (
        <ProjectForm key={home} home={home} identity={identity} rail={rail} close={close}
          pending={pending} setPending={setPending} />
      )}
    </WorkspaceDialog>
  );
}

type Kind = "job" | "code";

export function WorkspaceDialog({ home, start, pending, close, chooseFolder, jobs = [], children }: {
  home: string | null; start: Kind; pending: boolean; close(): void; chooseFolder(job?: JobKey): void;
  jobs?: readonly { key: JobKey; label: string }[]; children?: ReactNode;
}) {
  const [kind, setKind] = useState(start);
  const [job, setJob] = useState<JobKey | "">("");
  return (
    <Modal title="New workspace" size="sm" busy={pending} onClose={close}>
      <ModalBody className="pb-0">
        <ChoiceToggle label="Workspace type" value={kind} onChange={setKind} disabled={pending}
          options={[{ value: "job", label: "Project" }, { value: "code", label: "Code folder" }]} />
      </ModalBody>
      {kind === "code" ? (
        <>
          <ModalBody>
            {jobs.length ? (
              <Field label="Project">
                <ChoiceSelect label="Project" className="w-full" value={job} onChange={setJob}
                  options={[{ value: "", label: "None" }, ...jobs.map(({ key, label }) => ({ value: key, label }))]} />
              </Field>
            ) : <p className="text-muted-foreground">You can add it to a project later.</p>}
          </ModalBody>
          <DialogFooter onCancel={close} confirmLabel="Choose folder…" closeOnConfirm onConfirm={() => {
            close();
            chooseFolder(job || undefined);
          }} />
        </>
      ) : children || (
        <>
          <ModalBody>
            <p role="status" className="text-muted-foreground">
              {home ? "You don’t have permission to create a project here." : "Turn on Work in Settings to create a project."}
            </p>
          </ModalBody>
          <DialogFooter onCancel={close} />
        </>
      )}
    </Modal>
  );
}

function ProjectForm({ rail, identity, home, close, pending, setPending }: Props & {
  home: string; pending: boolean; setPending(value: boolean): void;
}) {
  const dismiss = useModalClose();
  const directory = useSectors(home);
  const [selection, setSelection] = useState<Selection>({ key: null });
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [operation, setOperation] = useState(() => crypto.randomUUID());
  const used = selection.key && identity.tabs.find(t => t.job?.copies.some(row => row.sector === selection.key));
  const trimmed = name.trim();
  const valid = !!trimmed && !used && selectable(directory, selection);
  async function submit() {
    if (!valid || pending) return;
    if (!registry.link(home)?.connected) {
      setError("Work is out of reach. Try again when it reconnects.");
      return;
    }
    setPending(true);
    setError(null);
    const options = {
      name: trimmed, sector: selection.key,
      ...(selection.key && selection.account && { sectorAccount: selection.account, sectorOperation: operation }),
    };
    try {
      const job = await createWorkWorkspace(home, options);
      if (dismiss) dismiss(close);
      else close();
      rail.onSelectProject(job.path);
      return;
    } catch (err) {
      setError(dialogErrorWords(err));
    }
    setPending(false);
  }
  return (
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <ProjectFields name={name} pending={pending} valid={valid} close={close}
        error={used ? `${used.label} already uses this sector.` : error}
        onName={next => { setName(next); setError(null); setOperation(crypto.randomUUID()); }}>
        <SectorPicker environmentId={home} value={selection.key} directory={directory} disabled={pending}
          onChange={next => {
            if (next.key && (!trimmed || (selection.key && trimmed === sectorText(directory, selection.key)))) {
              setName(sectorText(directory, next.key));
            }
            setSelection(next);
            setError(null);
            setOperation(crypto.randomUUID());
          }} />
      </ProjectFields>
    </form>
  );
}

export function ProjectFields({ name, onName, pending, valid, error, children, close }: {
  name: string; onName(value: string): void; pending: boolean; valid: boolean;
  error: string | null; children: ReactNode; close(): void;
}) {
  return (
    <>
      <ModalBody>
        <Field label="Name">
          <Input autoFocus value={name} maxLength={WORKSPACE_NAME_MAX} disabled={pending}
            onChange={event => onName(event.target.value)} />
        </Field>
        {children}
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={close} confirmLabel="Create project" pending={pending} disabled={!valid} />
    </>
  );
}
