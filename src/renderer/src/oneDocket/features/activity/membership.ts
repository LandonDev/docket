import { watchesPreview } from "@shared/lookWork";
import { threadKey } from "../../navigation/routes";
import { spansHosts } from "../../../lib/hostSpan";
import { hushed } from "../../../lib/workspaceSessions";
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

/** Filter list roots only. Badges and explicit batch disclosures use the full set.
 * Failed runs have no unread dot, so check their read mark separately. */
export function visibleByDefault(
  { row, unread, unseen, orphanResult }: { row: ActivityRow; unread: boolean; unseen: boolean; orphanResult?: boolean },
  openKey?: string,
): boolean {
  if (row.isMaster || (openKey && openKey === threadKey(row.ref))) return true;
  if (row.actionPending || row.wait || row.heldBy || row.treeHasPaused) return true;
  if (row.status === "error" || row.status === "stopped") return unseen || !!row.treeHasLiveWork;
  if (row.needsYou || row.needCleared || row.forecast || orphanResult || (unread && !hushed(row.housed, row))) return true;
  if (watchesPreview(row)) return false;
  return !!row.treeHasLiveWork || (row.status !== "done" && row.status !== "idle");
}
