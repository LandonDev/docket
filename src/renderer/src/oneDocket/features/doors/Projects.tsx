import { useState } from "react";
import { tidy, type MenuRow } from "../../../chrome/menuRows";
import { archiveDormantThreads } from "../../../lib/archiveDormantThreads";
import { registry } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMayCore";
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
import { atRepoRoot, folderName } from "../project/folders";
import { homeProject } from "../project/home";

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

const SETTINGS = ["project.setAccounts", "project.setStartOn", "plans.set", "turnpass.set", "review.set", "build.set"] as const;

/**
 * The workspace tab menu's Manage rows (frame/WorkspaceRow.tsx), read when the menu opens: a submenu a repo, then
 * Folders and Earlier projects where there are any. A repo's own rows act on its home project, the
 * one a new thread is filed in, and New folder… is asked of the repo. Linked checkouts and linked projects collapse separately, as in the draft list. Each
 * row is offered only where this window may do it, so a window that may change nothing gets none.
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
  // A folder or an earlier project: its own doors and threads, then the two that end it.
  function entry(project: ProjectMeta, workspace: WorkspaceMeta, label: string, twin: boolean): MenuRow | null {
    const home = projectHomeNow(project);
    const env = home.home.environmentId;
    const sheet = (kind: "archive" | "delete") => show({ kind, project, workspace });
    const archive = () => {
      if (!project.archived && (project.mode === "worktree" && project.branch || home.blocked)) return sheet("archive");
      void archiveLinked(project, !project.archived).catch(err => actionFailed(project.archived ? "restore it" : "archive it", project.name, err));
    };
    const rows: MenuRow[] = project.archived ? [] : [
      ...doors(project, workspace), { kind: "sep" },
      ...threads({ kind: "projects", ids: home.copies.map(p => p.id), name: label }, home.copies.map(p => p.environmentId)), { kind: "sep" },
    ];
    if (linkMay(env, "project.archive")) rows.push(action(project.archived ? "Restore" : "Archive", archive));
    if (linkMay(env, "project.delete")) rows.push(action("Delete…", () => sheet("delete"), true));
    // Two folders of one name are told apart by their project's.
    const items = tidy(rows);
    return items.length ? { kind: "sub", id: "manage:" + linkOf(project), label, items, trailing: twin ? project.name : undefined } : null;
  }

  const repos: MenuRow[] = [];
  const shelves: { label: string; folders: MenuRow[]; earlier: MenuRow[] }[] = [];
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
    // The dialog makes a folder of its own only as a worktree, which needs a git repo.
    const place = copies.find(w => w.git && linkMay(w.environmentId, "project.create"));
    if (place) repo.push(action("New folder…", () => show({ kind: "new", workspace: place })));
    repo.push({ kind: "sep" }, ...threads({ kind: "projects", ids: roots.map(p => p.id), name: code.label }, roots.map(p => p.environmentId)));
    // A tab of one repo: its rows stand bare, with no level of their own.
    if (tab!.code.length === 1) repos.push(...repo);
    else if (tidy(repo).length) repos.push({ kind: "sub", id: "repo:" + code.key, label: code.label, items: tidy(repo) });

    const seen = new Set<string>(main ? [linkOf(main)] : []);
    const rest = own.filter(p => !seen.has(linkOf(p)) && !!seen.add(linkOf(p)));
    const folder = (p: ProjectMeta) => !atRepoRoot(p, at(p)!);
    // Twins are counted live against live and archived against archived: each list is read alone.
    const twins = (archived: boolean, name: string) =>
      rest.filter(p => folder(p) && !!p.archived === archived && folderName(p.cwd) === name).length > 1;
    const fold = (root: boolean, archived: boolean) => rest.flatMap(p => {
      if (folder(p) === root || !!p.archived !== archived) return [];
      const name = folderName(p.cwd);
      return entry(p, at(p)!, root ? p.name : name, !root && twins(archived, name)) ?? [];
    });
    const shelf = (id: string, live: MenuRow[], archived: MenuRow[]) => tidy([
      ...live, { kind: "sep" },
      ...(archived.length ? [{ kind: "sub" as const, id: `${id}:${code.key}`, label: "Archived", items: archived }] : []),
    ]);
    shelves.push({
      label: code.label,
      folders: shelf("folders", fold(false, false), fold(false, true)),
      earlier: shelf("earlier", fold(true, false), fold(true, true)),
    });
  }
  // One repo needs no heading; several name theirs.
  const group = (pick: (shelf: typeof shelves[number]) => MenuRow[]) => {
    const filled = shelves.filter(shelf => pick(shelf).length);
    // Several repos: each under its name, a line between them.
    return filled.flatMap((shelf, i) => filled.length > 1
      ? [...(i ? [{ kind: "sep" as const }] : []), { kind: "label" as const, label: shelf.label }, ...pick(shelf)]
      : pick(shelf));
  };
  const folders = group(shelf => shelf.folders);
  const earlier = group(shelf => shelf.earlier);
  const items: MenuRow[] = [...repos, { kind: "sep" }];
  if (folders.length) items.push({ kind: "sub", id: "folders", label: "Folders", items: folders });
  if (earlier.length) items.push({ kind: "sub", id: "earlier", label: "Earlier projects", items: earlier });
  // The draft choices above the line name each repo already, so one row holds
  // everything here. A lone row needs no level, unless it is a repo's name again.
  const held = tidy(items);
  const lone = held.length === 1 && !(held[0]!.kind === "sub" && held[0]!.id.startsWith("repo:"));
  const rows: MenuRow[] = !held.length || lone ? held : [{ kind: "sub", id: "manage", label: "Manage", items: held }];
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
