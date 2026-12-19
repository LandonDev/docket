import type { PlaceFold } from "@shared/workspaceLayoutMerge";
import { threadKey } from "../../navigation/routes";
import { out, section, type Item } from "./scope";

// How a workspace tab's side column is read, top to bottom: every thread that
// needs him in one group, then each place with what is at work leading what
// rests. A thread is listed once: in the group while its own row needs him,
// else in its place or under its master.

export type Fold = PlaceFold;
export const FOLDS: readonly Fold[] = ["open", "running", "closed"];
export const FOLD_WORDS: Record<Fold, string> = { open: "Open", running: "Show running only", closed: "Close" };
/** A tab of more places than this starts each one on what is at work alone. */
export const FEW_PLACES = 5;

type Pending = Item["pending"][number];
export type Need = {
  key: string;
  /** The place its root is listed in: a project's key, or the tab's one place. */
  place: string;
  /** The master whose batch it is of: a row in this group stands by itself. */
  master?: Item;
} & ({ item: Item; pending?: undefined } | { pending: Pending; item?: undefined });

export type Place = {
  /** At work, itself or below: masters first. What a place folded to "running" still shows. */
  working: Item[];
  resting: Item[];
  /** Threads at work among the rows listed here, at any depth, by the tab's own rule (`workingByTab`). */
  work: number;
};

/** Its own row asks him: the amber mark is its own, not a thread's under it. */
export const ownNeed = ({ row }: Item) => row.needsYou || (row.status === "waiting" && !row.needCleared);

/** Threads at work that this row stands for with what is listed under it, as the tab counts them. A thread lifted
 *  out of the family counts where it is listed. */
export function workOf(item: Item, lifted?: ReadonlySet<Item>): number {
  let sum = item.row.atWork ?? 0;
  for (const child of item.children) if (!lifted?.has(child)) sum += workOf(child, lifted);
  return sum;
}

/**
 * The column of a tab. `groups` is the scope's answer: each place's roots in
 * its own order. Every thread whose own row needs him leaves its place, or
 * its master, for the group at the top, with whatever is under it; `lifted`
 * names them, so a master's fold lists none of them twice. A master keeps
 * counting them: its pass and its mark still read the whole batch. Each
 * heading's `work` counts what is listed under it, so the headings add up to
 * the tab's own number (`workingByTab`).
 */
export function column(groups: ReadonlyMap<string, readonly Item[]>) {
  const needs: Need[] = [];
  const lifted = new Set<Item>();
  for (const [place, roots] of groups) {
    const walk = (item: Item, master?: Item) => {
      if (ownNeed(item)) {
        lifted.add(item);
        needs.push({ key: threadKey(item.row.ref), place, master, item });
      }
      for (const child of item.children) walk(child, item);
      for (const pending of item.pending)
        if (pending.status === "waiting") needs.push({ key: threadKey(pending.ref), place, master: item, pending });
    };
    for (const root of roots) walk(root);
  }
  const places = new Map<string, Place>();
  for (const [place, roots] of groups) {
    const at: Place = { working: [], resting: [], work: 0 };
    for (const root of roots) {
      if (lifted.has(root)) continue;
      const work = workOf(root, lifted);
      at.work += work;
      (work > 0 ? at.working : at.resting).push(root);
    }
    places.set(place, at);
  }
  let work = 0;
  for (const item of lifted) work += workOf(item, lifted);
  // Needs hold the order their waits began in, as the old state order did.
  const since = (need: Need) => need.item?.row.busySince ?? need.master?.row.busySince ?? 0;
  needs.sort((a, b) => since(a) - since(b) || a.key.localeCompare(b.key));
  return { needs, lifted, places, work };
}

/** The batch threads a master's fold lists, and the ones over that its Finished row holds. `open` is the thread in
 *  the pane: it stays listed while he reads it. */
export function batchRows(item: Item, lifted: ReadonlySet<Item>, open?: string) {
  const live: Item[] = [];
  const done: Item[] = [];
  for (const child of item.children) {
    if (lifted.has(child)) continue;
    // Still out, wanting him (an unread result, a need under it), or open in the pane: it stays in the list.
    (out(child) || child.unread || section(child) === "Needs you" || holds(child, open) ? live : done).push(child);
  }
  return { live, done };
}

function holds(item: Item, open?: string): boolean {
  return !!open && (threadKey(item.row.ref) === open || item.children.some(child => holds(child, open)));
}

/** The fold a press steps to: everything, what is at work alone, the heading alone. A place with nothing at work
 *  has no middle step, and one saved there opens. */
export function nextFold(fold: Fold, atWork: boolean): Fold {
  if (fold === "open") return atWork ? "running" : "closed";
  return fold === "running" && atWork ? "closed" : "open";
}

/** A place he never folded: open in a tab of few, what is at work alone in a tab of many. */
export const defaultFold = (places: number): Fold => (places > FEW_PLACES ? "running" : "open");

/** His order first, then the places he never moved, in the order they were linked. */
export function orderPlaces<T extends string>(names: readonly T[], saved: readonly string[]): T[] {
  const rank = new Map(saved.map((name, index) => [name, index]));
  return names
    .map((name, index) => ({ name, at: rank.get(name) ?? saved.length + index }))
    .sort((a, b) => a.at - b.at)
    .map(({ name }) => name);
}

/** The whole order with one place a step up or down, or null where it has nowhere to go. */
export function movePlace<T extends string>(names: readonly T[], name: T, by: -1 | 1): T[] | null {
  const from = names.indexOf(name);
  const to = from + by;
  if (from < 0 || to < 0 || to >= names.length) return null;
  const next = [...names];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
