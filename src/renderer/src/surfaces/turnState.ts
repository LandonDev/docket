import { createContext, createElement, useContext, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ClockSession } from "../lib/turnClock";
import type { Session } from "../lib/session";
import type { OutcomeSession } from "../lib/turnOutcome";

/** The session slice the transcript needs for timers, error rows and the
 *  watching line of a stripless surface. */
export type TurnSession = ClockSession & OutcomeSession & Partial<Pick<Session, "background" | "activity" | "busyWith">>;

type TurnStore = {
  get: () => TurnSession | null;
  subscribe: (listener: () => void) => () => void;
  set: (next: TurnSession | null) => void;
};

function turnStore(initial: TurnSession | null): TurnStore {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(next) {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

const NO_TURN = turnStore(null);

/** The context holds a store that keeps its identity: a streaming push gives
 *  the session a new object each time, and a context value that changed would
 *  make React walk every mounted row looking for its two readers. */
const TurnStateContext = createContext<TurnStore>(NO_TURN);

/** Hands `value` to the rows below; a new value re-renders only `useTurnState`'s readers. */
export function TurnStateProvider({ value, children }: { value: TurnSession | null; children: ReactNode }) {
  const [store] = useState(() => turnStore(value));
  useLayoutEffect(() => store.set(value), [store, value]);
  return createElement(TurnStateContext.Provider, { value: store }, children);
}

/** Whether the transcript is parking a prompt the person just sent (prompt
 *  to top), asked when a bubble decides its entrance: a parked bubble rides
 *  with the content and rises; a followed one may fly from the field. */
export const ParkPendingContext = createContext<() => boolean>(() => false);

export function useTurnState(): TurnSession | null {
  const store = useContext(TurnStateContext);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
