/**
 * A Work subagent shown in its thread's chat place (docs/agents/work-subagent-file.md): which child each root's pane
 * shows, and the one router every desktop open of a child goes through. A Work child (`scope: 'work'`) whose every
 * parent row is in the store on its own host goes in place in its root's pane while that pane's seat is mounted;
 * every other child, and a Work child whose root is not on screen, takes the path it has today. First-paint code:
 * imports nothing (the store hands it its rows, lib/tcserver/store.ts); the view is the `work-watch` chunk.
 */

export interface ShownSubagent {
  id: string;
  environmentId: string;
  /** A key opened it (Enter on a row): its composer takes the caret. */
  byKey: boolean;
  /** The control that opened it: Back gives it the focus again. */
  from: Element | null;
}

/** What the router reads of a row. */
export interface ChildRow {
  id: string;
  parentId: string | null;
  environmentId: string;
  scope?: string;
  working?: { things: readonly unknown[] } | null;
}

const MAX_HOPS = 32;
const shown = new Map<string, ShownSubagent>();
const seats = new Map<string, number>();
const listeners = new Set<() => void>();
let rowOf: (id: string) => ChildRow | null | undefined = () => null;
const emit = (): void => {
  for (const listener of listeners) listener();
};

/** The root a child goes in place under: a Work child whose whole ancestry is listed on its host; null for any other. */
function rootOf(id: string): string | null {
  const child = rowOf(id);
  if (!child || child.scope !== "work" || !child.parentId) return null;
  let at = child;
  for (let hop = 0; at.parentId; hop++) {
    const parent = rowOf(at.parentId);
    if (!parent || parent.environmentId !== child.environmentId || hop >= MAX_HOPS) return null;
    at = parent;
  }
  return at.id;
}

/** Whether the event being handled now is a key's (Enter or Space on a row reads as a click with no pointer). */
function byKeyNow(): boolean {
  const event = (globalThis as { event?: Event }).event;
  return !!event && (event.type.startsWith("key") || (event.type === "click" && (event as MouseEvent).detail === 0));
}

export const subagentPort = {
  /** The store's rows, by id (lib/tcserver/store.ts gives them at load; a test gives its own). */
  rows(lookup: (id: string) => ChildRow | null | undefined): void {
    rowOf = lookup;
  },
  /** The subagent a root's pane shows, or null. */
  shownOf: (rootId: string): ShownSubagent | null => shown.get(rootId) ?? null,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** A root's Work seat is mounted (ThreadView): a child of it opens in place. Returns its off. */
  seat(rootId: string): () => void {
    seats.set(rootId, (seats.get(rootId) ?? 0) + 1);
    return () => {
      const left = (seats.get(rootId) ?? 1) - 1;
      if (left > 0) seats.set(rootId, left);
      else seats.delete(rootId);
    };
  },
  /** Show a child in its root's pane. The same child again changes nothing; another takes its place, Back still returning to the first opener. */
  openSubagent(rootId: string, child: { id: string; environmentId: string }, how: { byKey?: boolean; from?: Element | null } = {}): void {
    const was = shown.get(rootId);
    if (was?.id === child.id && was.environmentId === child.environmentId) return;
    shown.set(rootId, { ...child, byKey: how.byKey === true, from: was?.from ?? how.from ?? null });
    emit();
  },
  closeSubagent(rootId: string): void {
    if (shown.delete(rootId)) emit();
  },
  /** The one router: a Work child with a local, mounted root goes in place; anything else to `otherwise` (today's path). */
  openChild(id: string, otherwise?: ((id: string) => void) | null): void {
    const root = rootOf(id);
    const child = root && seats.has(root) ? rowOf(id) : null;
    if (!root || !child) return otherwise?.(id);
    subagentPort.openSubagent(root, { id: child.id, environmentId: child.environmentId }, { byKey: byKeyNow(), from: globalThis.document?.activeElement ?? null });
  },
  /** A child of this thread, at any depth, has a record of what it is working on: the watch chunk is worth asking for. */
  hasRecord(rootId: string, childrenOf: (id: string) => readonly ChildRow[]): boolean {
    const todo = [rootId];
    for (let seen = 0; todo.length && seen < 512; seen++) {
      for (const child of childrenOf(todo.pop()!)) {
        if (child.working?.things.length) return true;
        todo.push(child.id);
      }
    }
    return false;
  },
};
