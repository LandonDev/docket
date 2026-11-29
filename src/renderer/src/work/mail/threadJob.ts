import { useSessionMeta } from "../../lib/tcserver/store";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { useProjects, useWorkspaces } from "../../lib/tcserver/workspaces";

/**
 * The job a thread works in: the workspace its project is filed under, else its own. A thread of one of the job's
 * projects names the project alone (its row's workspace is null), so reading the row's workspace only would leave
 * its mail without a sector, read through the whole LifeOS session.
 */
export function jobOf(
  meta: Pick<SessionMeta, "environmentId" | "projectId" | "workspaceId"> | null | undefined,
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
): WorkspaceMeta | undefined {
  if (!meta) return undefined;
  const here = (row: { environmentId: string }) => row.environmentId === meta.environmentId;
  const id = (meta.projectId ? projects.find((p) => p.id === meta.projectId && here(p))?.workspaceId : null) ?? meta.workspaceId;
  return id ? workspaces.find((w) => w.id === id && here(w)) : undefined;
}

export function useThreadJob(sessionId: string): WorkspaceMeta | undefined {
  return jobOf(useSessionMeta(sessionId), useProjects(), useWorkspaces());
}
