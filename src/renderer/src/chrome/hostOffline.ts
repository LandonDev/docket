import { useSyncExternalStore } from "react";
import { hostWords, takesWork } from "@shared/hostState";
import { registry } from "../lib/connection/registry";
import { hostFactsStore } from "../lib/hostFacts";
import { hostStateNow } from "../lib/hostState";
import type { MenuRow } from "./menuRows";

/** A computer that cannot take work now, by its one state (lib/hostState.ts): offline, asleep, trying past the
 *  link's grace, signed out. */
const away = (id: string): boolean => {
  const state = hostStateNow(id);
  return state ? !takesWork(state.link) : registry.statusOf(id).transport !== "open";
};

/**
 * The offline tint's rule: with two or more hosts registered, a row whose
 * every host cannot take work (its one state: offline, asleep, reconnecting,
 * signed out) is dimmed (`opacity-50`, `data-host-offline`), as the master
 * board's rows are. One host never tints: its rows are all there is. Reads a
 * boolean, so a move re-renders only the rows it flips.
 */
export function hostsOffline(hosts: readonly (string | undefined)[]): boolean {
  const known = hosts.filter((id): id is string => !!id);
  if (known.length === 0 || registry.environmentsSnapshot().length < 2) return false;
  return known.every(away);
}

const subscribeAll = (fn: () => void): (() => void) => {
  const offRegistry = registry.subscribe(fn);
  const offFacts = hostFactsStore.subscribe(fn);
  return () => {
    offRegistry();
    offFacts();
  };
};

export function useHostsOffline(hosts: readonly (string | undefined)[]): boolean {
  const key = hosts.join("\n");
  return useSyncExternalStore(subscribeAll, () => hostsOffline(key.split("\n")));
}

/**
 * Why a row's host verbs are held (docs/DESIGN.md "Loading and empty states": no control the host would refuse),
 * read when a menu opens: the first host's state as a sentence (`hostWords`) while every host of the row cannot take
 * work (a drop past the 1.5 s grace, a refused key, a stopped host, one the box says is gone or asleep), else null.
 * Unlike the tint, one host counts: with the only host away every verb would be refused.
 */
export function hostsHeld(hosts: readonly (string | undefined)[]): string | null {
  // A host the registry does not hold is no host this window links to: nothing is held on a guess.
  const known = hosts.filter((id): id is string => !!id && !!registry.environment(id));
  const states = known.map((id) => hostStateNow(id));
  if (known.length === 0 || states.some((s) => !s || takesWork(s.link))) return null;
  return hostWords(states[0]!).sentence;
}

/** Menu rows with every verb but `keep` held: disabled, the host's state their reason. */
export function heldRows(rows: MenuRow[], reason: string | null, keep: ReadonlySet<string> = new Set()): MenuRow[] {
  if (!reason) return rows;
  return rows.map((row) => ((row.kind === "item" || row.kind === "sub") && !keep.has(row.id) ? { ...row, disabled: true, reason } : row));
}
