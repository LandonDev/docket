import { expect, it } from "vitest";
import { workspaceIdentity, type WorkspaceKey } from "../../identity";
import type { ActivityRow } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { filer } from "../projects/filing";
import { PLACE, activityRoots, batchPass, dormant, finished, passWords, rested, scope, section, sections } from "./scope";

const master = { host: "box", sessionId: "m" };
function row(id: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    ref: { host: "box", sessionId: id },
    environmentId: "box",
    title: id,
    status: "done",
    master,
    createdAt: 100,
    updatedAt: 200,
    readAt: 0,
    passFloor: null,
    pendingChildren: [],
    ...extra,
  } as ActivityRow;
}
const root = (rows: ActivityRow[]) =>
  [...activityRoots(undefined, { version: 1, revision: 1, hosts: [], rows }, undefined, {}, 0).values()].find(
    (item) => item.row.ref.sessionId === "m",
  )!;

it("counts a sub-master as one thread of its master's pass, live while its own batch works", () => {
  const sub = { host: "box", sessionId: "sub" };
  const item = root([
    row("m", { isMaster: true, master: undefined, status: "idle", passFloor: 1_000 }),
    row("old", { createdAt: 100, updatedAt: 900 }),
    row("sub", { isMaster: true, status: "idle", createdAt: 2_000, updatedAt: 2_100 }),
    row("inner-a", { master: sub, status: "running", createdAt: 2_200, updatedAt: 2_300 }),
    row("inner-b", { master: sub, createdAt: 2_200, updatedAt: 2_400 }),
    row("landed", { createdAt: 2_000, updatedAt: 2_500 }),
  ]);
  const pass = batchPass(item);
  expect(pass).toMatchObject({ done: 1, total: 2, all: 3 });
  expect(passWords(pass)).toEqual({ count: "1 of 2 threads", all: "3 total" });
  // The sub-master's own card counts its own threads, by the same rule.
  const inner = batchPass(item.children.find((child) => child.row.ref.sessionId === "sub")!);
  expect(passWords(inner)).toEqual({ count: "1 of 2 threads", all: null });
});

it("counts a far thread by its own row, and one this window has no row for as live", () => {
  const item = root([
    row("m", {
      isMaster: true,
      master: undefined,
      status: "idle",
      passFloor: 1_000,
      pendingChildren: [{ ref: { host: "mac", sessionId: "unread" }, title: "Far", status: "running" }],
    }),
    row("old", { updatedAt: 900 }),
    row("far", { ref: { host: "mac", sessionId: "far" }, environmentId: "mac", createdAt: 2_000, updatedAt: 2_500 }),
  ]);
  expect(batchPass(item)).toMatchObject({ done: 1, total: 2, all: 3 });
});

it("gives a batch at rest its whole count and no pass", () => {
  const item = root([
    row("m", { isMaster: true, master: undefined, status: "idle", passFloor: 1_000 }),
    row("a", { updatedAt: 900 }),
    row("b", { updatedAt: 2_500 }),
  ]);
  const pass = batchPass(item);
  expect(pass).toMatchObject({ done: 0, total: 0, all: 2 });
  expect(passWords(pass)).toEqual({ count: "2 threads", all: null });
  expect(passWords({ done: 0, total: 0, all: 1 })).toEqual({ count: "1 thread", all: null });
});

it("keeps a thread sent back for fixes in the pass, and a failed one out of what is done", () => {
  const item = root([
    row("m", { isMaster: true, master: undefined, status: "idle", passFloor: 1_000 }),
    row("old", { updatedAt: 900 }),
    row("fixing", { status: "running", createdAt: 2_000, updatedAt: 2_900 }),
    row("failed", { status: "error", createdAt: 2_000, updatedAt: 2_600 }),
    row("landed", { createdAt: 2_000, updatedAt: 2_700 }),
  ]);
  expect(batchPass(item)).toMatchObject({ done: 1, total: 3, all: 4 });
});

it("reads a master unread for a thread it never heard from, up through a sub-master, until he reads that thread", () => {
  const sub = { host: "box", sessionId: "sub" };
  const quiet = { isMaster: true, status: "idle" as const, readAt: 200 };
  const rows = (late: Partial<ActivityRow>) => [
    row("m", { ...quiet, master: undefined }),
    row("heard", { housed: true }),
    row("sub", { ...quiet, housed: true }),
    row("late", { master: sub, housed: true, ...late }),
  ];
  const marks = (item: ReturnType<typeof root>) => {
    const under = item.children.find((child) => child.row.ref.sessionId === "sub")!;
    return {
      m: item.unread,
      heard: item.children.find((child) => child.row.ref.sessionId === "heard")!.unread,
      sub: under.unread,
      late: under.children[0]!.unread,
    };
  };
  // Brought in settled and unread: its own row keeps the mark, and each master over it shows it holds one.
  expect(marks(root(rows({ unreported: true })))).toEqual({ m: true, heard: false, sub: true, late: true });
  // The same thread once its master was told: quiet, as every housed thread is.
  expect(marks(root(rows({})))).toEqual({ m: false, heard: false, sub: false, late: false });
  // Read: the marks go with it, the master's too.
  expect(marks(root(rows({ unreported: true, readAt: 200 })))).toEqual({ m: false, heard: false, sub: false, late: false });
});

// One thread of its own, read unless the test says otherwise.
function alone(extra: Partial<ActivityRow> = {}, rows: ActivityRow[] = [], pins: number[] = []) {
  const own = row("t", { master: undefined, readAt: 200, ...extra });
  const results = {
    version: 1 as const,
    hosts: [],
    changes: [],
    pins: pins.map((seq) => ({ ref: { ...own.ref, seq }, available: true, ts: 0 })),
  };
  const snap = { version: 1 as const, revision: 1, hosts: [], rows: [own, ...rows] };
  return [...activityRoots(undefined, snap, results as never, {}, 0).values()].find(
    (item) => item.row.ref.sessionId === "t",
  )!;
}

it("calls a read thread at rest dormant, with or without a saved result", () => {
  expect(dormant(alone())).toBe(true);
  expect(dormant(alone({ status: "idle" }))).toBe(true);
  expect(dormant(alone({}, [], [1]))).toBe(true);
});

it("never calls dormant a thread at work, one that wants him, or one that waits", () => {
  for (const status of ["running", "starting", "watching", "waiting", "queued", "paused", "stopped", "error"] as const)
    expect(dormant(alone({ status })), status).toBe(false);
  expect(dormant(alone({ readAt: 0 })), "unread").toBe(false);
  expect(dormant(alone({ needsYou: true })), "needs you").toBe(false);
  expect(dormant(alone({ actionPending: true })), "an ask or a look showing").toBe(false);
  expect(dormant(alone({ heldBy: { title: "Other" } as ActivityRow["heldBy"] })), "held").toBe(false);
  expect(dormant(alone({ forecast: { at: 9_000 } as ActivityRow["forecast"] })), "forecast").toBe(false);
  expect(dormant(alone({ wait: { kind: "after" } as never })), "wait").toBe(false);
  const far = { ref: { host: "mac", sessionId: "far" }, title: "Far", status: "running" };
  expect(dormant(alone({ pendingChildren: [far] as ActivityRow["pendingChildren"] })), "a thread to start").toBe(false);
});

it("calls a master dormant only while its whole batch rests", () => {
  const own = { host: "box", sessionId: "t" };
  const lead = { isMaster: true, status: "idle" } as const;
  expect(dormant(alone(lead, [row("a", { master: own, housed: true })]))).toBe(true);
  expect(dormant(alone(lead, [row("a", { master: own, housed: true, status: "running" })]))).toBe(false);
  expect(dormant(alone(lead, [row("a", { master: own, housed: true, needsYou: true })]))).toBe(false);
  expect(dormant(alone(lead, [row("a", { master: own, housed: true, status: "error" })]))).toBe(false);
});

// A job with two repos linked in the order web, api; a repo of its own tab; a repo no tab of this job holds.
const space = (id: string, extra = {}) => ({ id, name: id.toUpperCase(), path: "/" + id, environmentId: "box", createdAt: 1, git: true, ...extra });
const identity = workspaceIdentity({
  primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]),
  workspaces: [space("job", { kind: "work", sector: "lab", name: "Lab", git: false }), ...["api", "web", "solo"].map((id) => space(id))],
  links: ["web", "api"].map((id, index) => ({
    id, workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab",
    codeHost: "box", codeWorkspaceId: id, codeLinkId: null, codeName: id.toUpperCase(), madeAt: index + 1,
  })),
});
const at = (workspaceId: string) => ({ workspace: { host: "box", workspaceId } });
/** A read thread at rest with no master, in the web repo unless told. */
const thread = (id: string, extra: Partial<ActivityRow> = {}) => row(id, { master: undefined, readAt: 200, ...at("web"), ...extra });
const lead = (id: string, extra: Partial<ActivityRow> = {}) => thread(id, { isMaster: true, status: "idle", ...extra });
const list = (rows: ActivityRow[], key: WorkspaceKey = "job:lab", pins: unknown[] = []) =>
  scope(key, identity, { version: 1, revision: 1, hosts: [], rows }, { pins } as ResultsSnapshot, {}, 0, true);
const names = (view: ReturnType<typeof scope>, place: string) => view.groups.get(place)!.map((item) => item.row.title);
const web = identity.groupFor({ host: "box", workspaceId: "web" })!.key;
const api = identity.groupFor({ host: "box", workspaceId: "api" })!.key;
const solo = identity.groupFor({ host: "box", workspaceId: "solo" })!.key;

const several = [
  thread("ask", { needsYou: true }),
  lead("made first", { status: "running", createdAt: 100 }),
  lead("rested first", { createdAt: 400, updatedAt: 150, readAt: 150 }),
  thread("run", { status: "running" }),
  lead("made last", { createdAt: 300 }),
  thread("below", { master: { host: "box", sessionId: "made last" }, status: "running" }),
  lead("rested last", { createdAt: 50, updatedAt: 190, readAt: 190 }),
  thread("mail", { ...at("job"), scope: "work", status: "running" }),
  lead("plan", { ...at("job"), scope: "work", status: "running" }),
  thread("api build", { ...at("api"), status: "running" }),
];

it("leads each place with its masters: those at work newest made first, then those at rest, then the other threads", () => {
  const view = list(several);
  expect([...view.groups.keys()]).toEqual(["job:lab", web, api]);
  expect(names(view, web)).toEqual(["made last", "made first", "rested last", "rested first", "ask", "run"]);
  expect(names(view, "job:lab")).toEqual(["plan", "mail"]);
  expect(names(view, api)).toEqual(["api build"]);
  // A tab of one place is one list under no heading, in the same order.
  const one = list(several.map((r) => (r.workspace?.workspaceId === "web" ? { ...r, ...at("solo") } : r)), solo);
  expect(one.projects).toBeUndefined();
  expect([...one.groups.keys()]).toEqual([PLACE]);
  expect(names(one, PLACE)).toEqual(["made last", "made first", "rested last", "rested first", "ask", "run"]);
});

it("leads a job's place with a Work chat that pinned itself, its starts folded under it and none left at the top", () => {
  // The chat is in the job with no project, and so are the threads it started; one thread is nobody's.
  const chat = thread("chat", { ...at("job"), scope: "work", threadType: "chat", createdAt: 10, updatedAt: 20, readAt: 20 });
  const starts = ["one", "two", "three"].map((id) => thread(id, { ...at("job"), scope: "work" }));
  const loose = thread("loose", { ...at("job"), scope: "work", status: "running" });
  // Before the pin its starts fill the place, newest first, and the chat sits at the foot.
  expect(names(list([chat, ...starts, loose]), "job:lab")).toEqual(["loose", "one", "three", "two", "chat"]);
  // Pinned, with its starts in its batch: the master leads, they fold under it, and each shows once.
  const pinned = list([{ ...chat, isMaster: true }, ...starts.map((r) => ({ ...r, master: chat.ref })), loose]);
  expect(names(pinned, "job:lab")).toEqual(["chat", "loose"]);
  const [head] = pinned.groups.get("job:lab")!;
  expect(head.children.map((item) => item.row.title).sort()).toEqual(["one", "three", "two"]);
  expect(passWords(batchPass(head))).toEqual({ count: "3 threads", all: null });
  // In Work Chats, outside every job, a master holds its order among the chats; its starts still fold under it.
  const out = (r: ActivityRow) => ({ ...r, workspace: undefined });
  const chats = list([out({ ...chat, isMaster: true }), ...starts.map((r) => out({ ...r, master: chat.ref })), out({ ...loose, updatedAt: 900 })], "workChats");
  expect(names(chats, "Chats across jobs")).toEqual(["loose", "chat"]);
  expect(chats.groups.get("Chats across jobs")![1].children).toHaveLength(3);
});

it("moves no master when its state changes, or when he reads it", () => {
  const order = names(list(several), web);
  const change = (id: string, extra: Partial<ActivityRow>) => names(list(several.map((r) => (r.title === id ? { ...r, ...extra } : r))), web);
  // A master that needs him says so on its own row and keeps its place.
  expect(change("made first", { needsYou: true, updatedAt: 9_000 })).toEqual(order);
  expect(change("made last", { status: "error", updatedAt: 9_000 })).toEqual(order);
  // An unread master at rest stays among the rested ones, and reading it moves nothing.
  expect(change("rested last", { readAt: 0 })).toEqual(order);
  expect(rested(root([row("m", { isMaster: true, master: undefined, status: "idle", readAt: 0 }), row("done", { readAt: 200 })]))).toBe(true);
  // A master that comes to rest joins the rested ones, by when it rested.
  expect(change("made first", { status: "idle", updatedAt: 9_000, readAt: 9_000 })).toEqual(
    ["made last", "made first", "rested last", "rested first", "ask", "run"],
  );
});

it("orders the other threads by what they need, under no state heading", () => {
  const rows = [
    thread("recent"),
    thread("saved", { updatedAt: 100, readAt: 100 }),
    thread("queued", { status: "queued" }),
    thread("unread", { readAt: 0 }),
    thread("run late", { status: "running", busySince: 20 }),
    thread("run early", { status: "running", busySince: 10 }),
    thread("ask", { needsYou: true }),
  ].map((r) => ({ ...r, ...at("solo") }));
  const view = list(rows, solo, [{ ref: { host: "box", sessionId: "saved", seq: 1 }, available: true }]);
  expect(names(view, PLACE)).toEqual(["ask", "run early", "run late", "unread", "queued", "saved", "recent"]);
  for (const state of sections) expect(view.groups.has(state)).toBe(false);
});

it("names another repo on a row with its mark, a LifeOS project on a Work thread, and a code project on no row", () => {
  const lab = identity.tabs.find((tab) => tab.key === "job:lab")!;
  const rows = [
    lead("batch", { projectName: "Roadmap" }),
    thread("here", { master: { host: "box", sessionId: "batch" }, projectName: "Roadmap" }),
    thread("in api", { master: { host: "box", sessionId: "batch" }, ...at("api"), projectName: "Core" }),
    thread("elsewhere", { master: { host: "box", sessionId: "batch" }, ...at("solo") }),
    thread("filed", { ...at("job"), scope: "work", projectName: "Autumn list", lifeosProject: true }),
    thread("loose", { ...at("job"), scope: "work" }),
  ];
  const view = list(rows);
  const [batch] = view.groups.get(web)!;
  const child = (id: string) => batch.children.find((item) => item.row.title === id)!;
  expect(batch).toMatchObject({ project: undefined, mark: undefined });
  expect(child("here")).toMatchObject({ project: undefined, mark: undefined });
  // A child in another repo of the tab, and one in a repo the tab does not hold, each listed once under its master.
  expect(child("in api")).toMatchObject({ project: "API", mark: { key: api } });
  expect(child("elsewhere")).toMatchObject({ project: "SOLO", mark: { key: solo } });
  expect(names(view, api)).toEqual([]);
  expect(names(view, "job:lab")).toEqual(["filed", "loose"]);
  expect(view.groups.get("job:lab")!.map((item) => item.project)).toEqual(["Autumn list", undefined]);
  // A tab of one place: its own rows name nothing, a child in another repo still does.
  const one = list([lead("batch", { ...at("solo"), projectName: "Roadmap" }), thread("in web", { master: { host: "box", sessionId: "batch" } })], solo);
  const [alone] = one.groups.get(PLACE)!;
  expect(alone.project).toBeUndefined();
  expect(alone.children[0]).toMatchObject({ project: "WEB", mark: { key: web } });
});

it("files a need he cleared by hand under Waiting, unfinished, until a new need shows", () => {
  const lone = (extra: Partial<ActivityRow>) =>
    [...activityRoots(undefined, { version: 1, revision: 1, hosts: [], rows: [row("t", { master: undefined, ...extra })] }, undefined, {}, 0).values()][0]!;
  const asks = lone({ status: "waiting", needsYou: true });
  expect(section(asks)).toBe("Needs you");
  const cleared = lone({ status: "waiting", needCleared: true });
  expect(section(cleared)).toBe("Waiting");
  expect(finished(cleared)).toBe(false);
  // A failed thread he cleared keeps its place with the other stopped work.
  expect(section(lone({ status: "error", needCleared: true }))).toBe("Waiting");
  // A child that still asks keeps its cleared parent under Needs you.
  expect(section(lone({ status: "waiting", needCleared: true, needsYou: true }))).toBe("Needs you");
});

// A tab he has applied a project list for reads by project.
const member = (kind: "code" | "lifeos", ref: string, rowId: string | null = null) =>
  ({ kind, ref, rowId, name: ref, homeLinkId: null, branch: null, mode: null, threads: 0, lastUsed: null, archived: false });
const made = (id: string, name: string, extra: Partial<WorkspaceProject> = {}): WorkspaceProject =>
  ({ id, name, lifeosProjectId: null, homeLinkId: null, branch: null, state: "active", steps: [], rules: "", updatedAt: 1, members: [], threads: 0, pending: [], ...extra });
const saved: ProjectList = {
  sector: "lab", host: "box", revision: "r1", looseThreads: 0,
  repos: [{ homeLinkId: "local:box:web", name: "WEB", workspaceId: "web" }, { homeLinkId: "local:box:api", name: "API", workspaceId: "api" }],
  projects: [
    made("launch", "Launch", { homeLinkId: "local:box:web", members: [member("code", "pl_launch", "p-launch"), member("code", "pl_side", "p-side"), member("lifeos", "life-launch")] }),
    made("notes", "Notes", { members: [member("lifeos", "life-notes")] }),
    made("old", "Old", { state: "earlier", members: [member("code", "local:box:p-old", "p-old")] }),
    made("shipped", "Shipped", { state: "done", homeLinkId: "local:box:api", members: [member("code", "pl_shipped", "p-shipped")] }),
  ],
};
const filedRows = [
  { id: "p-launch", environmentId: "box", workspaceId: "web", linkId: "pl_launch" },
  { id: "p-side", environmentId: "box", workspaceId: "api", linkId: "pl_side" },
  { id: "p-old", environmentId: "box", workspaceId: "web" },
  { id: "p-shipped", environmentId: "box", workspaceId: "api", linkId: "pl_shipped" },
  { id: "m-notes", environmentId: "box", workspaceId: "job", lifeosProjectId: "life-notes" },
];
const filedList = (rows: ActivityRow[], projects = saved) =>
  scope("job:lab", identity, { version: 1, revision: 1, hosts: [], rows }, { pins: [] } as unknown as ResultsSnapshot, {}, 0, true, undefined,
    { list: projects, of: filer(projects, filedRows, identity) });
const inProject = (id: string, projectId: string, workspaceId: string, extra: Partial<ActivityRow> = {}) =>
  thread(id, { ...at(workspaceId), projectId, ...extra });

it("keeps a tab by repo until he has applied a project list", () => {
  const rows = [inProject("a", "p-launch", "web"), thread("job", { ...at("job"), scope: "work" })];
  const earlier = { ...saved, projects: saved.projects.filter((p) => p.state === "earlier") };
  for (const view of [list(rows), filedList(rows, earlier)]) {
    expect(view.filed).toBeUndefined();
    expect([...view.groups.keys()]).toEqual(["job:lab", web, api]);
    expect(names(view, web)).toEqual(["a"]);
  }
});

it("lists an applied tab by project: its own threads, then each project, none for one left as earlier", () => {
  const view = filedList([
    inProject("in launch", "p-launch", "web"),
    inProject("in notes", "m-notes", "job", { scope: "work" }),
    inProject("in old", "p-old", "web"),
    inProject("in shipped", "p-shipped", "api"),
    thread("loose in web"),
    thread("loose job", { ...at("job"), scope: "work" }),
  ]);
  expect([...view.groups.keys()]).toEqual(["job:lab", "launch", "notes", "shipped"]);
  expect(names(view, "launch")).toEqual(["in launch"]);
  expect(names(view, "notes")).toEqual(["in notes"]);
  expect(names(view, "shipped")).toEqual(["in shipped"]);
  expect(names(view, "job:lab").sort()).toEqual(["in old", "loose in web", "loose job"]);
  expect(view.projects?.get("job:lab")).toBe("No project");
  expect(view.filed?.get("launch")).toMatchObject({ label: "Launch", band: "live", home: { key: web } });
  expect(view.filed?.get("notes")).toMatchObject({ label: "Notes", band: "live", home: undefined });
  expect(view.filed?.get("shipped")?.band).toBe("finished");
});

it("names on a row only what its project's heading does not", () => {
  const view = filedList([
    inProject("at home", "p-launch", "web"),
    inProject("in the other repo", "p-side", "api"),
    thread("loose in web"),
    thread("loose job", { ...at("job"), scope: "work" }),
  ]);
  const item = (place: string, title: string) => view.groups.get(place)!.find((each) => each.row.title === title)!;
  expect(item("launch", "at home")).toMatchObject({ project: undefined, mark: undefined });
  // A row whose repo is not its project's home keeps that repo's mark and name.
  expect(item("launch", "in the other repo")).toMatchObject({ project: "API", mark: { key: api } });
  expect(item("job:lab", "loose in web")).toMatchObject({ project: "WEB", mark: { key: web } });
  expect(item("job:lab", "loose job")).toMatchObject({ project: undefined, mark: undefined });
});

it("leads the workspace's own section with its master, whose thread in a project carries the project's name", () => {
  const lead = thread("m", { ...at("job"), scope: "work", isMaster: true, status: "idle" });
  const view = filedList([
    lead,
    inProject("child in launch", "p-launch", "web", { master: lead.ref, housed: true }),
    inProject("child in notes", "m-notes", "job", { scope: "work", master: lead.ref, housed: true }),
    thread("loose job", { ...at("job"), scope: "work", status: "running" }),
  ]);
  expect(names(view, "job:lab")).toEqual(["m", "loose job"]);
  const [inLaunch, inNotes] = view.groups.get("job:lab")![0].children;
  expect(inLaunch).toMatchObject({ project: "Launch", mark: { key: web } });
  // A project with no repo has no image.
  expect(inNotes).toMatchObject({ project: "Notes", mark: undefined });
  expect(view.groups.get("launch")).toEqual([]);
});
