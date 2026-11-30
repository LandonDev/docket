/**
 * A Work subagent shown in its thread's chat place (docs/agents/work-subagent-file.md): which child each root's pane
 * shows, and the one door every desktop open of a child goes through. First-paint code that imports nothing: the rule
 * that sends a Work child in place (work/watch/route.ts) rides the Work canvas chunk, which is loaded wherever a Work
 * root's seat is mounted and so wherever a child can go in place; until it is, every child takes today's path.
 */

export interface ShownSubagent {
  id: string;
  environmentId: string;
  /** A key opened it (Enter on a row): its composer takes the caret. */
  byKey: boolean;
  /** The control that opened it: Back gives it the focus again. */
  from: Element | null;
}

const shown = new Map<string, ShownSubagent>();
const seats = new Map<string, number>();
const listeners = new Set<() => void>();
/** The canvas chunk's rule: shows `id` in place and answers true, or answers false for today's path. */
let place: ((id: string) => boolean) | null = null;

export const subagentPort = {
  /** The canvas chunk installs where a child goes in place (work/watch/route.ts). */
  route(rule: (id: string) => boolean): void {
    place = rule;
  },
  /** The subagent a root's pane shows, or null. */
  shownOf: (rootId: string): ShownSubagent | null => shown.get(rootId) ?? null,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** A root's Work seat is mounted (ThreadView): a child of it may open in place. Returns its off. */
  seat(rootId: string): () => void {
    seats.set(rootId, (seats.get(rootId) ?? 0) + 1);
    return () => {
      const left = (seats.get(rootId) ?? 1) - 1;
      if (left > 0) seats.set(rootId, left);
      else seats.delete(rootId);
    };
  },
  seated: (rootId: string): boolean => seats.has(rootId),
  /** Show a child in its root's pane. The same child again changes nothing; another takes its place, Back still returning to the first opener. */
  openSubagent(rootId: string, child: { id: string; environmentId: string }, how: { byKey?: boolean; from?: Element | null } = {}): void {
    const was = shown.get(rootId);
    if (was?.id === child.id && was.environmentId === child.environmentId) return;
    shown.set(rootId, { ...child, byKey: how.byKey === true, from: was?.from ?? how.from ?? null });
    for (const listener of listeners) listener();
  },
  closeSubagent(rootId: string): void {
    if (shown.delete(rootId)) for (const listener of listeners) listener();
  },
  /** The one door: a Work child the rule places goes in place; anything else to `otherwise` (today's path). */
  openChild(id: string, otherwise?: ((id: string) => void) | null): void {
    if (!place?.(id)) otherwise?.(id);
  },
};
