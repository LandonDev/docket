import { useEffect, useMemo, useRef, useState } from "react";
import type { MadeKind, MadeList } from "@shared/contract-resources-made";
import type { HostFeature } from "@shared/capabilities";
import { registry } from "../../../lib/connection";
import { merge, sumCounts, type Ask, type Made } from "./model";

/** The host feature a computer names when it answers `resources.made.list` (capabilities.ts HOST_FEATURES). */
export const MADE_FEATURE = "resources.made";
/** Whether a computer named a host feature when it last answered. */
export const hasFeature = (environmentId: string, feature: HostFeature): boolean => registry.holds(environmentId) && !!registry.statusOf(environmentId)?.lastHello?.features?.includes(feature);
const PAGE = 50;

/** Why a computer gave no list: it did not answer, or it runs a Docket from before Resources. */
export type Unanswered = { environmentId: string; why: "offline" | "behind" };

type Answer = { at: number; environmentId: string; list: MadeList | null; why?: Unanswered["why"] };
/** Each list is one ask's: several asks can go to one computer (a tab's workspaces on the box). */
type Held = { asks: string; key: string; lists: { at: number; environmentId: string; list: MadeList }[]; unanswered: Unanswered[] };

export type MadeState = {
  /** Null until a scope's first answer; after it, the last answer stays while a new one is asked for. */
  rows: Made[] | null;
  counts: Partial<Record<MadeKind, number>>;
  /** A newer query (words, a kind, Retry) is out: the rows shown are the last answer's. */
  pending: boolean;
  /** How many computers gave a list. With none, the screen says only who did not answer. */
  answered: number;
  unanswered: Unanswered[];
  /** Another page waits on at least one computer. */
  more: boolean;
  loadingMore: boolean;
  loadMore(): void;
  retry(): void;
};

/**
 * A list's first page read again, laid over what is held. One whole page held (no page left, no more rows than a
 * page) is replaced by the head: a new row comes in and a trashed one goes. Anything more keeps its rows: the
 * head's rows come first and replace their older copies, the rest stays in place, and the held cursor stands (it
 * names the last row held, `<changedAt>|<id>`; none once he has paged to the end). So pages he loaded stay under
 * him, and a More that is out, or pressed later, drops and repeats nothing.
 */
export function withHead(held: MadeList, head: MadeList, page = PAGE): MadeList {
  if (!held.next && held.rows.length <= page) return head;
  const fresh = new Set(head.rows.map((row) => row.id));
  return { rows: [...head.rows, ...held.rows.filter((row) => !fresh.has(row.id))], counts: head.counts, ...(held.next ? { next: held.next } : {}) };
}

/** Single-flight & short-TTL coalescing for `resources.made.list` so concurrent face + tab-dot asks share one RPC. */
const ASK_TTL_MS = 1_500;
const ASK_FLIGHTS_MAX = 32;
type AskEntry = { at: number; promise: Promise<Answer>; broad: boolean; env: string; scope: string; limit: number };
const askFlights = new Map<string, AskEntry>();
/** Cross-mount LRU cache of the last `Held` per query key so revisiting a scope paints synchronously on Frame 1. */
const HELD_CACHE_MAX = 24;
const heldCache = new Map<string, Held>();

function pruneAskFlights(now: number): void {
  for (const [k, entry] of askFlights) {
    if (now - entry.at >= ASK_TTL_MS) askFlights.delete(k);
  }
  while (askFlights.size > ASK_FLIGHTS_MAX) {
    const oldest = askFlights.keys().next().value;
    if (oldest === undefined) break;
    askFlights.delete(oldest);
  }
}

function cacheHeld(k: string, value: Held): void {
  heldCache.delete(k);
  heldCache.set(k, value);
  while (heldCache.size > HELD_CACHE_MAX) {
    const oldest = heldCache.keys().next().value;
    if (oldest === undefined) break;
    heldCache.delete(oldest);
  }
}

/** Tests: clear shared request coalescing and cross-mount caches. */
export function resetMadeCacheForTest(): void {
  askFlights.clear();
  heldCache.clear();
}

/** Tests: inspect current coalescing map size (verifies bounded/evicted entries). */
export function askFlightsSizeForTest(): number {
  return askFlights.size;
}

/**
 * Derive a pinned-filtered answer from a broad head answer ONLY when the broad page cannot have
 * truncated matching rows (either there is no `next` cursor, or at least `limit` matching rows already fit).
 */
function sliceBroadAnswer(at: number, answer: Answer, more: { pinned?: boolean; limit?: number }): Answer | null {
  if (!answer.list) return { ...answer, at };
  const limit = more.limit ?? PAGE;
  const filtered = more.pinned === undefined
    ? answer.list.rows
    : answer.list.rows.filter((r) => Boolean(r.pinned) === more.pinned);
  if (more.pinned !== undefined && answer.list.next && filtered.length < limit) return null;
  return { at, environmentId: answer.environmentId, list: { ...answer.list, rows: filtered.slice(0, limit) } };
}

/** One computer's page, or why it gave none. Pass `fresh: true` to bypass the short coalescing cache (retries, post-mutation, `again`). */
export async function askOne(
  at: number,
  ask: Ask,
  kinds: readonly MadeKind[],
  text: string,
  cursor?: string,
  more: { pinned?: boolean; limit?: number; fresh?: boolean } = {},
): Promise<Answer> {
  const limit = more.limit ?? PAGE;
  const params = { scope: ask.scope, ...(kinds.length ? { kind: [...kinds] } : {}), ...(text ? { text } : {}), ...(cursor ? { cursor } : {}), ...(more.pinned === undefined ? {} : { pinned: more.pinned }), limit };
  const status = registry.holds(ask.environmentId) ? registry.statusOf(ask.environmentId) : null;
  if (status?.transport !== "open") return { at, environmentId: ask.environmentId, list: null, why: "offline" };
  if (!status.lastHello?.features?.includes(MADE_FEATURE)) return { at, environmentId: ask.environmentId, list: null, why: "behind" };
  const now = Date.now();
  pruneAskFlights(now);
  const scopeKey = JSON.stringify(ask.scope);
  const exactKey = `${ask.environmentId}\0${JSON.stringify(params)}`;
  const broadKey = `${ask.environmentId}\0${scopeKey}\0broad`;
  const isUnfilteredHead = kinds.length === 0 && !text && !cursor;
  if (!more.fresh) {
    // Exact single-flight / short-TTL hit.
    const exact = askFlights.get(exactKey);
    if (exact && now - exact.at < ASK_TTL_MS) {
      return exact.promise.then((a) => ({ ...a, at }));
    }
    // When `ResourcesMark` asks for `{ pinned: false, limit: 5 }` right beside `ResourcesFace`'s
    // unfiltered `{ limit: 50 }` head read for the same computer + scope, derive its slice when complete.
    if (isUnfilteredHead && more.pinned !== undefined) {
      const broad = askFlights.get(broadKey);
      if (broad && now - broad.at < ASK_TTL_MS && broad.limit >= limit) {
        const derived = sliceBroadAnswer(at, await broad.promise, more);
        if (derived) return derived;
      }
    }
  }
  const promise: Promise<Answer> = registry.linkOf(ask.environmentId).request("resources.made.list", params).then(
    (list) => ({ at, environmentId: ask.environmentId, list: list as MadeList }),
    () => ({ at, environmentId: ask.environmentId, list: null, why: "offline" as const }),
  );
  const entry: AskEntry = { at: now, promise, broad: isUnfilteredHead && more.pinned === undefined, env: ask.environmentId, scope: scopeKey, limit };
  askFlights.set(exactKey, entry);
  if (entry.broad) askFlights.set(broadKey, entry);
  void promise.then((ans) => {
    if (!ans.list) {
      if (askFlights.get(exactKey) === entry) askFlights.delete(exactKey);
      if (entry.broad && askFlights.get(broadKey) === entry) askFlights.delete(broadKey);
      return;
    }
    // Evict resolved responses after the coalescing window so thumbnails/lists never leak across a long session.
    const timer = setTimeout(() => {
      if (askFlights.get(exactKey) === entry) askFlights.delete(exactKey);
      if (entry.broad && askFlights.get(broadKey) === entry) askFlights.delete(broadKey);
    }, ASK_TTL_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  return promise;
}

/**
 * What a scope's threads made, from every computer asked, merged newest first. Each computer pages on its own
 * cursor; More asks only those with a page left. A change of the kinds or the words asks again from the top, and
 * the last answer stays on screen until the new one lands: bones only on a scope's first read. `again` reads each
 * computer's first page once more each time it changes (a master's face, told a newer resource was made:
 * mark.tsx) and keeps the pages already loaded.
 */
export function useMade(asks: readonly Ask[], kinds: readonly MadeKind[], text: string, again = 0): MadeState {
  const scope = JSON.stringify(asks);
  const words = text.trim();
  const key = JSON.stringify([scope, kinds, words]);
  const [held, setHeld] = useState<Held | null>(() => heldCache.get(key) ?? null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    let alive = true;
    const warm = heldCache.get(key);
    if (warm) setHeld((prev) => (prev?.key === key ? prev : warm));
    // A word typed is asked for once he pauses; a scope or a kind at once (synchronously on mount so concurrent mark asks coalesce).
    // Explicit retries (`attempt > 0`, including post-mutation refreshes) always bypass the short coalescing cache.
    const fresh = attempt > 0;
    const run = () => {
      void Promise.all(asks.map((ask, at) => askOne(at, ask, kinds, words, undefined, fresh ? { fresh: true } : {}))).then((answered) => {
        if (!alive) return;
        const next: Held = {
          asks: scope,
          key,
          lists: answered.flatMap((a) => (a.list ? [{ at: a.at, environmentId: a.environmentId, list: a.list }] : [])),
          // One line names a computer once, however many of its workspaces were asked.
          unanswered: answered.flatMap((a, i) => (a.list || answered.findIndex((b) => !b.list && b.environmentId === a.environmentId) !== i ? [] : [{ environmentId: a.environmentId, why: a.why ?? "offline" }])),
        };
        if (next.lists.length > 0) cacheHeld(key, next);
        setHeld(next);
        setAsked(attempt);
      });
    };
    const timer = words ? setTimeout(run, 200) : null;
    if (!words) run();
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
    };
    // `key` names the asks, kinds and words whole.
  }, [key, attempt]);

  // Told a newer resource was made: read each computer's first page and lay it over what is held (`withHead`), so
  // the pages he loaded with More stay under him. A list not yet read, or of another query, is left to its own ask.
  const heard = useRef(again);
  useEffect(() => {
    // Only a change of it since this list mounted: the list's own first ask already read the head.
    if (again === heard.current) return undefined;
    heard.current = again;
    let alive = true;
    void Promise.all(asks.map((ask, at) => askOne(at, ask, kinds, words, undefined, { fresh: true }))).then((answered) => {
      if (!alive) return;
      setHeld((prev) => (prev?.key !== key ? prev : { ...prev, lists: prev.lists.map((each) => {
        const head = answered.find((a) => a.at === each.at && a.list)?.list;
        return head ? { ...each, list: withHead(each.list, head) } : each;
      }) }));
    });
    return () => {
      alive = false;
    };
    // `key` names the asks, kinds and words whole.
  }, [again]);

  // Another scope's answer is never shown under this one.
  const shown = held?.asks === scope ? held : null;
  const lists = shown?.lists;
  const rows = useMemo(() => (lists ? merge(lists) : null), [lists]);
  const counts = useMemo(() => (lists ? sumCounts(lists.map((each) => each.list)) : {}), [lists]);

  const loadMore = () => {
    if (!shown || shown.key !== key || loadingMore) return;
    const waiting = shown.lists.filter((each) => each.list.next);
    if (!waiting.length) return;
    setLoadingMore(true);
    void Promise.all(
      waiting.map((each) => {
        const ask = asks[each.at];
        return ask ? askOne(each.at, ask, kinds, words, each.list.next) : Promise.resolve(null);
      }),
    ).then((pages) => {
      setLoadingMore(false);
      // He changed the kinds or the words meanwhile: that answer starts its own list.
      setHeld((prev) =>
        prev?.key !== shown.key
          ? prev
          : {
              ...prev,
              lists: prev.lists.map((each) => {
                const page = pages.find((p) => p?.at === each.at && p.list);
                return page?.list ? { at: each.at, environmentId: each.environmentId, list: { ...page.list, rows: [...each.list.rows, ...page.list.rows], counts: each.list.counts } } : each;
              }),
            },
      );
    });
  };

  return {
    rows,
    counts,
    pending: !!shown && (shown.key !== key || asked !== attempt),
    answered: shown?.lists.length ?? 0,
    unanswered: shown?.unanswered ?? [],
    more: !!shown && shown.key === key && shown.lists.some((each) => each.list.next),
    loadingMore,
    loadMore,
    retry: () => setAttempt((n) => n + 1),
  };
}
