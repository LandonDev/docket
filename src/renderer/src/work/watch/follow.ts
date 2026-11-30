import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { WorkingThing } from "@shared/work/working";
import { DUR, EASE_OUT } from "../../lib/ease";
import { watchShown, type WatchState } from "./watchSeat";

/**
 * Follow in a subagent's view (docs/agents/work-subagent-file.md "Follow"), as the Computer section follows its live
 * end: the pane shows where the subagent is until he scrolls, clicks or types in the file, and one press rejoins.
 * Dwell needs when each thing was last written; that comes through one small clock the touches store sets
 * (`setWriteClock`), so this file reads no wire. Until a clock is set nothing has been written, and the pane shows the
 * newest thing at once.
 */

export interface WriteClock {
  /** When `by` last wrote the thing `ref` names, epoch ms; null when it has not. */
  lastWriteAt(by: string, ref: string): number | null;
  /** Called when any time moves. */
  subscribe(listener: () => void): () => void;
}

const NONE: WriteClock = { lastWriteAt: () => null, subscribe: () => () => undefined };
let clock: WriteClock = NONE;
const clockListeners = new Set<() => void>();

/** The touches store's clock, or null to take it back. */
export function setWriteClock(next: WriteClock | null): void {
  clock = next ?? NONE;
  for (const listener of clockListeners) listener();
}

/** The clock in use, followed as the touches store sets it. */
const useClock = (): WriteClock =>
  useSyncExternalStore(
    (listener) => (clockListeners.add(listener), () => clockListeners.delete(listener)),
    () => clock,
  );

/**
 * The ref a following or left view shows now. A dwell that holds the shown thing asks again when its five seconds end,
 * one timer for the view; nothing polls. A write renders the view only when it changes what shows or starts or ends a
 * hold: one that only stretches a hold is met by the timer, which asks again and waits on.
 */
export function useWatchShown(state: WatchState | null, things: readonly WorkingThing[]): string | null {
  const current = useClock();
  const [, setWake] = useState(0);
  const answer = state ? watchShown(state, things, (ref) => current.lastWriteAt(state.child, ref), Date.now()) : { show: null, wait: null };
  const seen = useRef({ state, things, answer });
  useEffect(() => {
    seen.current = { state, things, answer };
  });
  useEffect(
    () =>
      current.subscribe(() => {
        const { state: now, things: listed, answer: was } = seen.current;
        if (!now) return;
        const next = watchShown(now, listed, (ref) => current.lastWriteAt(now.child, ref), Date.now());
        if (next.show !== was.show || (next.wait === null) !== (was.wait === null)) setWake((n) => n + 1);
      }),
    [current],
  );
  useEffect(() => {
    if (answer.wait === null) return;
    const timer = setTimeout(() => setWake((n) => n + 1), answer.wait);
    return () => clearTimeout(timer);
  }, [answer.wait, answer.show]);
  return answer.show;
}

/** How a rejoin travels to the live place: `DUR.drawer` on `EASE_OUT`, at once under reduced motion (`data-motion`). */
export function rejoinGlide(): { duration: number; ease: typeof EASE_OUT } {
  const reduced = globalThis.document?.documentElement.dataset.motion === "reduced";
  return { duration: reduced ? 0 : DUR.drawer, ease: EASE_OUT };
}

const rejoinListeners = new Map<string, Set<() => void>>();

/** A kind's body that can bring the live place into view hears each rejoin of its pane (the seat's id). Returns its off. */
export function onRejoin(paneId: string, listener: () => void): () => void {
  const set = rejoinListeners.get(paneId) ?? new Set<() => void>();
  rejoinListeners.set(paneId, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) rejoinListeners.delete(paneId);
  };
}

/** The seat's word that the view rejoined. */
export function rejoined(paneId: string): void {
  for (const listener of rejoinListeners.get(paneId) ?? []) listener();
}
