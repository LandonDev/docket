import { useState } from "react";
import { tidy, type MenuRow } from "../../../chrome/menuRows";
import { archiveDormantThreads } from "../../../lib/archiveDormantThreads";
import { registry } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMay";
import { archiveLinked, projectHomeNow } from "../../../lib/projectHome";
import { loadLastSeen, seenFloor } from "../../../lib/sessionSeen";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { actionFailed } from "../../../lib/threadActionToast";
import { requestThreadBatch, type BatchScope } from "../../../lib/threadBatch";
import { batchActionOfMenuId, batchCounts, batchMenuId, batchMenuRows } from "../../../lib/threadBatchMenu";
import { selectionFor } from "../../../lib/threadBatchSelection";
import { batchHome, dormantByType, dormantThreads, dormantExclusions, railMasters } from "../../../lib/threadStripModel";
import { dialogsChunk } from "../../../surfaces/chunks";
import type { CodeGroup, WorkspaceIdentity, WorkspaceKey, WorkspaceTab } from "../../identity";
import type { RailActions } from "../../ports";

const NewProject = dialogsChunk.surface("NewProjectDialog");
const Settings = dialogsChunk.surface("ProjectSettingsDialog");
const Preamble = dialogsChunk.surface("PreambleDialog");
const Teardown = dialogsChunk.surface("ProjectTeardownDialog");

type Sheet = { kind: "new"; workspace: WorkspaceMeta }
  | { kind: "settings" | "preamble" | "archive" | "delete"; project: ProjectMeta; workspace: WorkspaceMeta };

function dormant(scope: BatchScope & { kind: "projects" }, active?: string) {
  const metas = sessionStore.metas();
  const masters = railMasters(metas);
  const roots = metas.filter(t => !t.parentId && !t.archived && !batchHome(t, masters) && t.projectId && scope.ids.includes(t.projectId) && linkMay(t.environmentId, "session.archive"));
  return dormantThreads(roots, loadLastSeen(), seenFloor(), dormantExclusions(metas, active));
}

// As in the draft list, collapse linked checkouts and linked projects separately.
// Read only when the menu opens. The confirmation rereads its selection.
export function projectRows(identity: WorkspaceIdentity, key: WorkspaceKey, active: string | undefined, show: (sheet: Sheet) => void,
  /** Opens Customize for a repo's colour and image; null where this window may not change them. */
  customize?: (tab: WorkspaceTab, code: CodeGroup) => (() => void) | null) {
  const picks = new Map<string, () => void>();
  const items: MenuRow[] = [];
  const archived: MenuRow[] = [];
  const create: MenuRow[] = [];
  const tab = identity.tabs.find(t => t.key === key);
  const { projects } = workspaceStore.getSnapshot();
  function action(label: string, pick: () => void, danger = false): MenuRow {
    const id = "project:" + picks.size;
    picks.set(id, pick);
    return { kind: "item", id, label, danger };
  }
  for (const code of tab?.code ?? []) {
    const copies = code.copies.filter(w => registry.link(w.environmentId)?.connected);
    const repo = copies.find(w => linkMay(w.environmentId, "project.create"));
    if (repo) create.push(action(code.label, () => show({ kind: "new", workspace: repo })));
    const look = tab && tab.key !== code.key ? customize?.(tab, code) : null;
    let offered = false;
    const seen = new Set<string>();
    for (const project of projects) {
      const workspace = copies.find(w => w.environmentId === project.environmentId && w.id === project.workspaceId);
      if (!workspace || project.lifeosProjectId) continue;
      const id = project.linkId || project.id;
      if (seen.has(id)) continue;
      seen.add(id);
      const home = projectHomeNow(project);
      const env = home.home.environmentId;
      const rows: MenuRow[] = [];
      const sheet = (kind: Exclude<Sheet["kind"], "new">) => show({ kind, project, workspace });
      const archive = () => {
        if (!project.archived && (project.mode === "worktree" && project.branch || home.blocked)) return sheet("archive");
        void archiveLinked(project, !project.archived).catch(err => actionFailed(project.archived ? "restore it" : "archive it", project.name, err));
      };
      if (!project.archived) {
        rows.push(action("Project settings", () => sheet("settings")), action("Preamble…", () => sheet("preamble")));
        if (look) rows.push(action("Customize…", look));
        offered ||= !!look;
        const scope = { kind: "projects", ids: home.copies.map(p => p.id), name: project.name } as const;
        for (const row of batchMenuRows(batchCounts(sessionStore.metas(), selectionFor(scope)))) {
          if (row.kind !== "item" || row.id === batchMenuId("archiveDone")) continue;
          const verb = batchActionOfMenuId(row.id);
          if (verb) {
            const id = "project:" + picks.size;
            picks.set(id, () => void requestThreadBatch(verb, scope, () => selectionFor(scope)));
            rows.push({ ...row, id });
          }
        }
        if (linkMay(env, "session.archive")) {
          const threads = dormant(scope, active);
          if (threads.length) {
            rows.push(action("Archive dormant threads…", () => archiveDormantThreads(dormant(scope, active), active)));
            for (const group of dormantByType(threads))
              rows.push(action(group.label, () => archiveDormantThreads(dormantByType(dormant(scope, active)).find(g => g.type === group.type)?.threads ?? [], active, true)));
          }
        }
      }
      if (linkMay(env, "project.archive")) rows.push(action(project.archived ? "Restore" : "Archive project", archive));
      if (linkMay(env, "project.delete")) rows.push(action("Delete project…", () => sheet("delete"), true));
      if (rows.length) (project.archived ? archived : items).push({
        kind: "sub", id: "manage:" + id, label: project.name, items: tidy(rows),
      });
    }
    // A repo with no project of its own still has a colour to choose.
    if (look && !offered) items.push({ kind: "sub", id: "manage:" + code.key, label: code.label, items: [action("Customize…", look)] });
  }
  const rows: MenuRow[] = [];
  if (items.length) rows.push({ kind: "sub", id: "manage", label: "Project actions", items });
  if (archived.length) rows.push({ kind: "sub", id: "archived", label: "Archived projects", items: archived });
  if (create.length === 1 && create[0].kind === "item") rows.push({ ...create[0], label: "New project…" });
  if (create.length > 1) rows.push({ kind: "sub", id: "new-project", label: "New project…", items: create });
  return { rows, pick: (id: string) => picks.get(id)?.() };
}

export function useProjectSheet(rail?: RailActions) {
  const [sheet, show] = useState<Sheet | null>(null);
  const close = () => show(null);
  const dialog = !sheet || !registry.holds(sheet.workspace.environmentId) ? null
    : sheet.kind === "new" ? <NewProject workspace={sheet.workspace} onClose={close} onCreated={p => { close(); rail?.onProjectCreated?.(p); }} />
    : sheet.kind === "settings" ? <Settings project={sheet.project} workspace={sheet.workspace} onClose={close} />
    : sheet.kind === "preamble" ? <Preamble scope={{ kind: "project", project: sheet.project, workspace: sheet.workspace }} onClose={close} />
    : <Teardown project={sheet.project} action={sheet.kind} onClose={close} onDone={close} />;
  return { show, dialog };
}
