import type { LayoutEntry, WorkspaceLayout } from "@shared/workspaceLayout";
import { isWindowKey, MAX_LAYOUT_KEYS, mergeLayoutEntry, mergeWorkspaceLayout } from "@shared/workspaceLayoutMerge";
import type { PlaceFold } from "@shared/workspaceLayoutMerge";
import { moveSavedOrder, moveSavedState, type WorkspaceKey } from "../../identity";

export type KeyMoves = ReadonlyMap<WorkspaceKey, WorkspaceKey>;

/** `classic`: the colour came from Classic by import, not from a choice made here. */
export type Look = { color?: number | string | null; mascot?: string | null; classic?: boolean };

/** A tab's side column as he left it: the order of its places and each place's fold. */
export type Side = { order: readonly string[]; folds: Readonly<Record<string, PlaceFold>> };
/** Side column choices this window cannot save yet (a follower's, or of a key no other computer knows), by tab. */
export type HeldSides = ReadonlyMap<WorkspaceKey, { places?: readonly string[]; folds?: Readonly<Record<string, PlaceFold>> }>;

export interface LayoutSnapshot {
  readonly order: readonly WorkspaceKey[];
  readonly hidden: ReadonlySet<WorkspaceKey>;
  readonly follow: boolean;
  readonly confirmed: boolean;
  /** The limit lines he closed on any of his computers, by notice: what each showed then. */
  readonly closed?: Readonly<Record<string, string>>;
  look?(key: WorkspaceKey): Look;
  /** A place absent from the order keeps its linked place after the ordered ones; one absent from the folds keeps the default. */
  side?(key: WorkspaceKey): Side;
  favorites(key: WorkspaceKey, defaults?: readonly string[]): readonly string[];
}

// Keep native wire keys underneath live links. Resolve window aliases once.
export function resolveWindowKeys(record: WorkspaceLayout, moves: KeyMoves, wireHost?: (host: string) => string): WorkspaceLayout {
  const aliases = new Map<WorkspaceKey, WorkspaceKey>();
  for (const [from, to] of moves) {
    if (!isWindowKey(from) || isWindowKey(to)) continue;
    // Hello and the link may arrive together. Keep the native wire key
    // underneath the live link so a subsequent unlink can undo the fold.
    const wire = wireHost && from.replace(/:(local|web):/, (_, host) => `:${wireHost(host)}:`) as WorkspaceKey;
    aliases.set(from, wire && moves.get(wire) === to ? wire : to);
  }
  if (!aliases.size) return record;
  const rows = new Map(Object.entries(record.workspaces ?? {}) as [WorkspaceKey, LayoutEntry][]);
  const entries = moveSavedState(rows, aliases, mergeLayoutEntry);
  const order = record.order;
  const renamed = order?.value.some(id => aliases.has(id as WorkspaceKey));
  if (!renamed && rows === entries) return record;
  return {
    ...record,
    order: renamed && order ? { ...order, value: moveSavedOrder(order.value as WorkspaceKey[], aliases) } : order,
    workspaces: entries.size ? Object.fromEntries(entries) : undefined,
  };
}

export function snapshot(record: WorkspaceLayout, moves: KeyMoves, follow: boolean, confirmed = false, held?: HeldSides) {
  const rows = new Map(Object.entries(record.workspaces ?? {}) as [WorkspaceKey, LayoutEntry][]);
  const entries = moveSavedState(rows, moves, mergeLayoutEntry);
  const hidden = new Set<WorkspaceKey>();
  for (const [key, entry] of entries) if (entry.hidden?.value) hidden.add(key);
  const view: LayoutSnapshot = {
    order: moveSavedOrder((record.order?.value ?? []) as WorkspaceKey[], moves),
    hidden,
    follow,
    confirmed,
    closed: record.notices && Object.fromEntries(Object.entries(record.notices).map(([id, closed]) => [id, closed.value])),
    look(key) {
      const row = entries.get(moves.get(key) ?? key);
      return { color: row?.color?.value, mascot: row?.mascot?.value, classic: row?.color?.at === 1 || undefined };
    },
    side(key) {
      const id = moves.get(key) ?? key;
      const row = entries.get(id);
      const own = held?.get(id);
      // A place saved under its own key answers under its link once it has one.
      const now = (place: string) => moves.get(place as WorkspaceKey) ?? place;
      // What the window holds lies over what is saved, place by place.
      const folds = { ...row?.folds?.value, ...own?.folds };
      return {
        order: (own?.places ?? row?.places?.value ?? []).map(now),
        folds: Object.fromEntries(Object.entries(folds).map(([place, fold]) => [now(place), fold])),
      };
    },
    favorites(key, defaults = []) {
      const flags = entries.get(moves.get(key) ?? key)?.favorites ?? {};
      const ids = defaults.filter(id => !flags[id]);
      const added = Object.entries(flags).filter(([, flag]) => flag.value)
        .sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : 1));
      return [...ids, ...added.map(([id]) => id)];
    },
  };
  return { view, entries };
}

// A choice made on a group belongs to its departing copies too. Keep the
// original clocks so a newer choice on a copy or its next group still wins.
function carryLinkedChoices(
  record: WorkspaceLayout, before: KeyMoves, after: KeyMoves,
  entries: ReadonlyMap<WorkspaceKey, LayoutEntry>, stamp: (order: { at: number }) => number,
): WorkspaceLayout {
  const live = new Set(after.values());
  const departed = new Map<string, WorkspaceKey[]>();
  const rows: Record<string, LayoutEntry> = {};
  const known = new Set([...before].filter(([key]) => !isWindowKey(key)).map(([, link]) => link));
  for (const [wire, link] of before) {
    if (wire === link || !wire.startsWith("code:") || after.get(wire) === link) continue;
    // Before hello a local copy can be the only known member. Once its
    // wire key exists, skip the duplicate alias and ordinary host renames.
    if (isWindowKey(wire) && (known.has(link) || link.includes(":", 5))) continue;
    // A missing copy may be offline. Leave its group in place until we
    // see the copy under a different link or as a standalone workspace.
    if (!after.has(wire)) {
      live.add(link);
      continue;
    }
    const choices = entries.get(link);
    if (choices) rows[wire] = choices;
    const copies = departed.get(link) ?? [];
    copies.push(wire);
    departed.set(link, copies);
  }
  if (!departed.size) return record;
  const change: WorkspaceLayout = { workspaces: rows };
  const order = record.order;
  if (order?.value.some(key => departed.has(key))) {
    const expanded = order.value.flatMap(key => {
      const copies = departed.get(key);
      if (!copies) return [key];
      return live.has(key as WorkspaceKey) ? [key, ...copies] : copies;
    });
    change.order = { at: stamp(order), value: [...new Set(expanded)].slice(0, MAX_LAYOUT_KEYS) };
  }
  return mergeWorkspaceLayout(record, change);
}

// Record only the membership needed to recover a saved group choice.
// A self mapping means we actually saw the standalone workspace.
export function rememberLinks(record: WorkspaceLayout, moves: KeyMoves, stamp: (old?: { at: number }) => number) {
  const links: NonNullable<WorkspaceLayout["links"]> = {};
  const order = new Set(record.order?.value);
  for (const [wire, link] of moves) {
    if (wire === link || isWindowKey(wire) || !wire.startsWith("code:") || !link.startsWith("code:")) continue;
    const old = record.links?.[wire];
    if (!old?.value && !order.has(link) && !record.workspaces?.[link]) continue;
    if (old?.value !== link) links[wire] = { value: link, at: stamp(old) };
  }
  for (const [wire, old] of Object.entries(record.links ?? {})) {
    if (old.value && moves.get(wire as WorkspaceKey) === wire)
      links[wire] = { value: null, at: stamp(old) };
  }
  return Object.keys(links).length ? mergeWorkspaceLayout(record, { links }) : record;
}

export function reconcileLinks(
  record: WorkspaceLayout, moves: KeyMoves, stamp: (old?: { at: number }) => number, previous?: KeyMoves,
) {
  const before = new Map(previous);
  for (const [wire, link] of Object.entries(record.links ?? {})) {
    if (link.value && !before.has(wire as WorkspaceKey)) before.set(wire as WorkspaceKey, link.value as WorkspaceKey);
  }
  const prior = snapshot(record, before, false);
  const carried = carryLinkedChoices(record, before, moves, prior.entries, stamp);
  return rememberLinks(carried, moves, stamp);
}
