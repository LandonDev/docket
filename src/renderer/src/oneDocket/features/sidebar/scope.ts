import { passOf, type Pass, type PassThread } from "@shared/batchPass";
import { threadOut } from "@shared/mastersRules";
import type { HostItem } from "../../../work/outbox/store";
import { withHeldSends } from "../activity/heldSends";
import { rowUnread } from "../../../lib/sidebarRows";
import { unreadCanShow } from "../../../lib/threadStripModel";
import { refKey, threadKey, type WorkspaceRef } from "../../navigation/routes";
import type { WorkspaceGroup, WorkspaceIdentity, WorkspaceKey } from "../../identity";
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
    !row.needCleared &&
    !pending.length &&
    children.every(finished)
  );
}

/** Still at work, itself or below: what keeps its master's pass open, and what its fold lists. */
export const out = (item: Item): boolean =>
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

/** A master's count on its progress line: "2/4 threads" while a pass runs, the whole count at rest. */
export const passCount = (pass: Pick<Pass, "done" | "total" | "all">): string =>
  pass.total ? pass.done + "/" + threads(pass.total) : threads(pass.all);

/** A thread at work on its own account: running or with a finish expected, not held in a queue or stopped. */
const works = ({ row, pending }: Pick<Item, "row" | "pending">): boolean =>
  (!row.wait && !waiting(row.status) && (running(row.status) || !!row.forecast)) || pending.some((c) => running(c.status));

/** Something of the family is at work, whatever else it asks of him: Overview's Running lists by this alone. */
export function working(item: Item): boolean {
  return works(item) || item.children.some(working);
}

export function section(item: Item): Section | undefined {
  const family = [item];
  for (const member of family) for (const child of member.children) family.push(child);
  if (
    family.some(
      ({ row, pending }) =>
        row.needsYou || (row.status === "waiting" && !row.needCleared) || pending.some((c) => c.status === "waiting"),
    )
  )
    return "Needs you";
  if (family.some(works)) return "Running";
  if (item.unread) return "Unread";
  // A need he cleared by hand still waits: it stands here until its status moves.
  if (family.some(({ row, pending }) => row.wait || waiting(row.status) || row.needCleared || pending.length)) return "Waiting";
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

/**
 * A master at rest: nothing at work or held under it and nothing asked of him. Whether he has read it is left
 * out, so reading a master never moves it.
 */
export const rested = (item: Item) => dormant(item.unread ? { ...item, unread: false } : item);

/** The one unheaded place of a tab that holds a single place. */
export const PLACE = "Threads";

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
  // A tab is read by place: the job's own threads, then each linked repo in
  // the order it was linked. That order never follows activity, so a thread's
  // update cannot move a place. A tab of one place has one list and no heading.
  const members = !chats && tab ? [...(tab.job ? [tab.job] : []), ...tab.code] : [];
  const projects = members.length > 1 ? new Map<string, string>(members.map(group => [group.key, group.label])) : undefined;
  const groupOf = (item: Item) => (item.row.workspace && identity?.groupFor(item.row.workspace)) || undefined;
  const home = (item: Item) => {
    const group = groupOf(item);
    return group && projects?.has(group.key) ? group : members[0];
  };
  // A row names a place only when it runs in another one than the place it is
  // listed in: that repo's mark and name. A code project's name is on no row.
  // A Work thread keeps the LifeOS project it is filed under.
  function label(item: Item, place?: WorkspaceGroup) {
    const group = groupOf(item);
    const other = place && group && group.key !== place.key ? group : undefined;
    item.project = other?.label ?? (item.row.lifeosProject ? item.row.projectName : undefined);
    item.mark = other;
    for (const child of item.children) label(child, place);
  }
  const groups = new Map<string, Item[]>();
  if (chats) {
    groups.set("Chats", []);
    if (showWork) groups.set("Work Chats", []);
  } else {
    for (const name of projects?.keys() ?? [PLACE]) groups.set(name, []);
  }
  // In a place the masters lead and hold still: those at work or asking, newest
  // made first, then those at rest, newest rested first. The other threads
  // follow in the order of what they need.
  const rank = new Map<Item, number>();
  const places = [...sections, "Recent"];
  for (const root of roots.values()) {
    const place = chats ? undefined : projects ? home(root) : members[0];
    const name = chats ? (root.row.scope === "work" ? "Work Chats" : "Chats") : projects && place ? place.key : PLACE;
    label(root, place);
    rank.set(root, chats ? 0 : root.row.isMaster ? (rested(root) ? -1 : -2) : places.indexOf(section(root) ?? "Recent"));
    groups.get(name)!.push(root);
  }
  const stamp = (a: Item, b: Item) => {
    const at = rank.get(a)!;
    if (at === -2) return (b.row.createdAt ?? 0) - (a.row.createdAt ?? 0);
    // Needs you, Running and Waiting hold the order their work began in.
    return chats || at === -1 || [2, 4, 5].includes(at) ? b.row.updatedAt - a.row.updatedAt : (a.row.busySince ?? 0) - (b.row.busySince ?? 0);
  };
  for (const items of groups.values()) {
    items.sort((a, b) => rank.get(a)! - rank.get(b)! || stamp(a, b) || threadKey(a.row.ref).localeCompare(threadKey(b.row.ref)));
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
  // A master holds its threads' unread marks: one it never heard from reads unread, and so does every master over it.
  for (const child of members.values()) {
    if (!child.unread) continue;
    for (let at = child, hops = 0; at.row.master && hops < 8; hops++) {
      const owner = roots.get(threadKey(at.row.master)) ?? members.get(threadKey(at.row.master));
      if (!owner) break;
      owner.unread = true;
      at = owner;
    }
  }
  return roots;
}
