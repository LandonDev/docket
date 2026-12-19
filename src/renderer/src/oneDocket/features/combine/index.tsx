import { useState, type ReactNode } from "react";
import { Bones } from "../../../components/bones";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { Folder, Plus } from "../../../chrome/icons";
import { RowsMenu, type MenuRow, type RowsMenuProps } from "../../../chrome/menuRows";
import { Tip, TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import type { CodeGroup, CodeKey, JobKey, WorkspaceTab } from "../../identity";
import { AddDialog, LinkStatus, readOnlyDescription, type OnRepoAdded } from "./AddDialog";
import type { WorkspaceLinks } from "./useWorkspaceLinks";
import { ProjectMark } from "../layout/ProjectMark";

export type { OnRepoAdded } from "./AddDialog";
export { useWorkspaceLinks, type WorkspaceLinks } from "./useWorkspaceLinks";

function RepoRow({ label, onRemove, grouped, repo, tab, customize }: {
  label: string; tab?: WorkspaceTab; onRemove?: () => void; grouped?: boolean; repo?: CodeGroup; customize?: (() => void) | null;
}) {
  // The mark is the way in to its own colour, where this window may change it.
  const mark = !repo ? null : customize ? (
    <Tip label="Customize…">
      <Button size="icon-xs" variant="ghost" className="-m-[3px] pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        aria-label={`Customize ${label}`} onClick={customize}>
        <ProjectMark group={repo} tab={tab} size="sm" />
      </Button>
    </Tip>
  ) : <ProjectMark group={repo} tab={tab} size="sm" />;
  return (
    <div className="flex min-h-7 items-center gap-2 ps-1 text-[13px]">
      {grouped ? (
        <>
          {mark}
          <TruncateTip text={label}><h4 className="min-w-0 flex-1 truncate text-[13px] font-medium">{label}</h4></TruncateTip>
        </>
      ) : <>
        {mark ?? <Folder className="size-3.5 shrink-0 text-muted-foreground" />}
        <TruncateTip text={label}><span className="min-w-0 flex-1 truncate">{label}</span></TruncateTip>
      </>}
      {onRemove && (
        <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive pointer-coarse:min-h-11"
          aria-label={`Remove ${label}`} onClick={onRemove}>Remove</Button>
      )}
    </div>
  );
}

/** Mount inside the Pages directory, beside its other sections. */
export function CodeSection({ model, jobKey, onAdded, row, showAdd = true, customize }: {
  model: WorkspaceLinks; jobKey: JobKey; onAdded: OnRepoAdded;
  /** Pages supplies the destinations under each repo. A filtered row returns null. */
  row?(repo: CodeGroup): ReactNode;
  showAdd?: boolean;
  /** Opens Customize for a repo; null where this window may not change it. */
  customize?(repo: CodeGroup): (() => void) | null;
}) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CodeKey | null>(null);
  const tab = model.identity.tabs.find((t) => t.key === jobKey);
  if (!tab?.job) return null;
  const { job, code } = tab;
  const state = model.state(job);
  if (!code.length && (state === "readonly" || (state === "ready" && !showAdd))) return null;
  const target = code.find((c) => c.key === removing);
  const clear = () => setRemoving(null);
  return (
    <section className="shrink-0" aria-label="Code">
      <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground">Code</h3>
      {state === "loading" ? (
        <Bones label="Loading repos">
          <RepoRow label="Repository" />
          <RepoRow label="Project files" />
        </Bones>
      ) : (
        <>
          {state !== "readonly" && <LinkStatus jobs={[job]} model={model} />}
          <ul aria-description={state === "readonly" ? readOnlyDescription(job) : undefined}>
            {code.map((repo) => {
              const content = row?.(repo);
              if (content === null) return null;
              return (
                <li key={repo.key} className={row && "mb-2 last:mb-0"}>
                  <RepoRow grouped={!!row} repo={repo} tab={tab} label={repo.label} customize={customize?.(repo)} onRemove={state === "ready" ? () => setRemoving(repo.key) : undefined} />
                  {content}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {showAdd && state === "ready" && (
        <Button size="sm" variant="ghost" className="gap-2 px-1 font-normal pointer-coarse:min-h-11"
          onClick={() => setAdding(true)}><Plus className="text-muted-foreground" />Add code…</Button>
      )}
      {adding && <AddDialog model={model} onAdded={onAdded} from={job} onClose={() => setAdding(false)} />}
      {target && state === "ready" && (
        <ConfirmDialog
          title={`Remove ${target.label} from ${job.label}?`}
          body="Existing threads and files will stay in place."
          confirmLabel="Remove" danger onCancel={clear} onDone={clear}
          onConfirm={() => model.remove({ job, code: target })}
        />
      )}
    </section>
  );
}

const add = { kind: "item", id: "add-to-project", label: "Add to a project…", icon: Plus } satisfies MenuRow;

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
          if (!show) return items;
          const danger = items.findIndex(item => item.kind === "item" && item.danger);
          if (danger < 0) return [...items, add];
          const at = items[danger - 1]?.kind === "sep" ? danger - 1 : danger;
          return [...items.slice(0, at), add, ...items.slice(at)];
        }}
        onPick={(id) => id === add.id ? setOpen(true) : onPick(id)}
      />
      {open && code?.kind === "code" && <AddDialog model={model} onAdded={onAdded} from={code} onClose={() => setOpen(false)} />}
    </>
  );
}
