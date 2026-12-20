import type { PlaceFold } from "@shared/workspaceLayoutMerge";

// The order and folds of a tab's project sections, kept in this window's storage. The synced layout names a
// place by its workspace key (src/shared/workspaceLayout.ts), and a project's id is not one: until that record
// can name a project, his choice for a project section stays on this computer.

export type ProjectSide = { order: readonly string[]; folds: Readonly<Record<string, PlaceFold>> };

const prefix = "docket.oneDocket.projectSide.v1.";
const NONE: ProjectSide = { order: [], folds: {} };
const FOLDS: readonly unknown[] = ["open", "running", "closed"];
const held = new Map<string, ProjectSide>();
const listeners = new Set<() => void>();

function saved(workspace: string): ProjectSide {
  try {
    const value = JSON.parse(localStorage.getItem(prefix + workspace) ?? "null");
    if (!value || typeof value !== "object") return NONE;
    const order = Array.isArray(value.order) ? value.order.filter((id: unknown) => typeof id === "string") : [];
    const folds = Object.fromEntries(Object.entries(value.folds ?? {}).filter(([, fold]) => FOLDS.includes(fold)));
    return { order, folds: folds as Record<string, PlaceFold> };
  } catch {
    return NONE;
  }
}

export const projectSide = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** Stable until it changes. */
  get(workspace: string): ProjectSide {
    let side = held.get(workspace);
    if (!side) held.set(workspace, side = saved(workspace));
    return side;
  },
  set(workspace: string, change: Partial<ProjectSide>) {
    const next = { ...projectSide.get(workspace), ...change };
    held.set(workspace, next);
    try { localStorage.setItem(prefix + workspace, JSON.stringify(next)); } catch { /* Kept while the window lives. */ }
    for (const listener of listeners) listener();
  },
};
