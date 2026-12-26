import { leafIds, type WorkspaceTab } from "./layout";
import type { ProjectTerminalDock } from "./projectTerminal";
import { hasPendingApproval, type Session } from "./session";

export const CONTINUE_PROMPT = "Continue from where you left off.";

export type InFlightRef = {
  sessionId: string;
  cwd: string;
};

/** Old project-only tabs may know the computer before its catalog arrives. */
export type WorkspaceOwner = { id?: string; environmentId: string };

export type ResumedWorkspace = {
  selectedWorkspace?: WorkspaceOwner;
  sessions: Session[];
  tabs: WorkspaceTab[];
  activeTabId: string;
  projectCwd: string;
  projectTerminals?: ProjectTerminalDock[];
};

/** A turn or approval that would be lost if this webview died. */
export function isInFlightSession(session: Session): boolean {
  return !!session.busy || hasPendingApproval(session.blocks);
}

export function hasInFlightSessions(sessions: Session[]): boolean {
  return sessions.some(isInFlightSession);
}

/**
 * Busy chats in tab order, then parked ones still running after their tab closed.
 * Only persistable sessions can come back after a real quit.
 */
export function inFlightRefs(
  sessions: Session[],
  tabs: WorkspaceTab[],
): InFlightRef[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const seen = new Set<string>();
  const refs: InFlightRef[] = [];

  const push = (session: Session | undefined) => {
    if (!session || seen.has(session.id)) return;
    if (!isInFlightSession(session) || !canResumeAfterQuit(session)) return;
    seen.add(session.id);
    refs.push({ sessionId: session.id, cwd: session.cwd });
  };

  for (const tab of tabs) {
    for (const id of leafIds(tab.layout)) push(byId.get(id));
  }
  for (const session of sessions) push(session);
  return refs;
}

export function quitWhileBusyMessage(count: number): string {
  if (count === 1) {
    return "1 thread is still running. Quit anyway? It resumes when you reopen Docket.";
  }
  return `${count} threads are still running. Quit anyway? They resume when you reopen Docket.`;
}

function canResumeAfterQuit(session: Session): boolean {
  return (
    session.cwd !== "~" &&
    session.blocks.some((block) => block.role === "user")
  );
}
