import { spansHosts } from "../../../lib/hostSpan";
import { chatKey, type MemberRef, type WorkspaceIdentity, type WorkspaceKey } from "../../identity";
import type { ActivityRow } from "./activity";

/** A shared repo can have several tabs. Match the route resolver's origin
 * rule, including its first owner for threads that predate the link. */
export function ownerTab(identity: WorkspaceIdentity, member: MemberRef, from?: MemberRef | null) {
  const owners = identity.tabsFor(member);
  const job = from && identity.groupFor(from);
  return (job && owners.find(tab => tab.job === job)) || owners[0];
}

export function threadWorkspace(identity: WorkspaceIdentity, row: ActivityRow): WorkspaceKey | undefined {
  if (row.workspace) return ownerTab(identity, row.workspace, row.linkFrom)?.key;
  // A project can arrive after its threads. Never put those threads in Chats.
  if (!row.projectId && !row.project) return chatKey(row.scope);
}

/** Count the whole workspace before a search, page limit or batch fold. */
export function mixedWorkspaces(identity: WorkspaceIdentity, rows: readonly ActivityRow[]) {
  const hosts = new Map<WorkspaceKey, Set<string>>();
  for (const row of rows) {
    const key = threadWorkspace(identity, row);
    if (!key) continue;
    const group = hosts.get(key) ?? new Set<string>();
    group.add(identity.wireHost(row.ref.host));
    for (const child of row.pendingChildren ?? []) group.add(identity.wireHost(child.ref.host));
    hosts.set(key, group);
  }
  return new Set([...hosts].filter(([, ids]) => spansHosts(ids)).map(([key]) => key));
}
