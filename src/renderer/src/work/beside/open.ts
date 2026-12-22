import type { CanvasItem, CanvasSource } from "@shared/work";
import { loadToast } from "../../components/ui/toaster";
import { registry } from "../../lib/connection";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceIdOf, workspaceStore } from "../../lib/tcserver/workspaces";
import { isJobThread, isWorkThread } from "../../lib/workRow";
import { jobWorkspaceIdOf } from "../mail/threadJob";
import { workErrorWords } from "../../lib/workErrorWords";
import { openItem, showOpened } from "../canvas/store";
import type { BesideTarget } from "./model";

/**
 * The open behind every way he puts a thing beside an existing Work thread (docs/agents/work-canvas.md "Open beside
 * chat"): the picker, Files' and Work search's Open beside a chat…, a chip in the transcript. An item of the thread's
 * own opens again by its id; anything else goes to the thread's host as `work.files.toThread`, which seats it as
 * Files does, a copy for another computer's file. The thread is told nothing and no turn starts: the item is in its
 * pane, where the composer's `@` offers it.
 */

/** Where an open goes: the thread, its host and its job. */
export interface BesideAt {
  environmentId: string;
  sessionId: string;
  workspaceId: string;
}

/** An existing thread that carries a job, in its folder or in a repo, as this window knows it; null for a draft, any other thread or a Work Chat. A subagent's items show in its root thread's pane (the host's `paneOf`). */
export function besideAtOf(sessionId: string): BesideAt | null {
  const meta = sessionStore.metaOf(sessionId);
  if (!meta) return null;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const workspaceId = isJobThread(meta) && !isWorkThread(meta) ? jobWorkspaceIdOf(meta, projects) : workspaceIdOf(meta, projects, workspaces);
  const workspace = workspaceId ? workspaces.find((w) => w.id === workspaceId && w.kind === "work") : undefined;
  return workspace ? { environmentId: meta.environmentId, sessionId, workspaceId: workspace.id } : null;
}

export async function openInThread(at: BesideAt, target: BesideTarget): Promise<CanvasItem> {
  if ("itemId" in target) return openItem(at.environmentId, at.sessionId, { itemId: target.itemId });
  const { item } = await registry.linkOf(at.environmentId).request<{ item: CanvasItem }>("work.files.toThread", { workspaceId: at.workspaceId, sessionId: at.sessionId, ref: target.ref, name: target.name });
  showOpened(item.sessionId, item);
  return item;
}

/** The host's words for a file no kind of a thread shows (work/files/handle.ts `noThreadViewer`). */
const NO_VIEWER = / has no viewer beside a chat\./;

/** `openInThread`, its one failure a toast in his words; a file only Files shows offers Open in Files. */
export async function openBeside(at: BesideAt, target: BesideTarget, name: string): Promise<boolean> {
  try {
    await openInThread(at, target);
    return true;
  } catch (error) {
    const toast = await loadToast();
    const message = error instanceof Error ? error.message : "";
    if ("ref" in target && NO_VIEWER.test(message)) {
      const workspace = { id: at.workspaceId, environmentId: at.environmentId };
      const ref: CanvasSource = target.ref;
      toast(`${name} has no viewer beside a chat`, { action: { label: "Open in Files", onClick: () => void import("../files/openFrom").then((m) => m.openInFiles(workspace, { ref, name })) } });
    } else toast.error(`Couldn't open ${name} beside the chat`, { description: workErrorWords(error) || undefined });
    return false;
  }
}
