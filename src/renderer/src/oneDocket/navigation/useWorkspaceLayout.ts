import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { registry } from "../../lib/connection";
import { loadTabGroupColors, loadTabGroupCustomColors, loadTabGroupMascots } from "../../lib/tabGroups";
import { PROJECT_MASCOTS } from "../../lib/projectMascots";
import { workspaceLayout, type Look } from "../features/layout";
import { projectTabs } from "../features/layout/projectTabs";
import type { WorkspaceIdentity, WorkspaceKey } from "../identity";

// Import explicit choices only. A job can appear after its repos, so
// inspect newly arrived copies too. The store only fills absent fields.
function legacyLooks(identity: WorkspaceIdentity) {
  const colors = loadTabGroupColors();
  const custom = loadTabGroupCustomColors();
  const mascots = loadTabGroupMascots();
  const looks = new Map<WorkspaceKey, Look>();
  for (const group of identity.groups.values()) {
    const look: Look = {};
    for (const id of [group.key, ...group.copies.map(row => row.id)]) {
      look.color ??= custom[id] ?? colors[id];
      if (mascots[id] && PROJECT_MASCOTS.some(m => m.name === mascots[id])) look.mascot ??= mascots[id];
    }
    if (look.color != null || look.mascot) looks.set(group.key, look);
  }
  return looks;
}

export function useWorkspaceLayout(identity: WorkspaceIdentity, loaded: boolean) {
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  // Before paint: a project's mark reads its tab's other projects from here.
  useLayoutEffect(() => projectTabs.set(identity), [identity]);
  useEffect(() => {
    let stop: (() => void) | undefined;
    const unsubscribe = registry.onLink((link, event) => {
      if (link.environmentId !== registry.primaryEnvironmentId) return;
      stop?.();
      stop = event === "added" ? workspaceLayout.start(link) : undefined;
    });
    return () => {
      unsubscribe();
      stop?.();
    };
  }, []);
  useLayoutEffect(() => {
    if (loaded) workspaceLayout.moveKeys(identity.moves, identity.wireHost, identity.groups.keys());
  }, [identity, loaded]);
  useEffect(() => {
    if (loaded && layout.confirmed && !layout.follow && registry.primaryEnvironmentId === "local")
      workspaceLayout.importLooks(legacyLooks(identity));
  }, [identity, loaded, layout.confirmed, layout.follow]);
  return layout;
}
