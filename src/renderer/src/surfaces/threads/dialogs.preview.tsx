// bun run ui:preview src/renderer/src/surfaces/threads/dialogs.preview.tsx#StartBuild --shot --fresh
// Exports StartBuild, RevisePlan, NewPass, BatchRules, ShellStep,
// AdoptThread, AddThread, ArchiveBatch, DeleteThread and RenameThread.
// Static shots hold the portals open. Focus, Escape and submitting need a live page.
import { useEffect } from "react";
import { selectChunk } from "../chunks";
import { clickPreviewButton } from "../../chrome/previewDialogData";
import { DeleteThreadDialog } from "../../chrome/DeleteThreadDialog";
import { SessionActionsContext, type SessionActions } from "../threadChat";
import { sessionFromMeta } from "../../lib/tcserver/store";
import { RevisePlanDialog } from "./RevisePlanDialog";
import { StartBuildDialog } from "./StartBuildDialog";
import { AddThreadDialog } from "./master/AddThreadDialog";
import { AdoptThreadDialog } from "./master/AdoptThreadDialog";
import { ArchiveBatchDialog } from "./master/ArchiveBatchDialog";
import { FIXTURE_BATCH, FIXTURE_ROWS } from "./master/boardFixture";
import { NewPassDialog } from "./master/NewPassDialog";
import { RenameThreadDialog } from "./master/RenameThreadDialog";
import { NewMasterForm, NewMasterShell } from "./master/NewMasterDialog";
import { RulesDialog } from "./master/RulesDialog";
import { DEFAULT_STANDING, effectiveStanding } from "@server/shared/standingRules";
import { previewCwd, seedPreviewThreads } from "./previewThreads";

await selectChunk.load();
const noop = () => {};
const done = async () => {};
const master = { ...FIXTURE_ROWS[0].meta, id: "guide-batch", title: "Field guide", threadType: "orchestration" as const, cwd: previewCwd };
const plan = { ...sessionFromMeta(master), id: "guide-plan", threadType: "planning" as const };
const children = FIXTURE_ROWS.slice(0, 3).map((row) => row.meta);
seedPreviewThreads([master, ...children], { [master.id]: { blocks: [{ id: "ask", role: "user", text: "Update the field guide." }] } });

export function StartBuild() {
  return <StartBuildDialog session={plan} tasks={["Map the west trail", "Check the bridge", "Update the guide"]} open onOpenChange={noop} />;
}
export function RevisePlan() { return <RevisePlanDialog open onOpenChange={noop} onSend={done} />; }
export function NewPass() {
  return <SessionActionsContext.Provider value={{} as SessionActions}><NewPassDialog sessionId={master.id} landed onClose={noop} /></SessionActionsContext.Provider>;
}
export function BatchRules() { return <RulesDialog rules={FIXTURE_BATCH.rules} onClose={noop} onSave={done} />; }
const STANDING = {
  inherited: DEFAULT_STANDING,
  effective: effectiveStanding([
    {
      recipe: {
        planner: { provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: true },
        implementer: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: true },
        computer: { provider: "codex", model: "gpt-6.2-sol", reasoning: "high" },
      },
      lines: ["Skip Muse in council.", "UI threads run /impeccable, /emil-design-eng and /better-ui."],
    },
  ]),
  master,
  onSave: done,
} as const;
/** Both parts, on the standing rules: his recipe, the review bar, and two lines of his own. */
export function BatchRulesThreads() { return <RulesDialog rules={FIXTURE_BATCH.rules} onSave={done} standing={STANDING} onClose={noop} />; }
/** Both parts, on the steps: what the board's Edit… opens. */
export function BatchRulesWhenDone() { return <RulesDialog rules={FIXTURE_BATCH.rules} onSave={done} standing={STANDING} tab="done" onClose={noop} />; }
/** A host that keeps whether a run plan asks him first (`rules.askPlan`): one row more. */
export function BatchRulesPlans() { return <RulesDialog rules={FIXTURE_BATCH.rules} onSave={done} standing={{ ...STANDING, plans: "asks" }} onClose={noop} />; }
/** The same row while the host is asked how this master's plan begins: neither choice is claimed. */
export function BatchRulesPlansUnread() { return <RulesDialog rules={FIXTURE_BATCH.rules} onSave={done} standing={{ ...STANDING, plans: null }} onClose={noop} />; }
/** A master with nothing set: the defaults, and no model for any role. */
export function BatchRulesUnset() { return <RulesDialog rules={FIXTURE_BATCH.rules} onSave={done} standing={{ ...STANDING, effective: DEFAULT_STANDING }} onClose={noop} />; }
export function ShellStep() {
  useEffect(() => {
    const open = setTimeout(() => clickPreviewButton("Add a step"), 20);
    const pick = setTimeout(() => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.trim() === "Shell command");
      option?.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      option?.click();
    }, 50);
    return () => { clearTimeout(open); clearTimeout(pick); };
  }, []);
  return <BatchRules />;
}
export function AdoptThread() { return <AdoptThreadDialog candidates={children} onClose={noop} onAdopt={done} />; }
export function AddThread() { return <AddThreadDialog master={master} siblings={children} onClose={noop} />; }
export function ArchiveBatch() { return <ArchiveBatchDialog which="all" count={4} onCancel={noop} onConfirm={done} />; }
export function DeleteThread() { return <DeleteThreadDialog title="Check the bridge" status="running" onCancel={noop} onDone={noop} onConfirm={done} />; }
const NEXT = { title: "Update 40 Master", folder: "Update 40", carry: { rules: true, steps: true, notes: true }, open: false };
const STILL = { title: "Stability and Bug Fixes 2", folder: null, carry: { rules: false, steps: true, notes: false }, open: true };
/** New master from this…: a release master in a worktree, its batch closed, everything to carry. */
export function NewMaster() { return <NewMasterShell onClose={noop}><NewMasterForm oldTitle="Update 39 Master" plan={NEXT} failed={null} onClose={noop} onContinue={noop} /></NewMasterShell>; }
/** A theme master in the checkout that still runs: no folder, only its steps to carry. */
export function NewMasterStillRunning() { return <NewMasterShell onClose={noop}><NewMasterForm oldTitle="Stability and Bug Fixes" plan={STILL} failed={null} onClose={noop} onContinue={noop} /></NewMasterShell>; }
/** While the host reads the old master. */
export function NewMasterLoading() { return <NewMasterShell onClose={noop}><NewMasterForm oldTitle="Update 39 Master" plan={null} failed={null} onClose={noop} onContinue={noop} /></NewMasterShell>; }
export function RenameThread() { return <RenameThreadDialog sessionId={master.id} title={master.title} onClose={noop} />; }
