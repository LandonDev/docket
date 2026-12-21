import { describe, expect, it } from "vitest";
import type { ActivityRow, ActivitySnapshot } from "../activity/activity";
import { activityRoots, scope } from "./scope";

const row = (id: string, over: Partial<ActivityRow> = {}): ActivityRow => ({
  ref: { host: "box", sessionId: id },
  workspace: { host: "box", workspaceId: "w1" },
  project: null,
  scope: "code",
  parent: null,
  starter: null,
  master: null,
  linkFrom: null,
  isMaster: false,
  housed: false,
  pendingChildren: [],
  title: id,
  environmentId: "box",
  status: "done",
  createdAt: 1,
  updatedAt: 100,
  phase: "done",
  currentTask: null,
  latestStep: null,
  done: null,
  total: null,
  wait: null,
  heldBy: null,
  forecast: null,
  needsYou: false,
  stalled: false,
  activeSince: null,
  activeElapsed: null,
  estimatedPercent: null,
  passFloor: null,
  ...over,
} as ActivityRow);

describe("activityRoots cache and scope immutability", () => {
  it("reuses the cached unfiltered tree across callers and keeps it unmutated by scope()", () => {
    const snap: ActivitySnapshot = {
      version: 1,
      revision: 1,
      hosts: [],
      rows: [
        row("m1", { isMaster: true, workspace: { host: "box", workspaceId: "w1" } }),
        row("c1", { masterId: "m1", master: { host: "box", sessionId: "m1" }, workspace: { host: "box", workspaceId: "w1" } }),
        row("t2", { workspace: { host: "box", workspaceId: "w2" } }),
      ],
    };
    const seen = {};
    const first = activityRoots(undefined, snap, undefined, seen, 0);
    const second = activityRoots(undefined, snap, undefined, seen, 0);
    expect(second).toBe(first);

    const w1 = scope({ host: "box", workspaceId: "w1" }, undefined, snap, undefined, seen, 0);
    const w2 = scope({ host: "box", workspaceId: "w2" }, undefined, snap, undefined, seen, 0);
    expect([...w1.groups.values()].flat().map((i) => i.row.ref.sessionId)).toEqual(["m1"]);
    expect([...w2.groups.values()].flat().map((i) => i.row.ref.sessionId)).toEqual(["t2"]);
    // Mutating returned scope items does not mutate the cached root tree.
    const scopedMaster = [...w1.groups.values()].flat()[0]!;
    scopedMaster.project = "Mutated";
    expect([...first.values()].find((i) => i.row.ref.sessionId === "m1")?.project).toBeUndefined();
  });
});
