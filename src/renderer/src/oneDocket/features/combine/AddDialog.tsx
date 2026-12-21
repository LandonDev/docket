import { useEffect, useRef, useState, type RefObject } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { FolderPlus } from "../../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { RadioChoice, RadioGroup } from "../../../components/ui/radio-group";
import { registry } from "../../../lib/connection";
import { folderPickOn } from "../../../lib/fs";
import { useLinkMay } from "../../../lib/linkMayCore";
import { isWebMode } from "../../../lib/nativeWeb";
import { sameProjectPath } from "../../../lib/recents";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { dialogsChunk } from "../../../surfaces/chunks";
import type { CodeKey, JobGroup, JobKey, WorkspaceGroup } from "../../identity";
import { linkError, type Pair, type WorkspaceLinks } from "./useWorkspaceLinks";

const NewWorkspaceDialog = dialogsChunk.surface("NewWorkspaceDialog");
const RemoteFolderDialog = dialogsChunk.surface("RemoteFolderDialog");

export type OnRepoAdded = (project: JobKey, repo: CodeKey) => void;

type Props = {
  onAdded: OnRepoAdded;
  model: WorkspaceLinks;
  from: WorkspaceGroup;
  onClose(): void;
  initialChoice?: WorkspaceGroup["key"];
  /** Open on the folder dialog: New… with a project named. */
  choosing?: boolean;
};

/** A folder he picked: its workspace, and whether this dialog made it. */
type Picked = { host: string; workspaceId: string; name: string; made: boolean };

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
      initialFocus={() => body.current?.querySelector<HTMLElement>("[data-combine-list] [role=checkbox], [data-combine-list] [role=radio], [data-retry], [data-new-folder]") ?? true}
    >
      <Body {...props} body={body} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function Body({ model, from, body, initialChoice, choosing, onClose, onAdded, pending, setPending }: Props & {
  body: RefObject<HTMLDivElement | null>;
  pending: boolean; setPending(value: boolean): void;
}) {
  const close = useModalClose();
  const [keys, choose] = useState(() => initialChoice ? [initialChoice] : []);
  const [error, setError] = useState<ReturnType<typeof linkError> | null>(null);
  const lock = useRef(false);
  const { choices, unavailable } = available(model, from);
  const selected = choices.filter(({ target }) => keys.includes(target.key)).map(c => c.pair);
  const first = selected[0];
  const loading = unavailable.find((job) => model.state(job) === "loading");
  const showError = error && !(error.kind === "offline" && unavailable.some((job) =>
    job.key === error.key && model.state(job) === "offline"));

  // A folder Docket does not know becomes a workspace through New…'s own
  // dialog, then a ticked row here. Only the Add press below links it.
  const pickFolder = model.pickFolder;
  const mayCreate = useLinkMay(registry.primaryEnvironmentId, "workspace.create");
  const canPick = !!pickFolder && mayCreate && from.kind === "job" && model.state(from) === "ready";
  const [folder, setFolder] = useState<{ path: string; environmentId: string } | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [made, setMade] = useState<CodeKey[]>([]);
  const [alone, setAlone] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [shown, show] = useState<string | null>(null);
  const arrived = picked && model.identity.groupFor(picked);
  if (picked && arrived) {
    setPicked(null);
    const key = arrived.key;
    if (arrived.kind === "code" && choices.some(({ target }) => target.key === key)) {
      choose(prev => prev.includes(key) ? prev : [...prev, key]);
      if (picked.made) setMade(prev => [...prev, arrived.key]);
      show(key);
    } else {
      const inside = model.identity.tabs.some(tab => tab.key === from.key && tab.code.some(code => code.key === key));
      setNote(inside ? `${picked.name} is already in ${from.label}.` : `${picked.name} can’t be added to a project.`);
    }
  }
  useEffect(() => {
    if (shown) body.current?.querySelector(`[data-key="${CSS.escape(shown)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [shown, body]);
  // The page at /ui browses its host's folders in a dialog. It opens inside
  // this one, as the Add workspace dialog does, so neither closes the other.
  const browseOn = folderPickOn(undefined, registry.primaryEnvironmentId, isWebMode());
  const [browsing, setBrowsing] = useState(false);
  const title = `Add code to ${from.label}`;
  function took(path: string, environmentId: string) {
    const known = workspaceStore.workspaces.find(w => w.environmentId === environmentId && sameProjectPath(w.path, path));
    if (known) setPicked({ host: environmentId, workspaceId: known.id, name: known.name, made: false });
    else setFolder({ path, environmentId });
  }
  function pick() {
    setNote(null);
    setError(null);
    if (browseOn) setBrowsing(true);
    else pickFolder?.(undefined, took, title);
  }
  const started = useRef(false);
  useEffect(() => {
    if (!choosing || !canPick || started.current) return;
    started.current = true;
    pick();
  });

  async function add() {
    if (!first || lock.current) return;
    lock.current = true;
    setPending(true);
    setError(null);
    setAlone(null);
    setNote(null);
    for (const [at, pair] of selected.entries()) {
      try {
        await model.add(pair);
      } catch (err) {
        setError(linkError(err, pair.job));
        // Every folder made here that this press left unlinked: the refused one and those after it.
        const left = selected.slice(at).filter(p => made.includes(p.code.key)).map(p => p.code.label);
        if (left.length) setAlone(`${new Intl.ListFormat("en").format(left)} ${left.length > 1 ? "were added as their own workspaces" : "was added as its own workspace"}.`);
        setPending(false);
        lock.current = false;
        return;
      }
    }
    if (close) close(onClose);
    else onClose();
    onAdded(first.job.key, first.code.key);
  }
  // One line: what became of a folder made here, then why the link failed.
  const words: string[] = [];
  if (alone) words.push(alone);
  if (showError) words.push(error.message || "Couldn’t add the repo. Try again.");
  if (note) words.push(note);
  return (
    <>
      <ModalBody ref={body} className="min-h-0 gap-3">
        {choices.length > 0 && from.kind === "job" && (
          <div data-combine-list="" role="group" aria-label="Repos" className="max-h-[min(40dvh,20rem)] min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain">
            {choices.map(({ target }) => (
              <label key={target.key} data-key={target.key} className={row + " flex gap-2 text-[13px] hover:bg-foreground/7 focus-within:bg-foreground/7"}>
                <Checkbox checked={keys.includes(target.key)} disabled={pending} aria-label={target.label}
                  onCheckedChange={checked => {
                    choose(prev => checked ? [...prev, target.key] : prev.filter(key => key !== target.key));
                    setError(null);
                    setAlone(null);
                    setNote(null);
                  }} />
                <span className="min-w-0">{target.label}
                  {target.kind === "code" && choices.some(c => c.target !== target && c.target.label === target.label) &&
                    <span className="block text-xs text-muted-foreground">{target.path}</span>}
                </span>
              </label>
            ))}
          </div>
        )}
        {choices.length > 0 && from.kind === "code" && (
          <RadioGroup
            data-combine-list=""
            aria-label="Projects"
            className="max-h-[min(40dvh,20rem)] min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain"
            disabled={pending}
            value={first?.job.key ?? null}
            onValueChange={(value) => {
              choose(value ? [value] : []);
              setError(null);
            }}
          >
            {choices.map(({ target }) => (
              <RadioChoice
                key={target.key}
                value={target.key}
                label={target.label}
                className={row + " hover:bg-foreground/7 focus-within:bg-foreground/7"}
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
        {picked && (
          <Bones label={`Adding ${picked.name}`}>
            <label className={row + " flex gap-2 text-[13px]"}>
              <Checkbox checked disabled aria-label={picked.name} />
              <span className="min-w-0">{picked.name}</span>
            </label>
          </Bones>
        )}
        <LinkStatus jobs={unavailable} model={model} />
        {canPick && (
          <Button data-new-folder="" size="sm" variant="ghost" disabled={pending}
            className="gap-2 self-start px-1 font-normal pointer-coarse:min-h-11" onClick={pick}>
            <FolderPlus className="text-muted-foreground" />New code folder…
          </Button>
        )}
        {!choices.length && !unavailable.length && !canPick && (
          <p className="text-[13px] text-muted-foreground">
            {from.kind === "job" ? "No repos left to add." : "No projects left to add this repo to."}
          </p>
        )}
        {choices.length > 0 && (
          <p role="status" className="min-h-5 text-[13px] leading-5 [overflow-wrap:anywhere]">
            {first && `Threads in ${first.job.label} will work in ${new Intl.ListFormat("en").format(selected.map(p => p.code.label))}.`}
          </p>
        )}
        <ErrorLine error={words.join(" ") || null} />
        {browseOn && browsing && (
          <RemoteFolderDialog environmentId={browseOn} title={title} onClose={() => setBrowsing(false)}
            onPick={path => {
              setBrowsing(false);
              took(path, browseOn);
            }} />
        )}
        {folder && (
          <NewWorkspaceDialog path={folder.path} environmentId={folder.environmentId} onClose={() => setFolder(null)}
            onCreated={workspace => {
              setFolder(null);
              setPicked({ host: folder.environmentId, workspaceId: workspace.id, name: workspace.name, made: true });
            }} />
        )}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={selected.length > 1 ? `Add ${selected.length} repos` : "Add"} disabled={!first} pending={pending} onConfirm={add} />
    </>
  );
}
