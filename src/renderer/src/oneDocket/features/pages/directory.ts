import type { CodeKey, WorkspaceTab } from "../../identity";
import {
  ChartBar,
  Desktop,
  GitCompare,
  Inbox,
  Layers,
  Link,
  ListChecks,
  MessageMultiple,
  MessageSquare,
  Outbox,
  Search,
  Settings,
  StickyNote,
  Users,
  type IconComponent,
} from "../../../chrome/icons";
import { isWebMode } from "../../../lib/native";
import { workPlaceRows } from "../../../lib/workPlaces";
import { rowOfView, workColumnViews, workViewRows, WORK_VIEWS } from "../../../work/views/registry";
import { type Route, type Utility, type TabKey } from "../../navigation/routes";

type Action = "accounts" | "stats" | "read" | "connections" | "load" | "workSearch" | "changes";
export type Item = {
  id: string;
  label: string;
  icon: IconComponent;
  to: Route | Action;
  favorite?: string;
  repo?: CodeKey;
  aliases?: string[];
};
export type Group = { name: string; items: Item[] };

function utility(key: Utility, label: string, icon: IconComponent): Item {
  return { id: key, label, icon, to: { version: 2, kind: "utility", utility: key } };
}

function action(id: Action, label: string, icon: IconComponent): Item {
  return { id, label, icon, to: id };
}

function chats(scope: "work" | "global"): Item {
  return {
    id: scope,
    label: scope === "work" ? "Work Chats" : "Chats",
    icon: MessageMultiple,
    to: { version: 2, kind: "chats", workspaceKey: scope === "work" ? "workChats" : "chats" },
  };
}

// Agenda owns the event choice and scheduling controls. Its children are search
// terms, never blank meeting pages or independent directory destinations.
export function jobPages(workspaceKey: TabKey): Item[] {
  const { daily } = workColumnViews();
  const rows = [...daily, ...workViewRows().filter((view) => !daily.includes(view))];
  return rows.map(({ id, label, icon }) => ({
    id,
    label,
    icon,
    favorite: id,
    aliases: Object.values(WORK_VIEWS)
      .filter((view) => view.inside === id)
      .map((view) => view.label),
    to: { version: 2, kind: "page", workspaceKey, page: { view: id } },
  }));
}

export function directory(work: boolean, web = isWebMode()): Group[] {
  const groups: Group[] = [];
  if (work) {
    const places = workPlaceRows().map(({ id, label, icon }) => ({
      ...utility(id as Utility, id === "projects" ? "All projects" : label, icon),
      id: "place:" + id,
      favorite: "place:" + id,
    }));
    groups.push({
      name: "Across Work",
      items: [
        ...places,
        utility("outbox", "Outbox", Outbox),
        action("workSearch", "Work search", Search),
        chats("work"),
        action("connections", "Connections", Link),
      ],
    });
  }
  groups.push({
    name: "Docket",
    items: [
      utility("search", "Search threads", Search),
      utility("inbox", "Inbox", Inbox),
      utility("notes", "Notes", StickyNote),
      ...(web ? [] : [utility("masters", "Masters", Layers)]),
      utility("computers", "Computers", Desktop),
      action("load", "Load", ChartBar),
      chats("global"),
      action("read", "Mark all read", ListChecks),
      ...(web ? [] : [action("accounts", "Accounts", Users), action("stats", "Stats", ChartBar)]),
      utility("settings", "Settings", Settings),
    ],
  });
  return groups;
}

export const changes: Item = { ...action("changes", "Changes", GitCompare), favorite: "changes" };
export function workspaceChats(workspaceKey: TabKey): Item {
  return {
    id: "loose",
    icon: MessageSquare,
    label: "Workspace chats",
    to: { version: 2, kind: "chats", workspaceKey },
  };
}

export function matches(item: Item, query: string) {
  return [item.label, ...(item.aliases ?? [])].some((label) => label.toLowerCase().includes(query.trim().toLowerCase()));
}

export function selected(item: Item, route: Route) {
  if (typeof item.to === "string") return false;
  if (route.kind === "page" && item.to.kind === "page") {
    return (
      route.workspaceKey === item.to.workspaceKey &&
      rowOfView(route.page.view) === item.id
    );
  }
  return route.kind === "utility" && item.to.kind === "utility" && route.utility === item.to.utility;
}

/** Keep one Changes destination for each repo, including repos without an
 * open thread. A solo repo keeps its original shortcut when it stands alone. */
export function projectPages(tab: WorkspaceTab): Item[] {
  const items = tab.job ? jobPages(tab.job.key) : [];
  for (const repo of tab.code) {
    const id = tab.job ? "changes:" + repo.key : "changes";
    items.push({
      ...changes, id, favorite: id, repo: repo.key,
      label: tab.job ? "Changes in " + repo.label : changes.label,
      aliases: [repo.label],
    });
  }
  return [...items, workspaceChats(tab.key)];
}
