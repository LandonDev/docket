import type { MsMoveStage } from "@shared/contract-work-msforms";
import type { FileEntry, FolderRef } from "@shared/work/files";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { loadToast } from "../../components/ui/toaster";
import { registry } from "../../lib/connection";
import { workErrorWords } from "../../lib/workErrorWords";
import { rowMarks, type MarkBusy } from "../files/busy";
import type { PlaceCopy } from "../files/model";
import { moveForm, planMove } from "./moveForm";

/**
 * A Microsoft form's row moved in Files (docs/agents/work-msforms.md "Moving a form"), by Move to… or a drag to a
 * folder: the form goes with its results workbook to another folder of its own library. His window asks first, as for
 * any change others see, and the confirm says when other people open the new folder (`work.msforms.movePlan`); the
 * row then says where the move stands, from the host's `work.msforms.moving`, and the toast says where it went. A
 * refusal (another library, a folder no one can tell about) is the host's own plain line, in the dialog's note or a
 * toast. Loaded only when a form is moved (files/acts.ts `carryTo`).
 */

/** The row's word at each stage: the host's site page opening, SharePoint's move, the file read back. */
export const MOVE_STAGE_WORDS: Record<MsMoveStage, string> = {
  opening: "Opening SharePoint…",
  moving: "Moving the results workbook…",
  checking: "Checking where it went…",
};

/** The folder a form goes to, as the host takes it: a folder on a computer, or a library's top by its root. */
function folderOf(to: { copy: PlaceCopy; at: FolderRef }): { host: string; path: string } | null {
  if (to.at.at === "file") return { host: to.at.host, path: to.at.path };
  const root = to.copy.place.root;
  return to.at.at === "place" && root.at === "file" ? { host: root.host, path: root.path } : null;
}

export const NOT_A_FOLDER = "A Microsoft form moves only to a folder of its own library.";

/** Moves one form row to `to`. Answers whether it went; a refusal goes to `fail` where the dialog shows it, else a toast. */
export async function moveFormTo(
  of: { busy?: MarkBusy; show?(page: { at: FolderRef; name: string }): void },
  entry: FileEntry,
  to: { copy: PlaceCopy; at: FolderRef; name: string },
  fail?: (why: string) => void,
): Promise<boolean> {
  const ref = entry.ref;
  if (!ref || ref.at !== "msform") return false;
  const didNot = (err: unknown): false => {
    const words = workErrorWords(err) || "The form did not move.";
    if (fail) fail(words);
    else void loadToast().then((toast) => toast.error("The form did not move", { description: words }));
    return false;
  };
  const folder = folderOf(to);
  if (!folder) return didNot(new Error(NOT_A_FOLDER));
  let plan;
  try {
    plan = await planMove(ref.host, ref.workspaceId, ref.formId, folder);
  } catch (err) {
    return didNot(err);
  }
  // Asked first, as any change others see: the line about who opens the new folder when it differs.
  const body = [plan.words, "Its results workbook moves with it, and the link people answer at stays the same."].filter(Boolean).join(" ");
  if (!(await confirmAction({ title: `Move ${entry.name} to ${to.name}?`, body, action: "Move" }))) return false;
  const marks = rowMarks(of.busy, [entry.key]);
  marks.say({ word: MOVE_STAGE_WORDS.opening });
  const off = registry.linkOf(ref.host).onPush((push) => {
    if (push.push === "work.msforms.moving" && push.formId === ref.formId && push.stage) marks.say({ word: MOVE_STAGE_WORDS[push.stage] });
  });
  try {
    const view = await moveForm(ref.host, ref.workspaceId, ref.formId, folder, plan.audience);
    void loadToast().then((toast) =>
      toast.message(`Moved ${view.title} to ${to.name}`, of.show ? { action: { label: "Show", onClick: () => of.show!({ at: to.at, name: to.name }) } } : {}),
    );
    return true;
  } catch (err) {
    return didNot(err);
  } finally {
    off();
    marks.done();
  }
}
