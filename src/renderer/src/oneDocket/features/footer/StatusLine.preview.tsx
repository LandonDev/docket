import { readFileSync } from "node:fs";
import { useState } from "react";
import "../../../lib/tcserver/workspaces";
import { Button } from "../../../components/ui/button";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import type { FramePorts, Route } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { RunningUsage } from "../doors/RunningUsage";
import type { RunningLine } from "../doors/usageLines";
import { LineAwayView } from "./Away";
import { StatusLine } from "./StatusLine";

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const styles = readFileSync(new URL("./footer.css", import.meta.url), "utf8");
/** A held clock, so the times and resets read the same in every capture. */
export const previewClock = Date.UTC(2026, 11, 19, 21, 42);
const host = "preview";
const minute = 60_000;
const ref = (sessionId: string) => ({ host, sessionId });

// Made-up names, never his: two jobs and a repo.
const identity = workspaceIdentity({
  primary: host, box: host, ownOrder: [], workOn: new Set([host]), reachable: new Set([host]),
  workspaces: [
    { id: "garden", environmentId: host, name: "Garden", path: "/work/garden", kind: "work", sector: "garden" },
    { id: "museum", environmentId: host, name: "Museum", path: "/src/museum", linkId: "wl_museum" },
  ] as WorkspaceMeta[],
  links: [],
});

function row(id: string, workspaceId: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    ref: ref(id), environmentId: host, workspace: { host, workspaceId }, title: id, status: "done",
    threadType: "implementation", scope: workspaceId === "garden" ? "work" : "code", createdAt: previewClock - 90 * minute,
    updatedAt: previewClock - minute, readAt: previewClock, pendingChildren: [], ...extra,
  } as ActivityRow;
}
const at = { status: "running", atWork: 1 } as const;
const edition = (extra: Partial<ActivityRow> = {}) =>
  row("edition", "garden", {
    ...at, atWork: 0, isMaster: true, threadType: "chat", title: "Prepare the new edition of the seed catalogue",
    forecast: { at: previewClock + 38 * minute, asOf: previewClock } as ActivityRow["forecast"], estimatedPercent: 56, passFloor: 1, ...extra,
  });
const lanes = (count: number) =>
  Array.from({ length: count }, (_, i) => row("lane" + i, "garden", { ...at, master: ref("edition"), title: "Lane " + i, createdAt: previewClock - 60 * minute }));
const asks = (count: number) =>
  Array.from({ length: count }, (_, i) => row("ask" + i, "museum", { status: "waiting", needsYou: true, title: "Question " + i, clear: [{ ref: ref("ask" + i), own: "waiting" }] }));

const SCENES: Record<string, { rows: ActivityRow[]; route?: Route; loading?: true }> = {
  quiet: { rows: [row("rested", "museum")] },
  loading: { rows: [], loading: true },
  busy: { rows: [edition(), ...lanes(14), row("label", "museum", at), ...asks(2)] },
  "many needs": { rows: [edition({ forecast: null, heldBy: { id: ref("lane0"), title: "Lane 0" } as never }), ...lanes(31), ...asks(43)] },
  overview: { rows: [edition(), ...lanes(14), ...asks(2)], route: { version: 2, kind: "overview" } },
};

const HOUR = 60 * minute;
const made = (provider: RunningLine["provider"], model: string, share: number, hours: number): RunningLine => {
  const meter = { share, resetsAt: previewClock + hours * HOUR, limited: share === 0 };
  return { provider, model, ...meter, accounts: [{ account: "one", ...meter }] };
};
// Three models at work, one of them limited: the widest the right end gets before it folds.
const LINES = [made("claude", "Fable 5.2", 0, 2.3), made("claude", "Opus 5.5", 0.26, 3), made("codex", "GPT-6.3 Astra", 0.95, 90)];

function ports(scene: keyof typeof SCENES): FramePorts {
  const { rows, route = { version: 2, kind: "chats", workspaceKey: "chats" }, loading } = SCENES[scene]!;
  const snapshot: ActivitySnapshot = {
    version: 1, revision: loading ? 0 : 1, rows,
    hosts: [{ host, environmentId: host, name: "Preview", state: "online", asOf: previewClock }],
  };
  return {
    version: 1, identity, workspaceOrder: [], hasList: true, previewed: null, results: null, catalog: null, catalogSync: null,
    activity: { getSnapshot: () => snapshot, subscribe: () => () => {}, setInterest() {}, dispose() {} },
    getRoute: () => route, navigate() {}, openThread() {}, back() {}, preview() {}, interest: () => () => {},
  } as unknown as FramePorts;
}

const away = { all: false, any: false, at: 0, away: [] };

/** Every state of the line, one under another, each at the window's full width. */
export function StatusLinePreview() {
  const [frames] = useState(() => Object.keys(SCENES).map((scene) => [scene, ports(scene)] as const));
  return (
    <div data-preview-stage="" className="one-window grid gap-4 bg-background py-4">
      <style>{styles}</style>
      {frames.map(([scene, frame]) => (
        <section key={scene} className="grid gap-1">
          <p className="px-4 text-xs text-muted-foreground">{scene}</p>
          <StatusLine
            ports={frame}
            tools={
              <>
                {scene === "quiet" ? (
                  <Button variant="ghost" size="xs" className="shrink-0 px-2 font-normal text-muted-foreground">Usage</Button>
                ) : (
                  <RunningUsage lines={LINES} now={previewClock} />
                )}
                <LineAwayView view={away} onToggle={() => {}} />
              </>
            }
          />
        </section>
      ))}
    </div>
  );
}
