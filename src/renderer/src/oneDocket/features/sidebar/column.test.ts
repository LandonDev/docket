import { expect, it } from "vitest";
import { ownWork } from "@shared/mastersRules";
import { workingByTab, workspaceIdentity } from "../../identity";
import { threadKey } from "../../navigation/routes";
import type { ActivityRow } from "../activity/activity";
import { batchRows, column, defaultFold, FEW_PLACES, movePlace, nextFold, orderPlaces, ownNeed, workOf } from "./column";
import { activityRoots, scope, type Item } from "./scope";

const base = { primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]) };
const place = { environmentId: "box", createdAt: 1, git: true };
const job = { ...place, kind: "work" as const, sector: "lab", id: "job", name: "Lab", path: "/job", git: false };
const repos = ["web", "api"].map((id) => ({ ...place, id, name: id.toUpperCase(), path: "/" + id }));
const identity = workspaceIdentity({
  ...base,
  workspaces: [job, ...repos],
  links: repos.map((repo, index) => ({
    id: repo.id, workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab",
    codeHost: "box", codeWorkspaceId: repo.id, codeLinkId: null, codeName: repo.name, madeAt: index + 1,
  })),
});
const at = (workspaceId: string) => ({ workspace: { host: "box", workspaceId } });

function row(id: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  const made = {
    ref: { host: "box", sessionId: id }, environmentId: "box", title: id, status: "done", ...at("web"),
    createdAt: 100, updatedAt: 200, readAt: 300, passFloor: null, pendingChildren: [], ...extra,
  } as ActivityRow;
  // As the window makes its rows (activity.ts): the threads at work a row stands for.
  return { atWork: ownWork(made), ...made };
}
const snapshot = (rows: ActivityRow[]) => ({ version: 1 as const, revision: 1, hosts: [], rows });
const tab = (rows: ActivityRow[]) => {
  const view = scope("job:lab", identity, snapshot(rows), undefined, {}, 0, true);
  return { view, col: column(view.groups) };
};
const ids = (items: readonly Item[]) => items.map((item) => item.row.ref.sessionId);
const WEB = "code:box:web";
const API = "code:box:api";

function rows(): ActivityRow[] {
  const master = row("master", { ...at("api"), isMaster: true, status: "idle" });
  const under = (id: string, extra: Partial<ActivityRow>) => row(id, { ...at("api"), master: master.ref, housed: true, ...extra });
  return [
    row("web-run", { status: "running", busySince: 20 }),
    row("web-ask", { status: "waiting", busySince: 30 }),
    row("web-rest"),
    master,
    under("child-run", { status: "running" }),
    under("child-ask", { status: "idle", needsYou: true, busySince: 10 }),
    under("child-done", {}),
    row("mail", { ...at("job"), scope: "work", status: "running", needsYou: true, busySince: 40 }),
    row("api-rest", at("api")),
  ];
}

it("lifts every thread whose own row needs him into one group, in the order the waits began, and lists each thread once", () => {
  const { view, col } = tab(rows());
  // A batch thread stands by itself with its master named; a Work thread that works and asks stands there too.
  expect(col.needs.map((need) => [need.key.split("\0").at(-1) ?? need.key, need.place, need.master?.row.title])).toEqual([
    [expect.stringContaining("child-ask"), API, "master"],
    [expect.stringContaining("web-ask"), WEB, undefined],
    [expect.stringContaining("mail"), "job:lab", undefined],
  ]);
  expect(ids(col.places.get(WEB)!.working)).toEqual(["web-run"]);
  expect(ids(col.places.get(WEB)!.resting)).toEqual(["web-rest"]);
  expect(ids(col.places.get(API)!.working)).toEqual(["master"]);
  expect(ids(col.places.get(API)!.resting)).toEqual(["api-rest"]);
  expect(col.places.get("job:lab")).toEqual({ working: [], resting: [], work: 0 });
  // Listed once: the group's rows, each place's roots and what a master's fold may list cover every thread.
  const listed: string[] = col.needs.map((need) => need.item!.row.ref.sessionId);
  const walk = (item: Item) => {
    listed.push(item.row.ref.sessionId);
    const { live, done } = batchRows(item, col.lifted);
    [...live, ...done].forEach(walk);
  };
  for (const at of col.places.values()) [...at.working, ...at.resting].forEach(walk);
  expect(listed.sort()).toEqual(rows().map((r) => r.ref.sessionId).sort());
  expect([...view.groups.keys()]).toEqual(["job:lab", WEB, API]);
});

it("counts the threads at work under each heading so the headings add up to the tab's own number", () => {
  const { col } = tab(rows());
  const roots = activityRoots(undefined, snapshot(rows()), undefined, {}, 0);
  const whole = workingByTab(identity, roots.values()).get("job:lab");
  expect(whole).toBe(3);
  // web-run under WEB, the master's working thread under API, and the Work thread that works while it asks under
  // Needs you: each where it is listed.
  expect([col.places.get(WEB)!.work, col.places.get(API)!.work, col.places.get("job:lab")!.work, col.work]).toEqual([1, 1, 0, 1]);
  expect([...col.places.values()].reduce((sum, at) => sum + at.work, col.work)).toBe(whole);
});

it("moves a row when a need is raised or cleared, and when it starts or stops", () => {
  const before = tab(rows());
  expect(ownNeed({ row: row("x", { status: "waiting", needCleared: true }) } as Item)).toBe(false);
  // He clears the web need: the row returns to its place, at rest, and the group loses it.
  const cleared = tab(rows().map((r) => (r.title === "web-ask" ? { ...r, needCleared: true } : r)));
  expect(cleared.col.needs).toHaveLength(before.col.needs.length - 1);
  expect(ids(cleared.col.places.get(WEB)!.resting)).toContain("web-ask");
  // A resting thread starts: it leads its place. It stops: it rests again.
  const started = tab(rows().map((r) => (r.title === "web-rest" ? row("web-rest", { status: "running", busySince: 50 }) : r)));
  expect(ids(started.col.places.get(WEB)!.working)).toEqual(["web-run", "web-rest"]);
  expect(started.col.places.get(WEB)!.resting).toEqual([]);
  expect(ids(before.col.places.get(WEB)!.resting)).toEqual(["web-rest"]);
  // A need raised on a thread at work lifts it, and its work is counted where it is now listed.
  const raised = tab(rows().map((r) => (r.title === "web-run" ? { ...r, needsYou: true } : r)));
  expect(raised.col.places.get(WEB)!.work).toBe(0);
  expect(raised.col.work).toBe(2);
});

it("keeps a master counting a lifted thread while its fold lists it no second time", () => {
  const { col } = tab(rows());
  const master = col.places.get(API)!.working[0];
  expect(ids(master.children).sort()).toEqual(["child-ask", "child-done", "child-run"]);
  expect(workOf(master)).toBe(1);
  const fold = batchRows(master, col.lifted);
  expect(ids(fold.live)).toEqual(["child-run"]);
  expect(ids(fold.done)).toEqual(["child-done"]);
});

it("lists under a master only what is still out, and folds a thread under Finished when it settles", () => {
  const master = row("master", { isMaster: true, status: "running" });
  const under = (id: string, extra: Partial<ActivityRow> = {}) => row(id, { master: master.ref, housed: true, ...extra });
  const make = (extra: ActivityRow[]) => {
    const view = scope("job:lab", identity, snapshot([master, ...extra]), undefined, {}, 0, true);
    return view.groups.get(WEB)![0];
  };
  const item = make([
    under("running", { status: "running" }), under("watching", { status: "watching" }), under("queued", { status: "queued" }),
    under("paused", { status: "paused" }), under("done"), under("idle", { status: "idle" }),
    under("failed", { status: "error" }), under("stopped", { status: "stopped" }), under("unread", { readAt: 0, unreported: true }),
  ]);
  const fold = batchRows(item, new Set());
  // Queued and paused are not finished. Failed and stopped are over: one that needs him is in the group at the top.
  expect(ids(fold.live)).toEqual(["running", "watching", "queued", "paused", "unread"]);
  expect(ids(fold.done)).toEqual(expect.arrayContaining(["done", "idle", "failed", "stopped"]));
  // The running thread settles: it leaves the list for Finished. The open thread stays listed while he reads it.
  const later = make([under("running"), under("done")]);
  expect(batchRows(later, new Set()).live).toEqual([]);
  expect(ids(batchRows(later, new Set()).done)).toEqual(["running", "done"]);
  const open = later.children.find((child) => child.row.title === "done")!;
  expect(ids(batchRows(later, new Set(), threadKey(open.row.ref)).live)).toEqual(["done"]);
});

it("steps a place through its three folds and skips the middle one where nothing is at work", () => {
  expect([nextFold("open", true), nextFold("running", true), nextFold("closed", true)]).toEqual(["running", "closed", "open"]);
  // With nothing at work the middle fold shows what the closed one does: a press never seems to do nothing.
  expect([nextFold("open", false), nextFold("running", false), nextFold("closed", false)]).toEqual(["closed", "open", "open"]);
  // A tab of few places starts open; a tab of many starts on what is at work alone.
  expect([defaultFold(1), defaultFold(FEW_PLACES), defaultFold(FEW_PLACES + 1), defaultFold(11)]).toEqual(["open", "open", "running", "running"]);
});

it("orders the places his way first and keeps the rest in the order they were linked", () => {
  const linked = ["job", "a", "b", "c", "d"];
  expect(orderPlaces(linked, [])).toEqual(linked);
  expect(orderPlaces(linked, ["c", "a"])).toEqual(["c", "a", "job", "b", "d"]);
  // A place he ordered and that is gone takes no slot; a new one joins after.
  expect(orderPlaces(["a", "b", "new"], ["gone", "b", "a"])).toEqual(["b", "a", "new"]);
  expect(movePlace(linked, "b", -1)).toEqual(["job", "b", "a", "c", "d"]);
  expect(movePlace(linked, "b", 1)).toEqual(["job", "a", "c", "b", "d"]);
  expect([movePlace(linked, "job", -1), movePlace(linked, "d", 1), movePlace(linked, "none", 1)]).toEqual([null, null, null]);
});
