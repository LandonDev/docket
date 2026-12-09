import { describe, expect, it } from "vitest";
import { batchTargets } from "../../../lib/threadBatch";
import { batchConfirm } from "../../../lib/threadBatchCopy";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { NO_SELECTION, pick, pickAll, prune, selectedWords, selectionCounts, selectionScope, stepFrom } from "./boardSelection";

const order = ["a", "b", "c", "d", "e"];
const keys = (s: { keys: ReadonlySet<string> }) => [...s.keys].sort();

describe("selecting rows on the board", () => {
  it("⌘ adds one row and takes it out again, and makes it the anchor", () => {
    const one = pick(NO_SELECTION, order, "b", "one");
    expect(keys(one)).toEqual(["b"]);
    expect(one.anchor).toBe("b");
    const two = pick(one, order, "d", "one");
    expect(keys(two)).toEqual(["b", "d"]);
    expect(keys(pick(two, order, "b", "one"))).toEqual(["d"]);
  });

  it("Shift takes the run from the anchor, either way, and keeps the anchor", () => {
    const from = pick(NO_SELECTION, order, "b", "one");
    const down = pick(from, order, "d", "run");
    expect(keys(down)).toEqual(["b", "c", "d"]);
    expect(down.anchor).toBe("b");
    // A second Shift-click measures from the same anchor: the run turns round, it does not grow.
    expect(keys(pick(down, order, "a", "run"))).toEqual(["a", "b"]);
  });

  it("a run with no anchor starts at the row the keyboard left, else is the row alone", () => {
    expect(keys(pick(NO_SELECTION, order, "c", "run", "b"))).toEqual(["b", "c"]);
    expect(keys(pick(NO_SELECTION, order, "c", "run"))).toEqual(["c"]);
    // An anchor that left the list is no anchor.
    expect(keys(pick({ keys: new Set(["x"]), anchor: "x" }, order, "c", "run", "d"))).toEqual(["c", "d"]);
  });

  it("ignores a row the list does not show", () => {
    expect(pick(NO_SELECTION, order, "z", "one")).toBe(NO_SELECTION);
  });

  it("⌘A takes every row the list shows", () => {
    expect(keys(pickAll(order))).toEqual(order);
    expect(pickAll([])).toBe(NO_SELECTION);
  });

  it("drops the rows that left the list, and is the same object while none did", () => {
    const sel = { keys: new Set(["a", "c"]), anchor: "c" };
    expect(prune(sel, order)).toBe(sel);
    const less = prune(sel, ["a", "b"]);
    expect(keys(less)).toEqual(["a"]);
    expect(less.anchor).toBeNull();
    expect(prune(sel, [])).toBe(NO_SELECTION);
  });

  it("the arrows walk the threads in the list's order and stop at its ends", () => {
    expect(stepFrom(order, "b", 1)).toBe("c");
    expect(stepFrom(order, "b", -1)).toBe("a");
    expect(stepFrom(order, "a", -1)).toBeNull();
    expect(stepFrom(order, "e", 1)).toBeNull();
    expect(stepFrom(order, "z", 1)).toBeNull();
  });

  it('says its count as "3 selected"', () => {
    expect(selectedWords(3)).toBe("3 selected");
  });
});

const meta = (over: Partial<SessionMeta>): SessionMeta =>
  ({ id: "x", environmentId: "local", projectId: "p1", parentId: null, archived: false, status: "idle", createdAt: 1, updatedAt: 1, ...over }) as SessionMeta;

describe("the fleet switches over a selection", () => {
  const rows = [
    { meta: meta({ id: "run", status: "running" }) },
    { meta: meta({ id: "paused", status: "paused" }) },
    { meta: meta({ id: "stopped", status: "stopped" }) },
    { meta: meta({ id: "queued", status: "queued" }) },
    { meta: meta({ id: "landed", status: "idle", environmentId: "box" }) },
    { meta: meta({ id: "idle", status: "idle" }) },
  ];
  // The host's own list of the batch's done threads: a far one as <env>:<id>; `idle` never completed a turn.
  const batch = { done: ["box:landed"], blocked: null };

  it("counts what each switch would reach: the fleet's rule, and the host's word for done", () => {
    expect(selectionCounts(rows, batch)).toEqual({ pause: 1, resume: 2, stop: 2, archiveDone: 1 });
  });

  it("is a scope of the fleet: only the selected threads, each switch by its own rule", () => {
    const scope = selectionScope(rows.slice(0, 5), () => batch);
    expect(scope.ids).toEqual(["run", "paused", "stopped", "queued", "landed"]);
    expect(scope.done?.()).toEqual(["landed"]);
    const metas = [...rows.map((r) => r.meta), meta({ id: "other", status: "running" })];
    const sel = { catalog: { workspaces: [], projects: [] } as never, lastSeen: {}, scope, now: 10 };
    expect(batchTargets("pause", metas, sel).map((t) => t.id)).toEqual(["run"]);
    expect(batchTargets("resume", metas, sel).map((t) => t.id)).toEqual(["paused", "stopped"]);
    expect(batchTargets("stop", metas, sel).map((t) => t.id)).toEqual(["run", "queued"]);
    // Archive done takes the host's done thread though it landed this second and was never marked read.
    expect(batchTargets("archiveDone", metas, sel).map((t) => t.id)).toEqual(["landed"]);
  });

  it("Archive done leaves a done thread that took up work again while the confirm stood", () => {
    const scope = selectionScope([{ meta: meta({ id: "a" }) }, { meta: meta({ id: "b" }) }, { meta: meta({ id: "c" }) }], () => ({ done: ["a", "b", "c"], blocked: null }));
    // Since the list was read: `b` runs again, and a subagent of `c` works.
    const now = [meta({ id: "a", status: "idle" }), meta({ id: "b", status: "running" }), meta({ id: "c", status: "idle", treeHasLiveWork: true })];
    const sel = { catalog: { workspaces: [], projects: [] } as never, lastSeen: {}, scope, now: 10 };
    expect(batchTargets("archiveDone", now, sel).map((t) => t.id)).toEqual(["a"]);
  });

  it("Archive done asks what the host counts done when the confirm is pressed, not when it opened", () => {
    // The batch's state as it stands: `b` retried, failed and came back to idle, and the host no longer counts it done.
    let state = { done: ["a", "b"], blocked: null as null };
    const scope = selectionScope([{ meta: meta({ id: "a" }) }, { meta: meta({ id: "b" }) }], () => state);
    const metas = [meta({ id: "a", status: "idle" }), meta({ id: "b", status: "idle" })];
    const sel = { catalog: { workspaces: [], projects: [] } as never, lastSeen: {}, scope, now: 10 };
    expect(batchTargets("archiveDone", metas, sel).map((t) => t.id)).toEqual(["a", "b"]);
    state = { done: ["a"], blocked: null };
    expect(batchTargets("archiveDone", metas, sel).map((t) => t.id)).toEqual(["a"]);
    // The threads themselves stay the ones he picked: a thread that became done later never joins.
    state = { done: ["a", "b", "z"], blocked: null };
    expect(batchTargets("archiveDone", [...metas, meta({ id: "z", status: "idle" })], sel).map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("reads the host's done list by the host's own id for a machine this window calls local", () => {
    const rows = [{ meta: meta({ id: "mac", environmentId: "local", status: "idle" }) }];
    const hostIdOf = (slot: string) => (slot === "local" ? "env_mac" : slot);
    expect(selectionScope(rows, () => ({ done: ["env_mac:mac"], blocked: null }), hostIdOf).done?.()).toEqual(["mac"]);
    expect(selectionCounts(rows, { done: ["env_mac:mac"], blocked: null }, hostIdOf).archiveDone).toBe(1);
    expect(selectionCounts(rows, { done: ["env_mac:mac"], blocked: null }).archiveDone).toBe(0);
  });

  it("confirms with the count alone: he picked the threads himself", () => {
    const scope = selectionScope(rows, () => batch);
    expect(batchConfirm("pause", 2, scope).title).toBe("Pause 2 running threads?");
    expect(batchConfirm("stop", 3, scope, 1).title).toBe("Stop 2 running threads and remove 1 from the queue?");
    expect(batchConfirm("stop", 1, scope, 1).title).toBe("Remove 1 thread from the queue?");
    const archive = batchConfirm("archiveDone", 1, scope);
    expect(archive.title).toBe("Archive 1 done thread?");
    expect(archive.body).toBe("The master stays.");
    // No clean-up clause: a batch archive never deletes anything (I R15).
    expect(archive).not.toHaveProperty("cleanup");
    // The other scopes keep their words.
    expect(batchConfirm("pause", 15, { kind: "host", environmentId: "box", name: "the box" }).title).toBe("Pause 15 running threads on the box?");
    expect(batchConfirm("archiveDone", 0, { kind: "all" }).title).toBe("Nothing to archive everywhere");
  });
});
