import { describe, expect, it } from "vitest";
import type { WorkspaceIdentity } from "../../identity";
import { houseKey, houseOfKey, masterAsks, placeAsks } from "./houses";
import { closeResources, openResources, placeNow } from "./place";

const copy = (environmentId: string, id: string) => ({ environmentId, id });
const job = { key: "job:unify", copies: [copy("box", "w-job")] };
const repo = { key: "code:wl_docket", copies: [copy("box", "w-docket"), copy("mac", "w-docket-mac")] };
const identity = {
  tabs: [{ key: "job:unify", label: "Unify", job, code: [repo] }],
} as unknown as Pick<WorkspaceIdentity, "tabs">;

describe("placeAsks", () => {
  it("asks every copy of the tab, each as its own computer names it", () => {
    expect(placeAsks(identity, { tab: "job:unify" })).toEqual([
      { environmentId: "box", scope: { workspace: "w-job" } },
      { environmentId: "box", scope: { workspace: "w-docket" } },
      { environmentId: "mac", scope: { workspace: "w-docket-mac" } },
    ]);
  });

  it("asks nothing for a tab that is gone", () => {
    expect(placeAsks(identity, { tab: "job:gone" })).toEqual([]);
  });
});

describe("masterAsks", () => {
  it("asks the master's computer and every computer holding a thread of its batch, once each", () => {
    const asks = masterAsks("m1", "box", [
      { masterId: "m1", environmentId: "mac" },
      { masterId: "m1", environmentId: "box" },
      { masterId: "m2", environmentId: "pc" },
    ]);
    expect(asks).toEqual([
      { environmentId: "box", scope: { master: "m1" } },
      { environmentId: "mac", scope: { master: "m1" } },
    ]);
  });
});

describe("houseKey and houseOfKey", () => {
  const house = (masterId: string | null, projectId: string | null) => ({ environmentId: "box", house: { masterId, projectId, workspaceId: "w" } });
  const metas = [
    { id: "m1", environmentId: "box", title: "Work & Code", isMaster: true },
    { id: "c1", environmentId: "box", title: "A child", masterId: "m1" },
    { id: "o1", environmentId: "box", title: "Once a master", isMaster: false },
    { id: "c2", environmentId: "box", title: "Its child", masterId: "o1" },
  ];
  const projects = [{ id: "p1", environmentId: "box", name: "Alpha" }];
  it("names the master, else the project, else nothing, on the row's own computer", () => {
    const houseOf = houseOfKey(houseKey(metas, projects));
    expect(houseOf(house("m1", "p1"))).toBe("Work & Code");
    expect(houseOf(house("o1", null))).toBe("Once a master");
    expect(houseOf(house(null, "p1"))).toBe("Alpha");
    expect(houseOf(house("gone", null))).toBeNull();
    expect(houseOf({ ...house("m1", null), environmentId: "mac" })).toBeNull();
  });
  it("stays equal when a push changes no master's or project's name", () => {
    const before = houseKey(metas, projects);
    expect(houseKey([...metas.slice(0, 1), { ...metas[1]!, title: "A child, renamed" }, ...metas.slice(2)], projects)).toBe(before);
    expect(houseKey([{ ...metas[0]!, title: "Renamed" }, ...metas.slice(1)], projects)).not.toBe(before);
  });
});

describe("the page's place", () => {
  it("belongs to the route it opened on", () => {
    const route = { version: 2, kind: "workspace", workspaceKey: "job:unify" } as const;
    openResources({ getRoute: () => route }, "job:unify");
    expect(placeNow()).toEqual({ tab: "job:unify", owner: JSON.stringify(route) });
    closeResources();
    expect(placeNow()).toBeNull();
  });
});
