/**
 * Back and Forward over the places he saw (docs/agents/menu-bar.md "Back and
 * Forward"): a tab, an empty workspace, a Work view of a workspace with the thing it was opened on,
 * or one of the pages above the Work workspaces (Today, Projects, Review).
 * Settings, the Inbox, Search and the other pages over a place are not places:
 * Back closes one first. `lib/tabVisitHistory.ts` keeps its own trail of tabs,
 * which only the warm-tab rule reads.
 *
 * One entry is one committed choice. A step hands back a token: while it is
 * the latest, nothing is recorded (the restore's own writes, however late they
 * land); `endStep` moves the cursor if the restore landed and leaves it where
 * it was if not. An entry that is gone is skipped either way. Pure: the window's
 * store is stores/placeVisits.ts.
 */

/** A Work view's thing to stand on, kept with the entry (lib/workSwitch.ts OpenWorkView). */
export type ViewPlace = {
  workspaceId: string;
  view: string;
  project?: string;
  task?: string;
  mail?: string;
  event?: string;
  person?: string;
  chat?: string;
  message?: string;
};

export type Place =
  | { kind: "tab"; tabId: string }
  | { kind: "workspace"; workspaceId: string; environmentId: string }
  | { kind: "view"; view: ViewPlace; environmentId?: string; sector?: string | null }
  | { kind: "page"; page: string };

export type PlaceVisits = {
  entries: readonly Place[];
  /** The entry on screen; -1 with none. */
  cursor: number;
  /** The step under way: its token and the entry it goes to. */
  restoring: { token: number; index: number } | null;
};

export const MAX_PLACE_VISITS = 50;

/** The three pages above the Work workspaces that are places. */
export const TOP_PAGES: ReadonlySet<string> = new Set(["today", "projects", "review"]);

const TARGETS = ["project", "task", "mail", "event", "person", "chat", "message"] as const;

export const emptyPlaceVisits = (): PlaceVisits => ({ entries: [], cursor: -1, restoring: null });

/** A view as an entry keeps: its workspace, its view and the thing it was opened on. */
export function viewPlace(open: { workspaceId: string; view: string } & Partial<Record<(typeof TARGETS)[number], unknown>>): ViewPlace {
  const place: ViewPlace = { workspaceId: open.workspaceId, view: open.view };
  for (const key of TARGETS) {
    const value = open[key];
    if (typeof value === "string") place[key] = value;
  }
  return place;
}

function targetOf(view: ViewPlace): string {
  return TARGETS.some((key) => view[key]) ? TARGETS.map((key) => view[key] ?? "").join("\n") : "";
}

/**
 * Whether `next` is the place `kept` already names. A view that let go of what it was opened on
 * (Mail taking its mail) is the same place; one opened on another thing is not.
 */
export function samePlace(kept: Place, next: Place): boolean {
  if (kept.kind === "tab" && next.kind === "tab") return kept.tabId === next.tabId;
  if (kept.kind === "workspace" && next.kind === "workspace") {
    return kept.workspaceId === next.workspaceId && kept.environmentId === next.environmentId;
  }
  if (kept.kind === "page" && next.kind === "page") return kept.page === next.page;
  if (kept.kind === "view" && next.kind === "view") {
    if (kept.environmentId !== undefined && next.environmentId !== undefined && kept.environmentId !== next.environmentId) return false;
    if (kept.sector !== undefined && next.sector !== undefined && kept.sector !== next.sector) return false;
    if (kept.view.workspaceId !== next.view.workspaceId || kept.view.view !== next.view.view) return false;
    const target = targetOf(next.view);
    return target === "" || target === targetOf(kept.view);
  }
  return false;
}

/** The place on screen, after a committed choice. Nothing is recorded while a step is under way. */
export function recordPlace(visits: PlaceVisits, place: Place | null): PlaceVisits {
  if (!place || visits.restoring) return visits;
  const here = visits.entries[visits.cursor];
  if (here && samePlace(here, place)) return visits;
  const entries = [...visits.entries.slice(0, visits.cursor + 1), place].slice(-MAX_PLACE_VISITS);
  return { entries, cursor: entries.length - 1, restoring: null };
}

/**
 * Start a step: the nearest entry that is still there, counted from the step under way if one is.
 * Null when there is nowhere to go; the caller restores `place` and ends the step with `token`.
 */
export function beginStep(
  visits: PlaceVisits,
  direction: "back" | "forward",
  alive: (place: Place) => boolean,
  token: number,
): { visits: PlaceVisits; place: Place } | null {
  const by = direction === "back" ? -1 : 1;
  const from = visits.restoring?.index ?? visits.cursor;
  for (let index = from + by; index >= 0 && index < visits.entries.length; index += by) {
    const place = visits.entries[index];
    if (alive(place)) return { visits: { ...visits, restoring: { token, index } }, place };
  }
  return null;
}

/** End the step `token` began: landed, the cursor moves to it; failed, it stays. A later step's token wins. */
export function endStep(visits: PlaceVisits, token: number, landed: boolean): PlaceVisits {
  if (visits.restoring?.token !== token) return visits;
  return { ...visits, cursor: landed ? visits.restoring.index : visits.cursor, restoring: null };
}

/** Whether a step this way has somewhere to go, counted from the step under way. */
export function canStep(visits: PlaceVisits, direction: "back" | "forward"): boolean {
  const from = visits.restoring?.index ?? visits.cursor;
  return direction === "back" ? from > 0 : from >= 0 && from < visits.entries.length - 1;
}

/**
 * Drop the entries that are gone (a closed tab, a removed workspace), and a
 * neighbour that then names the same place. The cursor keeps its entry, or
 * falls to the one before it; a step under way keeps its entry or ends.
 */
export function prunePlaceVisits(visits: PlaceVisits, alive: (place: Place) => boolean): PlaceVisits {
  const entries: Place[] = [];
  let cursor = -1;
  let restoring: PlaceVisits["restoring"] = null;
  for (const [index, place] of visits.entries.entries()) {
    const keep = alive(place);
    const last = entries[entries.length - 1];
    if (keep && !(last && samePlace(last, place))) entries.push(place);
    if (index === visits.cursor) cursor = entries.length - 1;
    if (keep && visits.restoring?.index === index) restoring = { token: visits.restoring.token, index: entries.length - 1 };
  }
  if (cursor < 0 && entries.length > 0) cursor = 0;
  const same = entries.length === visits.entries.length && cursor === visits.cursor && restoring?.index === visits.restoring?.index;
  return same ? visits : { entries, cursor, restoring };
}
