import type { SessionMeta, WorkspaceMeta } from "./tcserver/types";

/**
 * The threads that came across a workspace link, as a column lists them (docs/agents/workspace-links.md "What the
 * window lists"): a job's column groups the code threads whose `linkFrom` names it under "Code"; a code workspace's
 * groups the Work threads whose `linkFrom` names it under each job's name. Pure; a workspace id is unique across
 * hosts, so the stamp's workspace alone places a thread.
 */

/** One group under the column's own threads. */
export type LinkedGroup<T> = { key: string; label: string; items: T[] };

/** A root, live thread whose stamp names one of these workspaces. */
export const cameFrom = (meta: Pick<SessionMeta, "linkFrom" | "parentId" | "archived">, workspaceIds: ReadonlySet<string>): boolean =>
  !meta.parentId && !meta.archived && !!meta.linkFrom && workspaceIds.has(meta.linkFrom.workspaceId);

/**
 * The column's linked groups, newest first in each. `row` turns a thread into the column's row and names the line
 * under its title (its own workspace in a job's column).
 */
export function linkedGroups<T>(
  metas: readonly SessionMeta[],
  column: { kind: "job" | "code"; workspaceIds: readonly string[] },
  workspaces: readonly Pick<WorkspaceMeta, "id" | "name">[],
  row: (meta: SessionMeta) => T,
): LinkedGroup<T>[] {
  const ids = new Set(column.workspaceIds);
  const here = metas.filter((m) => cameFrom(m, ids)).sort((a, b) => b.updatedAt - a.updatedAt);
  // A job lists only the code threads that came from it; a code workspace only the Work threads.
  const wanted = here.filter((m) => (column.kind === "job" ? m.scope !== "work" : m.scope === "work"));
  if (!wanted.length) return [];
  if (column.kind === "job") return [{ key: "linked:code", label: "Code", items: wanted.map(row) }];
  const byJob = new Map<string, SessionMeta[]>();
  for (const meta of wanted) {
    const job = meta.workspaceId ?? "";
    byJob.set(job, [...(byJob.get(job) ?? []), meta]);
  }
  return [...byJob.entries()].map(([job, list]) => ({ key: `linked:${job}`, label: workspaces.find((w) => w.id === job)?.name ?? "Work", items: list.map(row) }));
}
