import { create } from "zustand";
import type { SessionMeta } from "./tcserver/types";

export type DormantRoot = Pick<SessionMeta, "id" | "threadType"> & { isMaster?: boolean };
export type DormantPick = { roots: readonly DormantRoot[]; active?: string | null };

export const useDormantPick = create<{ pick: DormantPick | null }>(() => ({ pick: null }));
export const closeDormantPick = () => useDormantPick.setState({ pick: null });

/** The old per-type shortcuts still act in one press. The all-types row
 * opens the chooser even when there is just one type. */
export function archiveDormantThreads(roots: readonly DormantRoot[], active?: string | null, shortcut = false): void {
  if (!roots.length) return;
  if (shortcut) void import("./archiveDormant").then(m => m.archiveDormant(roots, active));
  else useDormantPick.setState({ pick: { roots, active } });
}
