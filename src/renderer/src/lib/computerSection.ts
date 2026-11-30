import { useMemo, useSyncExternalStore } from "react";
import { treeIds } from "./activity";
import { drawable } from "./computerCue";
import { hasHistory, historyKeys, useComputerHistory, type HistoryKey, type KeyHistory } from "./computerHistory";
import { previewContext, useComputerEntries, type ComputerEntry } from "./computerSessions";
import { sessionStore, useSessionMeta } from "./tcserver/store";

/**
 * What the right panel's Computer section reads for a thread (docs/LAYOUT.md
 * "The right side"): the live sessions of its tree that this desktop can
 * draw, and the journal this Mac keeps for each thread of the tree. The
 * section exists with either; a thread that never used the computer has
 * neither, so no section and no cue. Off a Mac's desktop (the browser, a
 * Linux desktop, a box thread driving another Mac) nothing is drawable and
 * the session's row stays in Activity. It rides the panel's chunk with the
 * journal; the title bar's cue is lib/computerCue.ts, which reads neither.
 */

export { drawable };

export interface ComputerSectionData {
  /** the live sessions this desktop can draw, the one that acted last first */
  entries: ComputerEntry[];
  keys: HistoryKey[];
  histories: Record<string, KeyHistory>;
  /** a drawable live session, or kept steps */
  exists: boolean;
  /** a key's first read is still out: whether the thread kept steps is not known yet */
  loading: boolean;
  live: boolean;
}

/**
 * The ids of a thread's tree, read through a selector: a push for a thread outside it changes no string, so the reader
 * draws again only when its own tree moves (the perf pass's M12: the browser canvas and the Computer section).
 */
function useLiveTree(threadId: string): ReadonlySet<string> {
  const ids = useSyncExternalStore(
    (listener) => sessionStore.onMetaChange(listener),
    () => [...treeIds(threadId, sessionStore.metas())].join("\n"),
  );
  return useMemo(() => new Set(ids ? ids.split("\n") : []), [ids]);
}

export function useComputerSection(threadId: string): ComputerSectionData {
  const meta = useSessionMeta(threadId);
  const host = meta?.environmentId;
  const tree = useLiveTree(threadId);
  const all = useComputerEntries(tree, host);
  const entries = useMemo(() => drawable(all), [all]);
  const keys = useMemo(() => (host ? historyKeys(tree, host, previewContext()) : []), [host, tree]);
  const histories = useComputerHistory(keys);
  return useMemo(
    // a read that failed keeps the section there, with its Retry: a failure is not an empty history
    () => ({
      entries,
      keys,
      histories,
      exists: entries.length > 0 || hasHistory(histories) || Object.values(histories).some((h) => h.status === "failed"),
      loading: keys.some((k) => (histories[k.key]?.status ?? "loading") === "loading"),
      live: entries.length > 0,
    }),
    [entries, histories, keys],
  );
}
