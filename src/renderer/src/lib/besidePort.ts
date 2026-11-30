/**
 * Open beside chat…'s doors (docs/agents/work-canvas.md "Open beside chat"). All of it the first paint holds: it
 * imports nothing, and App mounts the pickers' chunk when asked.
 *
 *   openBesidePicker(sessionId)            the one picker over a job's things, for an existing Work thread: the File
 *                                          menu's row and its key, the canvas pane's ⋯, the composer's +
 *   openChatPicker({ workspaceId, … })     the other way: a file of the job sent to one of its chats, from Files, Work
 *                                          search and the Forms view
 */

/** A thing of a job, by the source Files and Work search name it with (a `CanvasSource`, kept loose here). */
export interface BesideThing {
  workspaceId: string;
  ref: unknown;
  name: string;
}

export type BesideAsk = { sessionId: string } | { thing: BesideThing };
type Listener = (ask: BesideAsk) => void;
const listeners = new Set<Listener>();

const tell = (ask: BesideAsk): void => {
  for (const listener of [...listeners]) listener(ask);
};

export const openBesidePicker = (sessionId: string): void => tell({ sessionId });
export const openChatPicker = (thing: BesideThing): void => tell({ thing });

/** Returns its off. */
export function onBesidePicker(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
