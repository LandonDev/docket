import { foreignWorkPane, localEditor, ownsPane } from "../switch/workPane";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useEnvironmentStatuses } from "../../lib/connection";
import { useSessionShells } from "../../lib/tcserver/store";
import { useWorkspaceCatalog, workspaceByPath, workspaceIdOf, WORK_CHATS } from "../../lib/tcserver/workspaces";
import { useWorkHosts, useWorkView } from "../../lib/workSwitch";
import { useProject } from "../../stores/project";
import { useShell } from "../../stores/shell";
import { useWorkspaceTabs } from "../../stores/workspace";
import { localHostId } from "../../work/shell/actions";
import type { CatalogSnapshot } from "../ports";
import { createPlaces, pageOf, refKey, type Route } from "./routes";
import { hostOf, provisional, utilityOf } from "./native";

export function usePlaces(catalog?: CatalogSnapshot) {
  const [places] = useState(() => createPlaces());
  const [local, setLocal] = useState<string | null>(null);
  const statuses = useEnvironmentStatuses();
  const localStatus = statuses.get("local");
  useEffect(() => {
    if (localStatus?.transport !== "open" || localStatus.lastHello?.environmentId) return;
    let current = true;
    void localHostId().then((id) => {
      if (current) setLocal(id);
    });
    return () => {
      current = false;
    };
  }, [localStatus]);
  const host = useMemo(() => (env: string) => hostOf(env, statuses.get(env), local), [statuses, local]);
  const workHosts = useWorkHosts();
  const native = useWorkspaceCatalog();
  const { workspaces, projects } = native;
  const cwd = useProject((s) => s.projectCwd);
  const selected = useProject((s) => s.selectedProjectId);
  const tabs = useWorkspaceTabs((s) => s.tabs);
  const activeId = useWorkspaceTabs((s) => s.activeTabId);
  const sessions = useSessionShells();
  const active = tabs.find((t) => t.id === activeId);
  const selectedSession = sessions.find((s) => s.id === active?.focusedId);
  const session = foreignWorkPane(cwd, selectedSession, native) ? undefined : selectedSession;
  const view = useWorkView();
  const utility = useShell(utilityOf);
  const pinned = useProject(s => s.selectedWorkspace);
  const resolved = workspaceByPath(workspaces, cwd);
  const folder = !active && pinned && (resolved?.id !== pinned.id || resolved.environmentId !== pinned.environmentId) ? pinned : resolved;
  // A thread opened from Overview or Back can be on a different linked copy
  // even when the legacy rail keeps its folder. Pages always own their target.
  const copyId = session && !view && folder?.linkId ? workspaceIdOf(session, projects, workspaces) : null;
  const current =
    (copyId &&
      session &&
      workspaces.find(
        (w) =>
          w.id === copyId &&
          w.environmentId === session.environmentId &&
          w.linkId === folder?.linkId &&
          workspaceByPath(workspaces, w.path) === w,
      )) ||
    folder;
  // Catalog discovery or a refreshed session title is not navigation.
  const location = JSON.stringify([cwd, activeId, active?.focusedId, view, utility]);
  const target = current && { host: host(current.environmentId), workspaceId: current.id };
  const page = view && view.workspaceId === current?.id ? pageOf(view) : undefined;
  const threadTarget = current && session && ownsPane(current, session, native, true) ? target : undefined;
  const thread = session && { host: host(session.environmentId), sessionId: session.id };
  const index = useMemo(
    () => new Map([...(catalog?.repos ?? []), ...(catalog?.workspaces ?? [])].flatMap((w) => w.copies.map((c) => [refKey(c), w] as const))),
    [catalog],
  );
  const workspaceKey = target && index.get(refKey(target))?.key;
  const projectId = session?.projectId ?? selected;
  const projectKey = useMemo(() => {
    if (!projectId || !current) return;
    return catalog?.projects.find((row) =>
      row.copies.some(
        (copy) => copy.projectId === projectId && copy.workspaceId === current.id && copy.host === host(current.environmentId),
      ),
    )?.key;
  }, [catalog, current, projectId, host]);
  const context = { version: 1 as const, workspaceKey, projectKey };
  const route: Route = utility
    ? { ...context, kind: "utility", utility }
    : page && target
      ? { ...context, kind: "page", page, target }
      : thread
        ? { ...context, kind: "thread", thread, target: threadTarget && session?.projectId !== undefined ? { ...threadTarget, projectId: session.projectId } : threadTarget }
        : target
          ? { ...context, kind: "workspace", target }
          : { version: 1, kind: "chats", scope: cwd === WORK_CHATS ? "work" : "global", target: null };

  useLayoutEffect(() => {
    if (!current || utility) return;
    const w = { host: host(current.environmentId), workspaceId: current.id };
    const status = statuses.get(current.environmentId);
    if (status?.transport === "unauthorized") {
      places.forget(w);
      return;
    }
    if (status?.transport !== "open" || provisional(w.host)) return;
    const saved = places.get(w);
    const prior = saved?.sector === undefined || saved.sector === (current.sector ?? null) ? saved : undefined;
    if (view?.workspaceId === current.id) {
      const page = pageOf(view);
      // A page consumes its item on mount. Preserve that caller until a new item or another view wins.
      const consumed = page && page.view === prior?.page?.view && Object.keys(page).length === 1;
      places.remember({ ...prior, ...w, sector: current.sector ?? null, page: consumed ? prior.page : page });
      return;
    }
    if (view) return;
    if (!active) {
      if (tabs.length && !activeId && current.kind === "work") places.remember({ ...w, empty: true });
      return;
    }
    const here = new Set(
      sessions
        .filter((s) => ownsPane(current, s, native))
        .map((s) => s.id),
    );
    const open = tabs.filter((t) => here.has(t.focusedId) || localEditor(t, current, native));
    if (!open.includes(active)) return;
    places.remember({
      ...w,
      threadId: session?.id,
      projectId: session?.projectId ?? selected ?? undefined,
      tabId: active.id,
      tabs: open.map((t) => t.id),
      paneId: active.focusedId,
    });
  }, [places, current, native, statuses, host, projects, workspaces, selected, tabs, activeId, active, sessions, session, utility, view]);
  return { workspaces, projects, current, target, host, local, statuses, workHosts, cwd, location, route, places, index };
}
