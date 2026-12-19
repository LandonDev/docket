import type { WorkspaceGroup, WorkspaceIdentity, WorkspaceTab } from "../../identity";

let owners: ReadonlyMap<string, WorkspaceTab> = new Map();
const listeners = new Set<() => void>();

/**
 * The tab each project takes its default colour in: a job's own, and for a
 * repo the tab of its oldest link, so a repo two jobs share has one colour.
 * The window's one identity fills it (useWorkspaceLayout).
 */
export const projectTabs = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  of: (group: WorkspaceGroup) => owners.get(group.key),
  set(identity: Pick<WorkspaceIdentity, "tabs" | "tabsFor">) {
    const next = new Map<string, WorkspaceTab>();
    for (const tab of identity.tabs) {
      if (tab.job) next.set(tab.job.key, tab);
      for (const code of tab.code) {
        if (!next.has(code.key)) next.set(code.key, identity.tabsFor({ host: code.leader.environmentId, workspaceId: code.leader.id })[0] ?? tab);
      }
    }
    owners = next;
    for (const listener of listeners) listener();
  },
};
