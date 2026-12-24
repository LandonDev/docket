import type { ProjectMeta } from "../../../lib/tcserver/types";
import type { WorkspaceIdentity } from "../../identity";

/** What a thread's row goes by here: a repo's name for any row under it, a LifeOS project's own for a job's. */
export function shownProject(identity: Pick<WorkspaceIdentity, "groupFor">, row: ProjectMeta | undefined): string | undefined {
  const group = row && identity.groupFor({ host: row.environmentId, workspaceId: row.workspaceId });
  return group?.kind === "code" ? group.label : row?.name;
}
