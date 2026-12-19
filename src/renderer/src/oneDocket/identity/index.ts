import type { WorkspaceLink } from "@shared/contract-work-links";
import { byLinkAge, chatKey } from "@shared/workspaceKey";
import {
  workspaceGroups, type CodeGroup, type GroupInput, type JobGroup, type MemberRef,
  type WorkspaceGroup, type WorkspaceGroups, type WorkspaceKey,
} from "./groups";

export { jobHome, workspaceGroups, workspaceKey } from "./groups";
export type {
  CodeGroup, CodeKey, Computers, GroupInput, JobGroup, JobKey, MemberRef, WorkspaceGroup, WorkspaceGroups, WorkspaceKey,
} from "./groups";

export type WorkspaceTab = {
  key: CodeGroup["key"] | JobGroup["key"];
  label: string;
  job: JobGroup | null;
  code: readonly CodeGroup[];
};

export type WorkspaceIdentity = WorkspaceGroups & {
  boxHost: string | null;
  tabs: readonly WorkspaceTab[];
  tabsFor(ref: MemberRef): readonly WorkspaceTab[];
};

/** Match the saved copy first, then its cross-computer stamp if that copy is absent. */
export function codeForLink(snapshot: WorkspaceGroups, link: WorkspaceLink): CodeGroup | undefined {
  const code = snapshot.groupFor({ host: link.codeHost, workspaceId: link.codeWorkspaceId })
    ?? (link.codeLinkId ? snapshot.groups.get(`code:${link.codeLinkId}`) : undefined);
  return code?.kind === "code" ? code : undefined;
}

/** Pass the current link rows (a list or its replacement push). Grouping
 * changes navigation only. It never grants access or creates a link. */
export function workspaceIdentity(input: GroupInput & { links: readonly WorkspaceLink[] }): WorkspaceIdentity {
  const snapshot = workspaceGroups(input);
  const { groups, groupFor } = snapshot;
  const joined = new Map<JobGroup, Set<CodeGroup>>();
  const inside = new Set<CodeGroup>();
  // A repo's oldest link names its first owner, on every computer alike (threadWorkspaceKey).
  const eldest = new Map<CodeGroup, JobGroup>();
  for (const link of [...input.links].sort(byLinkAge)) {
    const job = groupFor({ host: link.workHost, workspaceId: link.workWorkspaceId })
      ?? (link.workSector ? groups.get(`job:${link.workSector}`) : undefined);
    const code = codeForLink(snapshot, link);
    if (job?.kind !== "job" || !code) continue;
    const members = joined.get(job) ?? new Set<CodeGroup>();
    members.add(code);
    joined.set(job, members);
    inside.add(code);
    if (!eldest.has(code)) eldest.set(code, job);
  }

  const tabs: WorkspaceTab[] = [];
  const owners = new Map<WorkspaceGroup, WorkspaceTab[]>();
  for (const group of groups.values()) {
    if (group.kind === "code" && inside.has(group)) continue;
    const job = group.kind === "job" ? group : null;
    const code = group.kind === "code" ? [group] : [...(joined.get(group) ?? [])];
    const tab = { key: group.key, label: group.label, job, code };
    tabs.push(tab);
    if (job) owners.set(job, [tab]);
    for (const member of code) {
      const list = owners.get(member) ?? [];
      if (job && eldest.get(member) === job) list.unshift(tab);
      else list.push(tab);
      owners.set(member, list);
    }
  }

  function tabsFor(ref: MemberRef): readonly WorkspaceTab[] {
    const group = groupFor(ref);
    return (group && owners.get(group)) ?? [];
  }
  return { ...snapshot, boxHost: input.box && snapshot.wireHost(input.box), tabs, tabsFor };
}

export { chatKey };

/** Shared repos follow the job where the thread started. Older threads
 * without an origin use the job of the repo's oldest link. */
export function ownerTab(identity: WorkspaceIdentity, member: MemberRef, from?: MemberRef | null) {
  const owners = identity.tabsFor(member);
  const job = from && identity.groupFor(from);
  return (job && owners.find(tab => tab.job === job)) || owners[0];
}

type ThreadHome = {
  workspace: MemberRef | null;
  scope: "work" | "code";
  linkFrom?: MemberRef | null;
  projectId?: string | null;
  project?: { projectId: string } | null;
  sector?: string | null;
};

/** Both the list and its badge wait for a filed thread's workspace.
 * A Work row can still name its sector before that computer's list arrives. */
export function threadWorkspace(identity: WorkspaceIdentity, row: ThreadHome, sector = row.sector): WorkspaceKey | undefined {
  if (!row.workspace) return row.projectId || row.project ? undefined : chatKey(row.scope);
  const owner = ownerTab(identity, row.workspace, row.linkFrom);
  if (owner) return owner.key;
  if (row.scope === "work" && sector) {
    const key = `job:${sector}` as const;
    if (identity.groups.has(key)) return key;
  }
}

type TabItem = {
  sector?: string | null;
  row: ThreadHome & {
    ref: { host: string; sessionId: string };
    housed: boolean;
    parentId?: string | null;
  };
};

export type UnreadItem = TabItem & { unread: boolean };

type WorkMember = {
  row: { ref: { host: string; sessionId: string }; atWork?: number };
  children?: readonly WorkMember[];
};
/** Threads at work by tab: each root's own count (`atWork`: `ownWork`, src/shared/mastersRules.ts) and that of every
 *  thread of its batch at any depth, credited to the root's tab. A thread listed twice, as a root and under its
 *  master, counts once. A tab with none has no entry. */
export function workingByTab(identity: WorkspaceIdentity, items: Iterable<TabItem & WorkMember>) {
  const counts = new Map<WorkspaceKey, number>();
  const sum = workCounter((host) => identity.wireHost(host));
  for (const item of items) {
    if (item.row.parentId) continue;
    const key = threadWorkspace(identity, item.row, item.sector);
    const n = key ? sum(item) : 0;
    if (key && n) counts.set(key, (counts.get(key) ?? 0) + n);
  }
  return counts;
}

/** One walk: a thread listed twice, as a root and under its master, counts once. */
function workCounter(wire: (host: string) => string) {
  const seen = new Set<string>();
  return function sum(item: WorkMember, depth = 0): number {
    const id = JSON.stringify([wire(item.row.ref.host), item.row.ref.sessionId]);
    if (seen.has(id) || depth > 64) return 0;
    seen.add(id);
    return (item.children ?? []).reduce((n, child) => n + sum(child, depth + 1), item.row.atWork ?? 0);
  };
}

/** The tabs' counts as one number. */
export const sumByTab = (byTab: ReadonlyMap<WorkspaceKey, number>): number => {
  let sum = 0;
  for (const n of byTab.values()) sum += n;
  return sum;
};

/**
 * Every thread at work, as one number: the tabs' own counts (`workingByTab`) summed. Overview's Running and the
 * top row's Overview button say this, so they and the tabs can never disagree. A caller with no identity
 * snapshot holds native members alone and counts them by the same walk.
 */
export function threadsAtWork(identity: WorkspaceIdentity | undefined, items: Iterable<TabItem & WorkMember>): number {
  if (identity) return sumByTab(workingByTab(identity, items));
  const sum = workCounter((host) => host);
  let n = 0;
  for (const item of items) if (!item.row.parentId) n += sum(item);
  return n;
}

export function unreadByTab(identity: WorkspaceIdentity, items: Iterable<UnreadItem>) {
  return countByTab(identity, items, item => item.unread);
}

function countByTab<T extends TabItem>(identity: WorkspaceIdentity, items: Iterable<T>, include: (item: T) => boolean) {
  const counts = new Map<WorkspaceKey, number>();
  const seen = new Set<string>();
  for (const item of items) {
    const { row, sector } = item;
    if (row.housed || row.parentId || !include(item)) continue;
    const id = JSON.stringify([identity.wireHost(row.ref.host), row.ref.sessionId]);
    if (seen.has(id)) continue;
    const key = threadWorkspace(identity, row, sector);
    if (!key) continue;
    seen.add(id);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Derived from the current stamps, so a move also works after a cold
 * launch. The saved link wins by default. Dated records can merge by field. */
export function moveSavedState<T>(
  saved: ReadonlyMap<WorkspaceKey, T>,
  moves: ReadonlyMap<WorkspaceKey, WorkspaceKey>,
  merge: (current: T, incoming: T) => T = (current) => current,
): ReadonlyMap<WorkspaceKey, T> {
  let next: Map<WorkspaceKey, T> | undefined;
  for (const [from, to] of moves) {
    if (!saved.has(from) || from === to) continue;
    next ??= new Map(saved);
    const value = saved.get(from)!;
    next.set(to, next.has(to) ? merge(next.get(to)!, value) : value);
    next.delete(from);
  }
  return next ?? saved;
}

export function moveSavedOrder(
  order: readonly WorkspaceKey[],
  moves: ReadonlyMap<WorkspaceKey, WorkspaceKey>,
): WorkspaceKey[] {
  return [...new Set(order.map((key) => moves.get(key) ?? key))];
}
