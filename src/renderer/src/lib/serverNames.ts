import { useEffect, useState } from "react";
import { defineChunk } from "./lazyChunk";

/** His servers as a message and a menu name them (docs/agents/servers.md "9. Terminals in threads"). The composer reads this, so it paints with it; the store of them loads at the first ask. */

/** A server as a picker lists it. */
export interface ServerName {
  id: string;
  name: string;
  /** `deploy@10.0.0.4` */
  login: string;
}
const NO_NAMES: readonly ServerName[] = [];
const chunk = defineChunk("servers", () => import("./servers"));
/** Kept by its words, so a push that moves no name renders nothing. */
let last: { key: string; names: readonly ServerName[] } = { key: "[]", names: NO_NAMES };
function read(module: typeof import("./servers") | null): readonly ServerName[] | null {
  const kept = module?.servers.store.getState();
  if (!kept?.state && !kept?.refused) return null;
  const names = (kept.state?.servers ?? []).map((s) => ({ id: s.id, name: s.name, login: `${s.user}@${s.host}` }));
  const key = JSON.stringify(names);
  if (key !== last.key) last = { key, names };
  if (kept.state) rememberAny(names.length > 0);
  return last.names;
}
/** Their names alone, for the composer. Null until home has answered, and while not `on`, which loads and asks nothing. */
export function useServerNames(on: boolean): readonly ServerName[] | null {
  const [names, setNames] = useState(() => (on ? read(chunk.loaded()) : null));
  useEffect(() => {
    if (!on) return;
    let off: (() => void) | null = null;
    let left = false;
    void chunk.load().then((module) => {
      if (left) return;
      module.servers.start();
      const take = (): void => setNames(read(module));
      take();
      off = module.servers.store.subscribe(take);
      // a chunk that did not load is asked for again by the next opening
    }, () => {});
    return () => {
      left = true;
      off?.();
    };
  }, [on]);
  return on ? names : null;
}

/** The names that hold what he typed, those that start with it first. */
export function rankServers(names: readonly ServerName[], query: string, max = 5): ServerName[] {
  const q = query.toLowerCase();
  const start = (s: ServerName): number => (s.name.toLowerCase().startsWith(q) ? 0 : 1);
  return names
    .filter((s) => s.name.toLowerCase().includes(q) || s.login.toLowerCase().includes(q))
    .sort((a, b) => start(a) - start(b))
    .slice(0, max);
}
/** A server in a message, as an agent's tools take it: by its name. A name of several words stands without the mark, which ends at a space. */
export const serverMention = (name: string): string => (/\s/.test(name) ? name : `@${name}`);

/** Whether he had any server when this window last looked, so a menu has its row at once without asking home. */
const ANY_KEY = "docket.servers.any";
export function hadServers(): boolean {
  try {
    return localStorage.getItem(ANY_KEY) === "1";
  } catch {
    return false;
  }
}
export function rememberAny(any: boolean): void {
  try {
    if (any) localStorage.setItem(ANY_KEY, "1");
    else localStorage.removeItem(ANY_KEY);
  } catch {
    // no storage: the `@` list still finds them
  }
}
