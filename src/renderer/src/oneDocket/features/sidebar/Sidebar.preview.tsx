import { readFileSync } from "node:fs";
import { useEffect } from "react";
import { registry } from "../../../lib/connection";
import { workspaceIdentity } from "../../identity";
import type { FramePorts } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { saveFinished } from "../activity/reveal";
import { Sidebar } from "./Sidebar";

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const styles = readFileSync(new URL("./sidebar.css", import.meta.url), "utf8");

type Scene = "loading" | "empty" | "project" | "chats" | "offline" | "mixed" | "states" | "projects" | "job" | "many";
const box = "preview-box";
const mac = "preview-mac";
const identity = workspaceIdentity({
  primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]), links: [],
  workspaces: [box, mac].map(environmentId => ({
    environmentId, id: "site", linkId: "wl_site", name: "Site", path: "/site", git: true, createdAt: 1,
  })),
});

// A job with two repos: one tab that lists its threads by project.
const linked = workspaceIdentity({
  primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]),
  workspaces: [
    { environmentId: box, id: "job", kind: "work", sector: "guide", name: "Trail guide", path: "/guide", git: false, createdAt: 1 },
    ...["site", "maps"].map((id, index) => ({
      environmentId: box, id, name: id === "site" ? "Site" : "Maps", path: "/" + id, git: true, createdAt: index + 2,
    })),
  ] as Parameters<typeof workspaceIdentity>[0]["workspaces"],
  links: ["site", "maps"].map((id, index) => ({
    id, workHost: box, workWorkspaceId: "job", workName: "Trail guide", workSector: "guide",
    codeHost: box, codeWorkspaceId: id, codeLinkId: null, codeName: id === "site" ? "Site" : "Maps", madeAt: index + 1,
  })),
});

// A job with no repo: one place, so no heading, and its threads may be filed under a LifeOS project.
const solo = workspaceIdentity({
  primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]), links: [],
  workspaces: [
    { environmentId: box, id: "job", kind: "work", sector: "guide", name: "Trail guide", path: "/guide", git: false, createdAt: 1 },
  ] as Parameters<typeof workspaceIdentity>[0]["workspaces"],
});

/** Every state a card can be in, with enough resting rows to judge the list by. */
function states(now: number, row: (title: string, props?: Partial<ActivityRow>) => ActivityRow, places: string[], more = 0) {
  const at = (index: number) => {
    const workspaceId = places[index % places.length];
    // A code project's name is on no row. A job's thread may sit in a LifeOS project, which its row names.
    if (workspaceId === "job") return { workspace: { host: box, workspaceId }, scope: "work" as const,
      ...(index ? { projectName: "Spring edition", lifeosProject: true } : { projectName: undefined }) };
    return { workspace: { host: box, workspaceId }, projectName: workspaceId === "site" ? "Site" : "Maps" };
  };
  const ago = (minutes: number) => now - minutes * 60000;
  const working = (minutes: number, step: string, percent?: number): Partial<ActivityRow> => ({
    status: "running", busySince: ago(minutes), activeSince: ago(minutes), latestStep: step,
    ...(percent == null ? {} : { forecast: { at: now + 600000 } as ActivityRow["forecast"], estimatedPercent: percent }),
  });
  const rested = (minutes: number, step: string): Partial<ActivityRow> => ({ updatedAt: ago(minutes), readAt: now, latestStep: step });
  const master = row("Publish the guide", {
    ...at(0), ...working(42, "Waiting on four threads", 20), isMaster: true, passFloor: ago(180), createdAt: ago(2000),
  });
  const rest = row("Spring corrections", { ...at(0), ...rested(1500, "All twelve corrections landed"), isMaster: true });
  const child = (title: string, props: Partial<ActivityRow>) => row(title, { ...at(0), master: master.ref, housed: true, ...props });
  return [
    row("Choose a cover photo", { ...at(0), status: "waiting", latestStep: "Which photo should lead the guide?" }),
    master,
    ...["Old index", "Old glossary", "Old credits", "Old captions"].map((title, index) =>
      child(title, { createdAt: ago(1600), updatedAt: ago(1400 + index) })),
    child("Resize the photos", { createdAt: ago(40), updatedAt: ago(12) }),
    // The folded master says this thread needs him. With a second repo it runs there and keeps that repo's mark.
    child("Pick the title font", { ...at(1), createdAt: ago(40), status: "waiting", latestStep: "Serif or sans for the chapter titles?" }),
    ...["Review the captions", "Check the map links", "Set the page order", "Proof the index"].map((title, index) =>
      child(title, { createdAt: ago(40), ...working(38 - index, "Reading chapter " + (index + 2)) })),
    row("Redraw the ridge trail map", { ...at(1), ...working(17, "Tracing the switchbacks above the lake", 64), done: 3, total: 5 }),
    row("Find the ferry timetable", { ...at(1), ...working(4, "Reading the harbour's notice") }),
    row("Correct the trail names", { ...at(0), updatedAt: ago(9), readAt: ago(60), latestStep: "Renamed eleven trails to match the signs" }),
    row("Translate the safety page", { ...at(1), status: "queued", latestStep: "Starts when the map is done" }),
    rest,
    ...["Old errata", "Old cover", "Old spine"].map(title => row(title, { ...at(0), master: rest.ref, housed: true, updatedAt: ago(1500) })),
    row("Shorten the packing list", { ...at(0), ...rested(34, "Cut the list to one page") }),
    row("Check the links in the trail map", { ...at(1), ...rested(75, "Every link answers") }),
    row("Sort the photo credits", { ...at(0), ...rested(190, "Credits sorted by chapter") }),
    row("Compare the two ferry routes", { ...at(1), ...rested(260, "The evening route is shorter"), threadType: "chat" }),
    row("Price the print run", { ...at(0), ...rested(1300, "Two quotes in the notes") }),
    row("Draft the back cover", { ...at(1), ...rested(1700, "Three drafts to choose from") }),
    ...Array.from({ length: more }, (_, index) =>
      row("Proof page " + (index + 1), { ...at(0), ...rested(1800 + index * 7, "Read and marked") })),
  ];
}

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
  const rows = scene === "states" ? states(now, row, ["site"])
  : scene === "projects" ? states(now, row, ["site", "maps"])
  : scene === "job" ? states(now, row, ["job"])
  : scene === "many" ? states(now, row, ["site"], 45)
  : scene === "empty" ? [] : scene === "chats" ? [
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

export function SidebarPreview({ scene = "project", selected, finished = false }: { scene?: Scene; selected?: string; finished?: boolean }) {
  useEffect(() => {
    if (scene !== "mixed") return;
    registry.add({ id: box, name: "The box", routes: [], credentialRef: null, platform: "linux" }, { paused: true });
    registry.add({ id: mac, name: "Studio", routes: [], credentialRef: null, platform: "darwin" }, { paused: true });
    return () => { registry.remove(mac); registry.remove(box); };
  }, [scene]);
  const snapshot = sample(scene);
  const workspaceKey = scene === "projects" || scene === "job" ? "job:guide" : "code:wl_site";
  saveFinished("sidebar", workspaceKey, finished);
  const ports = {
    identity: scene === "projects" ? linked : scene === "job" ? solo : identity, activity: scene === "loading" ? null : { getSnapshot: () => snapshot },
    interest: () => () => {}, navigate: () => {}, openThread: () => {},
    getRoute: () => scene === "chats"
      ? { version: 2, kind: "chats", workspaceKey: "workChats" }
      : selected ? { version: 2, kind: "thread", workspaceKey, thread: { host: box, sessionId: selected } }
      : { version: 2, kind: "workspace", workspaceKey },
  } as unknown as FramePorts;
  return <div className="one-window"><style>{styles}</style><Sidebar ports={ports} /></div>;
}
