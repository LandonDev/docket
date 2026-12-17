import { useMemo, useSyncExternalStore } from "react";
import { useEnvironmentStatuses } from "../../../lib/connection";
import { loadArchivedProjects, normalizeProjectPath } from "../../../lib/recents";
import { useWorkspaceCatalog, workspaceByPath, workspaceStore } from "../../../lib/tcserver/workspaces";
import { sessionStore } from "../../../lib/tcserver/store";
import { choose, useWorkHosts, workSwitch } from "../../../lib/workSwitch";
import { openWorkSearch } from "../../../lib/workSearchPort";
import { markAllSeen } from "../../../lib/sessionSeen";
import { threadsToMarkRead } from "../../../lib/markRead";
import { rightPanel, usePanelRoom, usePanelReach, useShownThread } from "../../../lib/rightPanel";
import { useProject, visitWorkspace } from "../../../stores/project";
import { shell } from "../../../stores/shell";
import { allowedPage } from "../../navigation/resolve";
import { hostOf } from "../../navigation/host";
import { inWorkspaceOrder } from "../../frame/rows";
import { workspaceKey } from "../../identity";
import { consumeCoveredCommand } from "../../../lib/paneCover";
import { refKey, record } from "../../navigation/routes";
import type { FramePorts, Store } from "../../ports";
import { changes, directory, jobPages, workspaceChats, type Group, type Item } from "./directory";

const idle = () => () => {};
export function useSnapshot<T>(store: Store<T> | null) {
  return useSyncExternalStore(store ? (listener) => store.subscribe(listener) : idle, () => store?.getSnapshot());
}

export function useDirectory(ports: FramePorts) {
  const route = ports.getRoute();
  const catalog = useSnapshot(ports.catalog);
  const native = useWorkspaceCatalog();
  const statuses = useEnvironmentStatuses();
  const hosts = useWorkHosts();
  const cwd = useProject((s) => s.projectCwd);
  const owner = useProject((s) => s.selectedWorkspace);
  const visit = visitWorkspace(cwd, owner, native);
  const target = route.kind === "thread" ? route.target : undefined;
  const local = catalog?.hosts.find((h) => record(h) && h.environmentId === "local");
  const localId = record(local) && typeof local.host === "string" ? local.host : null;
  const recents = useProject((s) => s.recents);
  const archived = useMemo(() => new Set(loadArchivedProjects().map((row) => row.path)), [recents, native]);
  const rows = [...(catalog?.workspaces ?? []), ...(catalog?.repos ?? [])];
  const byCopy = new Map<string, (typeof rows)[number]>();
  for (const row of rows)
    for (const copy of row.copies) {
      const key = refKey(copy);
      if (!byCopy.has(key)) byCopy.set(key, row);
    }
  const choices = native.workspaces.flatMap((w) => {
    if (workspaceByPath(native.workspaces, w.path) !== w || archived.has(normalizeProjectPath(w.path))) return [];
    const status = statuses.get(w.environmentId);
    if (status?.transport === "unauthorized" || (w.kind === "work" && !hosts.has(w.environmentId))) return [];
    const ref = { workspaceId: w.id, host: hostOf(w.environmentId, status, localId) };
    const key = refKey(ref);
    const group = ports.identity.groupFor(ref);
    const address = group?.key ?? workspaceKey(w, ref.host);
    const row = byCopy.get(key);
    if (row?.archived) return [];
    return [{ ref, key, address, row, w, name: group?.label ?? row?.label ?? w.name }];
  });
  const current = choices.find((c) =>
    target ? refKey(target) === c.key : "workspaceKey" in route ? route.workspaceKey === c.address : c.w === visit,
  );
  // Keep the native checkout for Changes. Browse each job once by address,
  // even if this thread belongs to a different copy from the job home.
  const byJob = new Map<string, (typeof choices)[number]>();
  for (const choice of choices) {
    if (!allowedPage(choice.w, "tasks")) continue;
    const { address } = choice;
    if (!byJob.has(address) || choice === current) byJob.set(address, choice);
  }
  const jobs = inWorkspaceOrder(ports.workspaceOrder, [...byJob.values()], job => job.address);
  const job = current && byJob.get(current.address);
  const session = route.kind === "thread" ? route.thread.sessionId : "";
  const room = usePanelRoom(session);
  const panel = usePanelReach(session);
  const child = useShownThread(session);
  const hasCheckout =
    current &&
    (current.w.git ||
      (target &&
        "projectId" in target &&
        target.projectId &&
        native.projects.some(
          (p) =>
            p.id === target.projectId && p.workspaceId === current.w.id && p.environmentId === current.w.environmentId && p.cwd,
        )));
  const canChange = session && current && current.w.kind !== "work" && hasCheckout && panel && !child;
  const groups: Group[] = [];
  if (current) {
    const items = job ? jobPages(job.address) : canChange ? [changes] : [];
    groups.push({ name: current.name, items: [...items, workspaceChats(current.address)] });
  }
  groups.push(...directory(hosts.size > 0));

  function open(item: Item) {
    const to = item.to;
    if (typeof to !== "string") return ports.navigate(to);
    if (to === "read") {
      const { ids, at } = threadsToMarkRead(sessionStore.metas(), workspaceStore.getSnapshot(), null);
      markAllSeen(ids, at);
      return;
    }
    if (to === "changes") {
      if (!canChange || !room || rightPanel.focused() !== session || !rightPanel.reaches(session)) return;
      choose();
      consumeCoveredCommand("toggle_panel");
      rightPanel.show("changes", session);
      return;
    }
    if ((to === "workSearch" || to === "connections") && !workSwitch.anyOn()) return;
    choose();
    consumeCoveredCommand(to === "workSearch" ? "search_work" : "open_settings");
    if (to === "workSearch") return openWorkSearch();
    if (to === "connections") return shell.openSettings("connections");
    if (to === "load") return shell.openComputers("overview");
    shell.openAccountsPage(to);
  }
  return { current, jobs, job, groups, route, open };
}
