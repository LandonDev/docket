import { passOf, type Pass, type PassThread } from "@shared/batchPass";
import { threadOut } from "@shared/mastersRules";
import type { HostItem } from "../../../work/outbox/store";
import { withHeldSends } from "../activity/heldSends";
import { rowUnread } from "../../../lib/sidebarRows";
import { unreadCanShow } from "../../../lib/threadStripModel";
import { refKey, threadKey, type WorkspaceRef } from "../../navigation/routes";
import type { WorkspaceGroup, WorkspaceIdentity, WorkspaceKey, WorkspaceTab } from "../../identity";
import { threadWorkspace } from "../../identity";
import type { CatalogSnapshot } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";

export const sections = ["Needs you", "Running", "Unread", "Waiting", "Review later"] as const;
export type Section = (typeof sections)[number];
export type Item = {
  row: ActivityRow;
  project?: string;
  /** The row's own project, when it runs in another project than its heading's. */
  mark?: WorkspaceGroup;
  /** The tab the mark is drawn in: its projects share out the colours. */
  markTab?: WorkspaceTab;
  pins: number[];
  unread: boolean;
  unseen: boolean;
  orphanResult: boolean;
  children: Item[];
  pending: ActivityRow["pendingChildren"];
};
const running = (status: string) => ["running", "starting", "watching"].includes(status);
const waiting = (status: string) => ["queued", "paused", "stopped", "error"].includes(status);

export function finished(item: Item): boolean {
  const { row, pending, children } = item;
  return (
    (row.status === "done" || row.status === "idle") &&
    !row.forecast &&
    !row.heldBy &&
    !row.needsYou &&
    !pending.length &&
    children.every(finished)
  );
}

/** Still at work, itself or below: what keeps its master's pass open. */
const out = (item: Item): boolean =>
  threadOut(item.row.status) || !!item.row.forecast || !!item.row.heldBy || item.pending.length > 0 || item.children.some(out);

/** A master's pass over its own threads, by the one rule (src/shared/batchPass.ts). A sub-master is one thread. */
export function batchPass(item: Item): Pass {
  const threads: PassThread[] = item.children.map((child) => {
    const live = out(child);
    return { id: threadKey(child.row.ref), live, done: !live && finished(child), startedAt: child.row.createdAt ?? null, restedAt: child.row.updatedAt ?? null };
  });
  for (const thread of item.pending) threads.push({ id: threadKey(thread.ref), live: true, done: false, startedAt: null, restedAt: null });
  return passOf(threads, item.row.passFloor);
}

const threads = (count: number) => count + (count === 1 ? " thread" : " threads");

/** What a master's row says of its batch: the pass while one runs, with the whole count beside it only where that
 *  is another number; at rest the whole count alone. */
export function passWords(pass: Pick<Pass, "done" | "total" | "all">): { count: string; all: string | null } {
  if (!pass.total) return { count: threads(pass.all), all: null };
  return { count: pass.done + " of " + threads(pass.total), all: pass.all === pass.total ? null : pass.all + " total" };
}

export function section(item: Item): Section | undefined {
  const family = [item];
  for (const member of family) for (const child of member.children) family.push(child);
  if (
    family.some(
      ({ row, pending }) => row.needsYou || row.status === "waiting" || pending.some((c) => c.status === "waiting"),
    )
  )
    return "Needs you";
  if (
    family.some(
      ({ row, pending }) =>
        (!row.wait && !waiting(row.status) && (running(row.status) || row.forecast)) ||
        pending.some((c) => running(c.status)),
    )
  )
    return "Running";
  if (item.unread) return "Unread";
  if (family.some(({ row, pending }) => row.wait || waiting(row.status) || pending.length)) return "Waiting";
  if (family.some((member) => member.pins.length)) return "Review later";
}

/**
 * A thread at rest that asks nothing of him: read, finished, with nothing held, waiting or
 * at work under it. The side column draws it as one quiet line, so the threads at work and
 * the ones that want him stand apart from it. A saved result alone keeps a row dormant.
 */
export function dormant(item: Item): boolean {
  const at = section(item);
  return finished(item) && !item.row.actionPending && (!at || at === "Review later");
}

export function scope(
  target: WorkspaceKey | WorkspaceRef,
  identity: WorkspaceIdentity | undefined,
  activity: ActivitySnapshot,
  results: ResultsSnapshot | undefined,
  seen: Record<string, number>,
  floor: number,
  workOn = false,
  waiting?: readonly HostItem[],
) {
  // Overview also compares one native member against its ungrouped counts.
  const key = typeof target === "string" ? target : refKey(target);
  const tab = identity?.tabs.find(t => t.key === key);
  const chats = key === "chats" || key === "workChats";
  const showWork = workOn || key === "workChats";
  const marked = withHeldSends(activity, identity, waiting);
  const roots = activityRoots(undefined, marked.activity, results, seen, floor, (row) =>
    {
      if (!identity) return !!((row.workspace && refKey(row.workspace) === key) || (row.linkFrom && refKey(row.linkFrom) === key));
      const owner = threadWorkspace(identity, row);
      return chats ? owner === "chats" || (showWork && owner === "workChats") : owner === key;
    },
  );
  // A tab that holds several projects is read by project: the job's own
  // threads, then each linked repo in the order it was linked. That order
  // never follows activity, so a thread's update cannot move a project.
  const members = !chats && tab ? [...(tab.job ? [tab.job] : []), ...tab.code] : [];
  const projects = members.length > 1 ? new Map<string, string>(members.map(group => [group.key, group.label])) : undefined;
  const home = (item: Item) => {
    const group = item.row.workspace && identity?.groupFor(item.row.workspace);
    return group && projects?.has(group.key) ? group.key : members[0].key;
  };
  function label(item: Item, under = tab?.label, heading?: string) {
    const group = item.row.workspace && identity?.groupFor(item.row.workspace);
    const name = item.row.projectName || group?.label;
    item.project = name === under ? undefined : name;
    item.mark = item.project && heading && group && group.key !== heading && projects?.has(group.key) ? group : undefined;
    item.markTab = item.mark && tab;
    for (const child of item.children) label(child, under, heading);
  }
  const groups = new Map<string, Item[]>();
  const state = new Map<Item, Section | "Recent">();
  if (chats) {
    groups.set("Chats", []);
    if (showWork) groups.set("Work Chats", []);
  } else {
    for (const name of projects?.keys() ?? sections) groups.set(name, []);
  }
  for (const root of roots.values()) {
    const status = section(root) ?? "Recent";
    const name = chats ? (root.row.scope === "work" ? "Work Chats" : "Chats") : projects ? home(root) : status;
    label(root, projects?.get(name) ?? tab?.label, projects && name);
    state.set(root, status);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(root);
  }
  const recent = (item: Item) => chats || ["Recent", "Unread", "Review later"].includes(state.get(item)!);
  const places = [...sections, "Recent"];
  const order = (item: Item) => (projects ? places.indexOf(state.get(item)!) : 0);
  for (const items of groups.values()) {
    items.sort(
      (a, b) =>
        order(a) - order(b) ||
        (recent(a) ? b.row.updatedAt - a.row.updatedAt : (a.row.busySince ?? 0) - (b.row.busySince ?? 0)) ||
        threadKey(a.row.ref).localeCompare(threadKey(b.row.ref)),
    );
  }
  return { key, groups, projects };
}

// Overview and the workspace sidebar share the same ownership, unread and
// pending-child rules. Only the workspace sidebar restricts roots up front.
export function activityRoots(
  catalog: CatalogSnapshot | undefined,
  activity: ActivitySnapshot,
  results: ResultsSnapshot | undefined,
  seen: Record<string, number>,
  floor: number,
  include: (row: ActivityRow) => boolean = () => true,
) {
  const labels = new Map<string, string>();
  for (const project of catalog?.projects ?? []) {
    if (!("label" in project) || typeof project.label !== "string") continue;
    for (const copy of project.copies) labels.set(JSON.stringify([refKey(copy), copy.projectId]), project.label);
  }
  const pins = new Map<string, Set<number>>();
  for (const { ref, available } of results?.pins ?? []) {
    if (!available) continue;
    const id = threadKey(ref);
    if (!pins.has(id)) pins.set(id, new Set());
    pins.get(id)!.add(ref.seq);
  }
  const rows = new Map(activity.rows.map((row) => [threadKey(row.ref), row]));
  const roots = new Map<string, Item>();
  const members = new Map<string, Item>();
  function item(row: ActivityRow, nested = false): Item {
    const unseen = row.updatedAt > (seen[row.ref.sessionId] ?? row.readAt ?? floor);
    const unread = unreadCanShow(row) && unseen;
    const project = row.project ? labels.get(JSON.stringify([refKey(row.project), row.project.projectId])) : undefined;
    return {
      row,
      project: row.projectName ?? project,
      unseen,
      // A missing master cannot surface this result. Keep the host's badge facts intact.
      orphanResult: !nested && !!row.housed && unread,
      unread: rowUnread({ ...row, unread }),
      pins: [...(pins.get(threadKey(row.ref)) ?? [])],
      children: [],
      pending: (row.pendingChildren ?? []).filter((c) => !rows.has(threadKey(c.ref))),
    };
  }
  for (const [id, row] of rows) {
    if (row.parentId) continue;
    if (row.master && rows.get(threadKey(row.master))?.isMaster) {
      members.set(id, item(row, true));
      continue;
    }
    if (include(row)) {
      roots.set(id, item(row));
    }
  }
  // Link after indexing all levels so arrival order never drops a sub-master.
  for (const child of members.values()) {
    const id = threadKey(child.row.master!);
    const owner = roots.get(id) ?? members.get(id);
    if (owner) owner.children.push(child);
  }
  return roots;
}
