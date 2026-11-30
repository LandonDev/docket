/**
 * Kept places (docs/agents/work-perf.md "Kept places"): the Work view frames, and the columns, a window keeps mounted
 * and hidden after he leaves them, so a return shows what he left in its first frame instead of building it again.
 * This is the list alone, pure: which places are kept, in the order they were last shown, and when each must go.
 * The surfaces that keep them (work/shell/WorkViewPage.tsx, chrome/Sidebar.tsx) hold one list each and render a kept
 * place inside React's `<Activity mode="hidden">`: its DOM and state stay, its effects stop.
 *
 * The bound is the shown place and two more. A place goes when:
 * - it was hidden for 15 minutes, the LifeOS session's own idle life (work/shell/lifeos.ts IDLE_CLOSE_MS);
 * - its workspace is removed, or linked again to another host or sector;
 * - Work is turned off on its host;
 * - its host's permissions or link change (another key, other capabilities, the key refused).
 * Nothing here is a permission: every act a kept place makes still goes to its host, which refuses what is gone.
 */

/** The shown place and two kept ones. */
export const KEPT_AT_MOST = 3;
/** A place hidden this long is dropped: as long as an unread LifeOS session stays open. */
export const KEPT_HIDDEN_MS = 15 * 60_000;

export interface KeptPlace {
  /** What the place is: `workspace:view` for a Work view frame, the scope for a column. */
  key: string;
  /** The Work workspace it belongs to, if any (the column of the home or the Work Chats has none). */
  workspaceId: string | null;
  /** Its host. */
  environmentId: string | null;
  /** The workspace's sector when it was first shown: a workspace linked to another one drops it. */
  sector: string | null;
  /** Its host's permissions and link when it was shown (`hostStamp`), null while not known. */
  stamp: string | null;
  /** When he left it; null while shown. */
  hiddenAt: number | null;
}

/** What the window knows now, to judge each kept place against. */
export interface KeptWorld {
  now: number;
  /** The loaded workspaces by id, with their host and sector; null while the catalog has not loaded (nothing drops then). */
  workspaces: ReadonlyMap<string, { environmentId: string; sector: string | null | undefined }> | null;
  /** The hosts whose Work is on; null where the place is not Work's (a code column). */
  workHosts: ReadonlySet<string> | null;
  /** Each host's stamp now (`hostStamp`); a host it does not name is unknown and keeps its places. */
  stamps: ReadonlyMap<string, string | null>;
}

/** A host's permissions and link as one string: its key and capabilities, or `refused` when it no longer accepts the key. */
export function hostStamp(status: { transport: string; lastHello: { key?: { id: string }; caps: readonly string[] } | null } | null | undefined): string | null {
  if (!status) return null;
  if (status.transport === "unauthorized") return "refused";
  const hello = status.lastHello;
  if (!hello) return null;
  return `${hello.key?.id ?? ""}|${[...hello.caps].sort().join(",")}`;
}

/**
 * The list after `place` is shown at `now`: it goes first, shown; the place shown before is hidden from now; past the
 * bound the least recently shown leave. `place` null hides what was shown and keeps it.
 */
export function showPlace(list: readonly KeptPlace[], place: Omit<KeptPlace, "hiddenAt"> | null, now: number, atMost = KEPT_AT_MOST): KeptPlace[] {
  const rest = list.filter((p) => p.key !== place?.key).map((p) => (p.hiddenAt === null ? { ...p, hiddenAt: now } : p));
  if (!place) return rest.slice(0, atMost);
  const was = list.find((p) => p.key === place.key);
  // A place shown again keeps the stamp it was kept under unless the shown one is newer and known.
  const shown: KeptPlace = { ...place, stamp: place.stamp ?? was?.stamp ?? null, hiddenAt: null };
  return [shown, ...rest].slice(0, atMost);
}

/** Why a place must go now, or null to keep it. A shown place that must go stays drawn, live, until he leaves it, and is not kept then. */
export function dropReason(place: KeptPlace, world: KeptWorld): "hidden" | "removed" | "relinked" | "work-off" | "host-changed" | null {
  if (place.hiddenAt !== null && world.now - place.hiddenAt >= KEPT_HIDDEN_MS) return "hidden";
  if (place.workspaceId && world.workspaces) {
    const w = world.workspaces.get(place.workspaceId);
    if (!w) return "removed";
    if (w.environmentId !== place.environmentId || (w.sector ?? null) !== place.sector) return "relinked";
  }
  if (place.environmentId && world.workHosts && !world.workHosts.has(place.environmentId)) return "work-off";
  if (place.environmentId && place.stamp !== null && world.stamps.has(place.environmentId)) {
    const now = world.stamps.get(place.environmentId) ?? null;
    if (now !== null && now !== place.stamp) return "host-changed";
  }
  return null;
}

/** The list with every place that must go gone; the same array when none must, so a store can tell nothing changed. */
export function dropStale(list: readonly KeptPlace[], world: KeptWorld): readonly KeptPlace[] {
  const kept = list.filter((p) => dropReason(p, world) === null);
  return kept.length === list.length ? list : kept;
}

/** The earliest moment a hidden place reaches its 15 minutes, for one timer; null when nothing is hidden. */
export function nextExpiry(list: readonly KeptPlace[]): number | null {
  let at: number | null = null;
  for (const p of list) if (p.hiddenAt !== null) at = at === null ? p.hiddenAt + KEPT_HIDDEN_MS : Math.min(at, p.hiddenAt + KEPT_HIDDEN_MS);
  return at;
}
