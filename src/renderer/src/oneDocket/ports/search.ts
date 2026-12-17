import { unavailable, type SearchFrame } from "../../lib/search/bridge";
import type { FramePorts } from "./index";

// The shared search view still returns native hits. Resolve membership once
// at its boundary so a hit never stores a computer in workspace history.
export function searchPorts(ports: FramePorts): SearchFrame {
  return {
    catalog: ports.catalog,
    openThread: ports.openThread,
    navigate(route) {
      const group = ports.identity.groupFor(route.target);
      if (!group) return unavailable();
      if (route.kind === "page") {
        if (group.kind !== "job") return unavailable();
        ports.navigate({ version: 2, kind: "page", workspaceKey: group.key, page: route.page });
      } else {
        ports.navigate({ version: 2, kind: "workspace", workspaceKey: group.key, projectId: route.target.projectId ?? undefined });
      }
    },
  };
}
