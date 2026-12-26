import { registry } from "../../../lib/connection";
import { ensureLinkedOn, fetchArgs } from "../../../lib/projectHostChoice";
import type { Session } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ProjectMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { withDraftProgress } from "../../../lib/workspacePolicy";
import type { CodeGroup } from "../../identity";
import { atRepoRoot } from "./folders";

export const computer = (env: string): string => registry.environment(env)?.name ?? "That computer";
export const awayWords = (env: string): string => `${computer(env)} is out of reach. Bring it online, then send again.`;

type DraftAt = Pick<Session, "environmentId" | "projectId" | "workspaceId">;

/** What a draft's repo has on `env`, and what would fetch it there. */
function copyOn(env: string, draft: DraftAt, repo: CodeGroup, projects: readonly ProjectMeta[]) {
  const source = repo.copies.find(w => w.environmentId === draft.environmentId && w.id === draft.workspaceId);
  const project = projects.find(p => !p.archived && p.environmentId === draft.environmentId &&
    p.workspaceId === source?.id && (draft.projectId ? p.id === draft.projectId : !!p.linkId));
  const home = repo.copies.find(w => w.environmentId === env);
  const copy = home && project?.linkId ? projects.find(p => !p.archived && p.environmentId === env &&
    p.workspaceId === home.id && p.linkId === project.linkId) : undefined;
  // The repo's own folder is the same place on every computer; a folder or a worktree of it is not.
  const whole = !draft.projectId || (!!project && !!source && atRepoRoot(project, source));
  return { source, home, copy, whole, args: fetchArgs(project, source) };
}

/** Whether a draft can run on `env`: the repo is there, or that computer can fetch it. */
export function canRunOn(env: string, draft: DraftAt, repo: CodeGroup, projects: readonly ProjectMeta[]): boolean {
  const { home, copy, whole, args, source } = copyOn(env, draft, repo, projects);
  return home ? whole || !!copy || !!args : !!args && !!source?.githubRepo;
}

/** `instead`: the computer that has the repo, where the thread may run there too. */
function fetchFailure(env: string, note?: string | null, instead?: string) {
  const other = instead ? `, or pick ${instead} for this thread` : "";
  if (/no GitHub sign-in|gh auth login|not logged in|not signed in/i.test(note ?? "")) {
    return new Error(`${computer(env)} isn’t signed in to GitHub, so it can’t get this repo. Sign in there${other}.`);
  }
  if (/no GitHub repo/i.test(note ?? "")) return new Error(`This repo has no GitHub remote for ${computer(env)} to fetch from. Copy it there${other}.`);
  return new Error(`${computer(env)} couldn’t fetch this repo. Check its GitHub access${other}.`);
}

// The worktree and its files must be on the same connection as the job.
// Never make a project ID for a folder or guess one from the repo name.
export async function prepareCheckout(draft: Session, repo: CodeGroup, env: string, instead?: string): Promise<Session> {
  const link = registry.link(env);
  if (!link?.connected) throw new Error(awayWords(env));
  const at = copyOn(env, draft, repo, workspaceStore.getSnapshot().projects);
  const { args } = at;
  let { home, copy } = at;
  if (!home || (draft.projectId && !copy && (args || !at.whole))) {
    if (!args) throw fetchFailure(env, "no GitHub repo", instead);
    const found = await withDraftProgress(draft.id, "Getting the repo…", async () => {
      const answer = await ensureLinkedOn(env, args)
        .catch(error => { throw fetchFailure(env, error instanceof Error ? error.message : String(error), instead); });
      if (!answer.project) throw fetchFailure(env, answer.note, instead);
      await workspaceStore.refresh(link);
      return answer.project;
    });
    const fresh = workspaceStore.getSnapshot();
    home = fresh.workspaces.find(w => w.id === found.workspaceId && w.environmentId === env &&
      w.kind !== "work" && w.linkId === args.workspaceLinkId);
    copy = fresh.projects.find(p => p.id === found.id && p.environmentId === env && !p.archived &&
      p.workspaceId === home?.id);
    if (!home || !copy) throw new Error("The checkout changed. Open the project again.");
  }
  if (!link.connected) throw new Error(awayWords(env));
  const chosen = draft.projectId ? copy : undefined;
  const place = { environmentId: env, projectId: chosen ? chosen.id : null, workspaceId: home.id,
    cwd: chosen ? chosen.cwd : home.path, branch: undefined, worktreeCwd: undefined };
  if (sessionStore.metaOf(draft.id)) throw new Error("This thread has already started.");
  sessionStore.mutate(rows => rows.map(row => row.id === draft.id ? { ...row, ...place } : row));
  return { ...draft, ...place };
}
