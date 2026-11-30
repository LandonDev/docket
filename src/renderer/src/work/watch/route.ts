import { subagentPort } from "../../lib/subagentPort";
import { sessionStore } from "../../lib/tcserver/store";

/**
 * Where a desktop open of a child goes (docs/agents/work-subagent-file.md "Every way in"): a Work child
 * (`scope: 'work'`) whose every parent row is listed on its own host goes in place in its root's pane while that
 * pane's seat is mounted. Every other child, a code thread's above all, takes the path it has today. Installed into
 * the first paint's port (lib/subagentPort.ts) when the Work canvas chunk loads: a mounted Work seat has loaded it.
 */

/** What the rule reads of a row. */
export interface ChildRow {
  id: string;
  parentId: string | null;
  environmentId: string;
  scope?: string;
}

const MAX_HOPS = 32;

/** The root a child goes in place under, or null: not a Work child, or a parent missing or on another host. */
export function rootIn(id: string, rowOf: (id: string) => ChildRow | null | undefined): string | null {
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

/** Whether the event being handled now is a key's: Enter or Space on a row reads as a click with no pointer. */
function byKeyNow(): boolean {
  const event = (globalThis as { event?: Event }).event;
  return !!event && (event.type.startsWith("key") || (event.type === "click" && (event as MouseEvent).detail === 0));
}

/** Shows the child in place and answers true, or answers false for today's path. */
export function placeChild(id: string, rowOf: (id: string) => ChildRow | null | undefined = (at) => sessionStore.metaOf(at)): boolean {
  const root = rootIn(id, rowOf);
  const child = root && subagentPort.seated(root) ? rowOf(id) : null;
  if (!root || !child) return false;
  subagentPort.openSubagent(root, { id: child.id, environmentId: child.environmentId }, { byKey: byKeyNow(), from: globalThis.document?.activeElement ?? null });
  return true;
}

/** The local root a Work child goes in place under, read from the store: for an open from anywhere (lib/openWorkChild.ts). */
export const workChildRoot = (id: string): string | null => rootIn(id, (at) => sessionStore.metaOf(at));

subagentPort.route((id) => placeChild(id));
