import { applied } from "../projects/filing";
import { listed } from "../projects/store";
import { Archive, Folder, FolderOpen, Layers, ListChecks, Palette, Pencil, Plus, Trash2, Ungroup } from "../../../chrome/icons";
import type { MenuRow } from "../../../chrome/menuRows";
import { heldRows, hostsHeld } from "../../../chrome/hostOffline";
import { pickScheme, schemeRows } from "../../../chrome/schemeRows";
import { awayRows, pickAwayRow } from "../../../chrome/awayRows";
import { registry } from "../../../lib/connection";
import { revealPath } from "../../../lib/fs";
import { linkMay } from "../../../lib/linkMayCore";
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
import { workspaceLayout } from "../layout";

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

/** May this window run the fleet switches on these computers, and is one of them in reach. */
function reach(hosts: readonly string[]) {
  const linked = hosts.filter(id => registry.holds(id));
  return {
    linked,
    operate: !linked.length || linked.some(id => linkMay(id, "session.batch")),
    batchHeld: linked.length && !hostsHeld(linked) ? null : unavailable,
  };
}

function access(group: WorkspaceGroup) {
  const row = nativeRow(group);
  const { linked, operate, batchHeld } = reach(group.copies.map(copy => copy.environmentId));
  const target = row && registry.holds(row.environmentId) ? row.environmentId : null;
  return {
    edit: target ? linkMay(target, "workspace.rename") : !linked.length || linked.some(id => linkMay(id, "workspace.rename")),
    operate,
    held: target && !hostsHeld([target]) ? null : unavailable,
    batchHeld,
  };
}

const groupsOf = (tab: WorkspaceTab): readonly WorkspaceGroup[] => tab.job ? [tab.job, ...tab.code] : tab.code;
/** The whole tab: the job and its repos, on every computer that holds a copy. */
const tabReach = (tab: WorkspaceTab) =>
  reach(groupsOf(tab).flatMap(group => group.copies.map(copy => copy.environmentId)));

/** The tab's own threads for a fleet switch, by the side column's rule and not by folder: the job's and its
 *  repos', a master's batch threads with them, on each computer this window may operate. Fixed at the press. */
function tabScope(identity: WorkspaceIdentity, tab: WorkspaceTab): BatchScope {
  const ids = workspaceThreads(identity, tab, undefined, true).members.filter(meta => !meta.parentId && !meta.archived).map(meta => meta.id);
  return { kind: "threads", ids, name: tab.label };
}

/** May this window run a thread control on one of the tab's computers: the side column's head shows its menu on that. */
export const operatesThreads = (tab: WorkspaceTab) => tabReach(tab).operate;

/** The tab's thread controls, for its menu and the side column's head: read marks, the fleet switches and the
 *  dormant archive over every thread of the tab. Empty where this window may operate none of its computers. */
export function threadRows(tab: WorkspaceTab, model: WorkspaceLinks, active?: string): MenuRow[] {
  const { operate, batchHeld } = tabReach(tab);
  if (!operate) return [];
  const counts = batchCounts(sessionStore.metas(), selectionFor(tabScope(model.identity, tab)));
  return heldRows([
    { kind: "item", id: "read", label: "Mark all read", icon: ListChecks,
      disabled: !unreadOf(model.identity, tab).ids.length },
    ...batchMenuRows(counts),
    { kind: "item", id: "dormant", label: "Archive dormant threads…", icon: Archive,
      disabled: !dormantRoots(model.identity, tab, undefined, active).length },
  ], batchHeld);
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

// Read the heavy thread counts only when someone opens the menu.
export function hasWorkspaceActions(tab: WorkspaceTab, model: WorkspaceLinks) {
  const main = tab.job ?? tab.code[0];
  const { edit, operate } = access(main);
  return edit || operate || !!localCopy(main) || schemeRows(tab.key).length > 0 || awayRows(tab.key).length > 0 ||
    !!(tab.job && (tab.code.length || model.state(tab.job) !== "readonly")) || reviewsProjects(tab);
}

export type DialogAction = "rename" | "customize" | "delete" | "detach" | "add-code" | "projects";

/** Whether Review projects has a door: only for a job he once applied a list for, whose column still reads by it. The
 *  sheet lists the rows under each repo, a level the app no longer has (docs/agents/one-docket.md "A repo is one project"). */
export function reviewsProjects(tab: WorkspaceTab) {
  const home = tab.job?.home;
  return !!home && applied(listed(tab.job!.key).list) && registry.holds(home.environmentId) && linkMay(home.environmentId, "work.projects.propose");
}
/** `choosing`: Add code opens on the folder dialog. */
export type Intent = { action: DialogAction; group: WorkspaceGroup; tab: WorkspaceTab; choosing?: boolean };

type Place = "tab" | "nested" | "heading";

// One list of verbs per project. A tab adds what belongs to the whole
// workspace; a project heading in the side column keeps to the project.
function verbs(tab: WorkspaceTab, model: WorkspaceLinks, group: WorkspaceGroup, place: Place, order: MenuRow[], canCustomize: boolean, active?: string): MenuRow[] {
  const nested = place === "nested";
  const { edit, operate, held, batchHeld } = access(group);
  const rows: MenuRow[] = [];
  if (edit && ownsName(group)) rows.push(...heldRows([
    { kind: "item", id: "rename", label: "Rename…", icon: Pencil },
  ], held));
  if (canCustomize && edit) rows.push(...heldRows([
    { kind: "item", id: "customize", label: "Customize…", icon: Palette },
  ], held));
  // The workspace's own settings sit together: its look, its light or dark, its Away.
  if (place === "tab") rows.push(...schemeRows(tab.key), ...awayRows(tab.key));
  if (localCopy(group)) rows.push({ kind: "item", id: "reveal", label: revealLabel, icon: FolderOpen });
  if (place === "tab" && order.length) rows.push({ kind: "sep" }, ...order);
  // The tab's own rows reach the whole tab; a repo nested in it keeps to that repo.
  const whole = place === "tab" ? threadRows(tab, model, active) : [];
  if (whole.length) rows.push({ kind: "sep" }, ...whole);
  if (operate && nested) {
    const counts = batchCounts(sessionStore.metas(), selectionFor(scopeOf(group)));
    rows.push({ kind: "sep" }, ...heldRows([
      { kind: "item", id: "read", label: "Mark all read", icon: ListChecks },
      ...batchMenuRows(counts),
      { kind: "item", id: "dormant", label: "Archive dormant threads…", icon: Archive,
        disabled: !dormantRoots(model.identity, tab, group, active).length },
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

const nestedRows = (rows: MenuRow[], code: WorkspaceGroup) =>
  rows.map(item => item.kind === "item" ? { ...item, id: item.id + "/" + code.key } : item);

/** Customize for one project, or null where this window may not change its look. */
export function customizeIntent(tab: WorkspaceTab, group: WorkspaceGroup): Intent | null {
  const layout = workspaceLayout.getSnapshot();
  const { edit, held } = access(group);
  return layout.confirmed && !layout.follow && edit && !held ? { action: "customize", group, tab } : null;
}

/** A project heading's menu in the side column: the same rows the tab's
 *  menu gives that project, picked through `runWorkspaceAction`. The job's
 *  own heading keeps to its name, look and folder; the tab holds the rest. */
export function projectMenu(tab: WorkspaceTab, group: WorkspaceGroup, model: WorkspaceLinks, canCustomize: boolean, active?: string) {
  // The tab's own group answers a bare id; any other repo is named in it, as in the tab's menu.
  if (group === (tab.job ?? tab.code[0]) || group.kind !== "code") return verbs(tab, model, group, "heading", [], canCustomize, active);
  return nestedRows(verbs(tab, model, group, tab.job ? "nested" : "heading", [], canCustomize, active), group);
}

export function workspaceMenu(tab: WorkspaceTab, model: WorkspaceLinks, order: MenuRow[], canRemove: boolean, canCustomize = true, active?: string) {
  const main = tab.job ?? tab.code[0];
  const rows = verbs(tab, model, main, "tab", order, canCustomize, active);
  // The workspace's projects, grouped from its repos and LifeOS: reviewed and edited in one sheet.
  if (reviewsProjects(tab)) rows.push({ kind: "sep" }, ...heldRows([
    { kind: "item", id: "projects", label: "Review projects…", icon: Layers },
  ], tab.job?.home && !hostsHeld([tab.job.home.environmentId]) ? null : unavailable));
  if (tab.job && (tab.code.length || model.state(tab.job) !== "readonly")) {
    rows.push({ kind: "sep" }, { kind: "label", label: "Projects" });
    for (const code of tab.code) {
      const items = nestedRows(verbs(tab, model, code, "nested", order, canCustomize, active), code);
      rows.push({ kind: "sub", label: code.label, icon: Folder, id: code.key, items, disabled: !items.length,
        reason: items.length ? undefined : "Read only" });
    }
    if (model.state(tab.job) !== "readonly") rows.push({ kind: "item", id: "add-code", label: "Add repo…", icon: Plus });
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
// `housedToo`: a fleet switch takes a master's batch threads with it; a read mark leaves them, having none.
function workspaceThreads(identity: WorkspaceIdentity, tab: WorkspaceTab, nested?: WorkspaceGroup, housedToo = false) {
  const catalog = workspaceStore.getSnapshot();
  const metas = sessionStore.metas();
  const byId = new Map(metas.map(m => [m.id, m]));
  const housed = housedToo ? null : housedIds(metas);
  const members = metas.filter(meta => {
    if (housed?.has(meta.id)) return false;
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

/** What Mark all read would take in the tab now. */
function unreadOf(identity: WorkspaceIdentity, tab: WorkspaceTab, nested?: WorkspaceGroup) {
  const { members, catalog } = workspaceThreads(identity, tab, nested);
  return threadsToMarkRead(members, catalog, null);
}

function dormantRoots(identity: WorkspaceIdentity, tab: WorkspaceTab, nested?: WorkspaceGroup, active?: string) {
  const { members, metas } = workspaceThreads(identity, tab, nested);
  const roots = members.filter(m => !m.archived && !m.parentId && linkMay(m.environmentId, "session.archive"));
  return dormantThreads(roots, loadLastSeen(), seenFloor(), dormantExclusions(metas, active));
}

export function runWorkspaceAction(id: string, tab: WorkspaceTab, identity: WorkspaceIdentity, open: (intent: Intent) => void, active?: string) {
  if (pickScheme(id, tab.key)) return;
  if (pickAwayRow(id, tab.key)) return;
  const split = id.indexOf("/");
  const action = split === -1 ? id : id.slice(0, split);
  const group = split === -1 ? tab.job ?? tab.code[0] : tab.code.find(code => code.key === id.slice(split + 1));
  if (!group) return;
  const { edit, held } = access(group);
  const nested = split === -1 ? undefined : group;
  // A bare id is the tab's own row: its thread controls reach the whole tab.
  const { operate, batchHeld } = nested ? access(group) : tabReach(tab);
  if (action === "reveal") {
    const copy = localCopy(group);
    if (copy) void revealPath(copy.path);
  } else if (action === "add-code" && group.kind === "job") {
    open({ action, group, tab });
  } else if (action === "projects" && group.kind === "job") {
    if (reviewsProjects(tab)) open({ action, group, tab });
  } else if (action === "detach" && tab.job && group.kind === "code") {
    open({ action, group, tab });
  } else if (action === "rename" || action === "customize" || action === "delete") {
    if (action === "rename" && !ownsName(group)) return;
    if (edit && !held && (action !== "delete" || (split === -1 && removable(group)))) open({ action, group, tab });
  } else if (operate && !batchHeld) {
    const scope = nested ? scopeOf(group) : tabScope(identity, tab);
    const batch = batchActionOfMenuId(action);
    if (action === "read") {
      const { ids, at } = unreadOf(identity, tab, nested);
      if (ids.length) markSessionsSeen(ids, at);
    } else if (action === "dormant") {
      archiveDormantThreads(dormantRoots(identity, tab, nested, active), active);
    } else if (batch) void requestThreadBatch(batch, scope, () => selectionFor(scope));
  }
}
