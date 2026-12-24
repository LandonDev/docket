import { registry } from "../../../lib/connection";
import { newThreadContext } from "../../../lib/projectHostChoice";
import type { DraftPlace } from "../../../lib/projectDrafts";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { openLifeosProject } from "../../../work/shell/actions";
import { linkMay } from "../../../lib/linkMayCore";
import type { WireProjectMeta } from "../../../lib/tcserver/types";
import type { CodeGroup, WorkspaceTab } from "../../identity";
import { atRepoRoot } from "./folders";
import { moveOrigin } from "./draftOrigin";
import type { ThreadPlace } from "./places";

/** Where a draft filed in `place` goes. A repo takes the row at its root, as its New thread does (home.ts); a repo with
 *  none, and a LifeOS project with no thread yet, has its row made here, and the answer waits for it. */
export function destinationOf(place: ThreadPlace, tab: WorkspaceTab): DraftPlace | Promise<DraftPlace> {
  const { to } = place;
  if ("lifeosProjectId" in to) {
    const home = tab.job?.home;
    if (!home) return Promise.reject(new Error(`${tab.label} is out of reach.`));
    return openLifeosProject(home, to.lifeosProjectId, place.name)
      .then(made => ({ environmentId: made.environmentId, projectId: made.id, workspaceId: made.workspaceId, cwd: made.cwd }));
  }
  const { group } = place;
  if (group.kind !== "code") return to;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const at = newThreadContext({ projectId: null, workspaceId: to.workspaceId, cwd: to.cwd }, projects, null);
  const row = at.projectId ? projects.find(p => p.id === at.projectId && p.workspaceId === at.workspaceId)
    : workspaces.find(w => w.id === at.workspaceId && w.path === at.cwd);
  const filed = row ? { ...at, environmentId: row.environmentId } : to;
  return filed.projectId || hasRoot(group, projects) || !linkMay(filed.environmentId, "project.create") ? filed : makeRoot(group, filed);
}

const hasRoot = ({ copies }: CodeGroup, projects: ReturnType<typeof workspaceStore.getSnapshot>["projects"]) =>
  projects.some(p => !p.archived && copies.some(w => w.environmentId === p.environmentId && w.id === p.workspaceId && atRepoRoot(p, w)));

/** The row of the repo's own folder, for a repo that has worktrees alone or no row at all. */
async function makeRoot(repo: CodeGroup, at: DraftPlace): Promise<DraftPlace> {
  const link = registry.linkOf(at.environmentId);
  const made = await link.request<WireProjectMeta>("project.create", { workspaceId: at.workspaceId!, name: repo.label, mode: "local" });
  await workspaceStore.refresh(link).catch(() => undefined);
  return { ...at, projectId: made.id, cwd: made.cwd };
}

/** The draft keeps the job it was filed from: a repo in two jobs is this one's (draftOrigin.ts). */
export const keepJob = (sessionId: string, place: ThreadPlace, tab: WorkspaceTab) =>
  moveOrigin(sessionId, place.group.kind === "code" ? tab.job?.key : undefined);

export const hostName = (environmentId: string | undefined): string | undefined => (environmentId ? registry.environment(environmentId)?.name : undefined);
