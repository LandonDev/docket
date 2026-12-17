import { useRef, useState, type RefObject } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { RadioChoice, RadioGroup } from "../../../components/ui/radio-group";
import type { CodeKey, JobGroup, JobKey, WorkspaceGroup } from "../../identity";
import { linkError, type Pair, type WorkspaceLinks } from "./useWorkspaceLinks";

export type OnRepoAdded = (project: JobKey, repo: CodeKey) => void;

type Props = {
  onAdded: OnRepoAdded;
  model: WorkspaceLinks;
  from: WorkspaceGroup;
  onClose(): void;
  initialChoice?: WorkspaceGroup["key"];
};

const row = "min-h-8 items-center rounded-md px-1 [overflow-wrap:anywhere] pointer-coarse:min-h-11";

export function readOnlyDescription(job: JobGroup) {
  return `You can only view repos in ${job.label}.`;
}

export function LinkStatus({ jobs, model }: { jobs: JobGroup[]; model: WorkspaceLinks }) {
  const offline = jobs.filter((job) => model.state(job) === "offline");
  const failed = jobs.filter((job) => model.state(job) === "failed");
  const retry = [...offline, ...failed];
  const names = (group: JobGroup[]) => new Intl.ListFormat("en").format(group.map((job) => job.label));
  const words = [
    offline.length && `${names(offline)} ${offline.length === 1 ? "is" : "are"} out of reach.`,
    failed.length && `Couldn’t load repos for ${names(failed)}.`,
    jobs.length === 1 && model.state(jobs[0]) === "readonly" && readOnlyDescription(jobs[0]),
  ].filter(Boolean).join(" ");
  if (!words) return null;
  return (
    <div className="flex min-h-8 items-center gap-2 text-[13px] text-muted-foreground">
      <span role="status" className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
      {retry.length > 0 && (
        <Button data-retry="" variant="secondary" size="sm" className="pointer-coarse:min-h-11" onClick={() => model.retry(...retry)}>Retry</Button>
      )}
    </div>
  );
}

function available(model: WorkspaceLinks, from: WorkspaceGroup) {
  const choices: { target: WorkspaceGroup; pair: Pair }[] = [];
  const unavailable: JobGroup[] = [];
  const jobs = model.identity.tabs.filter((tab) => tab.job && (from.kind === "code" || tab.key === from.key));
  for (const { job, code } of jobs) {
    if (!job) continue;
    if (from.kind === "code" && model.state(job) === "readonly") continue;
    if (model.state(job) !== "ready") {
      unavailable.push(job);
      continue;
    }
    if (from.kind === "code") {
      if (!code.some((c) => c.key === from.key)) choices.push({ target: job, pair: { job, code: from } });
    } else {
      for (const target of model.identity.groups.values()) {
        if (target.kind !== "code" || code.some((c) => c.key === target.key)) continue;
        choices.push({ target, pair: { job, code: target } });
      }
    }
  }
  choices.sort((a, b) => a.target.label.localeCompare(b.target.label));
  return { choices, unavailable };
}

export function AddDialog(props: Props) {
  const [pending, setPending] = useState(false);
  const { from, onClose } = props;
  const body = useRef<HTMLDivElement>(null);
  const prefix = from.kind === "job" ? "Add code to" : "Add";
  const suffix = from.kind === "code" ? " to a project" : "";
  // Modal takes a plain title. Keep it as the accessible name and use
  // its rich header slot so only the name can shrink.
  return (
    <Modal
      title={`${prefix} ${from.label}${suffix}`}
      description={
        <span aria-hidden="true" className="flex gap-1 text-base font-semibold leading-6 tracking-[-0.01em] text-foreground">
          <span className="shrink-0">{prefix}</span>
          <TruncateTip text={from.label}><span className="min-w-0 truncate">{from.label}</span></TruncateTip>
          {suffix && <span className="shrink-0">{suffix}</span>}
        </span>
      }
      size="sm"
      className="[&_[data-slot=dialog-title]]:sr-only [&_[data-slot=dialog-description]]:mt-0 pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_header_button]:min-w-11 pointer-coarse:[&_header_button]:-mt-2.5"
      onClose={onClose}
      busy={pending}
      initialFocus={() => body.current?.querySelector<HTMLElement>("[data-combine-list] [role=radio], [data-retry]") ?? true}
    >
      <Body {...props} body={body} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function Body({ model, from, body, initialChoice, onClose, onAdded, pending, setPending }: Props & {
  body: RefObject<HTMLDivElement | null>;
  pending: boolean; setPending(value: boolean): void;
}) {
  const close = useModalClose();
  const [choice, choose] = useState(initialChoice);
  const [error, setError] = useState<ReturnType<typeof linkError> | null>(null);
  const lock = useRef(false);
  const { choices, unavailable } = available(model, from);
  const selected = choices.find(({ target }) => target.key === choice)?.pair;
  const loading = unavailable.find((job) => model.state(job) === "loading");
  const showError = error && !(error.kind === "offline" && unavailable.some((job) =>
    job.key === error.key && model.state(job) === "offline"));
  async function add() {
    if (!selected || lock.current) return;
    lock.current = true;
    setPending(true);
    setError(null);
    try {
      await model.add(selected);
    } catch (err) {
      setError(linkError(err, selected.job));
      setPending(false);
      lock.current = false;
      return;
    }
    if (close) close(onClose);
    else onClose();
    onAdded(selected.job.key, selected.code.key);
  }
  return (
    <>
      <ModalBody ref={body} className="min-h-0 gap-3">
        {choices.length > 0 && (
          <RadioGroup
            data-combine-list=""
            aria-label={from.kind === "job" ? "Repos" : "Projects"}
            className="max-h-[min(40dvh,20rem)] min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain"
            disabled={pending}
            value={selected ? choice : null}
            onValueChange={(value) => {
              choose(value ?? undefined);
              setError(null);
            }}
          >
            {choices.map(({ target }) => (
              <RadioChoice
                key={target.key}
                value={target.key}
                label={target.label}
                className={row + " hover:bg-foreground/7 focus-within:bg-foreground/7"}
                description={target.kind === "code" && choices.some((c) => c.target !== target && c.target.label === target.label)
                  ? target.path : undefined}
              />
            ))}
          </RadioGroup>
        )}
        {loading && (
          <Bones label={from.kind === "job" ? "Loading repos" : "Loading projects"}>
            <RadioGroup disabled>
              {["Workspace", "Code workspace", "Project"].map((label) => (
                <RadioChoice key={label} value={label} label={label} className={row} />
              ))}
            </RadioGroup>
          </Bones>
        )}
        <LinkStatus jobs={unavailable} model={model} />
        {!choices.length && !unavailable.length && (
          <p className="text-[13px] text-muted-foreground">
            {from.kind === "job" ? "No repos left to add." : "No projects left to add this repo to."}
          </p>
        )}
        {choices.length > 0 && (
          <p role="status" className="min-h-5 text-[13px] leading-5 [overflow-wrap:anywhere]">
            {selected && `Threads in ${selected.job.label} will work in ${selected.code.label}.`}
          </p>
        )}
        <ErrorLine error={showError ? error.message || "Couldn’t add the repo. Try again." : null} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Add" disabled={!selected} pending={pending} onConfirm={add} />
    </>
  );
}
