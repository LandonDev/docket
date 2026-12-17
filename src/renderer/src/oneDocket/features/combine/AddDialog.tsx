import { useRef, useState, type RefObject } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { RadioChoice, RadioGroup } from "../../../components/ui/radio-group";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import type { CodeKey, JobGroup, JobKey, WorkspaceGroup } from "../../identity";
import type { Pair, WorkspaceLinks } from "./useWorkspaceLinks";

export type OnRepoAdded = (project: JobKey, repo: CodeKey) => void;

type Props = {
  onAdded: OnRepoAdded;
  model: WorkspaceLinks;
  from: WorkspaceGroup;
  onClose(): void;
  initialChoice?: WorkspaceGroup["key"];
};

const row = "min-h-8 items-center rounded-md px-1 [overflow-wrap:anywhere] pointer-coarse:min-h-11";

export function LinkStatus({ job, model }: { job: JobGroup; model: WorkspaceLinks }) {
  const state = model.state(job);
  if (state === "ready") return null;
  if (state === "loading") {
    return (
      <Bones label="Loading repos">
        <RadioGroup disabled>
          {["Workspace", "Code workspace", "Project"].map((label) => (
            <RadioChoice key={label} value={label} label={label} className={row} />
          ))}
        </RadioGroup>
      </Bones>
    );
  }
  return (
    <div className="flex min-h-8 items-center gap-2 text-[13px] text-muted-foreground">
      <span role="status" className="min-w-0 [overflow-wrap:anywhere]">
        {state === "offline" ? `${job.label} is out of reach.`
          : state === "readonly" ? `You can only view repos in ${job.label}.`
          : `Couldn’t load repos for ${job.label}.`}
      </span>
      {state !== "readonly" && (
        <Button data-retry="" variant="secondary" size="sm" className="pointer-coarse:min-h-11" onClick={() => model.retry(job)}>Retry</Button>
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
  return (
    <Modal
      title={from.kind === "job" ? `Add code to ${from.label}` : `Add ${from.label} to a project`}
      size="sm"
      className="[&_header]:[overflow-wrap:anywhere] pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_header_button]:min-w-11"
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
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const { choices, unavailable } = available(model, from);
  const selected = choices.find(({ target }) => target.key === choice)?.pair;
  const loading = unavailable.find((job) => model.state(job) === "loading");
  async function add() {
    if (!selected || lock.current) return;
    lock.current = true;
    setPending(true);
    setError(null);
    try {
      await model.set(selected, true);
    } catch (err) {
      setError(dialogErrorWords(err) || "Couldn’t add the repo. Try again.");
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
            className="max-h-[min(40dvh,20rem)] min-h-0 overflow-y-auto overscroll-contain"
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
        {loading && <LinkStatus job={loading} model={model} />}
        {unavailable.filter((job) => model.state(job) !== "loading").map((job) => (
          <LinkStatus key={job.key} job={job} model={model} />
        ))}
        {!choices.length && !unavailable.length && (
          <p className="text-[13px] text-muted-foreground">
            {from.kind === "job" ? "No repos left to add." : "No projects left to add this repo to."}
          </p>
        )}
        {choices.length > 0 && (
          <p role="status" className="text-[13px] leading-5 [overflow-wrap:anywhere]">
            {selected
              ? `Threads in ${selected.job.label} will work in ${selected.code.label}.`
              : <span className="text-muted-foreground">Choose {from.kind === "job" ? "a repo" : "a project"}.</span>}
          </p>
        )}
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Add" disabled={!selected} pending={pending} onConfirm={add} />
    </>
  );
}
