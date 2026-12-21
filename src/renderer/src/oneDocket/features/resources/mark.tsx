import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { UnreadMark } from "../../../components/ui/status";
import { useDocumentVisible, usePaneVisible } from "../../../hooks/paneVisibility";
import { metasWhere } from "../../../lib/tcserver/metaSelect";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { useSessionMetaValue } from "../../../lib/tcserver/store";
import { keepResourcesSeen, resourcesSeenTo } from "../master/faceMemory";
import { masterAsks } from "./houses";
import { askOne } from "./useMade";

/**
 * What a master's Resources hold that he has not seen (docs/agents/one-docket.md "The master page"): the Resources
 * tab's dot, the same dot on the pane's fold control, and the face's own re-read.
 *
 * One rule for seen: he had the Resources face before him (the pane open on it, the page shown) once the hosts had
 * said what the master holds. The mark is how far he saw: the time the newest resource was made, kept in this
 * window's return record (faceMemory.ts), so it holds across a restart. That record is this window's and does not
 * go to his other computers; what does go is the host's own mark that he opened a resource (`MadeRow.seen`), and a
 * resource opened anywhere raises no dot anywhere. A master this window never looked at starts seen, so nothing old
 * raises a dot. A resource made while he looks is read into the list at once (`again`) and is seen.
 *
 * No host pushes a new resource. The tab asks each of the master's computers for the newest ones when it mounts,
 * when a thread of the batch starts or ends a turn, when he opens the face and when the page comes back in view,
 * never on a timer. So a resource made mid-turn can raise the dot only at the next of those.
 */
type News = { newest: number | null; seenTo: number | null; newer: number };
const NONE: News = { newest: null, seenTo: null, newer: 0 };
const held = new Map<string, News>();
/** When each master's hosts were last asked: the narrow page mounts two rows of tabs, and they ask once. */
const asked = new Map<string, number>();
const listeners = new Set<() => void>();
const keyOf = (environmentId: string, masterId: string): string => `${environmentId}\n${masterId}`;
const subscribe = (listener: () => void): (() => void) => (listeners.add(listener), () => void listeners.delete(listener));
const put = (key: string, next: News): void => {
  held.set(key, next);
  for (const listener of listeners) listener();
};

/** Whether what the master holds is past what he saw. */
export const unseenResource = (news: Pick<News, "newest" | "seenTo">): boolean => news.newest !== null && news.seenTo !== null && news.newest > news.seenTo;

/**
 * The hosts' answer into the record: `newest` is the latest time any resource was made, `front` whether he has the
 * face before him now. Returns the record and the seen mark to keep, if it moved. A first answer with no mark kept
 * starts seen; in front, the mark follows; a later, newer resource counts once in `newer`, for the face's re-read.
 */
export function takeNewest(prev: News, kept: number | null, newest: number, front: boolean): { news: News; keep: number | null } {
  const before = prev.seenTo ?? kept;
  const seenTo = before === null || front ? Math.max(before ?? 0, newest) : before;
  const newer = prev.newest !== null && newest > prev.newest ? prev.newer + 1 : prev.newer;
  return { news: { newest: Math.max(prev.newest ?? 0, newest), seenTo, newer }, keep: seenTo !== before ? seenTo : null };
}

/** Forget what the window learned: tests. */
export function resetResourceNews(): void {
  held.clear();
  asked.clear();
  for (const listener of listeners) listener();
}

function useNews(masterId: string, environmentId: string): News {
  const key = keyOf(environmentId, masterId);
  return useSyncExternalStore(subscribe, () => held.get(key) ?? NONE);
}

/** How many times a newer resource was learned of since this window first asked: the face reads its list again on each. */
export const useNewerResources = (masterId: string, environmentId: string): number => useNews(masterId, environmentId).newer;

/** A quiet stretch after the last change before the hosts are asked again, and the least time between two asks. */
const SETTLE_MS = 1_500;
const GAP_MS = 15_000;

/**
 * The time the newest of these rows was made; 0 with none. A resource he has opened counts for nothing here: the
 * host keeps that mark with the resource (`MadeRow.seen`, set when he opens it), so one opened on another computer
 * of his raises no dot on this one.
 */
export const newestMade = (rows: readonly { madeAt: number; seen?: boolean }[]): number => rows.reduce((max, row) => (row.seen ? max : Math.max(max, row.madeAt)), 0);

type Member = { id: string; masterId?: string | null; environmentId: string; status: string };

/** The master and its batch as one string: each thread's computer and status. A turn that starts or ends changes it. */
export const batchKey = (metas: readonly Member[], masterId: string): string =>
  metas
    .filter((m) => m.id === masterId || m.masterId === masterId)
    .map((m) => `${m.environmentId} ${m.id} ${m.status}`)
    .sort()
    .join("\n");

/** The computers a batch key names. */
export const hostsOf = (key: string): string[] => [...new Set(key.split("\n").filter(Boolean).map((line) => line.split(" ")[0]!))];

/**
 * The Resources tab's sign, drawn in the tab's glyph slot (MasterPage.tsx `GlyphSlot`, `SideFace.Mark`): the kit's dot while the master holds a
 * resource he has not seen, said in the tab's name. It is also the one asker: mounted with the tabs, it asks the
 * hosts and keeps the record the fold control's dot and the face read.
 */
export function ResourcesMark({ masterId, environmentId, front }: { masterId: string; environmentId: string; front: boolean }) {
  const key = keyOf(environmentId, masterId);
  // The key the page keeps the face he left under (MasterView: the master's own workspace, empty for a master that
  // lives in a project): the seen mark stands beside it.
  const workspaceId = useSessionMetaValue(masterId, (meta) => meta.workspaceId ?? "") ?? "";
  // The master's computers, and each turn's start and end in its batch, as one string: a change of it is the signal.
  // Combine `metasWhere` (O(1) changed-id filter) with `batchKey` (string equality) so unrelated pushes skip the scan
  // AND streaming pushes inside the batch skip re-rendering the mark when no member's status changed.
  const batchSelector = useMemo(() => {
    const narrow = metasWhere((meta: SessionMeta) => meta.id === masterId || meta.masterId === masterId);
    let lastMetas: SessionMeta[] | null = null;
    let lastKey = "";
    return {
      subscribe: narrow.subscribe,
      read: () => {
        const next = narrow.read();
        if (next === lastMetas) return lastKey;
        lastMetas = next;
        lastKey = batchKey(next, masterId);
        return lastKey;
      },
    };
  }, [masterId]);
  const batch = useSyncExternalStore(batchSelector.subscribe, batchSelector.read);
  const pane = usePaneVisible();
  const page = useDocumentVisible();
  const shown = pane && page;
  const before = front && shown;
  const news = useNews(masterId, environmentId);
  // What an ask sends and what its answer reads when it lands.
  const now = useRef({ key, before, batch, workspaceId });
  useEffect(() => {
    now.current = { key, before, batch, workspaceId };
  });

  const ask = useCallback((fresh = false): void => {
    const from = now.current;
    const at = Date.now();
    // Two signals in one moment (the page mounts with the face in front) are one ask.
    if (at - (asked.get(from.key) ?? 0) < 500) return;
    asked.set(from.key, at);
    const asks = masterAsks(masterId, environmentId, hostsOf(from.batch).map((env) => ({ masterId, environmentId: env })));
    const opts = fresh ? { pinned: false, limit: 5, fresh: true } : { pinned: false, limit: 5 };
    void Promise.all(asks.map((each, i) => askOne(i, each, [], "", undefined, opts))).then((answers) => {
      // No computer answered: nothing is learned, and nothing is called seen.
      if (!answers.some((a) => a.list)) return;
      const k = keyOf(environmentId, masterId);
      // In front counts only for the master the tab still shows.
      const inFront = now.current.key === k && now.current.before;
      const { news: next, keep } = takeNewest(held.get(k) ?? NONE, resourcesSeenTo(from.workspaceId, masterId), newestMade(answers.flatMap((a) => a.list?.rows ?? [])), inFront);
      if (keep !== null) keepResourcesSeen(from.workspaceId, masterId, keep);
      put(k, next);
    });
  }, [masterId, environmentId]);

  // The page came into view, or a turn of the batch started or ended: ask once the batch has settled, with a gap
  // between two asks. The first ask goes at once.
  useEffect(() => {
    if (!shown) return undefined;
    const last = asked.get(key) ?? 0;
    const timer = setTimeout(() => ask(last > 0), last === 0 ? 0 : Math.max(SETTLE_MS, GAP_MS - (Date.now() - last)));
    return () => clearTimeout(timer);
  }, [ask, key, batch, shown]);

  // He opened the face: what the hosts already said is seen at once, and they are asked now for anything newer.
  useEffect(() => {
    if (!before) return;
    const known = held.get(key);
    if (known && known.newest !== null) {
      const { news: next, keep } = takeNewest(known, resourcesSeenTo(workspaceId, masterId), known.newest, true);
      if (keep !== null) keepResourcesSeen(workspaceId, masterId, keep);
      if (keep !== null) put(key, next);
    }
    // Run after the face's own mount effect in the same commit so `askOne` coalesces into the face's broad read.
    let alive = true;
    queueMicrotask(() => {
      if (alive) ask();
    });
    return () => {
      alive = false;
    };
  }, [ask, before, key, masterId, workspaceId]);

  if (!unseenResource(news) || before) return null;
  return (
    <>
      <span className="sr-only">: a new resource</span>
      <UnreadMark />
    </>
  );
}

/** The same dot on the folded pane's control, in its top corner. It only reads: the tab's mark asks. */
export function ResourcesUnseen({ masterId, environmentId }: { masterId: string; environmentId: string }) {
  if (!unseenResource(useNews(masterId, environmentId))) return null;
  return (
    <>
      <span hidden data-fold-says>
        a new resource
      </span>
      <UnreadMark className="absolute top-0 right-0" />
    </>
  );
}
