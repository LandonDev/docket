import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { BranchList } from "@server/shared/domain";
import { BranchField } from "../../../chrome/BranchFields";
import { DialogFooter as Footer, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { folderName } from "../../../chrome/CwdPicker";
import { ROW_CONTROL } from "../../../chrome/composerRow";
import { ChevronDown, Folder, FolderPlus, GitBranch, GitFork, MoreHorizontal } from "../../../chrome/icons";
import { ModalPanel, useClosingDialog } from "../../../chrome/Modal";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Region } from "../../../components/bones";
import { ChoiceCombobox } from "../../../components/choice-combobox";
import { ChoiceSelect } from "../../../components/choice-select";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { useProjectBranchesState } from "../../../hooks/useProjectBranches";
import { cn } from "../../../lib/cn";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { draftPlacePort, type DraftPlaceSeatProps } from "../../../lib/draftPlacePort";
import { prettyCwd } from "../../../lib/paths";
import { normalizeProjectPath } from "../../../lib/recents";
import { useSessionChrome, useSessionMeta } from "../../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { runsOn } from "./start";
import { opens, useWorktreePick, workInFolder, workInNew, workInWorktree, worktreeRepo, worktreesOf, type NewWorktree } from "./worktree";

/** Worktrees listed in the menu itself; the rest sit under More worktrees. */
const SHOWN = 6;
const HEAD = "@head";
const FOLDER = "folder";
const NEW = "new";
const CREATE = "create";
const tree = (id: string) => `tree:${id}`;

/**
 * Where a repo draft's thread will work, in the draft row where its branch is named (lib/draftPlacePort.ts): the
 * repo's own folder, a worktree he made before, or a new one made at the first send (worktree.ts). The control names
 * the branch once; its menu lists the places and opens the New worktree form. A master, a sent thread and a folder
 * that is no repo keep the classic branch picker (`children`).
 */
export function WorktreeSeat({ sessionId, enabled, master, onClose, children }: DraftPlaceSeatProps) {
  const session = useSessionChrome(sessionId);
  const sent = useSessionMeta(sessionId);
  const { projects, workspaces } = useWorkspaceCatalog();
  if (!session || sent || master || session.blocks.length > 0) return <>{children}</>;
  const at = runsOn(session);
  const repo = at && workspaces.find(w => w.id === at.workspaceId && w.environmentId === at.environmentId);
  if (!at || !repo?.git || repo.kind === "work") return <>{children}</>;
  const filed = session.projectId ? projects.find(p => p.id === session.projectId && p.environmentId === session.environmentId) : undefined;
  return (
    <FolderBranch path={repo.path} enabled={enabled} known={rootBranch(projects, repo)}>
      {(folder) => (
        <WorktreeControl
          sessionId={sessionId}
          repo={repo}
          worktrees={worktreesOf(projects, at)}
          current={filed?.mode === "worktree" ? filed : undefined}
          folder={folder}
          enabled={enabled}
          onClose={onClose}
        />
      )}
    </FolderBranch>
  );
}

type FolderState = { branch: string | null; settled: boolean };
/** The repo folder's own branch, read as the classic picker reads it; a worktree's is on its project row. */
function FolderBranch({ path, enabled, known, children }: { path: string; enabled: boolean; known: string | null; children: (folder: FolderState) => ReactNode }) {
  const { branches, settled } = useProjectBranchesState(path, enabled);
  // Until git answers, and when it cannot (a computer too busy to), the branch the repo's own project row holds.
  const branch = branches?.current ? `${branches.detached ? "detached " : ""}${branches.current}` : known;
  return <>{children({ branch, settled })}</>;
}

/** The branch the repo's own project row says its folder is on: read with the catalog, before git is asked. */
function rootBranch(projects: readonly ProjectMeta[], repo: WorkspaceMeta): string | null {
  return projects.find(p => p.environmentId === repo.environmentId && p.workspaceId === repo.id && p.mode === "local" &&
    !p.archived && !!p.branch && normalizeProjectPath(p.cwd) === normalizeProjectPath(repo.path))?.branch ?? null;
}

export function WorktreeControl({ sessionId, repo, worktrees, current, folder, enabled, onClose, branches }: {
  sessionId: string;
  /** The repo copy on the computer the thread will run on. */
  repo: WorkspaceMeta;
  worktrees: readonly ProjectMeta[];
  /** The worktree project the draft is filed in, when it is in one. */
  current: ProjectMeta | undefined;
  folder: FolderState;
  enabled: boolean;
  onClose: () => void;
  /** A preview's branch list; the app reads the repo's own. */
  branches?: BranchRead;
}) {
  const pick = useWorktreePick(sessionId);
  const [form, setForm] = useState(false);
  const folderBranch = folder.branch;
  // The name alone waits for git, never the control: the menu and the form need no branch of the folder's.
  const waiting = !pick && !current && !folderBranch && !folder.settled;
  // A folder whose branch could not be read is named as the menu names it: by its folder.
  const folderWord = folderName(repo.path);
  const name = pick ? pick.branch || "New branch" : current ? current.branch ?? current.name : folderBranch ?? folderWord;
  const at = pick ? NEW : current ? tree(current.id) : FOLDER;
  const mono = pick ? !!pick.branch : current ? !!current.branch : !!folderBranch;
  // One mark a place, on the control and in its menu: the folder's branch, a worktree, a worktree yet to be made.
  const Glyph = pick ? FolderPlus : current ? GitFork : folderBranch || waiting ? GitBranch : Folder;

  const rows = (): MenuRow[] => {
    // The worktree he is in is always in the menu itself, never under More.
    const ordered = current ? [current, ...worktrees.filter(p => p.id !== current.id)] : worktrees;
    const row = (p: ProjectMeta): MenuRow => ({
      kind: "item", id: tree(p.id), label: p.branch ?? p.name, icon: GitFork,
      ...(p.branch && p.name !== p.branch && `tc/${p.name}` !== p.branch ? { description: p.name } : {}),
    });
    return [
      { kind: "label", label: "Work in", radio: at },
      { kind: "item", id: FOLDER, label: folderWord, icon: Folder, ...(folderBranch ? { hint: folderBranch } : {}) },
      ...(pick ? [{ kind: "item", id: NEW, label: pick.branch || "New branch", icon: FolderPlus, hint: "On send" } as const] : []),
      ...ordered.slice(0, SHOWN).map(row),
      ...(ordered.length > SHOWN
        ? [{ kind: "sub", id: "more", label: "More worktrees", icon: MoreHorizontal, items: ordered.slice(SHOWN).map(row) } as const]
        : []),
      { kind: "sep" },
      { kind: "item", id: CREATE, label: pick ? "Change the new worktree…" : "New worktree…", icon: FolderPlus },
    ];
  };

  const choose = (id: string) => {
    if (id === CREATE) return setForm(true);
    if (id === FOLDER) return workInFolder(sessionId);
    const project = worktrees.find(p => tree(p.id) === id);
    if (project) workInWorktree(sessionId, project);
  };

  const trigger = (
    <Button
      variant="ghost"
      size="xs"
      data-worktree-control={at}
      aria-label={waiting ? "Loading branch" : pick ? `New worktree ${name}` : current ? `Worktree ${name}` : folderBranch ? `Branch ${name}` : `Folder ${name}`}
      disabled={!enabled}
      className={cn("min-w-0", ROW_CONTROL)}
    >
      <Glyph className="size-3.5 shrink-0" />
      <Region inline loading={waiting} label="" className="min-w-0" bones={<span className="truncate font-mono text-xs">main</span>}>
        {/* Under a 24rem row the name gives way and the glyph stays, as the folder's and the computer's do. */}
        <span className="flex min-w-0 @max-[24rem]/draft-row:hidden">
          <TruncateTip text={name}>
            <span className={cn("truncate text-xs", mono && "font-mono")}>{name}</span>
          </TruncateTip>
        </span>
      </Region>
      <ChevronDown aria-hidden className="size-3 shrink-0" />
    </Button>
  );

  return (
    <div className="flex max-w-[45%] shrink-0 items-center">
      <RowsMenu
        trigger={trigger}
        label="Where this thread works"
        tip={{ label: pick ? "A new worktree, made when you send" : prettyCwd(current ? current.cwd : repo.path) }}
        rows={rows}
        onPick={choose}
        onOpenChange={(next) => {
          if (!next && !form) onClose();
        }}
        finalFocus={false}
        side="top"
        align="start"
        className="w-72"
      />
      {form ? (
        <NewWorktreeDialog
          repo={repo}
          worktrees={worktrees}
          pick={pick}
          branches={branches}
          onClose={() => {
            setForm(false);
            onClose();
          }}
          onFolder={() => workInFolder(sessionId)}
          onWorktree={(project) => workInWorktree(sessionId, project)}
          onNew={(next) => workInNew(sessionId, next)}
        />
      ) : null}
    </div>
  );
}

type BranchRead = { list: BranchList | null; error: string | null };
/** The repo copy's branches, read from its own computer; `error` when it could not say. */
function useBranches(repo: WorkspaceMeta, enabled: boolean): BranchRead {
  const [state, setState] = useState<BranchRead>({ list: null, error: null });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    registry.linkOf(repo.environmentId).request<BranchList>("project.branches", { workspaceId: repo.id }).then(
      (list) => live && setState({ list, error: null }),
      (err: unknown) => live && setState({
        list: { locals: [], remotes: [], current: null },
        error: dialogErrorWords(err, registry.environment(repo.environmentId)?.name),
      }),
    );
    return () => {
      live = false;
    };
  }, [repo.environmentId, repo.id, enabled]);
  return state;
}

/**
 * New worktree: the branch it is on and, for a new branch, what it forks from. It makes nothing: the pick rides the
 * draft and the worktree is made at the first send. A name that already has a folder picks that folder.
 */
export function NewWorktreeDialog({ repo, worktrees, pick, branches, onClose, onFolder, onWorktree, onNew }: {
  repo: WorkspaceMeta;
  worktrees: readonly ProjectMeta[];
  /** The pick the draft holds, to change. */
  pick: NewWorktree | undefined;
  branches?: BranchRead;
  onClose: () => void;
  onFolder: () => void;
  onWorktree: (project: ProjectMeta) => void;
  onNew: (pick: NewWorktree) => void;
}) {
  const [branch, setBranch] = useState(pick?.branch ?? "");
  const [baseRef, setBaseRef] = useState(pick?.baseRef ?? HEAD);
  const read = useBranches(repo, !branches);
  const { list, error } = branches ?? read;
  const target = opens(branch, list, worktrees);
  // A start the repo no longer has (a branch deleted since he picked it) is not shown as picked.
  const start = baseRef !== HEAD && list && !list.locals.includes(baseRef) && !list.remotes.includes(baseRef) ? HEAD : baseRef;
  const { root, closeThen } = useClosingDialog(onClose, false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    closeThen(() => {
      if (target?.kind === "worktree") onWorktree(target.project);
      else if (target?.kind === "folder") onFolder();
      else onNew({ branch: branch.trim(), baseRef: target || start === HEAD ? null : start });
      onClose();
    });
  };

  return (
    <Dialog {...root}>
      <ModalPanel onClose={onClose} title="New worktree" description={folderName(repo.path)} size="sm">
        <form onSubmit={submit}>
          <div className="flex flex-col gap-4 px-5 py-4">
            <BranchField
              value={branch}
              onChange={setBranch}
              branches={list}
              placeholder="Branch (automatic)"
              hint={
                target?.kind === "worktree" ? "Opens its worktree."
                  : target?.kind === "folder" ? `${folderName(repo.path)} is on this branch.`
                    : target ? "Opens the existing branch." : undefined
              }
            />
            {target ? null : (
              <Region loading={!list} label="Loading branches" bones={<StartField value={HEAD} onChange={() => {}} branches={null} />}>
                <StartField value={start} onChange={setBaseRef} branches={list} />
              </Region>
            )}
            <ErrorLine error={error} />
          </div>
          <Footer onCancel={() => closeThen(onClose)} confirmLabel="Use" />
        </form>
      </ModalPanel>
    </Dialog>
  );
}

/** Past this many branches the start is a select with a field that filters: a repo of his holds over a thousand. */
const SCAN = 10;

/** What a new branch forks from: the repo's current HEAD, or one of its local and remote branches. */
function StartField({ value, onChange, branches }: { value: string; onChange: (ref: string) => void; branches: BranchList | null }) {
  const locals = branches?.locals ?? [];
  const remotes = branches?.remotes ?? [];
  const Picker = locals.length + remotes.length > SCAN ? ChoiceCombobox : ChoiceSelect;
  return (
    <Field label="Start from">
      <Picker
        label="Start from"
        className="w-full"
        value={value}
        onChange={onChange}
        options={[
          { value: HEAD, label: branches?.current ? `Current HEAD (${branches.current})` : "Current HEAD" },
          ...locals.map((b) => ({ value: b, label: b, group: "Local" })),
          ...remotes.map((b) => ({ value: b, label: b, group: "Remote" })),
        ]}
      />
    </Field>
  );
}

/** One Docket's seat in the draft row, bound at load (root/OneApp.tsx): the classic app never reads it. */
export function bindWorktreeSeat(): () => void {
  draftPlacePort.Seat = WorktreeSeat;
  draftPlacePort.folderOf = (sessionId) => worktreeRepo(sessionId)?.path;
  return () => {
    draftPlacePort.Seat = null;
    draftPlacePort.folderOf = null;
  };
}
