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
import { type Route, type Utility, type WorkspaceRef } from "../../navigation/routes";

type Action = "accounts" | "stats" | "read" | "connections" | "load" | "workSearch" | "changes";
export type Item = {
  id: string;
  label: string;
  icon: IconComponent;
  to: Route | Action;
  favorite?: string;
  aliases?: string[];
};
export type Group = { name: string; items: Item[] };

function utility(key: Utility, label: string, icon: IconComponent): Item {
  return { id: key, label, icon, to: { version: 1, kind: "utility", utility: key } };
}

function action(id: Action, label: string, icon: IconComponent): Item {
  return { id, label, icon, to: id };
}

function chats(scope: "work" | "global"): Item {
  return {
    id: scope,
    label: scope === "work" ? "Work Chats" : "Chats",
    icon: MessageMultiple,
    to: { version: 1, kind: "chats", scope, target: null },
  };
}

// Agenda owns the event choice and scheduling controls. Its children are search
// terms, never blank meeting pages or independent directory destinations.
export function jobPages(target: WorkspaceRef): Item[] {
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
    to: { version: 1, kind: "page", target, page: { view: id } },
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
export function workspaceChats(target: WorkspaceRef): Item {
  return {
    id: "loose",
    icon: MessageSquare,
    label: "Workspace chats",
    to: { version: 1, kind: "chats", scope: "workspace", target: { ...target, projectId: null } },
  };
}

export function matches(item: Item, query: string) {
  return [item.label, ...(item.aliases ?? [])].some((label) => label.toLowerCase().includes(query.trim().toLowerCase()));
}

export function selected(item: Item, route: Route) {
  if (typeof item.to === "string") return false;
  if (route.kind === "page" && item.to.kind === "page") {
    return (
      route.target.host === item.to.target.host &&
      route.target.workspaceId === item.to.target.workspaceId &&
      rowOfView(route.page.view) === item.id
    );
  }
  return route.kind === "utility" && item.to.kind === "utility" && route.utility === item.to.utility;
}
