import { expect, it } from "vitest";
import { sumByTab, threadsAtWork, workingByTab, workspaceIdentity } from "../../identity";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { dataset, masterNeeds, needing, running, sharedDataset } from "../overview/model";
import { firstNeed, lineMaster, masterProgress, spaceOf } from "./line";

const now = 5_000_000;
const box = { host: "server", environmentId: "server", name: "Studio Box", state: "online", asOf: now } as const;
const research = { host: "server", workspaceId: "a" };
const school = { host: "server", workspaceId: "s" };
const identity = workspaceIdentity({
  primary: "server", box: "server", ownOrder: [], workOn: new Set(), reachable: new Set(["server"]),
  workspaces: [
    { id: "a", environmentId: "server", name: "Research", path: "/src", linkId: "wl_a" },
    { id: "s", environmentId: "server", name: "School", path: "/school", linkId: "wl_s" },
  ] as WorkspaceMeta[],
  links: [],
});
function row(id: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    ref: { host: "server", sessionId: id }, environmentId: "server", title: id, status: "done", scope: "code",
    workspace: research, updatedAt: now, readAt: now, createdAt: 1, pendingChildren: [], ...extra,
  } as ActivityRow;
}
const lead = row("Lead", {
  isMaster: true, status: "running", createdAt: 10, estimatedPercent: 40, forecast: { at: now + 60 * 60_000 } as ActivityRow["forecast"],
  passFloor: 1,
});
const other = row("Other", { isMaster: true, status: "running", createdAt: 20, workspace: school });
const member = (id: string, master: ActivityRow, extra: Partial<ActivityRow> = {}) =>
  row(id, { master: master.ref, status: "running", createdAt: 30, workspace: master.workspace, atWork: 1, ...extra });
const rows = [
  lead, member("a1", lead), member("a2", lead, { status: "done", atWork: 0 }),
  other, member("b1", other), member("b2", other, { status: "waiting", needsYou: true, atWork: 0 }),
  row("Lone", { status: "running", atWork: 1 }),
];
const activity: ActivitySnapshot = { version: 1, revision: 1, hosts: [box], rows };
const data = dataset(activity, identity, undefined, {}, 0);
const places = running(data.items, data.spaces);

it("names a master only where its card is not on screen: none on Overview, else the first outside the tab in front", () => {
  const key = (id: string) => JSON.stringify(["server", id]);
  const [first, second] = places.filter((place) => place.masters.length);
  expect(first && second).toBeTruthy();
  expect(lineMaster(places, "all")).toBeNull();
  expect(lineMaster(places, null)).toBe(first!.masters[0]);
  expect(lineMaster(places, first!.space.key)).toBe(second!.masters[0]);
  expect(lineMaster(places, second!.space.key)).toBe(first!.masters[0]);
  // A thread is filed under its master's tab, as Overview files it.
  expect(spaceOf(data.items, key("b1"))).toBe(spaceOf(data.items, key("Other")));
  expect(spaceOf(data.items, key("a1"))).not.toBe(spaceOf(data.items, key("b1")));
  expect(spaceOf(data.items, key("absent"))).toBeNull();
  expect(lineMaster([], null)).toBeNull();
});

it("says a master's count, percent and finish as the side column does, and none while its computer is away", () => {
  const item = places.flatMap((place) => place.masters).find((master) => master.row.title === "Lead")!;
  const said = masterProgress(item, now);
  expect(said.count).toBe("1/2 threads");
  expect(said.percent).toBe(40);
  expect(said.finish).toMatchObject({ when: expect.stringMatching(/^~/) });
  const away = masterProgress({ ...item, host: { state: "offline" } }, now);
  expect(away).toMatchObject({ percent: null, finish: null });
});

it("counts what needs him as Overview's Needs you does, and opens the first of them", () => {
  const needs = needing(data.items, data.spaces, masterNeeds(undefined, now));
  expect(needs.map((need) => need.item.row.title)).toEqual(["b2"]);
  expect(firstNeed(needs)).toEqual({ host: "server", sessionId: "b2" });
  expect(firstNeed([])).toBeNull();
});

it("counts the threads at work as the tabs and Overview's Running do: each batch's under its master, once", () => {
  // a1 and b1 at work in their batches, Lone on its own.
  expect(threadsAtWork(identity, data.items)).toBe(3);
  expect(sumByTab(workingByTab(identity, data.items))).toBe(3);
});

it("works the dataset out once for every reader of the same snapshots", () => {
  const first = sharedDataset(activity, identity, undefined, {}, 0, [], []);
  expect(sharedDataset(activity, identity, undefined, {}, 0, [], [])).not.toBe(first);
  const projects: never[] = [];
  const waiting: never[] = [];
  const seen = {};
  const once = sharedDataset(activity, identity, undefined, seen, 0, projects, waiting);
  expect(sharedDataset(activity, identity, undefined, seen, 0, projects, waiting)).toBe(once);
  expect(sharedDataset({ ...activity }, identity, undefined, seen, 0, projects, waiting)).not.toBe(once);
});
