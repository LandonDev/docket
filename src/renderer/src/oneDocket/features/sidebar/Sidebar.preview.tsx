import { useEffect } from "react";
import { registry } from "../../../lib/connection";
import { workspaceIdentity } from "../../identity";
import type { FramePorts } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { Sidebar } from "./Sidebar";

type Scene = "loading" | "empty" | "project" | "chats" | "offline" | "mixed";
const box = "preview-box";
const mac = "preview-mac";
const identity = workspaceIdentity({
  primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]), links: [],
  workspaces: [box, mac].map(environmentId => ({
    environmentId, id: "site", linkId: "wl_site", name: "Site", path: "/site", git: true, createdAt: 1,
  })),
});

function sample(scene: Scene): ActivitySnapshot {
  const now = Date.now();
  function row(title: string, props: Partial<ActivityRow> = {}, host = box) {
    return {
      ref: { host, sessionId: title }, environmentId: host, title, workspace: { host, workspaceId: "site" },
      projectName: "Field guide", status: "done", updatedAt: now - 600000, readAt: now,
      provider: "codex", model: "gpt-6.3-astra", threadType: "implementation", pendingChildren: [],
      ...props,
    } as ActivityRow;
  }
  const master = row("Publish the guide", {
    isMaster: true, status: "running", activeElapsed: 180000, latestStep: "Checking image sizes",
    forecast: { at: now + 120000 } as ActivityRow["forecast"], estimatedPercent: 60,
  });
  const recent = row("Correct the trail names", { done: 7, total: 7 });
  const rows = scene === "empty" ? [] : scene === "chats" ? [
    row("Plan a weekend walk", { workspace: null, projectName: undefined }),
    row("Find the park hours", { workspace: null, projectName: undefined, scope: "work" }),
  ] : [
    row("Choose a cover", { status: "waiting", latestStep: "Which photo should we use?" }),
    master,
    row("Resize photos", { master: master.ref, housed: true }),
    row("Review captions", { master: master.ref, housed: true, status: "running" }),
    recent,
    row("Check the links in the trail map", { done: 8, total: 9 }, scene === "mixed" ? mac : box),
  ];
  return {
    version: 1, revision: 1, rows,
    hosts: [
      { host: box, environmentId: box, name: "The box", state: scene === "offline" ? "offline" : "online", asOf: now },
      { host: mac, environmentId: mac, name: "Studio", state: "offline", asOf: now },
    ],
  };
}

export function SidebarPreview({ scene = "project" }: { scene?: Scene }) {
  useEffect(() => {
    if (scene !== "mixed") return;
    registry.add({ id: box, name: "The box", routes: [], credentialRef: null, platform: "linux" }, { paused: true });
    registry.add({ id: mac, name: "Studio", routes: [], credentialRef: null, platform: "darwin" }, { paused: true });
    return () => { registry.remove(mac); registry.remove(box); };
  }, [scene]);
  const snapshot = sample(scene);
  const ports = {
    identity, activity: scene === "loading" ? null : { getSnapshot: () => snapshot },
    interest: () => () => {}, navigate: () => {}, openThread: () => {},
    getRoute: () => scene === "chats"
      ? { version: 2, kind: "chats", workspaceKey: "workChats" }
      : { version: 2, kind: "workspace", workspaceKey: "code:wl_site" },
  } as unknown as FramePorts;
  return <div className="one-window"><Sidebar ports={ports} /></div>;
}
