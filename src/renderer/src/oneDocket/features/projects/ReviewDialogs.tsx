import type { ProjectEdit, ProjectProposal, WorkspaceProject } from "@shared/work/workspaceProjects";
import { useState, type FormEvent, type ReactNode } from "react";
import { ConfirmDialog, DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { Input } from "../../../components/ui/input";
import { RadioChoice, RadioGroup } from "../../../components/ui/radio-group";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { homeEdit, mayMoveOut, memberId, mergeEdit, moveOutEdit, renameEdit, repoLine } from "./reviewRules";

// The sheet's four edits, each a form dialog. A dialog stages nothing itself: its verb asks the sheet to preview
// the list with the edit added, spins until the host answers, and closes only on a preview that took it. A
// refusal is the dialog's red line, with his words still in the fields.

export type DialogKind = "rename" | "merge" | "moveOut" | "home";
export type OpenDialog = { kind: DialogKind; projectId: string };

type Stage = (edit: ProjectEdit) => Promise<void>;
type Shared = { project: WorkspaceProject; proposal: ProjectProposal; onEdit: Stage; onClose: () => void };

/** The dialog for one project of the list on screen. A project the last preview dropped has none. */
export function ProjectDialog({ open, proposal, onEdit, onClose }: {
  open: OpenDialog;
  proposal: ProjectProposal;
  onEdit: Stage;
  onClose: () => void;
}) {
  const project = proposal.projects.find(each => each.id === open.projectId);
  if (!project) return null;
  const shared = { project, proposal, onEdit, onClose };
  if (open.kind === "rename") return <Rename {...shared} />;
  if (open.kind === "merge") return <Merge {...shared} />;
  if (open.kind === "moveOut") return <MoveOut {...shared} />;
  return <Home {...shared} />;
}

function Shell({ title, description, confirmLabel, disabled, edit, onEdit, onClose, children, ...data }: {
  title: string;
  description?: string;
  confirmLabel: string;
  disabled: boolean;
  /** The edit as the fields stand, read at the press. */
  edit: () => ProjectEdit;
  onEdit: Stage;
  onClose: () => void;
  children: ReactNode;
  [data: `data-${string}`]: string;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} busy={pending} title={title} description={description} size="sm" {...data}>
      <Form confirmLabel={confirmLabel} disabled={disabled} edit={edit} onEdit={onEdit} onClose={onClose} pending={pending} onPending={setPending}>
        {children}
      </Form>
    </Modal>
  );
}

function Form({ confirmLabel, disabled, edit, onEdit, onClose, pending, onPending, children }: {
  confirmLabel: string;
  disabled: boolean;
  edit: () => ProjectEdit;
  onEdit: Stage;
  onClose: () => void;
  pending: boolean;
  onPending: (pending: boolean) => void;
  children: ReactNode;
}) {
  const close = useModalClose();
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || pending) return;
    onPending(true);
    setError(null);
    try {
      await onEdit(edit());
      // The verb spins on through the exit, so it cannot be pressed twice.
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(dialogErrorWords(err));
      onPending(false);
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col">
      <ModalBody>
        {children}
        {error ? (
          <div role="alert">
            <ErrorLine error={error} />
          </div>
        ) : null}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={confirmLabel} pending={pending} disabled={disabled} />
    </form>
  );
}

function Rename({ project, onEdit, onClose }: Shared) {
  const [name, setName] = useState(project.name);
  const next = name.trim();
  return (
    <Shell title="Rename project" confirmLabel="Rename" disabled={!next || next === project.name} edit={() => renameEdit(project.id, name)} onEdit={onEdit} onClose={onClose} data-review-dialog="rename">
      <Field label="Name">
        <Input value={name} maxLength={200} autoComplete="off" onChange={(event) => setName(event.target.value)} />
      </Field>
    </Shell>
  );
}

/** The projects a project can merge into: every other one the host has finished making. */
export const mergeTargets = (proposal: Pick<ProjectProposal, "projects">, project: WorkspaceProject): WorkspaceProject[] =>
  proposal.projects.filter(each => each.id !== project.id && each.state !== "earlier" && !each.pending.length);

function Merge({ project, proposal, onEdit, onClose }: Shared) {
  const [into, setInto] = useState<string | null>(null);
  return (
    <Shell title="Merge project" description={project.name} confirmLabel="Merge" disabled={!into} edit={() => mergeEdit(project.id, into!)} onEdit={onEdit} onClose={onClose} data-review-dialog="merge">
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Into</span>
        <RadioGroup aria-label="Into" value={into} onValueChange={(next) => setInto(next as string)}>
          {mergeTargets(proposal, project).map(each => (
            <RadioChoice key={each.id} value={each.id} label={each.name} description={repoLine(proposal.repos, each)} />
          ))}
        </RadioGroup>
      </div>
    </Shell>
  );
}

function MoveOut({ project, proposal, onEdit, onClose }: Shared) {
  const [ticked, setTicked] = useState<readonly string[]>([]);
  // The name follows the first ticked member until he types one of his own.
  const [typed, setTyped] = useState<string | null>(null);
  const moving = project.members.filter(member => ticked.includes(memberId(member)));
  const name = typed ?? moving[0]?.name ?? "";
  const all = moving.length === project.members.length;
  // A first member that came from a merge brings back the project it came from, whole, under its own name.
  const restores = moving[0]?.undo;
  return (
    <Shell
      title="Move out"
      description={project.name}
      confirmLabel="Move out"
      disabled={!mayMoveOut(moving.length, project.members.length) || (!restores && !name.trim())}
      edit={() => moveOutEdit(project.id, moving, name)}
      onEdit={onEdit}
      onClose={onClose}
      data-review-dialog="moveOut"
    >
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <legend className="mb-1 p-0 text-xs font-medium text-muted-foreground">What moves</legend>
        {project.members.map(member => {
          const id = memberId(member);
          return (
            <CheckRow
              key={id}
              checked={ticked.includes(id)}
              onCheckedChange={(checked) => setTicked(checked ? [...ticked, id] : ticked.filter(each => each !== id))}
              label={
                <span className="flex flex-col">
                  <span>{member.name}</span>
                  <span className="text-xs leading-4 text-muted-foreground">{repoLine(proposal.repos, member)}</span>
                </span>
              }
            />
          );
        })}
        {all ? <p className="text-xs text-muted-foreground">Leave at least one in {project.name}.</p> : null}
      </fieldset>
      {restores ? (
        <p data-restores="" className="text-[13px] leading-5 text-foreground">
          Restores {restores.name}
        </p>
      ) : (
        <Field label="New project name">
          <Input value={name} maxLength={200} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
        </Field>
      )}
    </Shell>
  );
}

function Home({ project, proposal, onEdit, onClose }: Shared) {
  const [repo, setRepo] = useState(project.homeLinkId ?? "");
  const [branch, setBranch] = useState(project.branch ?? "");
  const options = [...proposal.repos.map(each => ({ value: each.homeLinkId, label: each.name })), { value: "", label: "No repo" }];
  const next = homeEdit(project.id, repo || null, branch);
  const unchanged = next.op === "setHome" && next.homeLinkId === project.homeLinkId && next.branch === project.branch;
  return (
    <Shell title="Home repo" description={project.name} confirmLabel="Save" disabled={unchanged} edit={() => next} onEdit={onEdit} onClose={onClose} data-review-dialog="home">
      <Field label="Repo">
        <ChoiceSelect label="Repo" className="w-full" value={repo} options={options} onChange={setRepo} />
      </Field>
      <Field label="Branch">
        <Input value={repo ? branch : ""} disabled={!repo} placeholder={repo ? "Current branch" : undefined} spellCheck={false} autoComplete="off" onChange={(event) => setBranch(event.target.value)} />
      </Field>
    </Shell>
  );
}

/** Stop making a project the host is still making: the archive edit on the saved list. Docket keeps what was made. */
export function StopMaking({ name, onStop, onCancel, onDone }: {
  name: string;
  onStop: () => Promise<void>;
  onCancel: () => void;
  onDone: () => void;
}) {
  return (
    <ConfirmDialog
      title={`Stop making ${name}?`}
      body="Docket keeps anything already made."
      confirmLabel="Stop"
      danger
      onCancel={onCancel}
      onConfirm={onStop}
      onDone={onDone}
    />
  );
}
