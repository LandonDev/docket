import { registry } from "../../../lib/connection";
import { WorkspaceServers } from "./WorkspaceServers";

// A workspace's Servers list as Project settings draws it, on made-up names, for `bun run ui:preview
// src/renderer/src/oneDocket/features/project/WorkspaceServers.preview.tsx#WorkspaceServersPreview`. Rendered by
// nothing in the app.

type Scene = "open" | "fenced" | "hold" | "none";
const tool = (name: string, words: string, effective: "runs" | "held") => ({ tool: name, words, description: "", hints: {}, suggested: effective, rule: null, changed: false, effective });
const addon = (addonId: string, name: string, granted: boolean, tools: ReturnType<typeof tool>[], more: object = {}) => ({
  addonId, name, workspaceId: null, forWork: false, lifeos: false, unreviewed: tools.length, enabled: true, granted, state: "ready", waiting: 0, sharedWith: [], tools, ...more,
});

/** The home's answer, in this preview alone: two add-ons and his own servers. */
function answer(scene: Scene) {
  const fenced = scene === "fenced";
  const none = scene === "none";
  const list = {
    servers: none ? [] : [
      addon("a1", "seed-catalog", !fenced, [tool("search", "Search", "runs"), tool("order", "Place order", "held")]),
      addon("a2", "weather", true, [tool("today", "Today", "runs")], { forWork: true }),
      addon("a3", "almanac", true, [tool("lookup", "Look up", "runs")]),
    ],
    own: none ? [] : [
      { name: "almanac", apps: ["claude", "codex"], on: true, held: null, signIn: null },
      { name: "greenhouse-sensors", apps: ["claude"], on: false, held: null, signIn: null },
      { name: "plant-photos", apps: ["claude", "codex"], on: true, held: null, signIn: "all" },
      { name: "rain-gauge", apps: ["claude", "codex"], on: true, held: null, signIn: null, failed: true },
      { name: "seed-swap", apps: ["claude", "codex"], on: true, held: null, signIn: "codex-here" },
      { name: "herbarium", apps: ["claude", "codex"], on: true, held: null, signIn: null, relay: "sign-in" },
      { name: "frost-dates", apps: ["claude", "codex"], on: true, held: null, signIn: "codex", relay: "sign-in" },
      { name: "leaf-press", apps: ["claude", "codex"], on: true, held: null, signIn: null, relay: "off" },
      { name: "pollen-count", apps: ["codex"], on: true, held: null, signIn: null },
      { name: "soil-lab", apps: ["codex"], on: true, held: "settings", signIn: null },
      { name: "tide-table", apps: ["claude", "codex"], on: true, held: "missing", signIn: null },
    ],
    fenced,
    hold: scene === "hold",
  };
  (registry as unknown as { link: unknown }).link = () => ({ connected: true, request: async () => list });
}

export function WorkspaceServersPreview({ scene = "open" }: { scene?: Scene }) {
  answer(scene);
  // The settings sheet's column: 448px less its 20px sides.
  return (
    <div className="w-[25.5rem] text-sm">
      <WorkspaceServers environmentId="preview-box" workspaceId="garden" sector="garden" name="Garden" />
    </div>
  );
}
