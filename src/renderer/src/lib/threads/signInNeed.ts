import { useSyncExternalStore } from "react";

/**
 * The threads whose sign-in waits on his card on this computer (docs/agents/browser.md "Sign in with 1Password"): a
 * thread's need like any other, so its row takes the amber mark and says "Sign-in waits", and the line above its
 * composer says the same with Show. One Docket's browser pane fills it from main's push and says how Show seats the
 * band (oneDocket/features/browser/index.ts); in the old layout it stays empty and nothing reads differently.
 */

let ids: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export const SIGN_IN_WAITS = "Sign-in waits";

export const signInNeed = {
  /** The pane's press: the thread's page with its band, beside it, in view. */
  show: null as ((threadId: string) => void) | null,
  set(next: Iterable<string>): void {
    const set = new Set(next);
    if (set.size === ids.size && [...set].every((id) => ids.has(id))) return;
    ids = set;
    for (const fn of listeners) fn();
  },
  has: (threadId: string): boolean => ids.has(threadId),
  ids: (): ReadonlySet<string> => ids,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

/** Whether a thread's sign-in waits on his card. */
export function useSignInNeed(threadId: string | null): boolean {
  return useSyncExternalStore(signInNeed.subscribe, () => !!threadId && ids.has(threadId), () => false);
}
