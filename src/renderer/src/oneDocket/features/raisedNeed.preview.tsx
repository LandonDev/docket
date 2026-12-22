import { readFileSync } from "node:fs";
import { useState } from "react";
import "../../lib/tcserver/workspaces";
import type { HeldMaster } from "@shared/mastersRules";
import { registry } from "../../lib/connection";
import { masterFeed } from "../../lib/masters";
import { sessionStore } from "../../lib/tcserver/store";
import type { SessionMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceIdentity } from "../identity";
import type { FramePorts } from "../ports";
import { projectActivity, threadKey } from "./activity/activity";
import { Overview } from "./overview/Overview";
import { Sidebar } from "./sidebar/Sidebar";

// Three masters that need him, their rows made by the window's own model from their briefs: one at rest that raised an
// item, one at work that raised two, and one whose step failed, which Clear does not put away.
const styles = ["sidebar/sidebar.css", "overview/overview.css", "overview/tail.css"].map((name) => readFileSync(new URL("./" + name, import.meta.url), "utf8")).join("\n");
const box = "preview";
const minute = 60_000;
export const previewClock = Date.UTC(2026, 11, 19, 21, 42);
const now = previewClock;
const site = { id: "site", environmentId: box, name: "Site", path: "/site", git: true, createdAt: 1 } as WorkspaceMeta;
const identity = workspaceIdentity({ primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]), workspaces: [site], links: [] });
const meta = (id: string, title: string, extra: Partial<SessionMeta>): SessionMeta =>
  ({ id, title, environmentId: box, workspaceId: "site", status: "idle", provider: "claude", model: "claude-fable-5-2", threadType: "chat", createdAt: now - 90 * minute, updatedAt: now - 4 * minute, readAt: now, ...extra }) as SessionMeta;
const metas = [
  meta("guide", "Publish the trail guide", { isMaster: true }),
  meta("atlas", "Proof every chapter", { isMaster: true }),
  meta("maps", "Check the map links", { masterId: "atlas", status: "running", busySince: now - 9 * minute, threadType: "implementation" }),
  meta("ferry", "Update the ferry times", { isMaster: true }),
];
const item = (id: string, title: string) => ({ id, title, at: now - 6 * minute });
const brief = (id: string, extra: Partial<HeldMaster>): HeldMaster => ({ id, status: "idle", threads: [], needs: [], ...extra }) as unknown as HeldMaster;
const briefs = [
  brief("guide", { needs: [item("n1", "Add the photo add-on to this workspace in Settings")] }),
  brief("atlas", { needs: [item("n2", "Sign in to the print shop"), item("n3", "Pick the cover")], threads: [{ host: box, id: "maps", title: "Check the map links", status: "running" }] as HeldMaster["threads"] }),
  brief("ferry", { failedStep: { name: "Gate", at: now - 6 * minute } as HeldMaster["failedStep"] }),
];
const hosts = [{ host: box, environmentId: box, name: "The box", state: "online", asOf: now }] as const;

export function RaisedNeedPreview() {
  const [{ column, page }] = useState(() => {
    // A window that links to the box: the computer answers, so a live control is drawn live.
    registry.holds = () => true;
    sessionStore.environmentOf = () => box;
    const feed = { masters: briefs.map((each) => ({ hostId: box, brief: each })) } as unknown as ReturnType<typeof masterFeed.getSnapshot>;
    masterFeed.getSnapshot = () => feed;
    const rows = projectActivity({ metas, projects: [], hosts, briefs: new Map(briefs.map((each) => [threadKey({ host: box, sessionId: each.id }), each])), summaries: new Map(), digests: new Map() }, now);
    const snapshot = { version: 1, revision: 1, hosts, rows };
    const ports = { identity, activity: { getSnapshot: () => snapshot }, interest: () => () => {}, navigate: () => {}, openThread: () => {} };
    return {
      column: { ...ports, getRoute: () => ({ version: 2, kind: "workspace", workspaceKey: "code:preview:site" }) } as unknown as FramePorts,
      page: { ...ports, getRoute: () => ({ version: 2, kind: "overview" }) } as unknown as FramePorts,
    };
  });
  return (
    <div data-preview-stage="" className="flex bg-background" style={{ height: 460 }}>
      <style>{styles + "\n.preview-shot { padding: 0 }"}</style>
      <div className="one-window w-80 shrink-0 border-r border-border">
        <Sidebar ports={column} />
      </div>
      <div className="min-w-0 flex-1">
        <Overview ports={page} />
      </div>
    </div>
  );
}
