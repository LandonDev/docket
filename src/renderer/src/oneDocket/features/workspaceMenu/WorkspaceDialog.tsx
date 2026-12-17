import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { CustomizeGroupDialog } from "../../../chrome/CustomizeGroupDialog";
import { RenameWorkspaceDialog } from "../../../chrome/RenameWorkspaceDialog";
import { RemoveProjectDialog } from "../../../chrome/RemoveProjectDialog";
import { workspaceLook } from "../../../chrome/WorkspaceGlyph";
import {
  loadTabGroupColors, loadTabGroupCustomColors, notifyTabGroupLabelsChanged, resolveTabGroupColorIndex,
  resolveTabGroupCustomColor, saveTabGroupColor, saveTabGroupCustomColor, saveTabGroupLabel, saveTabGroupMascot,
} from "../../../lib/tabGroups";
import { renameWorkspace } from "../../../lib/tcserver/projects";
import type { WorkspaceActions } from "../../navigation/workspaceRail";
import type { OnRepoAdded, WorkspaceLinks } from "../combine";
import { AddDialog } from "../combine/AddDialog";
import { nativeRow, removeWorkspace, type Intent } from "./actions";

export function WorkspaceDialog({ intent, model, rail, onAdded, close }: {
  intent: Intent;
  model: WorkspaceLinks;
  rail: WorkspaceActions;
  onAdded: OnRepoAdded;
  close(): void;
}) {
  const { action, group, tab } = intent;
  if (action === "add-code" && tab.job) return (
    <AddDialog model={model} from={tab.job} onAdded={onAdded} onClose={close} />
  );
  if (action === "detach" && tab.job && group.kind === "code") {
    const job = tab.job;
    return <ConfirmDialog title={`Remove ${group.label} from ${job.label}?`}
      body="Existing threads and files will stay in place." confirmLabel="Remove" danger
      onCancel={close} onDone={close} onConfirm={() => model.remove({ job, code: group })} />;
  }
  const row = nativeRow(group);
  if (!row) return null;
  if (action === "delete") return (
    <RemoveProjectDialog name={row.name} path={row.path} onCancel={close} onDone={close}
      onConfirm={() => removeWorkspace(group, rail)} />
  );
  function renamed() {
    saveTabGroupLabel(group.key, "");
    for (const copy of group.copies) saveTabGroupLabel(copy.id, "");
    notifyTabGroupLabelsChanged();
  }
  if (action === "rename") return (
    <RenameWorkspaceDialog workspaceId={row.id} name={row.name} onClose={close} onRenamed={renamed} />
  );
  const key = group.key;
  const colors = loadTabGroupColors();
  const custom = loadTabGroupCustomColors();
  const look = workspaceLook(key);
  return (
    <CustomizeGroupDialog environmentId={row.environmentId} groupId={key} label={row.name}
      colorIndex={resolveTabGroupColorIndex(key, colors, custom)}
      customColor={resolveTabGroupCustomColor(key, custom)}
      currentColor={look.color} logoPath={look.logoPath} logoProject={key}
      mascotName={look.mascotName} mascotProject={key}
      onSave={async next => {
        if (next.name && next.name !== row.name) await renameWorkspace(row.id, next.name);
        if (next.customColor) saveTabGroupCustomColor(key, next.customColor);
        else saveTabGroupColor(key, next.colorIndex);
        saveTabGroupMascot(key, next.mascot);
        renamed();
      }} onClose={close} />
  );
}
