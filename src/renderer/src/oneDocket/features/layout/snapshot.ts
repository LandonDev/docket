import { isWindowKey, mergeLayoutEntry, type LayoutEntry, type WorkspaceLayout } from "@shared/workspaceLayout";
import { moveSavedOrder, moveSavedState, type WorkspaceKey } from "../../identity";

export type KeyMoves = ReadonlyMap<WorkspaceKey, WorkspaceKey>;

export interface LayoutSnapshot {
  readonly order: readonly WorkspaceKey[];
  readonly hidden: ReadonlySet<WorkspaceKey>;
  readonly follow: boolean;
  favorites(key: WorkspaceKey, defaults?: readonly string[]): readonly string[];
}

// Only window aliases change the stored keys. The linker may undo or
// replace a link, so resolve wire keys through the current identity on read.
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
    order: renamed && order ? { ...order, value: moveSavedOrder(order.value as WorkspaceKey[], aliases) } : order,
    workspaces: entries.size ? Object.fromEntries(entries) : undefined,
  };
}

export function snapshot(record: WorkspaceLayout, moves: KeyMoves, follow: boolean) {
  const rows = new Map(Object.entries(record.workspaces ?? {}) as [WorkspaceKey, LayoutEntry][]);
  const entries = moveSavedState(rows, moves, mergeLayoutEntry);
  const hidden = new Set<WorkspaceKey>();
  for (const [key, entry] of entries) if (entry.hidden?.value) hidden.add(key);
  const view: LayoutSnapshot = {
    order: moveSavedOrder((record.order?.value ?? []) as WorkspaceKey[], moves),
    hidden,
    follow,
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
