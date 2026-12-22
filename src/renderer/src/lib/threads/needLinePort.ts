// What a layout may add to the line above a thread's composer (surfaces/threads/NeedLine.tsx):
// which needs he has put away by hand, and the control that puts one away. Empty, the line is
// as it always was: every waiting agent and every waiting send, with Open alone. With the adds
// the line also names the thread's own need (its question, its failed turn, its stop), as its
// row does, and stays while a Work thread's head lists the held items.
import { useSyncExternalStore, type ComponentType } from "react";
import type { NeedsYou } from "@shared/contract-batch";
import type { SessionMeta } from "../tcserver/types";

/** One need the line names: a thread that asks, failed or stopped (the open one, or an agent
 *  under it), or a waiting send by its writer and its id (`<at>:<id>`). */
export type LineNeed = { sessionId: string; send?: string };

/** An item a master raised (`needs_you`), by its id and when it was raised. */
export type RaisedItem = Pick<NeedsYou, "id" | "at">;

/** What a thread itself needs: an answer or an approval, a failed turn, a stopped one. */
export type OwnNeed = "asks" | "failed" | "stopped";

export type NeedLineAdds = {
  /** The open thread's own need by its row's rule, or none: none too once he has put it away, its status unmoved since. */
  ownNeed: (meta: SessionMeta) => OwnNeed | null;
  /** An agent's ask he has put away: left out of the line's words. */
  askQuiet: (asker: SessionMeta) => boolean;
  /** A waiting send he has put away: left out of the line's words. */
  sendQuiet: (writerId: string, sendId: string) => boolean;
  /** Drawn at the line's right, before its act: puts away the needs the line names. Always drawn:
   *  where this window may not clear, it is off and says why. */
  Clear: ComponentType<{ needs: readonly LineNeed[]; title: string }>;
  /** The open thread's need at the top of its pane, first of the alert rows (chrome/ThreadBanners.tsx): while it
   *  holds a thread (`needTop`), that thread's composer line says none of it. */
  Top?: ComponentType<{ sessionId: string; onOpen: (sessionId: string) => void }>;
  /** The items his masters raised, on a master's board as on every row: the ones he put away in this window, and the
   *  board's Dismiss, whose item goes at the press and comes back with the host's words if refused. */
  raised?: {
    subscribe: (listener: () => void) => () => void;
    gone: () => ReadonlySet<string>;
    has: (gone: ReadonlySet<string>, masterId: string, item: RaisedItem) => boolean;
    clear: (masterId: string, item: RaisedItem) => void;
  };
};

export const needLinePort: { adds: NeedLineAdds | null } = { adds: null };

// The threads whose need the top of the pane says, each held by the row that says it: their composer line goes quiet.
const tops = new Map<string, number>();
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((listener) => listener());

export const needTop = {
  /** The top says this thread's need from now until the returned release. */
  hold(sessionId: string): () => void {
    tops.set(sessionId, (tops.get(sessionId) ?? 0) + 1);
    emit();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const left = (tops.get(sessionId) ?? 1) - 1;
      if (left > 0) tops.set(sessionId, left);
      else tops.delete(sessionId);
      emit();
    };
  },
  has: (sessionId: string): boolean => tops.has(sessionId),
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Whether the top of the pane says this thread's need, so its composer line need not. */
export function useNeedAtTop(sessionId: string | null): boolean {
  return useSyncExternalStore(needTop.subscribe, () => (sessionId ? needTop.has(sessionId) : false));
}
