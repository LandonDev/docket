import { useEffect, useLayoutEffect } from "react";
import { focusedFileTab, leafIds } from "../../lib/layout";
import { sessionStore, useSessionShells } from "../../lib/tcserver/store";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceByPath, workspaceIdOf, WORK_CHATS } from "../../lib/tcserver/workspaces";
import { useWorkView } from "../../lib/workSwitch";
import { useProject, visitWorkspace } from "../../stores/project";
import { useShell } from "../../stores/shell";
import { useWorkspaceTabs } from "../../stores/workspace";
import { provisional } from "./host";
import { keepLast, placeKey, type LastPlace } from "./lastPlace";
import { pageOf, type Route } from "./routes";
import { utilityOf } from "./resolve";
import { useWorkspaceLayout } from "./useWorkspaceLayout";
import { tabFor, useWorkspaces } from "./workspaces";

export function usePlaces() {
  const model = useWorkspaces();
  const { native, identity, host } = model;
  const { workspaces, projects } = native;
  const layout = useWorkspaceLayout(identity, native.loaded);
  const cwd = useProject(s => s.projectCwd);
  const pinned = useProject(s => s.selectedWorkspace);
  const tabs = useWorkspaceTabs(s => s.tabs);
  const activeId = useWorkspaceTabs(s => s.activeTabId);
  const active = tabs.find(t => t.id === activeId);
  const shells = useSessionShells();
  const session = shells.find(s => s.id === active?.focusedId);
  const view = useWorkView();
  const utility = useShell(utilityOf);
  const folder = visitWorkspace(cwd, pinned, native);
  const page = view && view.workspaceId === folder?.id ? pageOf(view) : undefined;
  const id = session && workspaceIdOf(session, projects, workspaces);
  const owner = session && id && workspaces.find(w => w.environmentId === session.environmentId && w.id === id);
  // Never attribute a pane left behind a Work page to its new folder.
  const current = !page && session && folder?.kind !== "work" ? owner || undefined : folder;
  const target = current && { host: host(current.environmentId), workspaceId: current.id };
  const meta = session && sessionStore.metaOf(session.id);
  const tab = target && tabFor(identity, target, meta?.linkFrom);
  const workspaceKey = tab?.key ?? (cwd === WORK_CHATS || meta?.scope === "work" ? "workChats" : "chats");
  const thread = session && (!current || owner === current) && { host: host(session.environmentId), sessionId: session.id };
  const location = JSON.stringify([cwd, activeId, active?.focusedId, view, utility]);
  const route: Route = utility ? { version: 2, kind: "utility", utility }
    : page && tab ? { version: 2, kind: "page", workspaceKey: tab.key, page }
    : thread ? {
        version: 2, kind: "thread", thread, workspaceKey,
        target: target && session?.projectId !== undefined ? { ...target, projectId: session.projectId } : target,
      }
    : tab ? { version: 2, kind: "workspace", workspaceKey: tab.key }
    : { version: 2, kind: "chats", workspaceKey };

  // The pane this workspace returns to. A pane counts only once it is the
  // folder's own: between a tab press and its landing the folder is the new
  // workspace's while the old pane still shows.
  const groupOf = (w?: WorkspaceMeta | null | "") =>
    w ? identity.groupFor({ host: host(w.environmentId), workspaceId: w.id })?.key : undefined;
  const here = groupOf(folder);
  let last: Omit<LastPlace, "at"> | undefined;
  if (native.loaded && !utility && tab && target && here && !provisional(target.host)) {
    if (route.kind === "page" || !active) last = {};
    else if (route.kind === "thread") {
      if (groupOf(owner) === here) last = { thread: route.thread, target: route.target };
    } else if (!session) {
      // A file or a terminal has the focus: its native tab is the place.
      const lead = shells.find(s => leafIds(active.layout).includes(s.id));
      const id = lead && workspaceIdOf(lead, projects, workspaces);
      const row = lead ? workspaces.find(w => w.environmentId === lead.environmentId && w.id === id)
        : workspaceByPath(workspaces, focusedFileTab(active)?.cwd);
      if (groupOf(row) === here) last = { tabId: active.id };
    }
  }
  const lastKey = last && tab && target ? placeKey(identity, tab, target) : undefined;
  const lastText = JSON.stringify(last);
  useLayoutEffect(() => {
    if (lastKey && lastText) keepLast(lastKey, JSON.parse(lastText));
  }, [lastKey, lastText]);

  useEffect(() => {
    // Work return and the native visit trail own page state; the pane a tab
    // returns to is in the return record (lastPlace.ts).
    try {
      localStorage.removeItem("docket.oneDocket.places.v1");
      localStorage.removeItem("docket.oneDocket.places.v2");
    } catch {
      // Navigation also works with storage disabled.
    }
  }, []);
  return { ...model, layout, workspaces, projects, current, target, cwd, location, route, active: tab?.key };
}
