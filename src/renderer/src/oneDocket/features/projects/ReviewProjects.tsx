import type { ProjectEdit, ProjectList, ProjectProposal, WorkspaceProject } from "@shared/work/workspaceProjects";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import type { JobGroup, WorkspaceIdentity } from "../../identity";
import { listChanged, nothingToApply } from "./reviewRules";
import { StopMaking } from "./ReviewDialogs";
import { ReviewSheet, type Busy } from "./ReviewSheet";
import { applyProjects, editProject, proposeProjects } from "./store";

// Review projects: a workspace's project list as its job home proposes it, edited and applied in one sheet
// (docs/agents/work-projects.md "Workspace projects on the job home"). The list on screen is always the host's own
// preview of the result: each edit he confirms is added to `edits` and the list is asked for again with them, and
// Apply sends the same edits with the preview's revision. After an Apply the sheet shows the saved list and edits
// it the same way.

export type ReviewCalls = {
  propose: (job: JobGroup, review: { edits: ProjectEdit[] }) => Promise<ProjectProposal>;
  apply: (job: JobGroup, review: { edits: ProjectEdit[] }, revision: string) => Promise<ProjectList>;
  /** One edit of the saved list, at once (`work.projects.edit`). */
  edit: (job: JobGroup, revision: string, edit: ProjectEdit) => Promise<ProjectList>;
};
const STORE: ReviewCalls = { propose: proposeProjects, apply: applyProjects, edit: editProject };

/** The sheet for one workspace, mounted while it is open: it owns his staged edits and the two calls. */
export function ReviewProjects({ job, label, identity, savedIds, mayApply, onClose, calls = STORE }: {
  job: JobGroup;
  label: string;
  identity: WorkspaceIdentity;
  /** The ids of the saved list's projects. */
  savedIds: readonly string[];
  mayApply: boolean;
  onClose: () => void;
  calls?: ReviewCalls;
}) {
  const [open, setOpen] = useState(true);
  const [edits, setEdits] = useState<ProjectEdit[]>([]);
  const [proposal, setProposal] = useState<ProjectProposal | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  // What his last Apply saved, until the parent's own read of the list catches up.
  const [landed, setLanded] = useState<readonly string[]>([]);
  const [asking, setAsking] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [stopping, setStopping] = useState<WorkspaceProject | null>(null);
  // One ask at a time changes the list: a second edit waits for the first one's preview.
  const asks = useRef(0);

  const preview = async (next: ProjectEdit[]) => {
    const ask = ++asks.current;
    const answer = await calls.propose(job, { edits: next });
    if (ask !== asks.current) return false;
    setProposal(answer);
    setEdits(next);
    setFailed(null);
    return true;
  };
  const load = async () => {
    try {
      await preview([]);
    } catch (err) {
      setFailed(dialogErrorWords(err, job.label));
    }
  };
  // Once, as the sheet mounts: the job's identity changes on every catalog push, and a push asks nothing again.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  });
  // His Retry spins on the line he pressed; the bones never come back.
  const reload = async () => {
    setReloading(true);
    await load();
    setReloading(false);
  };

  /** Preview with `next`, the sheet's own line saying a failure. */
  const quietly = async (next: ProjectEdit[]) => {
    if (busy) return;
    setBusy("preview");
    setError(null);
    // No finally: the React Compiler refuses a component that holds one, and the catch never throws.
    try {
      await preview(next);
    } catch (err) {
      setError(dialogErrorWords(err, job.label));
    }
    setBusy(null);
  };
  const apply = async () => {
    if (busy || !proposal) return;
    setBusy("apply");
    setError(null);
    try {
      const list = await calls.apply(job, { edits }, proposal.revision);
      setLanded(list.projects.map(project => project.id));
      setEdits([]);
    } catch (err) {
      const words = dialogErrorWords(err, job.label);
      setError(words);
      // The list changed under him: show it as it is now, his edits kept, the host's line left standing.
      if (listChanged(words)) await preview(edits).catch(() => undefined);
      setBusy(null);
      return;
    }
    // Saved: the same sheet now shows the saved list.
    try {
      await preview([]);
    } catch (err) {
      setError(dialogErrorWords(err, job.label));
    }
    setBusy(null);
  };
  const requestClose = () => {
    if (busy === "apply") return;
    if (edits.length) setAsking(true);
    else setOpen(false);
  };

  return (
    <ReviewSheet
      open={open}
      label={label}
      identity={identity}
      proposal={proposal}
      failed={failed}
      reloading={reloading}
      onReload={() => void reload()}
      mayApply={mayApply}
      dirty={edits.length > 0}
      lastEdit={edits[edits.length - 1] ?? null}
      idle={proposal ? nothingToApply(edits, proposal, [...savedIds, ...landed]) : savedIds.length > 0}
      busy={busy}
      error={error}
      onEdit={async (edit) => {
        setError(null);
        await preview([...edits, edit]);
      }}
      onQuickEdit={(edit) => void quietly([...edits, edit])}
      onUndo={() => void quietly(edits.slice(0, -1))}
      onCheckAgain={() => void quietly(edits)}
      onStop={setStopping}
      onApply={() => void apply()}
      onRequestClose={requestClose}
      onClosed={onClose}
    >
      {stopping && proposal ? (
        <StopMaking
          name={stopping.name}
          // Stopping is the saved list's own archive edit, written at once; the preview then shows it, his edits kept.
          onStop={async () => {
            await calls.edit(job, proposal.savedRevision, { op: "archive", projectId: stopping.id, archived: true });
            await preview(edits).catch((err: unknown) => setError(dialogErrorWords(err, job.label)));
          }}
          onCancel={() => setStopping(null)}
          onDone={() => setStopping(null)}
        />
      ) : null}
      {asking ? (
        <ConfirmDialog
          title="Discard changes?"
          body="The project list stays as it was."
          confirmLabel="Discard"
          danger
          onCancel={() => setAsking(false)}
          onConfirm={() => undefined}
          onDone={() => {
            setAsking(false);
            setOpen(false);
          }}
        />
      ) : null}
    </ReviewSheet>
  );
}
