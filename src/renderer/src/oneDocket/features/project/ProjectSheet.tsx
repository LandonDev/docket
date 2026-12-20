import type { BatchStepSpec } from "@shared/contract-batch";
import { shipListProblem, type WorkspaceProject } from "@shared/work/workspaceProjects";
import { useEffect, useState } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Item, ItemContent } from "../../../components/ui/item";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { useLinkMay } from "../../../lib/linkMay";
import { stepLine, stepsValid, type ShellDraft } from "../../../surfaces/threads/master/rulesEdit";
import { StepList } from "../../../surfaces/threads/master/StepList";
import type { JobGroup } from "../../identity";
import { homeRepo, type Groups } from "../projects/filing";
import { readProjects, setSteps, useProjects } from "../projects/store";

// A project's own sheet in a flipped workspace (docs/agents/new-shape-handoff.md): its repo, or none, and its ship
// steps, which only his press changes (Edit, then Save: `work.projects.setSteps`). Its threads are the column under
// its heading; its servers and tool rules are the workspace's, in the workspace's settings.

type Props = { job: JobGroup; projectId: string; identity: Groups; close(): void };

export function ProjectSheet({ job, projectId, identity, close }: Props) {
  const read = useProjects(job);
  const list = read?.list ?? null;
  const project = list?.projects.find(each => each.id === projectId);
  const may = useLinkMay(job.home?.environmentId ?? "", "work.projects.setSteps");
  const [editing, setEditing] = useState(false);
  // A project a later read dropped (merged, set aside) has no sheet.
  const gone = !!list && !project;
  // A read that failed, or a job with no home to read from, says so: bones only while a read is on its way.
  const failed = !project && (read?.state === "failed" || !job.home);
  useEffect(() => { if (gone) close(); }, [gone, close]);
  const repo = list && project ? homeRepo(identity, list, project.homeLinkId) : undefined;
  const repoName = repo?.label ?? (project?.homeLinkId ? list?.repos.find(each => each.homeLinkId === project.homeLinkId)?.name : undefined);
  return (
    <>
      <Modal onClose={close} title={project?.name ?? "Project"} size="sm" data-project-sheet={projectId}>
        <ModalBody className="gap-5 text-[13px]">
          {project ? (
            <Body repo={repoName} steps={project.steps} onEdit={may ? () => setEditing(true) : undefined} />
          ) : failed ? (
            <div className="flex min-h-8 items-center gap-2 text-muted-foreground" data-project-failed>
              <span role="status">The project did not load.</span>
              <Button size="sm" variant="secondary" onClick={() => void readProjects(job)}>Retry</Button>
            </div>
          ) : (
            <Bones label="Loading the project">
              <Body repo="Repo name" steps={SAMPLE} />
            </Bones>
          )}
        </ModalBody>
      </Modal>
      {editing && project && list && (
        <EditSteps job={job} project={project} revision={list.revision} close={() => setEditing(false)} />
      )}
    </>
  );
}

const SAMPLE: BatchStepSpec[] = [{ id: "gate", kind: "gate", name: "Gate" }, { id: "release", kind: "release", name: "Release" }];

function Body({ repo, steps, onEdit }: { repo?: string; steps: readonly BatchStepSpec[]; onEdit?: () => void }) {
  return (
    <>
      <section aria-labelledby="project-repo" className="flex flex-col gap-1">
        <h3 id="project-repo" className="flex min-h-7 items-center text-xs font-medium text-muted-foreground">Repo</h3>
        <span data-project-repo className={repo ? undefined : "text-muted-foreground"}>{repo ?? "None"}</span>
      </section>
      <section aria-labelledby="project-steps" className="flex flex-col gap-1">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <h3 id="project-steps" className="text-xs font-medium text-muted-foreground">Ship steps</h3>
          {onEdit && <Button size="sm" variant="ghost" className="-me-2.5" onClick={onEdit}>Edit</Button>}
        </div>
        {steps.length ? <Steps steps={steps} /> : <p className="text-muted-foreground">None</p>}
      </section>
    </>
  );
}

/** The steps as they stand: a number, the name, and what the step does at the row's end. */
function Steps({ steps }: { steps: readonly BatchStepSpec[] }) {
  return (
    <ol className="flex flex-col" aria-label="Ship steps">
      {steps.map((step, i) => (
        <Item key={step.id} size="xs" render={<li />} className="flex-nowrap px-0" data-project-step={step.id}>
          <span className="w-4 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{i + 1}</span>
          <ItemContent className="min-w-0 flex-row items-baseline justify-between gap-3">
            <span className="truncate">{step.name || stepLine(step)}</span>
            {step.name && step.name.trim().toLowerCase() !== stepLine(step).toLowerCase() && (
              <span className={step.kind === "shell" ? "truncate font-mono text-xs text-muted-foreground" : "truncate text-xs text-muted-foreground"}>
                {stepLine(step)}
              </span>
            )}
          </ItemContent>
        </Item>
      ))}
    </ol>
  );
}

function EditSteps({ job, project, revision, close }: { job: JobGroup; project: WorkspaceProject; revision: string; close(): void }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={close} busy={pending} title="Ship steps" description={project.name} size="md" data-project-steps-editor="">
      <StepsForm job={job} project={project} revision={revision} close={close} pending={pending} onPending={setPending} />
    </Modal>
  );
}

function StepsForm({ job, project, revision, close, pending, onPending }: {
  job: JobGroup;
  project: WorkspaceProject;
  revision: string;
  close(): void;
  pending: boolean;
  onPending(pending: boolean): void;
}) {
  const exit = useModalClose();
  const [steps, setDraft] = useState<BatchStepSpec[]>(project.steps);
  const [shell, setShell] = useState<ShellDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tidy = steps.map(step => ({ ...step, name: step.name.trim() }));
  const changed = JSON.stringify(tidy) !== JSON.stringify(project.steps);
  const problem = stepsValid(steps) ? shipListProblem(tidy) : null;
  // A shell step still being typed holds Save: it is not in the list yet.
  const held = pending || !changed || !!problem || !stepsValid(steps) || shell !== null;
  const save = async () => {
    if (held) return;
    onPending(true);
    setError(null);
    try {
      await setSteps(job, revision, project.id, tidy);
      if (exit) exit(close);
      else close();
    } catch (err) {
      setError(dialogErrorWords(err));
      onPending(false);
    }
  };
  return (
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <ModalBody>
        <StepList steps={steps} setSteps={setDraft} shell={shell} setShell={setShell} />
        <ErrorLine error={error ?? problem} />
      </ModalBody>
      <DialogFooter onCancel={close} confirmLabel="Save" pending={pending} disabled={held} />
    </form>
  );
}
