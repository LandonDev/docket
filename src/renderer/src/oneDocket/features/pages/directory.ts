import type { CodeKey, WorkspaceTab } from "../../identity";
import {
  BadgeCheck,
  BookOpen,
  ChartBar,
  Desktop,
  FileText,
  Flag,
  Folder,
  FolderLibrary,
  GitCompare,
  Milestone,
  Moon,
  Target,
  Terminal,
  Inbox,
  Layers,
  Link,
  ListChecks,
  MessageMultiple,
  MessageSquare,
  Outbox,
  Search,
  Server,
  Settings,
  StickyNote,
  Users,
  type IconComponent,
} from "../../../chrome/icons";
import { isWebMode } from "../../../lib/native";
import { awayHistoryMounted } from "../awayHistory/door";
import { allChatsMounted } from "../footer/door";
import { asksMounted } from "../asks/door";
import { reviewsMounted } from "../reviews/door";
import { yourWaysMounted } from "../../../lib/yourWaysPort";
import { modelTestsMounted } from "../modelTests/door";
import { workPlaceRows } from "../../../lib/workPlaces";
import { rowOfView, workColumnViews, workViewRows, WORK_VIEWS } from "../../../work/views/registry";
import { type Route, type Utility, type TabKey } from "../../navigation/routes";
import { ONE_WORDS } from "../../words";
import { applied } from "../projects/filing";
import { listed } from "../projects/store";

export type RepoAction = "files" | "goToFile" | "terminal" | "plan";
type Action = RepoAction | "resources" | "whatsNew" | "accounts" | "stats" | "read" | "connections" | "load" | "workSearch" | "changes" | "awayHistory" | "allChats" | "asks" | "reviews" | "yourWays" | "reviewProjects" | "modelTests";
export type Item = {
  id: string;
  label: string;
  icon: IconComponent;
  to: Route | Action;
  favorite?: string;
  repo?: CodeKey;
  shortLabel?: string;
  aliases?: string[];
};
export type Group = { name: string; items: Item[] };

function utility(key: Utility, label: string, icon: IconComponent): Item {
  return { id: key, label, icon, to: { version: 2, kind: "utility", utility: key } };
}

function action(id: Action, label: string, icon: IconComponent): Item {
  return { id, label, icon, to: id };
}

export const markRead = action("read", "Mark all read", ListChecks);

function chats(scope: "work" | "global"): Item {
  return {
    id: scope,
    label: scope === "work" ? ONE_WORDS.chats : "Chats",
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

/** His playbook page (features/playbook): listed with the workspace in front, else with Docket's own pages; once. */
export const yourWays = action("yourWays", "Your ways", BookOpen);

/** The mounted flags default to the doors as they stand now; a component passes what its hooks read (useDirectory.ts). */
export function directory(work: boolean, web = isWebMode(), away = awayHistoryMounted(), all = allChatsMounted(), ways = yourWaysMounted(), asks = asksMounted(), models = modelTestsMounted()): Group[] {
  const groups: Group[] = [];
  if (work) {
    const places = workPlaceRows().map(({ id, label, icon }) => ({
      ...utility(id as Utility, id === "projects" ? "All projects" : label, icon),
      id: "place:" + id,
      favorite: "place:" + id,
    }));
    groups.push({
      name: "All jobs",
      items: [
        ...places,
        utility("outbox", "Outbox", Outbox),
        action("workSearch", ONE_WORDS.search, Search),
        chats("work"),
        action("connections", "Connections", Link),
      ],
    });
  }
  groups.push({
    name: "Docket",
    items: [
      // What he asked for leads the list: it is the page he opens to see whether a note was heard.
      ...(asks ? [action("asks", "Asks", Flag)] : []),
      utility("search", "Search threads", Search),
      // The status line's chat picker, listed while a thread's route mounts it.
      ...(all ? [action("allChats", "All chats", MessageMultiple)] : []),
      utility("inbox", "Inbox", Inbox),
      ...(away ? [action("awayHistory", "Away history", Moon)] : []),
      ...(ways ? [yourWays] : []),
      ...(models ? [action("modelTests", "Models", Target)] : []),
      utility("notes", "Notes", StickyNote),
      ...(web ? [] : [utility("masters", "Masters", Layers)]),
      utility("computers", "Computers", Desktop),
      utility("servers", "Servers", Server),
      action("load", "Load", ChartBar),
      chats("global"),
      ...(web ? [] : [action("accounts", "Accounts", Users), action("stats", "Stats", ChartBar)]),
      action("whatsNew", "What's New", FileText),
      utility("settings", "Settings", Settings),
    ],
  });
  return groups;
}

export const changes: Item = { ...action("changes", "Changes", GitCompare), favorite: "changes" };
export const reviewProjects = action("reviewProjects", "Review projects", Layers);
/** What threads made for him, the tab's (features/resources). Pinned, it heads the side column. */
export const resources: Item = { ...action("resources", "Resources", FolderLibrary), favorite: "resources" };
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

/** Qualify repo rows in joined projects so they never shadow a Work page. */
/** `reviewsPage`: a Reviews page is mounted. A component passes what its hook read: a door read here is read once. */
export function projectPages(tab: WorkspaceTab, web = isWebMode(), reviewsPage = reviewsMounted()): Item[] {
  const items = tab.job ? jobPages(tab.job.key) : [];
  // Review projects stands after the job's Projects page: "projects" in the field finds both.
  if (tab.job && applied(listed(tab.job.key).list)) items.splice(items.findIndex(item => item.id === "projects") + 1 || items.length, 0, reviewProjects);
  const rows = [
    changes,
    action("files", "Files", Folder),
    ...(web ? [] : [action("terminal", "Terminal", Terminal)]),
    action("plan", "Plan", Milestone),
  ];
  for (const repo of tab.code) {
    for (const row of rows) {
      const id = tab.job ? row.id + ":" + repo.key : row.id;
      items.push({
        ...row, id, repo: repo.key, favorite: row.favorite && id,
        label: tab.job ? row.label + " in " + repo.label : row.label,
        shortLabel: row.label,
        aliases: row.to === "files" ? [repo.label, "Go to file", "Find in Files"] : [repo.label],
      });
    }
  }
  // A workspace's Reviews, while a page is mounted to answer it.
  const reviews = reviewsPage ? [action("reviews", "Reviews", BadgeCheck)] : [];
  return [...items, resources, ...reviews, workspaceChats(tab.key)];
}
