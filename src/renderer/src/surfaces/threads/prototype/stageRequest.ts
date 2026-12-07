import { useEffect } from "react";

/**
 * A look someone asked to see on its thread's stage (a press on a look in
 * the Prototypes place opens its thread at that look). The thread's view
 * takes it: as it mounts, or at once when it is already drawn (a tab kept
 * behind another, the board parked under a page). One a thread, the newest,
 * and only for a few seconds: a thread that never opened does not put the
 * look on the stage at some later visit.
 */
const ASK_MS = 10_000;
const asked = new Map<string, { lookId: string; at: number }>();
const listeners = new Set<(sessionId: string) => void>();

export function requestLookStage(sessionId: string, lookId: string): void {
  asked.set(sessionId, { lookId, at: Date.now() });
  for (const listener of [...listeners]) listener(sessionId);
}

/** The look asked for on this thread's stage, taken; null when none waits or it has grown old. */
export function takeLookStage(sessionId: string): string | null {
  const ask = asked.get(sessionId);
  asked.delete(sessionId);
  return ask && Date.now() - ask.at <= ASK_MS ? ask.lookId : null;
}

/** A drawn view's hold on its thread's requests: `onTake` runs with each look asked for while it is mounted. */
export function useLookStageRequests(sessionId: string, onTake: (lookId: string) => void): void {
  useEffect(() => {
    const listener = (id: string): void => {
      if (id !== sessionId) return;
      const lookId = takeLookStage(sessionId);
      if (lookId) onTake(lookId);
    };
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, [sessionId, onTake]);
}

/** Test seam: forget every request. */
export function resetLookStageRequests(): void {
  asked.clear();
}
