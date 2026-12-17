import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { registry } from "../../lib/connection";
import { workspaceLayout } from "../features/layout";
import type { WorkspaceIdentity } from "../identity";

export function useWorkspaceLayout(identity: WorkspaceIdentity, loaded: boolean) {
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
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
  return layout;
}
