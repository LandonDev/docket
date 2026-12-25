import { describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { rowStateOf } from "./rowState";
import { boardLayout, standInMeta, type LayoutFacts } from "./useMasterModel";

/** One decision for a batch thread's state: the run plan's word for it, and the board's group for the same thread. */
const meta = (id: string, status: SessionMeta["status"], rest: Partial<SessionMeta> = {}): SessionMeta => ({ ...standInMeta({ sessionId: id, environmentId: "local", title: id, status, threadType: "implementation" }, "m"), createdAt: 1, updatedAt: 1, ...rest });

const CASES: [string, SessionMeta, BoardDigest | undefined, LayoutFacts, string, string, string][] = [
  // name, meta, digest, facts, group, state, word
  ["at work", meta("a", "running"), undefined, {}, "working", "working", "Working"],
  ["starting", meta("a", "starting"), undefined, {}, "working", "working", "Working"],
  ["on its own background work", meta("a", "watching"), undefined, {}, "working", "watching", "Working"],
  ["asks him", meta("a", "waiting"), undefined, {}, "needs", "waiting", "Needs you"],
  ["failed", meta("a", "error"), undefined, {}, "needs", "failed", "Failed"],
  ["failed, its turn over and still to continue", meta("a", "idle", { treeCanContinue: true }), undefined, {}, "needs", "failed", "Failed"],
  ["stopped", meta("a", "stopped"), undefined, {}, "needs", "stopped", "Stopped"],
  ["paused", meta("a", "paused"), undefined, {}, "working", "paused", "Paused"],
  ["in the queue", meta("a", "queued"), undefined, {}, "waiting", "queued", "Queued"],
  ["held at its landing", meta("a", "running"), { wait: { kind: "gate" } } as unknown as BoardDigest, {}, "waiting", "queued", "Waiting"],
  ["showing looks he has not picked from", meta("a", "idle", { threadType: "prototype" }), { looks: { showing: true, count: 2, thumbs: [] } } as unknown as BoardDigest, {}, "needs", "waiting", "Needs you"],
  ["done, its branch not landed", meta("a", "done"), undefined, {}, "landed", "done", "Not landed"],
  ["landed", meta("a", "done"), undefined, { landed: ["a"], landedAt: { a: 2 } }, "landed", "done", "Landed"],
  ["research done", meta("a", "done", { threadType: "research" }), undefined, {}, "landed", "done", "Done"],
];

describe("a batch thread's state", () => {
  it.each(CASES)("%s: the plan's word and the board's group agree", (_name, thread, digest, facts, group, state, word) => {
    expect(rowStateOf(thread, digest, facts)).toMatchObject({ group, state, word });
    const board = boardLayout("m", [thread], () => thread, [], [], undefined, () => true, () => false, { ...facts, digestOf: () => digest });
    expect(board.rows[0]!.group).toBe(group);
  });

  it("on a computer the batch cannot reach says so, never its last state", () => {
    expect(rowStateOf(meta("a", "running"), undefined, {}, { down: true })).toMatchObject({ state: "queued", word: "Out of reach", why: "" });
  });
});
