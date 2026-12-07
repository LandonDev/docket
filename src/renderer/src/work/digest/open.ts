import type { TellOpen, TellRow } from "@shared/work/tell";
import type { OpenWorkView } from "../../lib/workSwitch";

/**
 * Where a press on a tell goes (docs/agents/work-digest.md): a `TellOpen`
 * turned into one of the app's own routes. Pure; the host component runs it.
 */

export type Route =
  | { to: "thread"; sessionId: string }
  | { to: "view"; view: OpenWorkView }
  /** a LifeOS document or sheet, in a Files tab of the job */
  | { to: "file"; workspaceId: string; ref: { at: "lifeos"; table: "docs" | "sheets"; id: string } }
  | { to: "place"; id: string; at?: string }
  /** meet's Scheduling in a job, on a poll's report when `poll` names one (work/meet/place.ts `openScheduling`) */
  | { to: "scheduling"; workspaceId: string; poll: string | null }
  /** `item` is the Outbox's own key for the held item, when the host is known */
  | { to: "outbox"; item?: string }
  | { to: "settings"; section: string }
  /** nothing to open */
  | { to: "none" };

/** Which field of `openWorkView` a view takes its `at` in. */
const VIEW_AT: Record<string, "event" | "mail" | "task" | "project" | "person" | "chat"> = {
  agenda: "event",
  prep: "event",
  mail: "mail",
  tasks: "task",
  projects: "project",
  people: "person",
  messages: "chat",
};

/** A meet tell names its row as meet/tells.ts writes it: "poll:<id>", "page:<id>", "booking:<id>". */
const MEET_AT = /^(poll|page|booking):(.+)$/;

/** A guest's edit names its document as the docs pillar keys it: "lifeos:docs:<id>", "lifeos:sheets:<id>". */
const LIFEOS_ENTRY = /^lifeos:(docs|sheets):(.+)$/;

export function routeOf(row: Pick<TellRow, "open" | "host"> & { environmentId?: string }): Route {
  const open: TellOpen | undefined = row.open;
  if (!open) return { to: "none" };
  // A held item names its thread too: the item is what opens.
  // The Outbox keys an item by the link it came over ("local" for this machine's own), not the host's own id.
  if ("held" in open) return { to: "outbox", item: `${row.environmentId ?? row.host}:${open.held.at}:${open.held.id}` };
  if ("thread" in open) return { to: "thread", sessionId: open.thread };
  if ("view" in open) {
    if (open.view === "scheduling") {
      const row = MEET_AT.exec(open.at ?? "");
      // openScheduling takes a poll alone today: a page's or a booking's id goes here once it takes them (row[1], row[2]).
      return { to: "scheduling", workspaceId: open.workspaceId, poll: row?.[1] === "poll" ? row[2]! : null };
    }
    const entry = open.view === "docs" ? LIFEOS_ENTRY.exec(open.at ?? "") : null;
    if (entry) return { to: "file", workspaceId: open.workspaceId, ref: { at: "lifeos", table: entry[1] as "docs" | "sheets", id: entry[2]! } };
    const view: OpenWorkView = { workspaceId: open.workspaceId, view: open.view };
    const field = VIEW_AT[open.view];
    if (open.at && field) view[field] = open.at;
    return { to: "view", view };
  }
  if ("place" in open) return { to: "place", id: open.place, ...(open.at ? { at: open.at } : {}) };
  return { to: "settings", section: open.settings };
}

/** What runs a route: the app's own ways in, handed over by the host component. */
export interface Routes {
  thread(sessionId: string): void;
  /** false: this window does not list the job */
  view(view: OpenWorkView): boolean;
  /** false: this window does not list the job */
  file(workspaceId: string, ref: Extract<Route, { to: "file" }>["ref"]): boolean;
  /** false: this build has no such page */
  place(id: string, at?: string): boolean;
  /** false: this window does not list the job */
  scheduling(workspaceId: string, poll: string | null): boolean;
  outbox(item?: string): void;
  settings(section: string): void;
}

/** Runs the route; false when there was nothing to open. */
export function go(route: Route, routes: Routes): boolean {
  switch (route.to) {
    case "thread":
      routes.thread(route.sessionId);
      return true;
    case "view":
      return routes.view(route.view);
    case "file":
      return routes.file(route.workspaceId, route.ref);
    case "place":
      return routes.place(route.id, route.at);
    case "scheduling":
      return routes.scheduling(route.workspaceId, route.poll);
    case "outbox":
      routes.outbox(route.item);
      return true;
    case "settings":
      routes.settings(route.section);
      return true;
    case "none":
      return false;
  }
}
