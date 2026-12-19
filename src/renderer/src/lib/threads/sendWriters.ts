/**
 * The sessions whose held items wait on him, set by the Outbox's store with its count. A thread asks here, in the main
 * bundle, whether its tree holds one (`useHoldsSend`, agents.ts), so a thread that holds none loads nothing of Work.
 */
let writers: readonly string[] = [];
const readers = new Set<() => void>();
let wanted: (() => void) | null = null;

export const sendWriters = {
  get: (): readonly string[] => writers,
  /** The same list set again tells no reader. */
  set(next: readonly string[]): void {
    if (next.length === writers.length && next.every((id, i) => id === writers[i])) return;
    writers = next;
    for (const reader of readers) reader();
  },
  /**
   * A thread on screen reads the writers. While one does, the Outbox's store keeps its lists current as it does for a
   * reader of its own, and it reads what went stale when the first one comes: a send held a moment ago is known here.
   */
  subscribe(reader: () => void): () => void {
    const first = readers.size === 0;
    readers.add(reader);
    if (first) wanted?.();
    return () => void readers.delete(reader);
  },
  watched: (): boolean => readers.size > 0,
  /** The Outbox's store says here what the first reader starts. */
  onWanted: (fn: (() => void) | null): void => void (wanted = fn),
  /** Tests: no writers and no readers; what the store asked for stands. */
  reset(): void {
    writers = [];
    readers.clear();
  },
};
