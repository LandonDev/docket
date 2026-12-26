import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import type { BranchList } from "@server/shared/domain";
import { BranchField } from "../../../chrome/BranchFields";
import { DialogFooter as Footer, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field } from "../../../chrome/DialogField";
import { folderName } from "../../../chrome/CwdPicker";
import { ROW_CONTROL } from "../../../chrome/composerRow";
import { ChevronDown, Folder, FolderPlus, GitBranch, GitFork, MoreHorizontal } from "../../../chrome/icons";
import { ModalBody, ModalPanel, useClosingDialog } from "../../../chrome/Modal";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Region } from "../../../components/bones";
import { ChoiceCombobox } from "../../../components/choice-combobox";
import { ChoiceSelect } from "../../../components/choice-select";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { cn } from "../../../lib/cn";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import type { DraftPlaceSeatProps } from "../../../lib/draftPlacePort";
import { prettyCwd } from "../../../lib/paths";
import { normalizeProjectPath } from "../../../lib/recents";
import { useSessionChrome, useSessionMeta } from "../../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { onWorkspacePolicy } from "../../../lib/workspacePolicy";
import { placesPolicy, runsOn, type RunsOn } from "./start";
import { opens, repoKey, useWorktreePick, workInFolder, workInNew, workInWorktree, worktreesOf, type NewWorktree } from "./worktree";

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
  // The policy that says where a draft's thread runs registers after the first paint: the seat follows it.
  const place = useSyncExternalStore(onWorkspacePolicy, () => JSON.stringify((session && runsOn(session)) ?? null));
  const at = JSON.parse(place) as RunsOn | null;
  const draft = !!session && !sent && session.blocks.length === 0;
  const filed = session?.projectId ? projects.find(p => p.id === session.projectId && p.environmentId === session.environmentId) : undefined;
  const inWorktree = draft && filed?.mode === "worktree";
  // A master stays in the repo's folder (its batch lands on the folder's branch): a draft that stood in a worktree
  // when he made it a master goes back to the folder, where the classic picker then names the folder's branch.
  // New master from this… is another matter: it follows the old master, which may live in a worktree.
  const successor = !!session?.draftSuccessor;
  useEffect(() => {
    if (master && inWorktree && !successor) workInFolder(sessionId);
  }, [master, inWorktree, successor, sessionId]);
  if (!session || !draft || master) return <>{children}</>;
  const repo = at && workspaces.find(w => w.id === at.workspaceId && w.environmentId === at.environmentId);
  if (!at || !repo?.git || repo.kind === "work") return <>{children}</>;
  return (
    <FolderBranch repo={repo} enabled={enabled} known={rootBranch(projects, repo)}>
      {(folder, ask) => (
        <WorktreeControl
          sessionId={sessionId}
          repo={repo}
          worktrees={worktreesOf(projects, at)}
          current={inWorktree ? filed : undefined}
          ownBranch={!!placesPolicy()?.tabOf(sessionId)?.job}
          folder={folder}
          enabled={enabled}
          onClose={onClose}
          onOpen={ask}
        />
      )}
    </FolderBranch>
  );
}

type FolderState = { branch: string | null; settled: boolean };
/**
 * The repo folder's own branch, asked of the computer that holds this copy by the call the relay carries
 * (`project.branches`): a path alone does not say which computer, and two of his may hold the same path. Asked once
 * when the draft shows and again each time he opens the menu, never on every git change: the reply lists every
 * branch, and a repo of his holds over a thousand.
 */
function FolderBranch({ repo, enabled, known, children }: {
  repo: WorkspaceMeta; enabled: boolean; known: string | null; children: (folder: FolderState, ask: () => void) => ReactNode;
}) {
  const key = `${repo.environmentId}:${repo.id}`;
  const [read, setRead] = useState<{ key: string; branch: string | null } | null>(null);
  // The newest ask alone answers: a late reply (another repo's, or an older one of this repo's) changes nothing.
  const asked = useRef(0);
  const ask = useCallback(() => {
    const turn = ++asked.current;
    registry.linkOf(repo.environmentId).request<BranchList>("project.branches", { workspaceId: repo.id }).then(
      // git's own word for a detached checkout is HEAD: no branch to name.
      (list) => turn === asked.current && setRead({ key, branch: list.current === "HEAD" ? "detached" : list.current }),
      () => turn === asked.current && setRead({ key, branch: null }),
    );
  }, [repo.environmentId, repo.id, key]);
  useEffect(() => {
    if (enabled) ask();
    return () => {
      asked.current++;
    };
  }, [ask, enabled]);
  const settled = read?.key === key;
  // Until git answers, and when it cannot (a computer too busy to), the branch the repo's own project row holds.
  return <>{children({ branch: (settled ? read.branch : null) ?? known, settled }, ask)}</>;
}

/** The branch the repo's own project row says its folder is on: read with the catalog, before git is asked. */
function rootBranch(projects: readonly ProjectMeta[], repo: WorkspaceMeta): string | null {
  return projects.find(p => p.environmentId === repo.environmentId && p.workspaceId === repo.id && p.mode === "local" &&
    !p.archived && !!p.branch && normalizeProjectPath(p.cwd) === normalizeProjectPath(repo.path))?.branch ?? null;
}

export function WorktreeControl({ sessionId, repo, worktrees, current, ownBranch, folder, enabled, onClose, onOpen, branches }: {
  sessionId: string;
  /** The repo copy on the computer the thread will run on. */
  repo: WorkspaceMeta;
  worktrees: readonly ProjectMeta[];
  /** The worktree project the draft is filed in, when it is in one. */
  current: ProjectMeta | undefined;
  /** A job's thread: it lands a branch of its own that Docket names, so he picks only what it starts from. */
  ownBranch?: boolean;
  folder: FolderState;
  enabled: boolean;
  onClose: () => void;
  /** The menu opened: the folder's branch is asked again. */
  onOpen?: () => void;
  /** A preview's branch list; the app reads the repo's own. */
  branches?: BranchRead;
}) {
  const pick = useWorktreePick(sessionId, repoKey(repo));
  const [form, setForm] = useState(false);
  // The menu closes as the form opens: the composer takes the focus back only when neither is up.
  const toForm = useRef(false);
  const folderBranch = folder.branch;
  // The name alone waits for git, never the control: the menu and the form need no branch of the folder's.
  const waiting = !pick && !current && !folderBranch && !folder.settled;
  // A folder whose branch could not be read is named as the menu names it: by its folder.
  const folderWord = folderName(repo.path);
  const picked = pick && (pick.branch || (ownBranch && pick.baseRef) || "New branch");
  const name = picked || (current ? current.branch ?? folderName(current.cwd) : folderBranch ?? folderWord);
  const at = pick ? NEW : current ? tree(current.id) : FOLDER;
  const mono = pick ? !!pick.branch : current ? !!current.branch : !!folderBranch;
  // One mark a place, on the control and in its menu: the folder's branch, a worktree, a worktree yet to be made.
  const Glyph = pick ? FolderPlus : current ? GitFork : folderBranch || waiting ? GitBranch : Folder;

  const rows = (): MenuRow[] => {
    // The worktree he is in is always in the menu itself, never under More.
    const ordered = current ? [current, ...worktrees.filter(p => p.id !== current.id)] : worktrees;
    const row = (p: ProjectMeta): MenuRow => ({
      kind: "item", id: tree(p.id), label: p.branch ?? folderName(p.cwd), icon: GitFork,
    });
    return [
      { kind: "label", label: "Work in", radio: at },
      { kind: "item", id: FOLDER, label: folderWord, icon: Folder, ...(folderBranch ? { hint: folderBranch } : {}) },
      ...(pick ? [{ kind: "item", id: NEW, label: picked!, icon: FolderPlus, hint: "On send" } as const] : []),
      ...ordered.slice(0, SHOWN).map(row),
      ...(ordered.length > SHOWN
        ? [{ kind: "sub", id: "more", label: "More worktrees", icon: MoreHorizontal, items: ordered.slice(SHOWN).map(row) } as const]
        : []),
      { kind: "sep" },
      { kind: "item", id: CREATE, label: pick ? "Change the new worktree…" : "New worktree…", icon: FolderPlus },
    ];
  };

  const choose = (id: string) => {
    if (id === CREATE) {
      toForm.current = true;
      return setForm(true);
    }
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
        {/* Under a 24rem row, 44rem where the place control leads it, the name gives way and the glyph stays, as the folder's and the computer's do. */}
        <span className="flex min-w-0 @max-[24rem]/draft-row:hidden group-has-[[data-place]]/draft-row:@max-[44rem]/draft-row:hidden">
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
        // The tip says what a narrow row's glyph alone cannot: the branch, and the folder it is in.
        tip={{ label: pick ? (pick.branch ? `${name}: a new worktree, made when you send` : "A new worktree on a branch Docket names, made when you send") : `${name === folderWord && !current ? "" : `${name} in `}${prettyCwd(current ? current.cwd : repo.path)}` }}
        rows={rows}
        onPick={choose}
        onOpenChange={(next) => {
          if (next) return onOpen?.();
          if (toForm.current) toForm.current = false;
          else onClose();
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
          ownBranch={ownBranch}
          branches={branches}
          onClose={() => {
            setForm(false);
            onClose();
          }}
          onFolder={() => workInFolder(sessionId)}
          onWorktree={(project) => workInWorktree(sessionId, project)}
          onNew={(next) => workInNew(sessionId, next, repoKey(repo))}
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
export function NewWorktreeDialog({ repo, worktrees, pick, ownBranch, branches, onClose, onFolder, onWorktree, onNew }: {
  repo: WorkspaceMeta;
  worktrees: readonly ProjectMeta[];
  /** The pick the draft holds, to change. */
  pick: NewWorktree | undefined;
  ownBranch?: boolean;
  branches?: BranchRead;
  onClose: () => void;
  onFolder: () => void;
  onWorktree: (project: ProjectMeta) => void;
  onNew: (pick: NewWorktree) => void;
}) {
  const [branch, setBranch] = useState((!ownBranch && pick?.branch) || "");
  const [baseRef, setBaseRef] = useState(pick?.baseRef ?? HEAD);
  const read = useBranches(repo, !branches);
  const { list, error } = branches ?? read;
  const target = opens(branch, list, worktrees);
  // A start the repo no longer has (a branch deleted since he picked it) is not shown as picked.
  // A list that could not be read says nothing of his start: it stays as he picked it.
  const start = baseRef !== HEAD && list && !error && !list.locals.includes(baseRef) && !list.remotes.includes(baseRef) ? HEAD : baseRef;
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
          <ModalBody>
            {ownBranch ? null : <BranchField
              value={branch}
              onChange={setBranch}
              branches={list}
              placeholder="Branch (automatic)"
              hint={
                target?.kind === "worktree" ? "Opens its worktree."
                  : target?.kind === "folder" ? `${folderName(repo.path)} is on this branch.`
                    : target ? "Opens the existing branch." : undefined
              }
            />}
            {target ? null : (
              <Region loading={!list} label="Loading branches" bones={<StartField value={HEAD} onChange={() => {}} branches={null} />}>
                <StartField value={start} onChange={setBaseRef} branches={list} />
              </Region>
            )}
            <ErrorLine error={error} />
          </ModalBody>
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
  // A start the list does not hold (a list that could not be read) is still shown as his.
  const kept = value !== HEAD && !locals.includes(value) && !remotes.includes(value) ? [{ value, label: value }] : [];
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
          ...kept,
          ...locals.map((b) => ({ value: b, label: b, group: "Local" })),
          ...remotes.map((b) => ({ value: b, label: b, group: "Remote" })),
        ]}
      />
    </Field>
  );
}
