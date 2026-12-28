import { useSyncExternalStore } from "react";
import { roomiest, isOpen } from "@shared/hostRoom";
import type { HostEntry } from "@shared/hostFacts";
import { entryOf, heldBack, hisOrder, hostFactsStore } from "./hostFacts";
import { hostStateNow } from "./hostState";
import { registry } from "./connection/registry";
import { copiesOf } from "./projectHostChoice";
import { servesTheBox } from "./startBalance";
import { sessionStore } from "./tcserver/store";
import { workspaceStore } from "./tcserver/workspaces";
import { farComputers, moveTargets, moveThread, threadBlocker } from "./threadMove";
import { hostWords, takesWork } from "@shared/hostState";

/**
 * Every thread at rest moved off one computer (docs/agents/linux-workers.md "Taking one out"): one at a time, by the
 * same move as his own, each to the box or a worker that holds its project and has the most room. One that cannot
 * move stays, whole, and is named with why.
 */

export type Stayed = { id: string; title: string; why: string };
export type MoveOff = { moving: boolean; total: number; moved: number; stayed: readonly Stayed[] };

let runs: ReadonlyMap<string, MoveOff> = new Map();
const listeners = new Set<() => void>();
function put(environmentId: string, run: MoveOff): void {
  runs = new Map(runs).set(environmentId, run);
  for (const l of listeners) l();
}

export function useMoveOff(environmentId: string): MoveOff | undefined {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => runs.get(environmentId),
  );
}

/** The threads that live there: roots alone, since a subagent moves with its thread. */
export const threadsOn = (environmentId: string) => sessionStore.metas().filter((m) => m.environmentId === environmentId && !m.parentId && !m.archived);

/** Where one thread goes, or why it stays. `sent`: how many this run has sent to each computer, counted there as threads
 *  at work, so they spread before those computers say anything new. */
export function placeFor(sessionId: string, sent: ReadonlyMap<string, number> = new Map()): { to: string; name: string } | { why: string } {
  const meta = sessionStore.metaOf(sessionId);
  if (!meta?.environmentId) return { why: "it is no longer here" };
  const thread = { id: meta.id, environmentId: meta.environmentId, parentId: meta.parentId, status: meta.status };
  const blocked = threadBlocker(thread);
  if (blocked) return { why: blocked };
  const { projects } = workspaceStore.getSnapshot();
  const project = projects.find((p) => p.id === meta.projectId && p.environmentId === meta.environmentId);
  if (!project?.linkId) return { why: "its project is on this computer alone" };
  const facts = hostFactsStore.getState();
  const held = new Set(heldBack(facts.held));
  const holds = new Set(copiesOf(projects, project.linkId).map((c) => c.environmentId));
  const stateOf = (id: string): string | null => {
    const state = hostStateNow(id);
    return state && !takesWork(state.link) ? hostWords(state).sentence : null;
  };
  const targets = moveTargets(thread, registry.environmentsSnapshot(), (id) => registry.statusOf(id), false, stateOf, farComputers(facts.rows, facts.ids));
  const rows = targets.flatMap((t) => {
    const row = entryOf(facts, t.environmentId);
    return t.ok && row && servesTheBox(t.environmentId) && holds.has(t.environmentId) && !held.has(row.environmentId) && isOpen(row.facts)
      ? [{ to: t.environmentId, name: t.name, entry: { ...row, name: t.name, facts: withSent(row.facts, sent.get(t.environmentId) ?? 0) } as HostEntry }]
      : [];
  });
  const order = hisOrder(facts.orders);
  const place = (id: string): number => (order.includes(id) ? order.indexOf(id) : Infinity);
  rows.sort((a, b) => place(a.entry.environmentId) - place(b.entry.environmentId) || a.name.localeCompare(b.name));
  const pick = rows.length ? roomiest(rows.map((r) => r.entry), order.length > 0) : undefined;
  const found = rows.find((r) => r.entry === pick);
  return found ? { to: found.to, name: found.name } : { why: "no other computer with room holds its project" };
}

const withSent = (facts: HostEntry["facts"], n: number): HostEntry["facts"] => (facts.threads ? { ...facts, threads: { ...facts.threads, running: facts.threads.running + n } } : facts);

export async function moveOff(environmentId: string): Promise<void> {
  if (runs.get(environmentId)?.moving) return;
  const threads = threadsOn(environmentId);
  const sent = new Map<string, number>();
  let run: MoveOff = { moving: true, total: threads.length, moved: 0, stayed: [] };
  const stays = (t: { id: string; title: string }, why: string): void => {
    run = { ...run, stayed: [...run.stayed, { id: t.id, title: t.title, why }] };
  };
  put(environmentId, run);
  for (const t of threads) {
    const place = placeFor(t.id, sent);
    if ("why" in place) stays(t, place.why);
    else
      await moveThread(t.id, place.to, { toastRefusal: false, toName: place.name, quiet: true }).then(
        () => {
          run = { ...run, moved: run.moved + 1 };
          sent.set(place.to, (sent.get(place.to) ?? 0) + 1);
        },
        (err: unknown) => stays(t, (err instanceof Error ? err.message : String(err)).split("\n")[0]),
      );
    put(environmentId, run);
  }
  put(environmentId, { ...run, moving: false });
}

/** Test seam. */
export function resetMoveOff(): void {
  runs = new Map();
}
