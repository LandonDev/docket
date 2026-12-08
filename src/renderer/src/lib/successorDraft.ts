import type { SuccessorPick } from "@server/shared/contract";

/**
 * "New master from this…" (surfaces/threads/master/NewMasterDialog.tsx): the dialog decides what the new master
 * carries, then the window opens a master draft in the old master's project (a Work Chats master's: its workspace and
 * folder, no project), titled, its composer focused for his
 * kickoff line. Its first send is `session.create { master, successor }` (lib/tcserver/commands.ts), and the host does
 * the rest (src/main/server/masterSuccessor.ts). App.tsx sets the port.
 */
export type SuccessorDraft = {
  environmentId: string;
  /** The old master's project; null for a Work master in Work Chats, whose successor starts in its workspace and folder. */
  projectId: string | null;
  workspaceId?: string | null;
  cwd?: string;
  /** "work": the old master is a Work thread, so the draft is a Work Chat's. */
  scope?: "work";
  title: string;
  pick: SuccessorPick;
};

/**
 * The key a successor's draft lives under: its project's, then the master it follows. A draft of its own, so the
 * project's draft (his unsent words for another thread) is never turned into the new master's kickoff, and a second
 * Continue for the same master finds the first draft again.
 */
export const successorDraftKey = (scopeKey: string, fromId: string): string => `${scopeKey}#successor:${fromId}`;

/** What Continue does with the key's record: focus the draft a pane shows, rebuild one kept unsent, else seed a new one. */
export function planSuccessorDraft(args: { recordId: string | undefined; sent: (id: string) => boolean; inPane: (id: string) => boolean }): "focus" | "rebuild" | "seed" {
  const { recordId, sent, inPane } = args;
  if (!recordId || sent(recordId)) return "seed";
  return inPane(recordId) ? "focus" : "rebuild";
}

type Port = (draft: SuccessorDraft) => void;
let port: Port | null = null;

export const successorDraftPort = {
  get: () => port,
  set(next: Port | null): void {
    port = next;
  },
};

/** The dialog's answers as the pick the host reads: an unticked carry says so, an empty folder stays in the old one. */
export function successorPickOf(fromId: string, form: { folder: string | null; rules: boolean; steps: boolean; notes: boolean }): SuccessorPick {
  const folder = form.folder?.trim();
  return {
    fromId,
    ...(form.rules ? {} : { rules: false }),
    ...(form.steps ? {} : { steps: false }),
    ...(form.notes ? {} : { notes: false }),
    ...(folder ? { folder } : {}),
  };
}

/** Where a successor's draft opens: the old project's folder and workspace, or for a Work master in Work Chats (no
 *  project) the old master's own folder and workspace (R1-S9). Null when the project is not in the catalog. */
export function successorPlace(
  draft: Pick<SuccessorDraft, "environmentId" | "projectId" | "workspaceId" | "cwd">,
  projects: readonly { id: string; environmentId: string; cwd: string; workspaceId?: string | null }[],
): { cwd: string; workspaceId: string | null } | null {
  if (draft.projectId) {
    const found = projects.find((p) => p.id === draft.projectId && p.environmentId === draft.environmentId);
    return found ? { cwd: found.cwd, workspaceId: found.workspaceId ?? null } : null;
  }
  return draft.cwd ? { cwd: draft.cwd, workspaceId: draft.workspaceId ?? null } : null;
}
