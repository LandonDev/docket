import { useState } from "react";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { Folder, Plus } from "../../../chrome/icons";
import { RowsMenu, type MenuRow, type RowsMenuProps } from "../../../chrome/menuRows";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import type { CodeKey, JobKey } from "../../identity";
import { AddDialog, LinkStatus, type OnRepoAdded } from "./AddDialog";
import type { WorkspaceLinks } from "./useWorkspaceLinks";

export type { OnRepoAdded } from "./AddDialog";
export { useWorkspaceLinks, type WorkspaceLinks } from "./useWorkspaceLinks";

/** Mount inside the Pages directory, beside its other sections. */
export function CodeSection({ model, jobKey, onAdded }: { model: WorkspaceLinks; jobKey: JobKey; onAdded: OnRepoAdded }) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CodeKey | null>(null);
  const tab = model.identity.tabs.find((t) => t.key === jobKey);
  if (!tab?.job) return null;
  const { job, code } = tab;
  const state = model.state(job);
  const target = code.find((c) => c.key === removing);
  const clear = () => setRemoving(null);
  return (
    <section className="shrink-0" aria-label="Code">
      <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground">Code</h3>
      <LinkStatus job={job} model={model} />
      {code.map((repo) => (
        <div key={repo.key} className="flex min-h-7 items-center gap-2 ps-1 text-[13px]">
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
          <TruncateTip text={repo.label}><span className="min-w-0 flex-1 truncate">{repo.label}</span></TruncateTip>
          {state === "ready" && (
            <Button size="sm" variant="ghost" className="max-w-[60%] text-muted-foreground hover:text-destructive pointer-coarse:min-h-11"
              aria-description={repo.label} onClick={() => setRemoving(repo.key)}>
              <span className="truncate">Remove from {job.label}</span>
            </Button>
          )}
        </div>
      ))}
      {state !== "readonly" && (
        <Button size="sm" variant="ghost" className="gap-2 px-1 font-normal pointer-coarse:min-h-11"
          onClick={() => setAdding(true)}><Plus className="text-muted-foreground" />Add code…</Button>
      )}
      {adding && <AddDialog model={model} onAdded={onAdded} from={job} onClose={() => setAdding(false)} />}
      {target && state === "ready" && (
        <ConfirmDialog
          title={`Remove ${target.label} from ${job.label}?`}
          body="Threads in this project will lose access to the repo. Existing threads and files will stay in place."
          confirmLabel={`Remove from ${job.label}`} danger onCancel={clear} onDone={clear}
          onConfirm={() => model.set({ job, code: target }, false)}
        />
      )}
    </section>
  );
}

const add = { kind: "item", id: "add-to-job", label: "Add to a job…", icon: Plus } satisfies MenuRow;

/** Supply the tab's regular RowsMenu props. The dialog is a sibling so
 * picking the item can close the menu without unmounting the dialog. */
export function AddToJobItem({ model, codeKey, rows, onPick, onAdded, ...menu }: RowsMenuProps & {
  model: WorkspaceLinks; codeKey: CodeKey; onAdded: OnRepoAdded;
}) {
  const [open, setOpen] = useState(false);
  const code = model.identity.groups.get(codeKey);
  const show = code?.kind === "code" && model.identity.tabs.some((t) => t.job && model.state(t.job) !== "readonly");
  return (
    <>
      <RowsMenu {...menu}
        rows={() => {
          const items = typeof rows === "function" ? rows() : rows;
          return show ? [...items, add] : items;
        }}
        onPick={(id) => id === add.id ? setOpen(true) : onPick(id)}
      />
      {open && code?.kind === "code" && <AddDialog model={model} onAdded={onAdded} from={code} onClose={() => setOpen(false)} />}
    </>
  );
}
