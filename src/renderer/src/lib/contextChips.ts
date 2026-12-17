import type { ContextChip } from "@shared/work";

/**
 * The first paint's end of the composer's chip row (docs/agents/work-canvas.md
 * "The composer's chips"). What a message is about is Work's, and Work is
 * not in the first paint, so the composer asks through this port: Work's
 * chip store (work/canvas/chips.ts) names itself here when its chunk lands
 * and says when a thread's chips change. Until then there are no chips.
 */
export interface ChipPort {
  /** How many chips the thread's composer holds. */
  count(sessionId: string): number;
  /** The chips the composer holds now: what a press that waits (an upload) sends when it goes. */
  snapshot(sessionId: string): readonly ContextChip[];
  /**
   * The composer sent `text`: the message with the chips' lines in it, and the chips are gone. A draft's first chip
   * is kept for its create. `pressed`: the chips of a press that waited; only they go, and a chip added since stays.
   */
  send(sessionId: string, firstSend: boolean, text: string, pressed?: readonly ContextChip[]): string;
  /** Keep the original words and chips available until a first send succeeds. */
  submittedText?(sessionId: string): string | undefined;
  settleSend?(sessionId: string, created: boolean): void;
  /** What `session.create` says the new thread is about, until the thread exists. */
  about(sessionId: string): ContextChip | undefined;
}

let port: ChipPort | null = null;
const listeners = new Set<() => void>();

export const chipPort = {
  get: (): ChipPort | null => port,
  set(next: ChipPort | null): void {
    port = next;
    chipPort.changed();
  },
  changed(): void {
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
