import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";

/** The repo copy a draft's project belongs to, when that project is a worktree. */
export function worktreeRepo(sessionId: string) {
  const draft = sessionStore.get(sessionId);
  // New master from this… keeps the old master's place, a worktree included (lib/successorDraft.ts): not ours.
  if (!draft?.projectId || draft.draftSuccessor) return undefined;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const filed = projects.find(p => p.id === draft.projectId && p.environmentId === draft.environmentId);
  if (filed?.mode !== "worktree") return undefined;
  return workspaces.find(w => w.id === filed.workspaceId && w.environmentId === filed.environmentId);
}
