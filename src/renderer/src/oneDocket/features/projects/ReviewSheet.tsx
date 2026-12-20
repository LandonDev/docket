import type { ProjectEdit, ProjectProposal, WorkspaceProject } from "@shared/work/workspaceProjects";
import { useState, type ReactNode } from "react";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { MoreHorizontal } from "../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Region } from "../../../components/bones";
import { PageEmpty, PageError } from "../../../components/page";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import type { WorkspaceIdentity } from "../../identity";
import { ProjectMark } from "../layout/ProjectMark";
import { homeRepo } from "./filing";
import { mergeTargets, ProjectDialog, type DialogKind, type OpenDialog } from "./ReviewDialogs";
import {
  archiveEdit, EARLIER_SHOWN, earlierReason, memberId, originLine, repoLine, repoName, reviewed, SAMPLE_PROPOSAL,
  stateWord, threadsWords, undoWords,
} from "./reviewRules";

// The Review projects sheet as drawn from one preview (its container, which owns his edits and the calls, is
// ReviewProjects.tsx): the projects (each one Apply makes in LifeOS marked so), what was left out, and the footer.

type Identity = Pick<WorkspaceIdentity, "groups" | "groupFor" | "wireHost">;
export type Busy = "apply" | "preview" | null;

const HEADING = "flex min-h-7 items-center justify-between gap-3 text-xs font-medium text-muted-foreground";
const ROW = "flex items-start gap-3 border-t border-border py-2.5 first:border-t-0";
const SECOND = "text-xs leading-4 break-words text-muted-foreground";

export type ReviewSheetProps = {
  open: boolean;
  /** The workspace's name, under the title. */
  label: string;
  identity: Identity;
  /** The host's last preview. Null until the first answers. */
  proposal: ProjectProposal | null;
  /** The first preview failed: the host's words, with Retry. */
  failed?: string | null;
  reloading?: boolean;
  onReload: () => void;
  /** This window may apply and so edit. Without it the sheet only reads. */
  mayApply: boolean;
  /** He has staged an edit: Undo shows. */
  dirty: boolean;
  /** The last edit he staged, which Undo names ("Undo rename"). */
  lastEdit?: ProjectEdit | null;
  /** Apply would change nothing: Done alone. */
  idle: boolean;
  busy: Busy;
  /** A failed Apply, Undo or Archive, over the footer. */
  error?: string | null;
  /** Preview the list with this edit added. A refusal rejects, and the dialog that asked says it. */
  onEdit: (edit: ProjectEdit) => Promise<void>;
  /** An edit with no dialog (Archive, Restore): staged at once, its failure the sheet's own line. */
  onQuickEdit: (edit: ProjectEdit) => void;
  onUndo: () => void;
  onApply: () => void;
  onRequestClose: () => void;
  onClosed: () => void;
  /** Read the list again as it stands, his edits kept: a project still being made, LifeOS not answering. */
  onCheckAgain: () => void;
  /** Ask to stop making a project the host is still making. */
  onStop: (project: WorkspaceProject) => void;
  /** The instant "Idle since" is read against; the clock's when absent. */
  now?: number;
  /** The container's own dialog, inside the sheet's tree so a press in it never closes the sheet. */
  children?: ReactNode;
};

/** The sheet as drawn from a preview. It holds only which dialog is open. */
export function ReviewSheet(props: ReviewSheetProps) {
  const { open, label, proposal, failed, mayApply, dirty, idle, busy, error, onRequestClose } = props;
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const applying = busy === "apply";
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onRequestClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) props.onClosed();
      }}
    >
      <SheetContent side="right" width={520} showCloseButton={!applying} aria-busy={busy ? true : undefined} data-review-projects="">
        <SheetHeader>
          <SheetTitle>Review projects</SheetTitle>
          <SheetDescription className="min-w-0 truncate text-xs">{label}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 pb-5">
          <Region loading={!proposal && !failed} label="Loading the projects" bones={() => <Lists {...props} proposal={SAMPLE_PROPOSAL} identity={undefined} mayApply={false} onOpen={setDialog} />}>
            {proposal ? (
              <Lists {...props} proposal={proposal} onOpen={setDialog} />
            ) : failed ? (
              <PageError
                className="pt-0"
                action={
                  <Button variant="secondary" size="sm" disabled={props.reloading} focusableWhenDisabled onClick={props.onReload}>
                    <BusyLabel busy={!!props.reloading} label="Retry" />
                  </Button>
                }
              >
                {failed}
              </PageError>
            ) : null}
          </Region>
        </div>
        {/* Under the scroller: a failure is never scrolled out of sight. */}
        {error ? (
          <div role="alert" data-review-error="" className="px-5 py-3">
            <ErrorLine error={error} />
          </div>
        ) : null}
        {!proposal && failed ? (
          // Nothing was read, so there is nothing to apply or cancel.
          <DialogFooter confirmLabel="Close" onConfirm={onRequestClose} />
        ) : idle || !mayApply ? (
          <DialogFooter confirmLabel="Done" onConfirm={onRequestClose} busy={!!busy} />
        ) : (
          <DialogFooter
            start={
              <>
                {dirty ? (
                  <Button variant="ghost" className="text-muted-foreground" disabled={!!busy} onClick={props.onUndo}>
                    {props.lastEdit ? undoWords(props.lastEdit) : "Undo"}
                  </Button>
                ) : null}
                {/* A preview LifeOS did not answer is partial: it shows, and never applies. */}
                {proposal?.lifeosUnavailable ? (
                  <span data-lifeos-unavailable="" className="flex min-w-0 items-center gap-1">
                    <span className="min-w-0 text-xs text-muted-foreground">LifeOS isn't answering.</span>
                    <Button variant="ghost" size="xs" disabled={!!busy} focusableWhenDisabled onClick={props.onCheckAgain}>
                      <BusyLabel busy={busy === "preview"} label="Retry" />
                    </Button>
                  </span>
                ) : null}
              </>
            }
            onCancel={onRequestClose}
            confirmLabel="Apply"
            pending={applying}
            busy={busy === "preview"}
            disabled={!proposal || proposal.lifeosUnavailable}
            onConfirm={props.onApply}
          />
        )}
        {dialog && proposal ? <ProjectDialog key={`${dialog.kind}:${dialog.projectId}`} open={dialog} proposal={proposal} onEdit={props.onEdit} onClose={() => setDialog(null)} /> : null}
        {props.children}
      </SheetContent>
    </Sheet>
  );
}

type ListsProps = Omit<ReviewSheetProps, "proposal" | "identity"> & {
  proposal: ProjectProposal;
  /** Absent in the bones' drawing, which shows no repo's image. */
  identity: Identity | undefined;
  onOpen: (dialog: OpenDialog) => void;
};

/** The sheet's two lists, from one preview: the projects, each one Apply makes in LifeOS marked, and what was left out. */
function Lists({ proposal, identity, mayApply, busy, onOpen, onQuickEdit, onCheckAgain, onStop, now }: ListsProps) {
  const projects = reviewed(proposal);
  if (!projects.length && !proposal.earlier.length && !proposal.toCreate.length) return <PageEmpty className="pt-0">No projects found</PageEmpty>;
  const made = new Set(proposal.toCreate.map(each => each.projectId));
  // A LifeOS project to make for no project on the list should not come; if one does, it still shows, plainly.
  const strays = proposal.toCreate.filter(each => !projects.some(project => project.id === each.projectId));
  const pick = (project: WorkspaceProject, id: string) => {
    if (id === "archive") onQuickEdit(archiveEdit(project));
    else if (id === "check") onCheckAgain();
    else if (id === "stop") onStop(project);
    else onOpen({ kind: id as DialogKind, projectId: project.id });
  };
  return (
    <div className="flex flex-col gap-6">
      {projects.length || strays.length ? (
        <section aria-label="Projects" className="flex flex-col">
          {/* The count column's label, on the numbers' right edge: the menu's column stands here too. */}
          <div aria-hidden className={HEADING}>
            <span className="ms-auto">Threads</span>
            {mayApply ? <span className="-me-1.5 w-7 shrink-0" /> : null}
          </div>
          <ul className="m-0 flex list-none flex-col p-0">
          {projects.map(project => {
            const rows = mayApply ? menuRows(project, mergeTargets(proposal, project).length > 0) : [];
            return (
              <ProjectRow
                key={project.id}
                project={project}
                proposal={proposal}
                identity={identity}
                made={made.has(project.id)}
                // Every row keeps the menu's column while the sheet edits, so the counts share one edge.
                menu={
                  !mayApply ? null : (
                    <span className="-my-1 -me-1.5 flex size-7 shrink-0">
                      {rows.length ? (
                        <RowsMenu
                          label={`Edit ${project.name}`}
                          tip={{ label: `Edit ${project.name}` }}
                          align="end"
                          rows={rows}
                          onPick={(id) => pick(project, id)}
                          trigger={
                            <Button variant="ghost" size="icon-sm" aria-label={`Edit ${project.name}`} disabled={!!busy} className="text-muted-foreground">
                              <MoreHorizontal />
                            </Button>
                          }
                        />
                      ) : null}
                    </span>
                  )
                }
              />
            );
          })}
          {strays.map(stray => (
            <li key={stray.projectId} data-project={stray.projectId} className={ROW}>
              <span className="min-w-0 flex-1 text-[13px] leading-5 break-words">{stray.name}</span>
              <span className="shrink-0 text-xs leading-5 text-muted-foreground">New in LifeOS</span>
              {mayApply ? <span className="-me-1.5 w-7 shrink-0" /> : null}
            </li>
          ))}
          </ul>
        </section>
      ) : null}
      {proposal.earlier.length ? <Earlier proposal={proposal} now={now} /> : null}
    </div>
  );
}

/** A project's edits, or what a project still being made can take. */
function menuRows(project: WorkspaceProject, canMerge: boolean): MenuRow[] {
  const item = (id: string, label: string, danger = false): MenuRow => ({ kind: "item", id, label, danger });
  // The host tries again on its own once a minute: Check again only reads what it reached.
  if (project.pending.length) return [item("check", "Check again"), { kind: "sep" }, item("stop", "Stop making it…", true)];
  return [
    item("rename", "Rename…"),
    ...(canMerge ? [item("merge", "Merge into…")] : []),
    ...(project.members.length > 1 ? [item("moveOut", "Move out…")] : []),
    item("home", "Home repo…"),
    { kind: "sep" },
    item("archive", project.state === "archived" ? "Restore" : "Archive"),
  ];
}

/**
 * One project: its home repo's image and its name, its repo and branch under the name, then where it came from
 * when that says something new. The thread count has a column of its own at the row's end, under the list's
 * Threads label, and under the count what the row will become: its state, or New in LifeOS.
 */
function ProjectRow({ project, proposal, identity, made, menu }: {
  project: WorkspaceProject;
  proposal: ProjectProposal;
  identity: Identity | undefined;
  /** Apply makes its LifeOS project. */
  made: boolean;
  menu: ReactNode;
}) {
  const group = identity ? homeRepo(identity, proposal, project.homeLinkId) : undefined;
  const origin = originLine(project, repoName(proposal.repos, project.homeLinkId));
  const state = stateWord(project) ?? (made ? "New in LifeOS" : null);
  return (
    <li data-project={project.id} className={ROW}>
      <span className="flex min-w-0 flex-1 gap-2">
        {/* The image's column stands on every row, so a project with no repo keeps its name on the names' edge. */}
        <span className="flex h-5 w-[18px] shrink-0 items-center">{group ? <ProjectMark group={group} size="sm" /> : null}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[13px] leading-5 font-medium break-words">{project.name}</span>
          <span className={SECOND}>{repoLine(proposal.repos, project)}</span>
          {origin ? <span className={SECOND}>{origin}</span> : null}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span className="text-xs leading-5 text-muted-foreground tabular-nums">
          {project.threads}
          <span className="sr-only">{threadsWords(project.threads).replace(/^\d+/, "")}</span>
        </span>
        {state ? <span className="text-xs leading-4 text-muted-foreground">{state}</span> : null}
      </span>
      {menu}
    </li>
  );
}

/** What the review left out, each with why. The first ten, then one row for the rest. */
function Earlier({ proposal, now }: { proposal: ProjectProposal; now?: number }) {
  const [all, setAll] = useState(false);
  const rows = all ? proposal.earlier : proposal.earlier.slice(0, EARLIER_SHOWN);
  const more = proposal.earlier.length - rows.length;
  return (
    <section aria-label="Earlier" className="flex flex-col">
      <div className={HEADING}>
        <h3 className="font-medium">Earlier</h3>
        <span className="font-normal tabular-nums">{proposal.earlier.length}</span>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map(member => (
          <li key={memberId(member)} className={ROW}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[13px] leading-5 break-words">{member.name}</span>
              <span className={SECOND}>{repoLine(proposal.repos, member)}</span>
            </span>
            <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">{earlierReason(member, now)}</span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Button variant="ghost" size="sm" className="-ms-2.5 mt-1 self-start text-muted-foreground" onClick={() => setAll(true)}>
          Show {more} more
        </Button>
      ) : null}
    </section>
  );
}
