import { parseWorkspaceLayout, type WorkspaceLayout } from "@shared/workspaceLayout";
import type { EnvLink } from "../../../lib/connection/link";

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
export function carryStars(link: EnvLink) {
  if (!legacy || link.environmentId !== "local") return;
  let active = true;
  async function transfer() {
    if (!legacy || !active) return;
    try {
      const answer = await link.request<{ follow: boolean }>("workspaceLayout.get", {});
      if (!active || !legacy) return;
      if (answer.follow === false) {
        await link.request("workspaceLayout.set", { workspaceLayout: legacy });
      }
      legacy = undefined;
    } catch {
      // Offline. Retry on this window's next connection.
    }
  }
  const off = link.onOpen(() => void transfer());
  if (link.connected) void transfer();
  return () => { active = false; off(); };
}
