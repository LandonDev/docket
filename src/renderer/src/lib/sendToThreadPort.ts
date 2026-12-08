/**
 * The door to "Send to thread…" and "Report to Docket" (docs/agents/send-to-thread.md):
 * how a message's menu, a closing line and Settings open the one picker. All of it that
 * the first paint holds: it imports nothing. App hears it and mounts the picker's chunk.
 *
 *   openSendToThread({ kind: "send", source })     pick a thread, add a line, send
 *   openSendToThread({ kind: "report", source })   to the master that takes reports (asks which, the first time)
 *   openSendToThread({ kind: "target" })           Settings: pick that master
 */

/** The message that goes: its thread, its row in that thread's log when the window knows it, its words and who wrote it
 *  there (absent: not recorded, a row from before rows said). `whole`: the words are a whole reply of several rows (a closing line's), `seq` its last: they go as given. */
export type ForwardSource = { sessionId: string; seq?: number; text: string; wrote?: "person" | "thread"; whole?: boolean; files?: string[]; forward?: boolean };

/** A send that failed, opened again where it was: the thread he picked and the line he wrote. */
export type SendAgain = { targetId: string; words: string };

export type SendToThreadAsk = { kind: "send" | "report"; source: ForwardSource; again?: SendAgain } | { kind: "target" };

type Listener = (ask: SendToThreadAsk) => void;
const listeners = new Set<Listener>();

export function openSendToThread(ask: SendToThreadAsk): void {
  for (const listener of [...listeners]) listener(ask);
}

/** Returns its off. */
export function onSendToThread(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
