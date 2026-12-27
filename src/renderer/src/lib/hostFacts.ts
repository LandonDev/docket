import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { inHisOrder, mergeFacts } from "@shared/hostFactsMerge";
import type { HostEntry, HostFacts, HostsAnswer, ThreadsFact } from "@shared/hostFacts";
import type { CheckoutsFact } from "@shared/checkouts";
import type { HostMark } from "@shared/hostOrder";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { afterOpen } from "./tcserver/openPhase";

/**
 * Each linked computer's own facts (docs/agents/host-load.md "Host facts"), under the window's id for its link, and
 * every other computer a link lists (the box's view of his Macs and PCs, their presence beside their facts): asked
 * once with `hosts.facts` when the link opens, then kept by its `hosts` push, which comes only when one moved, and its
 * `hosts-order` push when his order did. No timer. A reader selects one computer's one part, so a push re-renders the
 * rows it changed and nothing else. One feed for the window (`ensureHostFeed`), started by the first reader.
 */
type State = {
  facts: Readonly<Record<string, HostFacts>>;
  /** The computer's own environment id under each link id (the local link is "local"). */
  ids: Readonly<Record<string, string>>;
  /** His order of computers, by environment id, as each link's last answer had it. */
  orders: Readonly<Record<string, readonly string[]>>;
  /** His mark for each computer, by environment id, as each link's last answer had them (lib/hostMarks.ts). */
  marks: Readonly<Record<string, Readonly<Record<string, HostMark>>>>;
  /** The computers he holds back from new starts, and "Balance across my computers", as each link's last answer had them. */
  held: Readonly<Record<string, readonly string[]>>;
  balance: Readonly<Record<string, boolean>>;
  /** Under each link id, every other computer it lists, by environment id, while that link is open. */
  rows: Readonly<Record<string, Readonly<Record<string, HostEntry>>>>;
  /** Last known link state (`up` | `down`) of each relayed host under each carrier, kept across carrier blips
   *  so previously-up far hosts redial at once on carrier reopen while asleep (`down`) ones stay paused. */
  lastLinks: Readonly<Record<string, Readonly<Record<string, HostEntry["link"]>>>>;
};

export const hostFactsStore = createStore<State>(() => ({ facts: {}, ids: {}, orders: {}, marks: {}, held: {}, balance: {}, rows: {}, lastLinks: {} }));

const NO_ORDER: readonly string[] = [];

/** The order a linked computer gives (the box keeps his settings), the first by link id, before this one's own: it
 *  never hangs on which link answered first. */
export function hisOrder(orders: State["orders"]): readonly string[] {
  const linked = Object.keys(orders)
    .filter((id) => id !== LOCAL_ENVIRONMENT_ID && orders[id].length > 0)
    .sort()[0];
  return linked ? orders[linked] : (orders[LOCAL_ENVIRONMENT_ID] ?? NO_ORDER);
}

const NO_MARKS: Readonly<Record<string, HostMark>> = {};

/** His marks as a linked computer gives them (the box keeps his settings), by the rule of `hisOrder`. */
export function hisMarks(marks: State["marks"]): Readonly<Record<string, HostMark>> {
  const linked = Object.keys(marks)
    .filter((id) => id !== LOCAL_ENVIRONMENT_ID)
    .sort()[0];
  return linked ? marks[linked] : (marks[LOCAL_ENVIRONMENT_ID] ?? NO_MARKS);
}

/** A computer's own row, as its link said it: a push merged part by part, an answer (`whole`) in place of what was
 *  kept, since it is all the computer says now. */
export function takeOwn(linkId: string, entry: Pick<HostEntry, "environmentId" | "facts">, whole = false): void {
  hostFactsStore.setState((s) => ({
    facts: { ...s.facts, [linkId]: whole ? entry.facts : mergeFacts(s.facts[linkId] ?? {}, entry.facts) },
    ids: s.ids[linkId] === entry.environmentId ? s.ids : { ...s.ids, [linkId]: entry.environmentId },
  }));
}

/** Another computer a link lists: its entry whole, as the push or the answer gave it. */
export function takeRow(linkId: string, entry: HostEntry): void {
  hostFactsStore.setState((s) => ({
    rows: { ...s.rows, [linkId]: { ...s.rows[linkId], [entry.environmentId]: entry } },
    lastLinks: { ...s.lastLinks, [linkId]: { ...s.lastLinks[linkId], [entry.environmentId]: entry.link } },
  }));
}

export function takeOrder(linkId: string, order: readonly string[]): void {
  const had = hostFactsStore.getState().orders[linkId] ?? NO_ORDER;
  if (order.join("\0") !== had.join("\0")) hostFactsStore.setState((s) => ({ orders: { ...s.orders, [linkId]: order } }));
}

/** A link's marks, whole; an older host that says none leaves what was kept. */
export function takeMarks(linkId: string, marks: Readonly<Record<string, HostMark>> | undefined): void {
  if (!marks) return;
  const had = hostFactsStore.getState().marks[linkId];
  if (had && JSON.stringify(had) === JSON.stringify(marks)) return;
  hostFactsStore.setState((s) => ({ marks: { ...s.marks, [linkId]: marks } }));
}

/** The computers held back from new starts, by environment id, by the rule of `hisOrder`. */
export function heldBack(held: State["held"]): readonly string[] {
  const linked = Object.keys(held)
    .filter((id) => id !== LOCAL_ENVIRONMENT_ID)
    .sort()[0];
  return held[linked ?? LOCAL_ENVIRONMENT_ID] ?? NO_ORDER;
}

/** Whether his starts are balanced: every link that says so agrees with the box, whose setting it is. */
export function balanceSaid(balance: State["balance"]): boolean {
  return !Object.values(balance).includes(false);
}

/** What a link says of placement, whole; an older host says neither. */
export function takePlacing(linkId: string, said: { held?: readonly string[]; balance?: boolean }): void {
  const s = hostFactsStore.getState();
  if (said.held && said.held.join("\0") !== (s.held[linkId] ?? NO_ORDER).join("\0")) hostFactsStore.setState((cur) => ({ held: { ...cur.held, [linkId]: said.held! } }));
  if (said.balance !== undefined && said.balance !== s.balance[linkId]) hostFactsStore.setState((cur) => ({ balance: { ...cur.balance, [linkId]: said.balance! } }));
}

export function takeAnswer(linkId: string, answer: HostsAnswer): void {
  const own = answer.hosts.find((h) => h.own);
  if (own) takeOwn(linkId, own, true);
  const far = answer.hosts.filter((h) => !h.own);
  const rows = Object.fromEntries(far.map((h) => [h.environmentId, h]));
  const links = Object.fromEntries(far.map((h) => [h.environmentId, h.link]));
  hostFactsStore.setState((s) => ({
    rows: { ...s.rows, [linkId]: rows },
    lastLinks: { ...s.lastLinks, [linkId]: links },
  }));
  takeOrder(linkId, answer.order);
  takeMarks(linkId, answer.marks);
  takePlacing(linkId, answer);
}

/** A link that closed: what it said of other computers is no longer known (its own facts stay, as on Overview,
 *  and `lastLinks` stays across a blip so `farHosts` knows which far computers were down when the carrier returns). */
export function dropRows(linkId: string, forgetLastLinks = false): void {
  const s = hostFactsStore.getState();
  if (!s.rows[linkId] && (!forgetLastLinks || !s.lastLinks[linkId])) return;
  hostFactsStore.setState((cur) => {
    const { [linkId]: _gone, ...rows } = cur.rows;
    if (!forgetLastLinks) return { rows };
    const { [linkId]: _links, ...lastLinks } = cur.lastLinks;
    return { rows, lastLinks };
  });
}

/** The links the feed listens to, each wired once for the window's life. */
const fed = new Map<string, () => void>();

function feed(id: string): void {
  const link = registry.link(id);
  // A far computer's lane does not carry `hosts.facts`: the box's list says it (lib/farHosts.ts).
  if (!link || fed.has(id) || registry.environment(id)?.via) return;
  // High priority in the second phase so doctor.get never delays hosts.facts; starts without holding the high lane
  // open across retry backoffs (so SpareTicket never waits behind it), and aborts on link.onClose so a stale retry
  // never leaks into phase 1 of the replacement socket.
  const ask = (): void => {
    const opened = link.transport;
    const ac = new AbortController();
    const offClose = link.onClose(() => ac.abort());
    afterOpen(
      link,
      () => {
        if (ac.signal.aborted || link.transport !== opened || !link.connected) {
          offClose();
          return;
        }
        void link
          .request<HostsAnswer>("hosts.facts", {}, { retry: true, signal: ac.signal })
          .then(
            (answer) => {
              if (!ac.signal.aborted && link.transport === opened && link.connected) takeAnswer(id, answer);
            },
            () => undefined,
          )
          .finally(() => offClose());
      },
      { priority: "high" },
    );
  };
  const offs = [
    link.onPush((push) => {
      if (push.push === "hosts") (push.host.own ? takeOwn(id, push.host) : takeRow(id, push.host));
      else if (push.push === "hosts-order") {
        takeOrder(id, push.order);
        takeMarks(id, push.marks);
        takePlacing(id, push);
      }
    }),
    link.onOpen(ask),
    link.onClose(() => dropRows(id)),
  ];
  fed.set(id, () => offs.forEach((off) => off()));
  if (link.connected) ask();
}

let feeding: (() => void) | null = null;

/** Listens to every link the window holds, and to each added later. Idempotent. */
export function ensureHostFeed(): void {
  if (feeding || typeof registry.subscribe !== "function") return;
  const each = (): void => {
    const ids = new Set(registry.environmentsSnapshot().map((e) => e.id));
    for (const e of ids) feed(e);
    for (const [id, off] of fed) {
      if (ids.has(id)) continue;
      off();
      fed.delete(id);
      dropRows(id, true);
    }
  };
  feeding = registry.subscribe(each);
  each();
}

/** Overview reads the facts: the window's one feed is on. */
export function useHostFactsFeed(): void {
  useEffect(ensureHostFeed, []);
}

export function useThreadsFact(linkId: string): ThreadsFact | undefined {
  return useStore(hostFactsStore, (s) => s.facts[linkId]?.threads);
}

/** A computer's checkouts (L4): its own link's facts where this window has one, else the newest any link lists. */
export function checkoutsOf(s: State, environmentId: string): CheckoutsFact | undefined {
  let found: CheckoutsFact | undefined;
  for (const [link, id] of Object.entries(s.ids)) if (id === environmentId) found = s.facts[link]?.checkouts;
  if (found) return found;
  for (const rows of Object.values(s.rows)) {
    const fact = rows[environmentId]?.facts.checkouts;
    if (fact && (!found || fact.at > found.at)) found = fact;
  }
  return found;
}

/** A computer's row, by the window's id for it: its own link's facts, else what the box lists of it. */
export function entryOf(s: State, id: string): Pick<HostEntry, "environmentId" | "facts"> | undefined {
  if (s.facts[id]) return { environmentId: s.ids[id] ?? id, facts: s.facts[id] };
  for (const rows of Object.values(s.rows)) if (rows[id]) return rows[id];
  return undefined;
}

export function useCheckoutsFact(environmentId: string): CheckoutsFact | undefined {
  return useStore(hostFactsStore, (s) => checkoutsOf(s, environmentId));
}

/** Computers in his order, the ones he has not placed after, as they came. */
export function useInHisOrder<T extends { id: string }>(hosts: readonly T[]): T[] {
  const order = useStore(hostFactsStore, (s) => hisOrder(s.orders));
  const ids = useStore(hostFactsStore, (s) => s.ids);
  return useMemo(() => inHisOrder(hosts, (h) => ids[h.id] ?? h.id, order), [hosts, ids, order]);
}

/** Tests: start empty. */
export function resetHostFactsForTest(): void {
  feeding?.();
  feeding = null;
  for (const off of fed.values()) off();
  fed.clear();
  hostFactsStore.setState({ facts: {}, ids: {}, orders: {}, marks: {}, rows: {}, lastLinks: {} });
}
