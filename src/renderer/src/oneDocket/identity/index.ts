import type { WorkspaceLink } from "@shared/contract-work-links";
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
  for (const link of [...input.links].sort((a, b) => a.madeAt - b.madeAt)) {
    const job = groupFor({ host: link.workHost, workspaceId: link.workWorkspaceId })
      ?? (link.workSector ? groups.get(`job:${link.workSector}`) : undefined);
    const code = codeForLink(snapshot, link);
    if (job?.kind !== "job" || !code) continue;
    const members = joined.get(job) ?? new Set<CodeGroup>();
    members.add(code);
    joined.set(job, members);
    inside.add(code);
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
      list.push(tab);
      owners.set(member, list);
    }
  }

  function tabsFor(ref: MemberRef): readonly WorkspaceTab[] {
    const group = groupFor(ref);
    return (group && owners.get(group)) ?? [];
  }
  return { ...snapshot, tabs, tabsFor };
}

export function chatKey(scope: "work" | "code"): "chats" | "workChats" {
  return scope === "work" ? "workChats" : "chats";
}

/** The root items from activityRoots. The rail already decides whether
 * the host's mark can show. Only the master carries its batch's unread. */
export type UnreadItem = {
  unread: boolean;
  /** A Work thread can still name its sector while its computer's workspace list is missing. */
  sector?: string | null;
  row: {
    ref: { host: string; sessionId: string };
    workspace: MemberRef | null;
    scope: "work" | "code";
    housed: boolean;
    parentId?: string | null;
  };
};

export function unreadByTab(identity: WorkspaceIdentity, items: Iterable<UnreadItem>): Map<WorkspaceKey, number> {
  const counts = new Map<WorkspaceKey, number>();
  const seen = new Set<string>();
  function count(key: WorkspaceKey): void {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const { unread, row, sector } of items) {
    if (!unread || row.housed || row.parentId) continue;
    const id = JSON.stringify([identity.wireHost(row.ref.host), row.ref.sessionId]);
    if (seen.has(id)) continue;
    seen.add(id);
    if (!row.workspace) {
      count(chatKey(row.scope));
      continue;
    }
    const tabs = identity.tabsFor(row.workspace);
    if (!tabs.length && row.scope === "work" && sector) {
      const key = `job:${sector}` as const;
      if (identity.groups.has(key)) count(key);
    }
    for (const tab of tabs) count(tab.key);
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
