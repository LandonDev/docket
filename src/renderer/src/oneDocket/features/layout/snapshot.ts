import { mergeLayoutEntry, type LayoutEntry, type WorkspaceLayout } from "@shared/workspaceLayout";
import { moveSavedOrder, moveSavedState, type WorkspaceKey } from "../../identity";

export type KeyMoves = ReadonlyMap<WorkspaceKey, WorkspaceKey>;

export interface LayoutSnapshot {
  readonly order: readonly WorkspaceKey[];
  readonly hidden: ReadonlySet<WorkspaceKey>;
  readonly follow: boolean;
  favorites(key: WorkspaceKey, defaults?: readonly string[]): readonly string[];
}

// A hello can replace "local" before the linker supplies the final key.
// Resolve both steps before calling the identity helpers. Ignore cycles.
export function savedMoves(record: WorkspaceLayout): KeyMoves {
  const moves = new Map<WorkspaceKey, WorkspaceKey>();
  for (const from of Object.keys(record.workspaces ?? {}) as WorkspaceKey[]) {
    let to = from;
    const seen = new Set<WorkspaceKey>();
    while (!seen.has(to)) {
      seen.add(to);
      const next = record.workspaces?.[to]?.movedTo?.value as WorkspaceKey | undefined;
      if (!next) {
        if (to !== from) moves.set(from, to);
        break;
      }
      to = next;
    }
  }
  return moves;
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
