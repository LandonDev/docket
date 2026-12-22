import type { RaisedItem } from "../../lib/threads/needLinePort";

/**
 * The items a master raised (`needs_you`) that he has put away in this window, ahead of their host's word: a press
 * of Clear or Dismiss takes the item off every place at once, and a refusal brings it back (features/clearNeed.tsx).
 * The record is the host's: `batch.clearNeed` drops the item there, and every window hears it. A mark is kept for
 * the window's life, since the host's word can come late; it names one raising (`at`), so the same thing raised
 * again shows.
 */
export const raisedKey = (masterId: string, item: RaisedItem): string => `${masterId}\0${item.id}\0${item.at}`;

let gone: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function put(next: ReadonlySet<string>): void {
  gone = next;
  for (const listener of [...listeners]) listener();
}

export const raised = {
  gone: (): ReadonlySet<string> => gone,
  hide(keys: readonly string[]): void {
    if (keys.length > 0) put(new Set([...gone, ...keys]));
  },
  restore(keys: readonly string[]): void {
    if (keys.length > 0) put(new Set([...gone].filter((key) => !keys.includes(key))));
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
