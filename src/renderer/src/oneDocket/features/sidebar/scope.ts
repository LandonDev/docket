import { rowUnread } from "../../../lib/sidebarRows";
import { unreadCanShow } from "../../../lib/threadStripModel";
import { refKey, threadKey, type Route } from "../../navigation/routes";
import type { CatalogSnapshot } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";

export const sections = ["Needs you", "Running", "Unread", "Waiting", "Review later"] as const;
export type Section = (typeof sections)[number];
export type Item = {
  row: ActivityRow;
  project?: string;
  pins: number[];
  unread: boolean;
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

export function scope(
  route: Route,
  catalog: CatalogSnapshot | undefined,
  activity: ActivitySnapshot,
  results: ResultsSnapshot | undefined,
  seen: Record<string, number>,
  floor: number,
) {
  const target = "target" in route && route.target;
  if (!target) return null;
  const key = refKey(target);
  const group = [...(catalog?.workspaces ?? []), ...(catalog?.repos ?? [])].find((w) =>
    w.copies.some((c) => refKey(c) === key),
  );
  const copies = new Set(group && !group.archived ? group.copies.map(refKey) : [key]);
  const roots = activityRoots(catalog, activity, results, seen, floor, (row) =>
    !!((row.workspace && copies.has(refKey(row.workspace))) || (row.linkFrom && copies.has(refKey(row.linkFrom)))),
  );
  // Inside the current workspace its own name adds no project context.
  if (group?.label) {
    for (const item of roots.values()) {
      if (item.project === group.label && item.row.workspace && copies.has(refKey(item.row.workspace))) item.project = undefined;
    }
  }
  const groups = new Map<Section, Item[]>(sections.map((name) => [name, []]));
  for (const root of roots.values()) {
    const name = section(root);
    if (name) groups.get(name)!.push(root);
  }
  for (const [name, items] of groups) {
    const recent = name === "Unread" || name === "Review later";
    items.sort(
      (a, b) =>
        (recent ? b.row.updatedAt - a.row.updatedAt : (a.row.busySince ?? 0) - (b.row.busySince ?? 0)) ||
        threadKey(a.row.ref).localeCompare(threadKey(b.row.ref)),
    );
  }
  return { key, groups };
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
  function item(row: ActivityRow): Item {
    const unread = unreadCanShow(row) && row.updatedAt > (seen[row.ref.sessionId] ?? row.readAt ?? floor);
    const project = row.project ? labels.get(JSON.stringify([refKey(row.project), row.project.projectId])) : undefined;
    return {
      row,
      project,
      unread: rowUnread({ ...row, unread }),
      pins: [...(pins.get(threadKey(row.ref)) ?? [])],
      children: [],
      pending: (row.pendingChildren ?? []).filter((c) => !rows.has(threadKey(c.ref))),
    };
  }
  for (const [id, row] of rows) {
    if (row.parentId) continue;
    if (row.master && rows.get(threadKey(row.master))?.isMaster) {
      members.set(id, item(row));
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
