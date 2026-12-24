import { useEffect, useId, useState, type ReactNode } from "react";
import { SUCCESSOR_FOLDER_MAX, type SuccessorPlan } from "@server/shared/contract";
import { DialogDescription } from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import { Loaded } from "../../../components/bones";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { layoutWords } from "../../../lib/layoutWords";
import { successorDraftPort, successorPickOf } from "../../../lib/successorDraft";
import { useMetaById } from "../../../lib/threads/agents";

type Props = { masterId: string; onClose: () => void };

/** What the bones are drawn from while the host reads the old master. */
const SAMPLE: SuccessorPlan = { title: "Update 40 Master", folder: "Update 40", carry: { rules: true, steps: true, notes: true }, open: false };

/** The words for what happens to the old master when the new one starts (masterSuccessor.ts stillRuns). */
export const oldMasterWords = (title: string, open: boolean): string =>
  open ? `${title} keeps running.` : `${title} is archived when this one starts.`;

/**
 * New master from this… (the thread menu of a master): the next master for
 * the same work. The host suggests the next title and folder and says what
 * the old one has to carry (`session.successorPlan`); he changes what he
 * likes, and Continue opens a master draft of its own on the old one's host
 * and in its project, its composer focused for his kickoff line. Nothing is
 * made until he sends it.
 */
export function NewMasterDialog({ masterId, onClose }: Props) {
  const master = useMetaById(masterId);
  const host = master?.environmentId ?? "";
  const [plan, setPlan] = useState<SuccessorPlan | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const link = registry.link(host);
    if (!link) {
      setFailed("This computer is offline.");
      return;
    }
    link.request<SuccessorPlan>("session.successorPlan", { sessionId: masterId }).then(
      // A next folder is a new row under the repo: a layout where the repo is the project offers none.
      (answer) => live && setPlan(layoutWords().repoIsProject ? { ...answer, folder: null } : answer),
      (err: unknown) => live && setFailed(dialogErrorWords(err)),
    );
    return () => {
      live = false;
    };
  }, [host, masterId]);
  const projectId = master?.projectId ?? null;
  const oldTitle = master?.title ?? "The old master";
  return (
    <NewMasterShell onClose={onClose}>
      <NewMasterForm
        oldTitle={oldTitle}
        plan={plan}
        failed={failed}
        onClose={onClose}
        onContinue={
          // A Work master in Work Chats has no project: its successor opens in the same workspace and folder (R1-S9).
          host && (projectId || master?.scope === "work")
            ? (title, form) =>
                successorDraftPort.get()?.({
                  environmentId: host,
                  projectId,
                  ...(projectId ? {} : { workspaceId: master!.workspaceId ?? null, cwd: master!.cwd, scope: "work" as const }),
                  title,
                  pick: successorPickOf(masterId, form),
                })
            : undefined
        }
      />
    </NewMasterShell>
  );
}

/** The dialog round the form. What becomes of the old master is the form's first line, not a subtitle: after a long
 *  title, a cut line would hide the one fact it is for ("archived", "keeps running"). */
export function NewMasterShell({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <Modal onClose={onClose} title="New master">
      {children}
    </Modal>
  );
}

/** The form itself, given the host's answer (null while it reads); the preview draws it with fixtures. */
export function NewMasterForm({
  oldTitle,
  plan,
  failed,
  onClose,
  onContinue,
}: {
  /** The old master's title, named in the first line, which says what becomes of it. */
  oldTitle: string;
  plan: SuccessorPlan | null;
  failed: string | null;
  onClose: () => void;
  onContinue?: (title: string, form: { folder: string | null; rules: boolean; steps: boolean; notes: boolean }) => void;
}) {
  const close = useModalClose();
  const carryId = useId();
  const [title, setTitle] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [carry, setCarry] = useState({ rules: true, steps: true, notes: true });
  const titleNow = (title ?? plan?.title ?? "").trim();
  const ready = !!plan && !!onContinue && !!titleNow;
  const go = () => {
    if (!ready || !plan) return;
    onContinue!(titleNow, {
      folder: plan.folder === null ? null : (folder ?? plan.folder),
      // What the dialog did not offer goes as not carried, so nothing the old master gains after the read rides in unseen.
      rules: plan.carry.rules && carry.rules,
      steps: plan.carry.steps && carry.steps,
      notes: plan.carry.notes && carry.notes,
    });
    if (close) close(onClose);
    else onClose();
  };

  const tick = (key: keyof typeof carry) => (on: boolean) => setCarry((c) => ({ ...c, [key]: on }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <Loaded data={plan} sample={SAMPLE} label="" failed={failed ? <ModalBody><ErrorLine error={failed} /></ModalBody> : undefined}>
        {(p) => (
          <ModalBody data-new-master="">
            {/* Read whole, wrapped if it must: drawn from the sample as bones until the host answers. */}
            <DialogDescription data-new-master-fate="">{oldMasterWords(oldTitle, p.open)}</DialogDescription>
            <Field label="Title">
              <Input autoFocus value={title ?? p.title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            {p.folder !== null ? (
              <Field label="Folder" hint="Leave empty to stay in the old folder.">
                <Input value={folder ?? p.folder} maxLength={SUCCESSOR_FOLDER_MAX} onChange={(e) => setFolder(e.target.value)} />
              </Field>
            ) : null}
            {p.carry.rules || p.carry.steps || p.carry.notes ? (
              <div className="flex flex-col gap-1" role="group" aria-labelledby={carryId}>
                <span id={carryId} className="text-xs font-medium text-muted-foreground">
                  Carry over
                </span>
                <div className="flex flex-col">
                  {p.carry.rules ? <CheckRow label="Standing rules" checked={carry.rules} onCheckedChange={tick("rules")} /> : null}
                  {p.carry.steps ? <CheckRow label="Batch steps" checked={carry.steps} onCheckedChange={tick("steps")} /> : null}
                  {p.carry.notes ? <CheckRow label="Notes" checked={carry.notes} onCheckedChange={tick("notes")} /> : null}
                </div>
              </div>
            ) : null}
          </ModalBody>
        )}
      </Loaded>
      <DialogFooter onCancel={onClose} confirmLabel="Continue" disabled={!ready} />
    </form>
  );
}
