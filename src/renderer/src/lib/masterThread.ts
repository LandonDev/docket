import { useSyncExternalStore } from "react";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";

/** Is this session a master thread (CLAUDE.md "Master threads")? The flag
 *  lives on the session row; a project may have any number of masters. */
export function isMasterThread(session: { isMaster?: boolean | null }): boolean {
  return !!session.isMaster;
}

/** The ids of every master the store knows, sorted so an unchanged set compares equal. */
export function masterIdsOf(metas: readonly Pick<SessionMeta, "id" | "isMaster">[]): string[] {
  return metas
    .filter((m) => m.isMaster)
    .map((m) => m.id)
    .sort();
}

/** One answer for each list of metas, shared by every reader and every draw: each once went through all the rows itself. */
const answers = new WeakMap<readonly SessionMeta[], ReadonlySet<string>>();
let last: { key: string; set: ReadonlySet<string> } = { key: "", set: new Set() };
const subscribe = (notify: () => void) => sessionStore.onMetaChange(notify);

/** The masters now, the same set while none was pinned or unpinned. */
export function masterIdsNow(): ReadonlySet<string> {
  const metas = sessionStore.metas();
  const known = answers.get(metas);
  if (known) return known;
  const ids = masterIdsOf(metas);
  const key = ids.join("\n");
  if (key !== last.key) last = { key, set: new Set(ids) };
  answers.set(metas, last.set);
  return last.set;
}

/** The masters as a set, the same object while none was pinned or unpinned. */
export function useMasterIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, masterIdsNow);
}

/** The menu's verb for the pin: a master may stop being one. */
export function masterMenuLabel(master: boolean): string {
  return master ? "Remove as master" : "Make master thread";
}
