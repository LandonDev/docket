import { lazy, Suspense, useEffect, useState } from "react";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { CustomizeGroupDialog } from "../../../chrome/CustomizeGroupDialog";
import { RenameWorkspaceDialog } from "../../../chrome/RenameWorkspaceDialog";
import { folderThreadCount } from "./folderCount";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { projectMascot } from "../../../lib/projectMascots";
import { notifyTabGroupLabelsChanged, saveTabGroupLabel } from "../../../lib/tabGroups";
import { workspaceLayout } from "../layout";
import { projectAppearance } from "../layout/appearance";
import { ProjectMark } from "../layout/ProjectMark";
import { renameWorkspace } from "../../../lib/tcserver/projects";
import type { WorkspaceActions } from "../../navigation/workspaceRail";
import type { OnRepoAdded, WorkspaceLinks } from "../combine";
import { AddDialog } from "../combine/AddDialog";
import { nativeRow, ownsName, removeWorkspace, type Intent } from "./actions";

// A sheet he opens now and then: its code loads at the press.
const ReviewProjects = lazy(() => import("../projects/Review").then(m => ({ default: m.Review })));

function RemoveFolder({ row, close, confirm }: { row: WorkspaceMeta; close(): void; confirm(): Promise<void> }) {
  const [count, setCount] = useState<number | "failed" | null>(null);
  useEffect(() => {
    if (count !== null) return;
    let cancelled = false;
    void folderThreadCount(row, () => cancelled).then(
      n => { if (!cancelled && n !== undefined) setCount(n); },
      () => { if (!cancelled) setCount("failed"); },
    );
    return () => { cancelled = true; };
  }, [row, count]);

  const title = `Remove “${row.name}”?`;
  if (count === "failed") return (
    <ConfirmDialog key="retry" title={title} body="Couldn’t count the threads in this workspace."
      confirmLabel="Retry" onCancel={close} onConfirm={() => {}} onDone={() => setCount(null)} />
  );
  const contents = count ? ` and ${count === 1 ? "1 thread" : count + " threads"}` : "";
  return <ConfirmDialog title={title} holding={count === null}
    body={count === null ? "Checking the workspace…" : `Docket deletes the workspace${contents} but keeps the files on disk.`}
    confirmLabel="Remove" danger onCancel={close} onDone={close} onConfirm={confirm} />;
}

export function WorkspaceDialog({ intent, model, rail, onAdded, close }: {
  intent: Intent;
  model: WorkspaceLinks;
  rail: WorkspaceActions;
  onAdded: OnRepoAdded;
  close(): void;
}) {
  const { action, group, tab } = intent;
  if (action === "add-code" && tab.job) return (
    <AddDialog model={model} from={tab.job} onAdded={onAdded} onClose={close} choosing={intent.choosing} />
  );
  if (action === "projects" && tab.job) return (
    <Suspense fallback={null}><ReviewProjects job={tab.job} identity={model.identity} onClose={close} /></Suspense>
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
    <RemoveFolder row={row} close={close} confirm={() => removeWorkspace(group, rail)} />
  );
  function renamed() {
    saveTabGroupLabel(group.key, "");
    for (const copy of group.copies) saveTabGroupLabel(copy.id, "");
    notifyTabGroupLabelsChanged();
  }
  if (action === "rename") return (
    <RenameWorkspaceDialog workspaceId={row.id} name={row.name} onClose={close} onRenamed={renamed} />
  );
  return <Customize intent={intent} row={row} renamed={renamed} close={close} />;
}

function Customize({ intent: { group, tab }, row, renamed, close }: {
  intent: Intent; row: WorkspaceMeta; renamed(): void; close(): void;
}) {
  const key = group.key;
  // A project inside a tab has no colour: only the tab itself shows and saves one.
  const project = key !== tab.key;
  // Compare against what the dialog opened with, so a simultaneous edit
  // on another computer survives Save when this field wasn't touched.
  const [initial] = useState(() => projectAppearance(group, workspaceLayout.getSnapshot()));
  const look = initial.glyph;
  // A repo's own image is a choice beside the mascots, so a picked mascot has a way back.
  const code = group.kind === "code";
  const opened = code && !look.mascotName ? "" : projectMascot(key, look.mascotName).name;
  return (
    <CustomizeGroupDialog environmentId={row.environmentId} groupId={key} label={group.label} showName={ownsName(group)}
      showColor={!project}
      colorIndex={initial.colorIndex}
      customColor={initial.customColor}
      currentColor={look.color} logoPath={look.logoPath} logoProject={key}
      mascotName={look.mascotName} mascotProject={key}
      plainSymbol={code ? { label: "Use the repo’s image", icon: <ProjectMark group={group} repoImage size="sm" className="size-3.5" /> } : undefined}
      onSave={async next => {
        const layout = workspaceLayout.getSnapshot();
        if (!layout.confirmed || layout.follow) throw Error("This window can only follow workspace changes.");
        if (ownsName(group) && next.name && next.name !== group.label) {
          await renameWorkspace(row.id, next.name);
          renamed();
        }
        const color = next.customColor ?? next.colorIndex;
        workspaceLayout.setLook(key, {
          color: project || color === (initial.customColor ?? initial.colorIndex) ? undefined : color,
          mascot: next.mascot === opened ? undefined : next.mascot,
        });
      }} onClose={close} />
  );
}
