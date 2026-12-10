import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { hostState, hostWords, type HostState } from "@shared/hostState";
import type { HostEntry, HostFacts } from "@shared/hostFacts";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { degradedNow, downSinceOf, ownLinkOf, useEnvironmentDegraded, useGraceEnd, type Degraded } from "./connection/degraded";
import { useEnvironmentStatuses, useEnvironments } from "./connection/status";
import { ensureHostFeed, hostFactsStore } from "./hostFacts";
import { platformOf, useHostPlatform } from "./hostPlatform";

/**
 * A computer's one state in this window (src/shared/hostState.ts; plan-CX-KHTVYn5-u "Status: one state, every
 * surface"): the box's presence and facts for every computer it lists, this window's own link for the box (and for
 * any computer it links to itself). Read by id, the registry's id for the computer. A `hosts` push re-renders the rows
 * of the computer it names and nothing else: a reader selects that computer's entry and facts alone.
 */

type Store = ReturnType<typeof hostFactsStore.getState>;

/** The box's entry for a computer: the first other link that lists it. Never the computer's own link's (that one is
 *  its own row, whose link is up by definition). */
function presenceOf(s: Store, id: string): HostEntry | undefined {
  const envId = s.ids[id] ?? id;
  for (const [linkId, rows] of Object.entries(s.rows)) if (linkId !== id && rows[envId]) return rows[envId];
  return undefined;
}

/** What the computer said of itself over its own link, else what the box passed on. */
const factsOf = (s: Store, id: string): HostFacts | undefined => s.facts[id] ?? presenceOf(s, id)?.facts;

const online = (): boolean => typeof navigator === "undefined" || navigator.onLine !== false;

function fold(id: string, name: string, platform: string | undefined, own: ReturnType<typeof ownLinkOf>, entry: HostEntry | undefined, facts: HostFacts | undefined): HostState {
  return hostState({
    id,
    name,
    own: id === LOCAL_ENVIRONMENT_ID,
    ...(platform ? { platform } : {}),
    link: own,
    ...(entry ? { presence: entry } : {}),
    ...(facts ? { facts } : {}),
    online: online(),
  });
}

/** One computer's state, live. Null for a computer this window does not hold. */
export function useHostState(id: string | null | undefined): HostState | null {
  return useHostStateWith(id, useEnvironmentDegraded(id ?? ""));
}

/** `useHostState` for a reader that already holds the link's grace-held state (the line over the composer): one
 *  subscription to the link, not two. */
export function useHostStateWith(id: string | null | undefined, degraded: Degraded | null): HostState | null {
  useEffect(ensureHostFeed, []);
  const key = id ?? "";
  const environment = useEnvironments().find((e) => e.id === key);
  const platform = useHostPlatform(key || undefined);
  const entry = useStore(hostFactsStore, (s) => presenceOf(s, key));
  const facts = useStore(hostFactsStore, (s) => factsOf(s, key));
  const since = degraded ? downSinceOf(key) : null;
  return useMemo(
    () => (environment ? fold(key, environment.name, platform, ownLinkOf(degraded, since), entry, facts) : null),
    [key, environment, platform, degraded, since, entry, facts],
  );
}

/** A computer's state read once, outside React (a menu as it opens, a held control's reason). */
export function hostStateNow(id: string): HostState | null {
  const environment = registry.environment(id);
  if (!environment) return null;
  const s = hostFactsStore.getState();
  const degraded = degradedNow(id);
  return fold(id, environment.name, platformOf(id), ownLinkOf(degraded, degraded ? downSinceOf(id) : null), presenceOf(s, id), factsOf(s, id));
}

/** Every computer the window holds, in registry order; re-read when any link, entry or fact moves. For a list that
 *  shows them all at once (the composer's picker). */
export function useHostStates(): HostState[] {
  useEffect(ensureHostFeed, []);
  const environments = useEnvironments();
  const store = useStore(hostFactsStore);
  const statuses = useEnvironmentStatuses();
  // A link still inside its grace is read again when it leaves it.
  const graceEnded = useGraceEnd(environments.map((e) => e.id));
  return statesOf(environments, store, statuses, graceEnded);
}

/** Each environment's state. The store, the statuses and the grace count are what `hostStateNow` reads: passed in,
 *  a memo over this call (the React Compiler's) is read again whenever one of them moves. */
function statesOf(environments: readonly { id: string }[], _store: unknown, _statuses: unknown, _grace: number): HostState[] {
  return environments.map((e) => hostStateNow(e.id)).filter((h): h is HostState => h !== null);
}

const subscribeAll = (fn: () => void): (() => void) => {
  const offRegistry = registry.subscribe(fn);
  const offFacts = hostFactsStore.subscribe(fn);
  return () => {
    offRegistry();
    offFacts();
  };
};

/** What a computer's glyph or chip says on hover: its name while it is simply online, else its state as a sentence
 *  ("Mac mini is asleep", "The box no longer lets this computer in"). Null for a computer the window does not hold. */
export function hostLabel(id: string): string | null {
  const state = hostStateNow(id);
  if (!state) return null;
  return state.link.is === "online" && (state.own || !state.at) ? state.name : hostWords(state).sentence;
}

/** `hostLabel`, live: a row re-renders only when its words change. */
export function useHostLabel(id: string | null | undefined): string | null {
  useEffect(ensureHostFeed, []);
  return useSyncExternalStore(subscribeAll, () => (id ? hostLabel(id) : null));
}
