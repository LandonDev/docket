import { workCanvasChunk } from "../surfaces/chunks";
import { subagentPort } from "./subagentPort";
import { sessionStore } from "./tcserver/store";

/**
 * A Work subagent named from anywhere (an approval toast, an Outbox item's thread, the Computer section's title, a Work
 * Chats row, search) opens in its thread's chat place (docs/agents/work-subagent-file.md "Every way in"): its root's pane
 * first, as any thread opens (`openRoot`), then the subagent shown there; the seat draws it once it mounts. A child the
 * rule does not place (a code thread's, one whose parent row is missing or on another host) answers false, for the open
 * it has today. The rule rides the Work canvas chunk, which the root's pane loads anyway.
 */
export async function openWorkChild(sessionId: string, openRoot: (rootId: string) => unknown, current?: () => boolean): Promise<boolean> {
  const meta = sessionStore.metaOf(sessionId);
  if (meta?.scope !== "work" || !meta.parentId) return false;
  const root = (await workCanvasChunk.load()).workChildRoot(sessionId);
  if (current && !current()) return true;
  if (!root) return false;
  const from = globalThis.document?.activeElement ?? null;
  await openRoot(root);
  if (current && !current()) return true;
  subagentPort.openSubagent(root, { id: sessionId, environmentId: meta.environmentId }, { from });
  return true;
}

/**
 * A thread brought forward by name (its Needs you row's Open, its toast's title): a subagent shown in its chat place
 * goes back, so its own transcript, and the question or card waiting there, is on screen.
 */
export function bringThreadForward(sessionId: string): void {
  if (subagentPort.shownOf(sessionId)) subagentPort.closeSubagent(sessionId);
}
