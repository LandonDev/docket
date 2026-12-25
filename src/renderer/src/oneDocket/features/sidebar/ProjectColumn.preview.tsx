import { readFileSync } from "node:fs";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { registry } from "../../../lib/connection";
import { workspaceStore, type WorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { workspaceIdentity } from "../../identity";
import type { FramePorts } from "../../ports";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { saveFinished } from "../activity/reveal";
import { projectSide } from "../projects/side";
import { putProjects } from "../projects/store";
import type { Fold } from "./column";
import { repoImage } from "./ProjectColumn.preview.fixtures";
import { Sidebar } from "./Sidebar";

// The side column of a tab read by project, on made-up workspaces: bun scripts/ui-preview.ts
// src/renderer/src/oneDocket/features/sidebar/ProjectColumn.preview.tsx#ProjectColumnPreview --fresh --shot

const styles = readFileSync(new URL("./sidebar.css", import.meta.url), "utf8");
const box = "preview-box";
const MINUTE = 60000;
const NO_PINS = { pins: [] };

type Made = { name: string; repo?: string; state?: string; second?: string; empty?: boolean };
type Scene = { job: string; repos: string[]; projects: Made[]; applied: boolean };

const SCENES: Record<string, Scene> = {
  // About eleven projects across four repos, two paused and one done.
  atlas: {
    job: "Atlas", repos: ["Site", "Maps", "Photos", "Print"], applied: true,
    projects: [
      { name: "Spring atlas", repo: "Site", second: "Maps" }, { name: "Trail maps", repo: "Maps" }, { name: "Shop", repo: "Site" },
      { name: "Cover photos", repo: "Photos" }, { name: "Print run", repo: "Print" }, { name: "Ferry timetable", repo: "Site" },
      { name: "Ridge survey", repo: "Maps" }, { name: "Lodge guide" },
      { name: "Winter corrections", repo: "Print", state: "paused" }, { name: "Photo credits", repo: "Photos", state: "backlog" },
      { name: "Autumn reprint", repo: "Print", state: "done" },
    ],
  },
  // Twelve projects, each its own repo.
  harbour: {
    job: "Harbour", applied: true,
    repos: ["Tides", "Berths", "Pilots", "Ledger", "Signals", "Charts", "Cranes", "Customs", "Ferries", "Weather", "Radio", "Stores"],
    projects: ["Tides", "Berths", "Pilots", "Ledger", "Signals", "Charts", "Cranes", "Customs", "Ferries", "Weather", "Radio", "Stores"]
      .map(name => ({ name, repo: name })),
  },
  // No repo at all, four projects.
  kitchen: {
    job: "Kitchen", repos: [], applied: true,
    projects: [{ name: "Winter menu" }, { name: "Supplier list" }, { name: "Staff rota" }, { name: "Open day" }],
  },
  // One of each heading the + stands beside: a long name at work, one at rest, one with no threads yet.
  quay: {
    job: "Quay", repos: ["Berths", "Radio"], applied: true,
    projects: [
      { name: "Berth allocation and tide tables for the northern quay", repo: "Berths" }, { name: "Radio log", repo: "Radio" },
      { name: "Harbour dues" }, { name: "Crane rota", empty: true },
    ],
  },
  // Nothing applied yet: the column by repo, as before.
  unapplied: {
    job: "Orchard", repos: ["Press", "Cellar"], applied: false,
    projects: [{ name: "Cider press", repo: "Press" }, { name: "Cellar log", repo: "Cellar" }],
  },
};

const slug = (name: string) => name.toLowerCase().replace(/\s+/g, "-");
const TASKS = ["Shorten the packing list", "Check the links", "Sort the credits", "Compare the two routes", "Draft the back page", "Price the paper"];
const STEPS = ["Reading the notice", "Tracing the switchbacks", "Matching the ledger", "Comparing three quotes"];

function build(scene: Scene) {
  const now = Date.now();
  const sector = slug(scene.job);
  const workspaces = [
    { environmentId: box, id: "job", kind: "work", sector, name: scene.job, path: "/" + sector, git: false, createdAt: 1 },
    ...scene.repos.map((name, index) => ({ environmentId: box, id: slug(name), name, path: "/" + slug(name), git: true, createdAt: index + 2 })),
  ] as Parameters<typeof workspaceIdentity>[0]["workspaces"];
  const identity = workspaceIdentity({
    primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]), workspaces,
    links: scene.repos.map((name, index) => ({
      id: name, workHost: box, workWorkspaceId: "job", workName: scene.job, workSector: sector,
      codeHost: box, codeWorkspaceId: slug(name), codeLinkId: null, codeName: name, madeAt: index + 1,
    })),
  });
  const link = (repo: string) => "local:" + box + ":" + slug(repo);
  const member = (kind: "code" | "lifeos", ref: string, rowId: string | null, name: string, repo?: string) =>
    ({ kind, ref, rowId, name, homeLinkId: repo ? link(repo) : null, branch: repo ? "main" : null, mode: repo ? "local" as const : null, threads: 0, lastUsed: now, archived: false });
  const rows: { id: string; environmentId: string; workspaceId: string; linkId?: string; lifeosProjectId?: string; name: string }[] = [];
  const projects = scene.projects.map((made): WorkspaceProject => {
    const id = slug(made.name);
    const members = [];
    if (made.repo) {
      rows.push({ id: "p-" + id, environmentId: box, workspaceId: slug(made.repo), linkId: "pl_" + id, name: made.name });
      members.push(member("code", "pl_" + id, "p-" + id, made.name, made.repo));
    }
    if (made.second) {
      rows.push({ id: "p2-" + id, environmentId: box, workspaceId: slug(made.second), linkId: "pl2_" + id, name: made.name });
      members.push(member("code", "pl2_" + id, "p2-" + id, made.name, made.second));
    }
    rows.push({ id: "m-" + id, environmentId: box, workspaceId: "job", lifeosProjectId: "life-" + id, name: made.name });
    members.push(member("lifeos", "life-" + id, "m-" + id, made.name));
    return {
      id, name: made.name, lifeosProjectId: "life-" + id, homeLinkId: made.repo ? link(made.repo) : null, branch: made.repo ? "main" : null,
      state: (made.state ?? "active") as WorkspaceProject["state"], steps: [], rules: "", updatedAt: now, members, threads: 0, pending: [],
    };
  });
  const list: ProjectList = {
    sector, host: box, revision: "preview", looseThreads: 0, projects: scene.applied ? projects : [],
    repos: scene.repos.map(name => ({ homeLinkId: link(name), name, workspaceId: slug(name) })),
  };

  function row(title: string, props: Partial<ActivityRow> = {}) {
    return {
      ref: { host: box, sessionId: title }, environmentId: box, title, workspace: { host: box, workspaceId: "job" }, scope: "work",
      status: "done", updatedAt: now - 10 * MINUTE, readAt: now, provider: "codex", model: "gpt-6.3-astra", threadType: "implementation",
      pendingChildren: [], ...props,
    } as ActivityRow;
  }
  const running = (minutes: number, step: string): Partial<ActivityRow> =>
    ({ status: "running", atWork: 1, busySince: now - minutes * MINUTE, activeSince: now - minutes * MINUTE, latestStep: step });
  const rested = (minutes: number): Partial<ActivityRow> => ({ updatedAt: now - minutes * MINUTE, readAt: now, latestStep: "Done" });
  /** A thread of a project: in its home repo's row, or in its LifeOS mirror when it has no repo. */
  const of = (made: Made, second = false): Partial<ActivityRow> => {
    const id = slug(made.name);
    const repo = second ? made.second : made.repo;
    return repo
      ? { projectId: (second ? "p2-" : "p-") + id, workspace: { host: box, workspaceId: slug(repo) }, scope: "code", projectName: made.name }
      : { projectId: "m-" + id, projectName: made.name, lifeosProject: true };
  };
  const [first, second, third] = scene.projects;
  // A master at the workspace, with a thread in the first project and one in the second.
  const lead = row("Publish the " + scene.job.toLowerCase() + " guide", {
    ...running(42, "Waiting on two threads"), isMaster: true, passFloor: now - 180 * MINUTE, createdAt: now - 2000 * MINUTE,
    forecast: { at: now + 40 * MINUTE } as ActivityRow["forecast"], estimatedPercent: 37,
  });
  // A master in the first project.
  const own = row("Ship " + first.name.toLowerCase(), {
    ...of(first), ...running(25, "Waiting on one thread"), isMaster: true, passFloor: now - 90 * MINUTE, createdAt: now - 900 * MINUTE,
  });
  const activity: ActivityRow[] = [
    lead,
    row("Review the captions", { ...of(first), master: lead.ref, housed: true, createdAt: now - 40 * MINUTE, ...running(30, "Reading chapter two") }),
    ...(second ? [row("Check the map links", { ...of(second), master: lead.ref, housed: true, createdAt: now - 40 * MINUTE, ...running(28, "Reading chapter three") })] : []),
    own,
    row("Set the page order", { ...of(first), master: own.ref, housed: true, createdAt: now - 20 * MINUTE, ...running(12, "Sorting the chapters") }),
    // In the first project, running in its other repo: the row keeps that repo's mark and name.
    ...(first.second ? [row("Redraw the ridge map", { ...of(first, true), ...running(17, "Tracing the switchbacks") })] : []),
    ...(third ? [row("Choose a cover photo", { ...of(third), status: "waiting", busySince: now - 50 * MINUTE, latestStep: "Which photo should lead?" })] : []),
    row("Answer the printer", { status: "waiting", busySince: now - 20 * MINUTE, latestStep: "Approve the paper stock?" }),
    row("Book the launch room", running(6, "Comparing three rooms")),
    row("Tidy the shared notes", rested(55)),
    ...(scene.repos[0] ? [row("Bump the build tools", { workspace: { host: box, workspaceId: slug(scene.repos[0]) }, scope: "code", ...rested(140) })] : []),
    ...scene.projects.flatMap((made, index) => made.empty ? [] : [
      ...(index % 3 === 1 && !made.state ? [row(STEPS[index % STEPS.length] + " for " + made.name.toLowerCase(), { ...of(made), ...running(4 + index, STEPS[index % STEPS.length]) })] : []),
      ...TASKS.slice(0, 1 + (index * 3) % 4).map((task, at) =>
        row(task + " in " + made.name.toLowerCase(), { ...of(made), ...(made.state && at === 0 ? { status: "queued", latestStep: "Waiting to start" } : rested(34 + index * 90 + at * 240)) })),
    ]),
  ];
  const snapshot: ActivitySnapshot = {
    version: 1, revision: 1, rows: activity,
    hosts: [{ host: box, environmentId: box, name: "The box", state: "online", asOf: now }],
  } as ActivitySnapshot;
  const icons = new Map(scene.repos.map((name, index) => [slug(name), { dataUrl: repoImage(name, index), host: null }]));
  return { identity, list, rows, workspaces, snapshot, icons, key: ("job:" + sector) as `job:${string}` };
}

// The computer is in reach, so each heading that can start a thread draws its +.
const REACHED = new Map([[box, { ...registry.statusOf(box), transport: "open" as const }]]);

const built = new Map<string, ReturnType<typeof build>>();

export function ProjectColumnPreview({ scene = "atlas", selected, finished = false, folds }: {
  scene?: keyof typeof SCENES; selected?: string; finished?: boolean;
  /** Each section's fold, as he left it: one for all, or by project. None: the tab's default. */
  folds?: Fold | Record<string, Fold>;
}) {
  registry.statuses = () => REACHED;
  const made = built.get(scene) ?? build(SCENES[scene]);
  built.set(scene, made);
  workspaceStore.hydrate([{ environmentId: box, workspaces: made.workspaces as unknown[], projects: made.rows }]);
  // The repos' images, which the app reads from each computer.
  const store = workspaceStore as unknown as { set(state: WorkspaceCatalog): void };
  store.set({ ...workspaceStore.getSnapshot(), icons: made.icons });
  putProjects(made.key, made.list);
  saveFinished("sidebar", made.key, finished);
  projectSide.set(made.key, { order: [], folds: typeof folds === "object" ? folds : folds ? Object.fromEntries([made.key, ...made.list.projects.map(p => p.id)].map(id => [id, folds])) : {} });
  const ports = {
    identity: made.identity, newThread: () => {}, activity: { getSnapshot: () => made.snapshot }, results: { getSnapshot: () => NO_PINS },
    interest: () => () => {}, navigate: () => {}, openThread: () => {},
    getRoute: () => selected
      ? { version: 2, kind: "thread", workspaceKey: made.key, thread: { host: box, sessionId: selected } }
      : { version: 2, kind: "workspace", workspaceKey: made.key },
  } as unknown as FramePorts;
  return (
    <div className="one-window">
      <style>{styles}</style>
      <Sidebar ports={ports} />
    </div>
  );
}
