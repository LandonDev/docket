import { useLayoutEffect, useState } from "react";
import { sessionStore, useSessionShells } from "../../lib/tcserver/store";
import { workspaceIdOf, WORK_CHATS } from "../../lib/tcserver/workspaces";
import { useWorkView } from "../../lib/workSwitch";
import { useProject, visitWorkspace } from "../../stores/project";
import { useShell } from "../../stores/shell";
import { useWorkspaceTabs } from "../../stores/workspace";
import { createPlaces, pageOf, type Route } from "./routes";
import { utilityOf } from "./resolve";
import { provisional } from "./host";
import { tabFor, useWorkspaces } from "./workspaces";

export function usePlaces() {
  const [places] = useState(() => createPlaces());
  const model = useWorkspaces();
  const { native, identity, host, statuses } = model;
  const { workspaces, projects } = native;
  const cwd = useProject(s => s.projectCwd);
  const pinned = useProject(s => s.selectedWorkspace);
  const tabs = useWorkspaceTabs(s => s.tabs);
  const activeId = useWorkspaceTabs(s => s.activeTabId);
  const active = tabs.find(t => t.id === activeId);
  const session = useSessionShells().find(s => s.id === active?.focusedId);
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

  useLayoutEffect(() => {
    places.move(identity.moves);
  }, [identity.moves, places]);
  useLayoutEffect(() => {
    if (utility) return;
    const env = current?.environmentId ?? session?.environmentId;
    if (!env || statuses.get(env)?.transport !== "open" || provisional(host(env))) return;
    if (page && tab) {
      const prior = places.get(tab.key);
      const consumed = prior?.page?.view === page.view && Object.keys(page).length === 1;
      places.remember({ ...prior, workspaceKey: tab.key, page: consumed ? prior.page : page });
    } else if (!view && thread && (!current || tab)) {
      places.remember({ workspaceKey, thread });
    }
  }, [places, workspaceKey, current, tab, page, view, utility, thread, session, statuses, host]);
  return { ...model, workspaces, projects, current, target, cwd, location, route, places, active: tab?.key };
}
