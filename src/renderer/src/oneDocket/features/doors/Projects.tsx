import { useState } from "react";
import { tidy, type MenuRow } from "../../../chrome/menuRows";
import { archiveDormantThreads } from "../../../lib/archiveDormantThreads";
import { registry } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMayCore";
import { projectHomeNow } from "../../../lib/projectHome";
import { loadLastSeen, seenFloor } from "../../../lib/sessionSeen";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { requestThreadBatch, type BatchScope } from "../../../lib/threadBatch";
import { batchActionOfMenuId, batchCounts, batchMenuId, batchMenuRows } from "../../../lib/threadBatchMenu";
import { selectionFor } from "../../../lib/threadBatchSelection";
import { batchHome, dormantByType, dormantThreads, dormantExclusions, railMasters } from "../../../lib/threadStripModel";
import { dialogsChunk } from "../../../surfaces/chunks";
import type { CodeGroup, WorkspaceIdentity, WorkspaceKey, WorkspaceTab } from "../../identity";
import { atRepoRoot } from "../project/folders";
import { homeProject } from "../project/home";

const Settings = dialogsChunk.surface("ProjectSettingsDialog");
const Preamble = dialogsChunk.surface("PreambleDialog");

type Sheet = { kind: "settings" | "preamble"; project: ProjectMeta; workspace: WorkspaceMeta };

function dormant(scope: BatchScope & { kind: "projects" }, active?: string) {
  const metas = sessionStore.metas();
  const masters = railMasters(metas);
  const roots = metas.filter(t => !t.parentId && !t.archived && !batchHome(t, masters) && t.projectId && scope.ids.includes(t.projectId) && linkMay(t.environmentId, "session.archive"));
  return dormantThreads(roots, loadLastSeen(), seenFloor(), dormantExclusions(metas, active));
}

const SETTINGS = ["project.setAccounts", "project.setStartOn", "plans.set", "turnpass.set", "review.set", "build.set"] as const;

/**
 * The workspace tab menu's Manage rows (frame/WorkspaceRow.tsx), read when the menu opens: a submenu a repo. Settings
 * and the preamble are its home project's, the row a new thread is filed in; the thread actions are every row's under
 * the repo, none of which is named or made here. Each row is offered only where this window may do it, so a window
 * that may change nothing gets none.
 */
export function projectRows(identity: WorkspaceIdentity, key: WorkspaceKey, active: string | undefined, show: (sheet: Sheet) => void,
  /** Opens Customize for a repo's logo and mascot; null where this window may not change them. */
  customize?: (tab: WorkspaceTab, code: CodeGroup) => (() => void) | null) {
  const picks = new Map<string, () => void>();
  const tab = identity.tabs.find(t => t.key === key);
  const { projects } = workspaceStore.getSnapshot();
  const metas = sessionStore.metas();
  const standing = active ? metas.find(t => t.id === active) : undefined;
  const linkOf = (p: ProjectMeta) => p.linkId || p.id;
  function action(label: string, pick: () => void, danger = false): MenuRow {
    const id = "project:" + picks.size;
    picks.set(id, pick);
    return { kind: "item", id, label, danger };
  }
  function doors(project: ProjectMeta, workspace: WorkspaceMeta) {
    const env = projectHomeNow(project).home.environmentId;
    const rows: MenuRow[] = [];
    if (SETTINGS.some(method => linkMay(env, method))) rows.push(action("Settings", () => show({ kind: "settings", project, workspace })));
    if (linkMay(env, "project.setPreamble")) rows.push(action("Preamble…", () => show({ kind: "preamble", project, workspace })));
    return rows;
  }
  function threads(scope: BatchScope & { kind: "projects" }, envs: readonly string[]) {
    const rows: MenuRow[] = [];
    if (envs.some(env => linkMay(env, "session.batch"))) for (const row of batchMenuRows(batchCounts(metas, selectionFor(scope)))) {
      const verb = row.kind === "item" && row.id !== batchMenuId("archiveDone") && batchActionOfMenuId(row.id);
      if (!verb) continue;
      const id = "project:" + picks.size;
      picks.set(id, () => void requestThreadBatch(verb, scope, () => selectionFor(scope)));
      rows.push({ ...row, id });
    }
    const idle = dormant(scope, active);
    if (idle.length) {
      rows.push(action("Archive dormant threads…", () => archiveDormantThreads(dormant(scope, active), active)));
      for (const group of dormantByType(idle))
        rows.push(action(group.label, () => archiveDormantThreads(dormantByType(dormant(scope, active)).find(g => g.type === group.type)?.threads ?? [], active, true)));
    }
    return rows;
  }
  const repos: MenuRow[] = [];
  for (const code of tab?.code ?? []) {
    const copies = code.copies.filter(w => registry.link(w.environmentId)?.connected);
    const at = (p: ProjectMeta) => copies.find(w => w.environmentId === p.environmentId && w.id === p.workspaceId);
    const own = projects.filter(p => !p.lifeosProjectId && at(p));
    const roots = own.filter(p => !p.archived && atRepoRoot(p, at(p)!));
    const home = new Set(homeProject({ repo: code.copies, projects, threads: metas, standing }).map(linkOf));
    const main = roots.find(p => home.has(linkOf(p)));
    const look = tab && tab.key !== code.key ? customize?.(tab, code) : null;

    const repo = main ? doors(main, at(main)!) : [];
    if (look) repo.push(action("Customize…", look));
    // Every live row under the repo is the repo's: a worktree's and a folder's threads answer its Pause and Stop too.
    const live = own.filter(p => !p.archived);
    repo.push({ kind: "sep" }, ...threads({ kind: "projects", ids: live.map(p => p.id), name: code.label }, live.map(p => p.environmentId)));
    // A tab of one repo: its rows stand bare, with no level of their own.
    if (tab!.code.length === 1) repos.push(...repo);
    else if (tidy(repo).length) repos.push({ kind: "sub", id: "repo:" + code.key, label: code.label, items: tidy(repo) });
  }
  // The draft choices above the line name each repo already, so one row holds
  // everything here. A lone row needs no level, unless it is a repo's name again.
  const held = tidy(repos);
  const lone = held.length === 1 && held[0]!.kind !== "sub";
  const rows: MenuRow[] = !held.length || lone ? held : [{ kind: "sub", id: "manage", label: "Manage", items: held }];
  return { rows, pick: (id: string) => picks.get(id)?.() };
}

export function useProjectSheet() {
  const [sheet, show] = useState<Sheet | null>(null);
  const close = () => show(null);
  const dialog = !sheet || !registry.holds(sheet.workspace.environmentId) ? null
    : sheet.kind === "settings" ? <Settings project={sheet.project} workspace={sheet.workspace} onClose={close} />
    : <Preamble scope={{ kind: "project", project: sheet.project, workspace: sheet.workspace }} onClose={close} />;
  return { show, dialog };
}
