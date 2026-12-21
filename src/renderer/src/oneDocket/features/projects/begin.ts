import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { loadToast } from "../../../components/ui/toaster";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { workspaceByPath, workspaceStore } from "../../../lib/tcserver/workspaces";
import { choose, stillChosen, workStartPort } from "../../../lib/workSwitch";
import type { JobGroup, WorkspaceIdentity } from "../../identity";
import { rememberOrigin } from "../project/draftOrigin";
import { startOf } from "./filing";

/**
 * A new thread in one of a workspace's projects, opened as a draft (`workStartPort`, the shell's). With a repo it is
 * filed in the project's own row there, which `place` (project/start.ts) then moves to the job's home copy as it does
 * every filed draft, else in the repo's own folder, where the repo's draft files itself. With no repo it is filed in
 * the project's LifeOS mirror in the job's own workspace, made first when it has none: then the answer is a promise
 * that settles when the draft opens. False where there is nowhere to start it now.
 */
export function beginInProject(identity: WorkspaceIdentity, job: JobGroup, list: ProjectList, project: WorkspaceProject): Promise<void> | boolean {
  const start = workStartPort.get();
  const home = job.home;
  const catalog = workspaceStore.getSnapshot();
  const at = startOf(list, project, catalog.projects, catalog.workspaces, identity, home);
  if (!start || !home || !at) return false;
  const open = (projectId: string | null, path: string, pinned: boolean) => {
    choose();
    const draft = start(projectId, path);
    // A draft in a repo keeps the job that opened it, as New thread did.
    if (pinned) rememberOrigin(draft, job.key);
  };
  if (at.kind === "repo") {
    const row = at.repo.leader;
    if (!at.repo.copies.includes(workspaceByPath(catalog.workspaces, row.path)!) ||
        !at.repo.copies.some(copy => registry.link(copy.environmentId)?.connected)) return false;
    open(null, row.path, true);
    return true;
  }
  const env = at.kind === "row" ? at.environmentId : home.environmentId;
  const link = registry.link(env);
  if (!link?.connected) return false;
  if (at.kind === "row") {
    open(at.projectId, at.path, !(at.environmentId === home.environmentId && at.path === home.path));
    return true;
  }
  const asked = choose();
  return link.request<{ id: string }>("work.project.open", { workspaceId: home.id, lifeosProjectId: at.lifeosProjectId, name: at.name })
    .then(async mirror => {
      await workspaceStore.refresh(link);
      // He went elsewhere while the mirror was made: his later choice stands.
      if (stillChosen(asked, null, home.id)) open(mirror.id, home.path, false);
    })
    .catch(error => void loadToast().then(toast => toast(dialogErrorWords(error, at.name) || "Couldn't start a thread in " + at.name)));
}
