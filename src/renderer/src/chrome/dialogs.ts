/**
 * The dialogs an action opens (a menu row, a button, a fleet switch), one
 * barrel behind `dialogsChunk` (surfaces/chunks.ts): each mounts through
 * `dialogsChunk.surface` only while it is open, so none of their bodies (or
 * the sheet and select they use) is in the first paint.
 * The confirm's dialog is here too, so Modal and Base UI's dialog are in no
 * first paint: its queue stays (chrome/confirmQueue.ts), and
 * chrome/ConfirmGate.tsx mounts the host once a request waits.
 */
// The confirm every irreversible step asks (chrome/confirmQueue.ts), and the host that draws the head of its queue.
export { ConfirmDialog, ConfirmHost } from "./ConfirmDialog";
export { ThreadBatchDialog } from "./ThreadBatchDialog";
export { WhatsNewDialog } from "./WhatsNewDialog";
export { NewProjectDialog, NewWorkspaceDialog, ProjectSettingsDialog, ProjectTeardownDialog } from "./ProjectDialogs";
export { RemoteFolderDialog } from "./RemoteFolderDialog";
// A link's folder, looked at where it lies (lib/links/folderLook.ts).
export { FolderLookHost } from "./FolderLook";
export { ThreadDefaultsDialog } from "./ThreadDefaultsDialog";
export { PreambleDialog } from "./PreambleDialog";
export { BatchAddDialog } from "../surfaces/threads/master/BatchAddDialogs";
export { MasterRulesDialog } from "../surfaces/threads/master/MasterRulesDialog";
export { NewMasterDialog } from "../surfaces/threads/master/NewMasterDialog";
// A thread menu's dialogs (chrome/useThreadMenu.tsx).
export { ThreadResourcesDialog } from "./ThreadResourcesDialog";
export { MacBridgeRulesDialog } from "./MacBridgeRulesDialog";
export { RenameThreadDialog } from "../surfaces/threads/master/RenameThreadDialog";
export { DeleteThreadDialog } from "./DeleteThreadDialog";
// The rail's Rename… and Remove… on a workspace (chrome/ProjectRail.tsx).
export { RemoveProjectDialog } from "./RemoveProjectDialog";
export { RenameWorkspaceDialog } from "./RenameWorkspaceDialog";
// The branch picker's confirm when a switch would carry changes (chrome/BranchPicker.tsx).
export { SwitchBranchDialog } from "./SwitchBranchDialog";
// The thread menu's Recent and Archived lists (chrome/ThreadMenu.tsx), mounted only while one is open.
export { ThreadListPopover } from "./ThreadListPopover";
// The project plan chip's popover options (chrome/ProjectPlanChip.tsx), mounted only while it is open.
export { ProjectPlanOptions } from "../surfaces/threads/ProjectPlanCard";
// The thread menu's Goal… (chrome/GoalDialog.tsx hosts it once).
export { GoalDialog } from "./GoalDialogBody";
// The return toast's Review (chrome/AwayReturn.tsx), mounted only while open.
export { AwayReviewDialog } from "./AwayReviewDialog";
// An addon_key card's Enter key… (surfaces/transcript/ApprovalCard.tsx), mounted only while open.
export { KeyAskDialog } from "../surfaces/transcript/KeyAskDialog";
// A code card's Enter code… (surfaces/transcript/ApprovalCard.tsx), mounted only while open.
export { CodeAskDialog } from "../surfaces/transcript/CodeAskDialog";
