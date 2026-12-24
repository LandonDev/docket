import type { ProjectList } from "@shared/work/workspaceProjects";
import { registry } from "../../../lib/connection";
import { newThreadContext } from "../../../lib/projectHostChoice";
import type { DraftPlace } from "../../../lib/projectDrafts";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { openLifeosProject } from "../../../work/shell/actions";
import { bandOf, filer } from "../projects/filing";
import { orderPlaces } from "../sidebar/column";
import type { WorkspaceIdentity, WorkspaceTab } from "../../identity";
import type { ProjectMeta } from "../../../lib/tcserver/types";
import { moveOrigin } from "./draftOrigin";
import type { ThreadPlace } from "./places";

/** Where a draft filed in `place` goes. A repo's own row takes the repo's home project, as its New thread does
 *  (home.ts); a LifeOS project with no thread yet is made here, and the answer waits for it. */
export function destinationOf(place: ThreadPlace, tab: WorkspaceTab): DraftPlace | Promise<DraftPlace> {
  const { to } = place;
  if ("lifeosProjectId" in to) {
    const home = tab.job?.home;
    if (!home) return Promise.reject(new Error(`${tab.label} is out of reach.`));
    return openLifeosProject(home, to.lifeosProjectId, place.name)
      .then(made => ({ environmentId: made.environmentId, projectId: made.id, workspaceId: made.workspaceId, cwd: made.cwd }));
  }
  if (place.group.kind !== "code" || to.projectId) return to;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const at = newThreadContext({ projectId: null, workspaceId: to.workspaceId, cwd: to.cwd }, projects, null);
  const row = at.projectId ? projects.find(p => p.id === at.projectId && p.workspaceId === at.workspaceId)
    : workspaces.find(w => w.id === at.workspaceId && w.path === at.cwd);
  return row ? { ...at, environmentId: row.environmentId } : to;
}

/** The draft keeps the job it was filed from: a repo in two jobs is this one's (draftOrigin.ts). */
export const keepJob = (sessionId: string, place: ThreadPlace, tab: WorkspaceTab) =>
  moveOrigin(sessionId, place.group.kind === "code" ? tab.job?.key : undefined);

export const hostName = (environmentId: string | undefined): string | undefined => (environmentId ? registry.environment(environmentId)?.name : undefined);

/** Where a project stands in the side column of a workspace he reads by project (`order`: his own, by project). */
export function columnRank(list: ProjectList, order: readonly string[], projects: readonly ProjectMeta[], identity: WorkspaceIdentity): (project: ProjectMeta) => number | undefined {
  const of = filer(list, projects, identity);
  const shown = list.projects.filter(each => bandOf(each.state) !== "earlier").map(each => each.id);
  const rank = new Map(orderPlaces(shown, order).map((id, index) => [id, index]));
  return project => rank.get(of({ environmentId: project.environmentId, projectId: project.id })?.id ?? "");
}
