import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { inHisOrder, mergeFacts, type HostEntry, type HostFacts, type HostsAnswer, type ThreadsFact } from "@shared/hostFacts";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";

/**
 * Each linked computer's own facts (docs/agents/host-load.md "Host facts"), under the window's id for its link: asked
 * once with `hosts.facts` when its link opens, then kept by its `hosts` push, which comes only when a part moved. No
 * timer. A reader selects one computer's one part, so a push re-renders the line it changed and nothing else.
 */
type State = {
  facts: Readonly<Record<string, HostFacts>>;
  /** The computer's own environment id under each link id (the local link is "local"). */
  ids: Readonly<Record<string, string>>;
  /** His order of computers, by environment id, as each link's last answer had it. */
  orders: Readonly<Record<string, readonly string[]>>;
};

export const hostFactsStore = createStore<State>(() => ({ facts: {}, ids: {}, orders: {} }));

const NO_ORDER: readonly string[] = [];

/** The order a linked computer gives (the box keeps his settings), the first by link id, before this one's own: it
 *  never hangs on which link answered first. */
function hisOrder(orders: State["orders"]): readonly string[] {
  const linked = Object.keys(orders)
    .filter((id) => id !== LOCAL_ENVIRONMENT_ID && orders[id].length > 0)
    .sort()[0];
  return linked ? orders[linked] : (orders[LOCAL_ENVIRONMENT_ID] ?? NO_ORDER);
}

/** A computer's own row, as its link said it: a push merged part by part, an answer (`whole`) in place of what was
 *  kept, since it is all the computer says now. */
export function takeOwn(linkId: string, entry: Pick<HostEntry, "environmentId" | "facts">, whole = false): void {
  hostFactsStore.setState((s) => ({
    facts: { ...s.facts, [linkId]: whole ? entry.facts : mergeFacts(s.facts[linkId] ?? {}, entry.facts) },
    ids: s.ids[linkId] === entry.environmentId ? s.ids : { ...s.ids, [linkId]: entry.environmentId },
  }));
}

export function takeAnswer(linkId: string, answer: HostsAnswer): void {
  const own = answer.hosts.find((h) => h.own);
  if (own) takeOwn(linkId, own, true);
  const had = hostFactsStore.getState().orders[linkId] ?? NO_ORDER;
  if (answer.order.join("\0") !== had.join("\0")) hostFactsStore.setState((s) => ({ orders: { ...s.orders, [linkId]: answer.order } }));
}

/** Listens to every listed link while the page that reads the facts is open. */
export function useHostFactsFeed(linkIds: readonly string[]): void {
  const key = linkIds.join("\0");
  useEffect(() => {
    const offs: (() => void)[] = [];
    for (const id of key ? key.split("\0") : []) {
      const link = registry.link(id);
      if (!link) continue;
      // An older Docket does not know the read: it has no line.
      const ask = (): void => void link.request<HostsAnswer>("hosts.facts", {}).then((answer) => takeAnswer(id, answer), () => {});
      offs.push(
        link.onPush((push) => {
          if (push.push === "hosts" && push.host.own) takeOwn(id, push.host);
        }),
        link.onOpen(ask),
      );
      if (link.connected) ask();
    }
    return () => offs.forEach((off) => off());
  }, [key]);
}

export function useThreadsFact(linkId: string): ThreadsFact | undefined {
  return useStore(hostFactsStore, (s) => s.facts[linkId]?.threads);
}

/** Computers in his order, the ones he has not placed after, as they came. */
export function useInHisOrder<T extends { id: string }>(hosts: readonly T[]): T[] {
  const order = useStore(hostFactsStore, (s) => hisOrder(s.orders));
  const ids = useStore(hostFactsStore, (s) => s.ids);
  return useMemo(() => inHisOrder(hosts, (h) => ids[h.id] ?? h.id, order), [hosts, ids, order]);
}

/** Tests: start empty. */
export function resetHostFactsForTest(): void {
  hostFactsStore.setState({ facts: {}, ids: {}, orders: {} });
}
