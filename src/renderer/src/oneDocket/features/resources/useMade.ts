import { useEffect, useMemo, useRef, useState } from "react";
import type { MadeKind, MadeList } from "@shared/contract-resources-made";
import { registry } from "../../../lib/connection";
import { merge, sumCounts, type Ask, type Made } from "./model";

/** The host feature a computer names when it answers `resources.made.list` (capabilities.ts HOST_FEATURES). */
export const MADE_FEATURE = "resources.made";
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

/** One computer's page, or why it gave none. */
export async function askOne(at: number, ask: Ask, kinds: readonly MadeKind[], text: string, cursor?: string, more: { pinned?: boolean; limit?: number } = {}): Promise<Answer> {
  const params = { scope: ask.scope, ...(kinds.length ? { kind: [...kinds] } : {}), ...(text ? { text } : {}), ...(cursor ? { cursor } : {}), ...(more.pinned === undefined ? {} : { pinned: more.pinned }), limit: more.limit ?? PAGE };
  const status = registry.holds(ask.environmentId) ? registry.statusOf(ask.environmentId) : null;
  if (status?.transport !== "open") return { at, environmentId: ask.environmentId, list: null, why: "offline" };
  if (!status.lastHello?.features?.includes(MADE_FEATURE)) return { at, environmentId: ask.environmentId, list: null, why: "behind" };
  try {
    return { at, environmentId: ask.environmentId, list: (await registry.linkOf(ask.environmentId).request("resources.made.list", params)) as MadeList };
  } catch {
    return { at, environmentId: ask.environmentId, list: null, why: "offline" };
  }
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
  const [held, setHeld] = useState<Held | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    let alive = true;
    // A word typed is asked for once he pauses; a scope or a kind at once.
    const timer = setTimeout(() => {
      void Promise.all(asks.map((ask, at) => askOne(at, ask, kinds, words))).then((answered) => {
        if (!alive) return;
        setHeld({
          asks: scope,
          key,
          lists: answered.flatMap((a) => (a.list ? [{ at: a.at, environmentId: a.environmentId, list: a.list }] : [])),
          // One line names a computer once, however many of its workspaces were asked.
          unanswered: answered.flatMap((a, i) => (a.list || answered.findIndex((b) => !b.list && b.environmentId === a.environmentId) !== i ? [] : [{ environmentId: a.environmentId, why: a.why ?? "offline" }])),
        });
        setAsked(attempt);
      });
    }, words ? 200 : 0);
    return () => {
      alive = false;
      clearTimeout(timer);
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
    void Promise.all(asks.map((ask, at) => askOne(at, ask, kinds, words))).then((answered) => {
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
