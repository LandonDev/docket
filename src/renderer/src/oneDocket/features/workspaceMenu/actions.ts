import { Archive, Folder, FolderOpen, ListChecks, Palette, Pencil, Plus, Trash2, Ungroup } from "../../../chrome/icons";
import type { MenuRow } from "../../../chrome/menuRows";
import { heldRows, hostsHeld } from "../../../chrome/hostOffline";
import { pickScheme, schemeRows } from "../../../chrome/schemeRows";
import { awayOn, setAway } from "../../../lib/away";
import { isWindowKey } from "@shared/workspaceLayoutMerge";
import { registry } from "../../../lib/connection";
import { revealPath } from "../../../lib/fs";
import { linkMay } from "../../../lib/linkMay";
import { threadsToMarkRead } from "../../../lib/markRead";
import { housedIds } from "../../../lib/workspaceSessions";
import { isWebMode } from "../../../lib/nativeWeb";
import { IS_MAC } from "../../../lib/platform";
import { sameProjectPath } from "../../../lib/recents";
import { archiveDormantThreads } from "../../../lib/archiveDormantThreads";
import { dormantThreads, dormantExclusions } from "../../../lib/threadStripModel";
import { loadLastSeen, seenFloor, markSessionsSeen } from "../../../lib/sessionSeen";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceByPath, workspaceIdOf, workspaceStore } from "../../../lib/tcserver/workspaces";
import { requestThreadBatch, type BatchScope } from "../../../lib/threadBatch";
import { batchActionOfMenuId, batchCounts, batchMenuRows } from "../../../lib/threadBatchMenu";
import { selectionFor } from "../../../lib/threadBatchSelection";
import { projectStore } from "../../../stores/project";
import type { WorkspaceActions } from "../../navigation/workspaceRail";
import { threadWorkspace, type WorkspaceGroup, type WorkspaceIdentity, type WorkspaceTab } from "../../identity";
import type { WorkspaceLinks } from "../combine";

export const nativeRow = (group: WorkspaceGroup) => group.kind === "job" ? group.home : group.leader;
const localCopy = (group: WorkspaceGroup) => !isWebMode() && group.kind === "code"
  ? group.copies.find(copy => copy.environmentId === registry.primaryEnvironmentId) : undefined;

export function scopeOf(group: WorkspaceGroup): BatchScope {
  return {
    kind: "project", path: (nativeRow(group) ?? group.copies[0]).path,
    paths: group.copies.map(copy => copy.path), name: group.label,
  };
}

const revealLabel = IS_MAC ? "Reveal in Finder" : /Win/.test(navigator.platform) ? "Reveal in File Explorer" : "Open containing folder";
const unavailable = "This workspace is out of reach.";

function access(group: WorkspaceGroup) {
  const row = nativeRow(group);
  const hosts = group.copies.map(copy => copy.environmentId);
  const linked = hosts.filter(id => registry.holds(id));
  const target = row && registry.holds(row.environmentId) ? row.environmentId : null;
  return {
    edit: target ? linkMay(target, "workspace.rename") : !linked.length || linked.some(id => linkMay(id, "workspace.rename")),
    operate: !linked.length || linked.some(id => linkMay(id, "session.batch")),
    held: target && !hostsHeld([target]) ? null : unavailable,
    batchHeld: linked.length && !hostsHeld(linked) ? null : unavailable,
  };
}

export const ownsName = (group: WorkspaceGroup) =>
  group.kind === "code" || !group.copies.some(row => row.sector);

function singleFolder(group: WorkspaceGroup) {
  return group.kind === "code" && group.copies.length === 1 && !group.leader.linkId && !group.leader.home;
}

// Removal in the shell accepts a path. Never let a colliding path on
// another host turn a confirmation into a different workspace's delete.
export function removable(group: WorkspaceGroup) {
  const row = nativeRow(group);
  if (!row || !singleFolder(group)) return false;
  const match = workspaceByPath(workspaceStore.getSnapshot().workspaces, row.path);
  return match?.id === row.id && match.environmentId === row.environmentId && !match.linkId && !match.home && match.kind !== "work";
}

// The shell registers a missing current folder as a new workspace on
// every catalog push, including the host's delete notification. Leave
// that folder first. A refusal must not override a later navigation.
export async function removeWorkspace(group: WorkspaceGroup, rail: WorkspaceActions) {
  const row = nativeRow(group);
  if (!row || !removable(group) || !rail.onRemoveProject) throw Error("This workspace is no longer available.");
  const current = group.kind === "code" && sameProjectPath(projectStore.getState().projectCwd, row.path);
  if (current) rail.onOpenChats();
  try {
    await rail.onRemoveProject(row.path, { purgeData: true });
  } catch (error) {
    if (current && projectStore.getState().projectCwd === "~" && removable(group)) rail.onSelectProject(row.path);
    throw error;
  }
}

/** The workspace's own Away switch, ticked while on. None for a key the hosts do not know it by yet. */
const awayRows = (tab: WorkspaceTab): MenuRow[] =>
  isWindowKey(tab.key) ? [] : [{ kind: "item", id: "away", label: "Away", checked: awayOn(tab.key) }];

// Read the heavy thread counts only when someone opens the menu.
export function hasWorkspaceActions(tab: WorkspaceTab, model: WorkspaceLinks) {
  const main = tab.job ?? tab.code[0];
  const { edit, operate } = access(main);
  return edit || operate || !!localCopy(main) || schemeRows(tab.key).length > 0 || awayRows(tab).length > 0 ||
    !!(tab.job && (tab.code.length || model.state(tab.job) !== "readonly"));
}

export type DialogAction = "rename" | "customize" | "delete" | "detach" | "add-code";
export type Intent = { action: DialogAction; group: WorkspaceGroup; tab: WorkspaceTab };

export function workspaceMenu(tab: WorkspaceTab, model: WorkspaceLinks, order: MenuRow[], canRemove: boolean, canCustomize = true, active?: string) {
  const main = tab.job ?? tab.code[0];
  function verbs(group: WorkspaceGroup, nested: boolean): MenuRow[] {
    const { edit, operate, held, batchHeld } = access(group);
    const rows: MenuRow[] = [];
    if (edit && ownsName(group)) rows.push(...heldRows([
      { kind: "item", id: "rename", label: "Rename…", icon: Pencil },
    ], held));
    if (canCustomize && edit) rows.push(...heldRows([
      { kind: "item", id: "customize", label: "Customize…", icon: Palette },
    ], held));
    // The workspace's own settings sit together: its look, its light or dark, its Away.
    if (!nested) rows.push(...schemeRows(tab.key), ...awayRows(tab));
    if (localCopy(group)) rows.push({ kind: "item", id: "reveal", label: revealLabel, icon: FolderOpen });
    if (!nested && order.length) rows.push({ kind: "sep" }, ...order);
    if (operate) {
      const counts = batchCounts(sessionStore.metas(), selectionFor(scopeOf(group)));
      rows.push({ kind: "sep" }, ...heldRows([
        { kind: "item", id: "read", label: "Mark all read", icon: ListChecks },
        ...batchMenuRows(counts),
        { kind: "item", id: "dormant", label: "Archive dormant threads…", icon: Archive,
          disabled: !dormantRoots(model.identity, tab, nested ? group : undefined, active).length },
      ], batchHeld));
    }
    if (nested && tab.job) {
      const state = model.state(tab.job);
      if (state !== "readonly") rows.push({ kind: "sep" }, {
        kind: "item", id: "detach", label: "Remove from " + tab.label + "…", icon: Ungroup,
        disabled: state !== "ready", reason: state === "ready" ? undefined : "Project links are unavailable.",
      });
    }
    return rows;
  }

  const rows = verbs(main, false);
  if (tab.job && (tab.code.length || model.state(tab.job) !== "readonly")) {
    rows.push({ kind: "sep" }, { kind: "label", label: "Code" });
    for (const code of tab.code) {
      const items = verbs(code, true).map(item => item.kind === "item" ? { ...item, id: item.id + "/" + code.key } : item);
      rows.push({ kind: "sub", label: code.label, icon: Folder, id: code.key, items, disabled: !items.length,
        reason: items.length ? undefined : "Read only" });
    }
    if (model.state(tab.job) !== "readonly") rows.push({ kind: "item", id: "add-code", label: "Add code…", icon: Plus });
  }
  const { edit, held } = access(main);
  if (canRemove && edit && singleFolder(main)) rows.push({ kind: "sep" }, ...heldRows([
    { kind: "item", id: "delete", label: "Remove workspace…", icon: Trash2, danger: true },
  ], held ?? (removable(main) ? null : unavailable)));
  return rows;
}

// Use the badge's ownership rule. Two projects can share a repo, and
// two hosts can have unrelated folders at the same path. The read-mark
// queue sends each selected thread to its own host.
function workspaceThreads(identity: WorkspaceIdentity, tab: WorkspaceTab, nested?: WorkspaceGroup) {
  const catalog = workspaceStore.getSnapshot();
  const metas = sessionStore.metas();
  const byId = new Map(metas.map(m => [m.id, m]));
  const housed = housedIds(metas);
  const members = metas.filter(meta => {
    if (housed.has(meta.id)) return false;
    let root = meta;
    for (let depth = 0; root.parentId && depth < 64; depth++) {
      const parent = byId.get(root.parentId);
      if (!parent) break;
      root = parent;
    }
    const host = root.environmentId;
    if (!registry.holds(host) || !linkMay(host, "session.batch")) return false;
    const workspaceId = workspaceIdOf(root, catalog.projects, catalog.workspaces);
    if (!workspaceId) return false;
    const workspace = { host, workspaceId };
    if (nested && identity.groupFor(workspace)?.key !== nested.key) return false;
    return threadWorkspace(identity, {
      workspace, scope: root.scope === "work" ? "work" : "code", linkFrom: root.linkFrom,
    }) === tab.key;
  });
  return { members, catalog, metas };
}

function dormantRoots(identity: WorkspaceIdentity, tab: WorkspaceTab, nested?: WorkspaceGroup, active?: string) {
  const { members, metas } = workspaceThreads(identity, tab, nested);
  const roots = members.filter(m => !m.archived && !m.parentId && linkMay(m.environmentId, "session.archive"));
  return dormantThreads(roots, loadLastSeen(), seenFloor(), dormantExclusions(metas, active));
}

export function runWorkspaceAction(id: string, tab: WorkspaceTab, identity: WorkspaceIdentity, open: (intent: Intent) => void, active?: string) {
  if (pickScheme(id, tab.key)) return;
  if (id === "away") {
    if (!isWindowKey(tab.key)) void setAway({ space: { key: tab.key, on: !awayOn(tab.key) } });
    return;
  }
  const split = id.indexOf("/");
  const action = split === -1 ? id : id.slice(0, split);
  const group = split === -1 ? tab.job ?? tab.code[0] : tab.code.find(code => code.key === id.slice(split + 1));
  if (!group) return;
  const { edit, held, operate, batchHeld } = access(group);
  if (action === "reveal") {
    const copy = localCopy(group);
    if (copy) void revealPath(copy.path);
  } else if (action === "add-code" && group.kind === "job") {
    open({ action, group, tab });
  } else if (action === "detach" && tab.job && group.kind === "code") {
    open({ action, group, tab });
  } else if (action === "rename" || action === "customize" || action === "delete") {
    if (action === "rename" && !ownsName(group)) return;
    if (edit && !held && (action !== "delete" || (split === -1 && removable(group)))) open({ action, group, tab });
  } else if (operate && !batchHeld) {
    const scope = scopeOf(group);
    const batch = batchActionOfMenuId(action);
    const nested = split === -1 ? undefined : group;
    if (action === "read") {
      const { members, catalog } = workspaceThreads(identity, tab, nested);
      const { ids, at } = threadsToMarkRead(members, catalog, null);
      if (ids.length) markSessionsSeen(ids, at);
    } else if (action === "dormant") {
      archiveDormantThreads(dormantRoots(identity, tab, nested, active), active);
    } else if (batch) void requestThreadBatch(batch, scope, () => selectionFor(scope));
  }
}
