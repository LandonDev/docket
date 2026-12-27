import { openNow, roomiest } from "@shared/hostRoom";
import type { HostEntry } from "@shared/hostFacts";
import { balanceSaid, entryOf, heldBack, hisOrder, hostFactsStore } from "./hostFacts";
import { registry } from "./connection/registry";
import { holdsNothing, projectDraftsStore } from "./projectDrafts";

/**
 * Where a thread he starts himself goes when he named no computer (docs/agents/several-computers.md "His own starts"):
 * of the home box and the Linux workers that hold the project, the one with the most free room, by the rule placement
 * reads. Only among those: they have the same tools and folders, so any of them serves where the box would. A
 * computer he picks, a thread on screen on a Mac, and "New threads start on: Mac" come before this.
 */

type Copy = { id: string; environmentId: string };

/** The home box, or a worker that runs its threads. */
export function servesTheBox(environmentId: string): boolean {
  const build = registry.statusOf(environmentId).lastHello?.build;
  return build?.platform === "linux" && (build.headless === true || build.worker === true);
}

export function leastFull<P extends Copy>(copies: readonly P[], connected: (environmentId: string) => boolean): P | undefined {
  const s = hostFactsStore.getState();
  if (!balanceSaid(s.balance)) return undefined;
  const pool = copies.filter((c) => servesTheBox(c.environmentId) && connected(c.environmentId));
  if (pool.length < 2) return undefined;
  // Words he left unsent keep their computer: a new start opens them again.
  const kept = Object.values(projectDraftsStore.getState().records);
  const drafted = pool.find((c) => kept.some((d) => d.projectId === c.id && d.environmentId === c.environmentId && !holdsNothing(d)));
  if (drafted) return drafted;
  const held = new Set(heldBack(s.held));
  const order = hisOrder(s.orders);
  const place = (id: string): number => (order.includes(id) ? order.indexOf(id) : Infinity);
  const rows = pool.flatMap((copy) => {
    const row = entryOf(s, copy.environmentId);
    const name = registry.environment(copy.environmentId)?.name ?? copy.environmentId;
    return row && !held.has(row.environmentId) && openNow(row.facts) ? [{ copy, entry: { ...row, name } as HostEntry }] : [];
  });
  // The box first where he set no order, as placement has it.
  const box = (id: string): number => (registry.statusOf(id).lastHello?.build?.headless === true ? 0 : 1);
  rows.sort((a, b) => place(a.entry.environmentId) - place(b.entry.environmentId) || box(a.copy.environmentId) - box(b.copy.environmentId) || a.entry.name.localeCompare(b.entry.name));
  if (!rows.length) return undefined;
  const pick = roomiest(rows.map((r) => r.entry), order.length > 0);
  return rows.find((r) => r.entry === pick)?.copy;
}
