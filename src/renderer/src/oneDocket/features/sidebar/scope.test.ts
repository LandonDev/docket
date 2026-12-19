import { expect, it } from "vitest";
import type { ActivityRow } from "../activity/activity";
import { activityRoots, batchPass, dormant, passWords } from "./scope";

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
