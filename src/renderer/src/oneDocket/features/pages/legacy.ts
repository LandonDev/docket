import type { WorkspaceLayout } from "@shared/workspaceLayout";
import { parseWorkspaceLayout } from "@shared/workspaceLayoutMerge";

// The old cache held a whole snapshot, including read-only copies. Keep
// only page choices, with their original clocks, until the local host can
// merge them. The layout store removes the key at module initialization.
export function readStars(): WorkspaceLayout | undefined {
  try {
    const raw = JSON.parse(localStorage.getItem("docket.workspaceLayout.v1") ?? "null");
    if (raw?.follow !== false) return;
    const { workspaces } = parseWorkspaceLayout(raw.workspaceLayout);
    const stars: NonNullable<WorkspaceLayout["workspaces"]> = {};
    for (const [key, { favorites }] of Object.entries(workspaces ?? {})) {
      if (favorites) stars[key] = { favorites };
    }
    if (Object.keys(stars).length) return { workspaces: stars };
  } catch {
    // Missing or malformed storage has no choices to carry.
  }
}

let legacy = readStars();
export function takeStars() {
  const stars = legacy;
  legacy = undefined;
  return stars;
}
