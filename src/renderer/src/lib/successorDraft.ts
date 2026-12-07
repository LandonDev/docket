import type { SuccessorPick } from "@server/shared/contract";

/**
 * "New master from this…" (surfaces/threads/master/NewMasterDialog.tsx): the dialog decides what the new master
 * carries, then the window opens a master draft in the old master's project, titled, its composer focused for his
 * kickoff line. Its first send is `session.create { master, successor }` (lib/tcserver/commands.ts), and the host does
 * the rest (src/main/server/masterSuccessor.ts). App.tsx sets the port.
 */
export type SuccessorDraft = { environmentId: string; projectId: string; title: string; pick: SuccessorPick };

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
