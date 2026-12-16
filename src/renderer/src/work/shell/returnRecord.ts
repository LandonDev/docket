import { enabled as oneDocketEnabled } from "../../oneDocket/switch";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { keptReturns, RETURN_KEY, returnFor, returnOf as read, returnWindow, windowSpots, type WorkSpot } from "../../lib/workReturn";

/**
 * The writer of "where he was" (lib/workReturn.ts holds the read the first paint needs; docs/agents/work-return.md).
 * Each window writes its own entry; twelve windows are kept, the least recently written go first.
 */
const WINDOWS = 12;
let spots: Record<string, WorkSpot> | null = null;

/** Kept views share the native record with the frame. Scope reads and
 * merges alike so a replacement job cannot inherit the old job's items. */
function ownerOf(id: string) {
  if (!oneDocketEnabled()) return;
  const rows = workspaceStore.getSnapshot().workspaces.filter(w => w.id === id);
  return rows.length > 1 ? null : rows[0];
}

export function returnOf(id: string, selected?: { id: string; environmentId: string; sector?: string | null }): WorkSpot {
  const owner = ownerOf(id);
  if (owner === null) return {};
  if (selected && oneDocketEnabled()) return returnFor(selected);
  return owner ? returnFor(owner) : read(id);
}

/** Merges into the workspace's record; a place set to undefined is dropped. */
export function keepReturn(workspaceId: string, patch: WorkSpot): void {
  spots ??= windowSpots(returnWindow());
  const owner = ownerOf(workspaceId);
  if (owner === null) return;
  const previous = spots[workspaceId] ?? {};
  const was = owner ? returnFor(owner, previous) : previous;
  const binding = owner ? { environmentId: owner.environmentId, sector: owner.sector ?? null } : {};
  const next = { ...was, ...patch, ...binding, ...(patch.places ? { places: { ...was.places, ...patch.places } } : {}) };
  if (JSON.stringify(next) === JSON.stringify(previous)) return;
  spots[workspaceId] = JSON.parse(JSON.stringify(next)) as WorkSpot;
  try {
    const all = keptReturns();
    all[returnWindow()] = { at: Math.max(Date.now(), ...Object.values(all).map((w) => w.at + 1)), spots };
    for (const id of Object.keys(all).sort((a, b) => all[a]!.at - all[b]!.at).slice(0, -WINDOWS)) delete all[id];
    globalThis.localStorage?.setItem(RETURN_KEY, JSON.stringify(all));
  } catch {
    // unstored: the next read finds what was stored before
  }
}

/** Test seam: forget what this window wrote, as a reload does; `newWindow`, as a relaunch does. */
export function forgetReturnWindow(newWindow = false): void {
  spots = null;
  if (newWindow) globalThis.sessionStorage?.removeItem(RETURN_KEY);
}
