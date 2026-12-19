import { expect, it } from "vitest";
import { threadKey } from "../../navigation/routes";
import type { ActivityRow } from "./activity";
import { visibleByDefault } from "./membership";

const ref = { host: "box", sessionId: "run" };
function item(extra: Partial<ActivityRow>, unread = false, unseen = unread) {
  return { row: { ref, status: "done", ...extra } as ActivityRow, unread, unseen };
}

it.each(["starting", "running", "watching", "waiting", "queued", "paused"] as const)(
  "keeps a read %s thread", status => expect(visibleByDefault(item({ status }))).toBe(true),
);
it.each(["idle", "done"] as const)("keeps only unread standalone %s results until read", status => {
  expect(visibleByDefault(item({ status }, true))).toBe(true);
  expect(visibleByDefault(item({ status }))).toBe(false);
  expect(visibleByDefault(item({ status, housed: true }, true))).toBe(false);
  // One its master never heard from is his to read: it stays until he does.
  expect(visibleByDefault(item({ status, housed: true, unreported: true }, true))).toBe(true);
  expect(visibleByDefault(item({ status, housed: true, unreported: true }))).toBe(false);
  expect(visibleByDefault(item({ status, isMaster: true, housed: true }))).toBe(true);
  expect(visibleByDefault(item({ status, needsYou: true }))).toBe(true);
});
it("keeps waits, live work and approvals even without a running turn", () => {
  for (const facts of [
    { wait: { kind: "slot" } }, { treeHasLiveWork: true }, { treeHasPaused: true },
    { forecast: { at: 50 } }, { heldBy: { kind: "limit" } }, { actionPending: true },
  ]) expect(visibleByDefault(item(facts as Partial<ActivityRow>))).toBe(true);
  expect(visibleByDefault(item({ status: "watching", threadType: "prototype" }))).toBe(false);
});
it.each(["error", "stopped"] as const)("uses the read mark for %s without changing unread badges", status => {
  const failure = { status, needsYou: true };
  expect(visibleByDefault(item(failure, false, true))).toBe(true);
  expect(visibleByDefault(item(failure))).toBe(false);
  expect(visibleByDefault(item({ ...failure, actionPending: true }))).toBe(true);
  expect(visibleByDefault(item({ ...failure, isMaster: true }))).toBe(true);
});
it("keeps the exact open thread, including a read housed result", () => {
  const result = item({ housed: true });
  expect(visibleByDefault(result, threadKey(ref))).toBe(true);
  expect(visibleByDefault(result, threadKey({ ...ref, host: "mac" }))).toBe(false);
});

it("keeps a waiting thread whose need he cleared by hand, so the wait is still found", () => {
  expect(visibleByDefault(item({ status: "waiting", needCleared: true }))).toBe(true);
  // A failed run he cleared follows its read mark, as every failed run does.
  expect(visibleByDefault(item({ status: "error", needCleared: true }, false, true))).toBe(true);
  expect(visibleByDefault(item({ status: "error", needCleared: true }))).toBe(false);
});
