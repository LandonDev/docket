import { useSessionMeta } from "../../lib/tcserver/store";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { useProjects, useWorkspaces } from "../../lib/tcserver/workspaces";
import { isJobThread, isWorkThread } from "../../lib/workRow";

type Row = Pick<SessionMeta, "environmentId" | "projectId" | "workspaceId"> & Partial<Pick<SessionMeta, "scope" | "linkFrom">>;

/** The workspace whose files, mail and people a thread's items are: the job a repo thread's mark names, else where the thread is filed. */
export const jobWorkspaceIdOf = (meta: Row, projects: readonly ProjectMeta[]): string | null =>
  !isWorkThread(meta) && isJobThread(meta)
    ? meta.linkFrom!.workspaceId
    : ((meta.projectId ? projects.find((p) => p.id === meta.projectId && p.environmentId === meta.environmentId)?.workspaceId : null) ?? meta.workspaceId ?? null);

/**
 * The job a thread works in: the workspace its project is filed under, else its own; the job itself for its thread in a repo. A thread of one of the job's
 * projects names the project alone (its row's workspace is null), so reading the row's workspace only would leave
 * its mail without a sector, read through the whole LifeOS session.
 */
export function jobOf(
  meta: Row | null | undefined,
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
): WorkspaceMeta | undefined {
  if (!meta) return undefined;
  const id = jobWorkspaceIdOf(meta, projects);
  return id ? workspaces.find((w) => w.id === id && w.environmentId === meta.environmentId) : undefined;
}

export function useThreadJob(sessionId: string): WorkspaceMeta | undefined {
  return jobOf(useSessionMeta(sessionId), useProjects(), useWorkspaces());
}
