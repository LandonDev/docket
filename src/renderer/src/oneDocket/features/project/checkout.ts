import { registry } from "../../../lib/connection";
import { ensureLinkedArgs, ensureLinkedOn } from "../../../lib/projectHostChoice";
import type { Session } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { withDraftProgress } from "../../../lib/workspacePolicy";
import type { CodeGroup } from "../../identity";

const unavailable = "The project’s home is out of reach. Retry in Pages.";
function fetchFailure(note?: string | null) {
  if (/no GitHub sign-in|gh auth login|not logged in|not signed in/i.test(note ?? "")) {
    return new Error("The project’s home isn’t signed in to GitHub. Sign in there, then try again.");
  }
  if (/no GitHub repo/i.test(note ?? "")) return new Error("This repo has no GitHub remote to fetch from.");
  return new Error("Docket couldn’t fetch this repo. Check its GitHub access and try again.");
}

// The worktree and its files must be on the same connection as the job.
// Never make a project ID for a folder or guess one from the repo name.
export async function prepareCheckout(draft: Session, repo: CodeGroup, env: string): Promise<Session> {
  const link = registry.link(env);
  if (!link?.connected) throw new Error(unavailable);
  const { projects } = workspaceStore.getSnapshot();
  const source = repo.copies.find(w => w.environmentId === draft.environmentId && w.id === draft.workspaceId);
  const project = projects.find(p => !p.archived && p.environmentId === draft.environmentId &&
    p.workspaceId === source?.id && (draft.projectId ? p.id === draft.projectId : !!p.linkId));
  let home = repo.copies.find(w => w.environmentId === env);
  let copy = home && project?.linkId && projects.find(p => !p.archived && p.environmentId === env &&
    p.workspaceId === home?.id && p.linkId === project.linkId);
  if (!home || (draft.projectId && !copy)) {
    const args = project && ensureLinkedArgs(project, source);
    if (!args) throw new Error("This repo needs a linked code project before Docket can fetch it.");
    const found = await withDraftProgress(draft.id, "Getting the repo…", async () => {
      const answer = await ensureLinkedOn(env, {
        ...args, clone: true, ...(source?.githubRepo ? { workspaceGithubRepo: source.githubRepo } : {}),
      }).catch(error => { throw fetchFailure(error instanceof Error ? error.message : String(error)); });
      if (!answer.project) throw fetchFailure(answer.note);
      await workspaceStore.refresh(link);
      return answer.project;
    });
    const fresh = workspaceStore.getSnapshot();
    home = fresh.workspaces.find(w => w.id === found.workspaceId && w.environmentId === env &&
      w.kind !== "work" && w.linkId === args.workspaceLinkId);
    copy = fresh.projects.find(p => p.id === found.id && p.environmentId === env && !p.archived &&
      p.workspaceId === home?.id && p.linkId === args.projectLinkId);
    if (!home || !copy) throw new Error("The checkout changed. Open the project again.");
  }
  if (!link.connected) throw new Error(unavailable);
  const chosen = draft.projectId && copy;
  const place = { environmentId: env, projectId: chosen ? chosen.id : null, workspaceId: home.id,
    cwd: chosen ? chosen.cwd : home.path, branch: undefined, worktreeCwd: undefined };
  if (sessionStore.metaOf(draft.id)) throw new Error("This thread has already started.");
  sessionStore.mutate(rows => rows.map(row => row.id === draft.id ? { ...row, ...place } : row));
  return { ...draft, ...place };
}
