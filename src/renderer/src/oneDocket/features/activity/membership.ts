import { spansHosts } from "../../../lib/hostSpan";
import { threadWorkspace, type WorkspaceIdentity, type WorkspaceKey } from "../../identity";
import type { ActivityRow } from "./activity";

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
