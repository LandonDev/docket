import { describe, expect, it, vi } from "vitest";
import type { HostState } from "@shared/hostState";
import { DEFAULT_BATCH_RULES, emptyBatch, type BatchState, type BoardDigest, type MasterStatus } from "@server/shared/contract-batch";
import type { SessionMeta, SessionStatus } from "../../../lib/tcserver/types";
import { GROUP_LABEL, GROUP_ORDER, groupOf } from "../../../lib/threadGroups";
import {
  BatchHolder,
  batchChildrenOf,
  batchHasPast,
  batchFromPush,
  boardLayout,
  boardShown,
  hasPlanned,
  stepRunning,
  BoardDigests,
  foldBatchPush,
  foldRows,
  masterChildrenOf,
  mergeBatchChildren,
  standInMeta,
  hostSaid,
  rowHost,
  typeWord,
  type BatchChild,
  type BoardLayout,
  type LayoutFacts,
} from "./useMasterModel";

let n = 0;
const meta = (status: SessionStatus, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id: `c${++n}`,
    environmentId: "local",
    parentId: null,
    masterId: "m",
    archived: false,
    status,
    createdAt: n,
    updatedAt: n,
    cwd: "/repo",
    threadType: "implementation",
    title: `Thread ${n}`,
    ...extra,
  }) as unknown as SessionMeta;

const rowOf = (m: SessionMeta) => ({ key: m.id, meta: m, plan: null, title: m.title });

describe("grouping by status", () => {
  it("files every status into one of the four sections", () => {
    expect(groupOf({ status: "waiting" })).toBe("needsYou");
    expect(groupOf({ status: "error" })).toBe("needsYou");
    expect(groupOf({ status: "starting" })).toBe("running");
    expect(groupOf({ status: "running" })).toBe("running");
    expect(groupOf({ status: "watching" })).toBe("running");
    expect(groupOf({ status: "paused" })).toBe("running");
    expect(groupOf({ status: "queued" })).toBe("queued");
    expect(groupOf({ status: "idle" })).toBe("done");
    expect(groupOf({ status: "stopped" })).toBe("done");
  });

  it("keeps a thread at rest under Running while its job is open: in review or waiting to land between turns", () => {
    expect(groupOf({ status: "idle" }, true)).toBe("running");
    expect(groupOf({ status: "done" }, true)).toBe("running");
    // No job from an older host: the status alone decides.
    expect(groupOf({ status: "idle" }, undefined)).toBe("done");
    expect(groupOf({ status: "stopped" }, true)).toBe("done");
    expect(groupOf({ status: "waiting" }, true)).toBe("needsYou");
  });

  it("files a settled thread whose subagents still work with the running ones, as the host's done rule leaves it out", () => {
    const watching = { tasks: [], agents: ["a1"], batch: null, watchingSince: 1 } as unknown as SessionMeta["background"];
    expect(groupOf({ status: "idle", background: watching })).toBe("running");
    expect(groupOf({ status: "done", background: watching })).toBe("running");
    expect(groupOf({ status: "idle", background: { ...watching!, agents: [] } })).toBe("done");
    expect(groupOf({ status: "stopped", background: watching })).toBe("done");
  });

  it("filters the master's unarchived roots and nothing else", () => {
    const mine = meta("running");
    const all = [
      mine,
      meta("running", { masterId: "other" }),
      meta("running", { parentId: "x" }),
      meta("idle", { archived: true }),
      meta("idle", { masterId: null as unknown as string }),
    ];
    expect(masterChildrenOf(all, "m")).toEqual([mine]);
  });

  it("takes the children of every host as one list, oldest first", () => {
    const home = meta("running");
    const away = meta("idle", { environmentId: "box" });
    const other = meta("queued", { environmentId: "studio" });
    expect(masterChildrenOf([other, away, home], "m")).toEqual([home, away, other]);
  });
});

describe("a row's host", () => {
  const envs = [
    { id: "local", name: "This Mac" },
    { id: "box", name: "The box" },
  ];
  const master = { environmentId: "local" };
  it("is nothing for a thread on the master's host", () => {
    expect(rowHost(meta("idle"), master, envs, () => null)).toBeNull();
  });
  const state = (link: HostState["link"], at = false): HostState => ({ id: "box", name: "The box", own: false, link, at });
  it("names another host, and offline with its one state's sentence while it cannot take work", () => {
    const away = meta("idle", { environmentId: "box" });
    expect(rowHost(away, master, envs, () => state({ is: "online" }))).toEqual({ id: "box", name: "The box", offline: false });
    expect(rowHost(away, master, envs, () => state({ is: "locked" }))).toEqual({ id: "box", name: "The box", offline: false });
    expect(rowHost(away, master, envs, () => state({ is: "online" }, true))?.offline).toBe(false);
    expect(rowHost(away, master, envs, () => state({ is: "offline", since: null }))).toEqual({ id: "box", name: "The box", offline: true, said: "The box is offline" });
    expect(rowHost(away, master, envs, () => state({ is: "asleep" }))?.said).toBe("The box is asleep");
    expect(rowHost(away, master, envs, () => state({ is: "refused" }))?.said).toBe("The box no longer lets this computer in");
    expect(rowHost(away, master, envs, () => state({ is: "trying", first: false, retryAt: null }))?.said).toBe("Reconnecting to the box…");
  });
  it("counts a host the window does not hold as offline at once", () => {
    expect(rowHost(meta("idle", { environmentId: "studio" }), master, envs, () => null)).toEqual({ id: "studio", name: "studio", offline: true, said: "Studio is offline" });
  });
  it("says a held host by its own sentence, else the offline one for its name", () => {
    expect(hostSaid({ id: "box", name: "The box", offline: true, said: "The box is asleep" })).toBe("The box is asleep");
    expect(hostSaid({ id: "mac", name: "This Mac", offline: true })).toBe("This Mac is offline");
  });
});

describe("the batch's own child list", () => {
  it("reads children by shape and nothing else", () => {
    expect(batchChildrenOf(null)).toEqual([]);
    expect(batchChildrenOf({ children: "no" })).toEqual([]);
    expect(
      batchChildrenOf({
        children: [
          { sessionId: "a", environmentId: "box", title: "Home", status: "running", type: "implementation", extra: 1 },
          { sessionId: "b", environmentId: "local" },
          { sessionId: 3, environmentId: "box" },
          null,
        ],
      }),
    ).toEqual([
      { sessionId: "a", environmentId: "box", title: "Home", status: "running", threadType: "implementation" },
      { sessionId: "b", environmentId: "local" },
    ]);
  });

  it("lays the list over the rows: its host and status win, the bodies stay, an unknown child becomes a plain row, no list changes nothing", () => {
    const home = meta("running", { title: "Home" });
    const moved = meta("idle", { title: "Search", environmentId: "local" });
    const rows = [home, moved].map(rowOf);
    expect(mergeBatchChildren(rows, [], "m")).toBe(rows);
    const same = mergeBatchChildren(rows, [{ sessionId: home.id, environmentId: "local", status: "running" }], "m");
    expect(same).toBe(rows);
    const merged = mergeBatchChildren(
      rows,
      [
        { sessionId: moved.id, environmentId: "box", status: "waiting" },
        { sessionId: "ghost", environmentId: "studio", title: "Inbox", status: "queued", threadType: "research" },
      ],
      "m",
    );
    expect(merged[0]).toBe(rows[0]);
    expect(merged[1].meta).toMatchObject({ id: moved.id, environmentId: "box", status: "waiting", title: "Search" });
    expect(merged[1].title).toBe("Search");
    expect(merged[2]).toMatchObject({ key: "ghost", title: "Inbox", plan: null });
    expect(merged[2].meta).toMatchObject({ id: "ghost", environmentId: "studio", status: "queued", threadType: "research", masterId: "m", parentId: null });
    expect(merged.map((r) => groupOf(r.meta))).toEqual(["running", "needsYou", "queued"]);
  });

  it("a stand-in for a child the store lacks is a whole meta: the list's provider, model and effort, the rest at rest, never cast", () => {
    const listed = batchChildrenOf({
      children: [{ sessionId: "far", environmentId: "box", title: "Far", status: "running", threadType: "implementation", provider: "codex", model: "gpt-6.1-sol", reasoning: "high" }],
    });
    expect(listed[0]).toMatchObject({ provider: "codex", model: "gpt-6.1-sol", reasoning: "high" });
    const [row] = mergeBatchChildren([], listed, "m");
    expect(row.meta).toMatchObject({ id: "far", masterId: "m", provider: "codex", model: "gpt-6.1-sol", reasoning: "high", context1m: false, archived: false, cwd: "" });
    for (const key of ["provider", "model", "reasoning", "agentType", "permission", "projectId", "workspaceId", "planPath", "nativeId", "busySince"]) expect(key in row.meta).toBe(true);
    // A list from a host that names no provider or model (an older host, or '' for a child not yet described): no model, so no mark.
    expect(standInMeta({ sessionId: "x", environmentId: "box" }, "m")).toMatchObject({ provider: "claude", model: "", reasoning: "medium", status: "idle", title: "" });
    expect(standInMeta({ sessionId: "x", environmentId: "box", provider: "", model: "m1", reasoning: "warp" }, "m")).toMatchObject({ model: "", reasoning: "medium" });
    expect(standInMeta({ sessionId: "x", environmentId: "box", provider: "martian", model: "m1" }, "m").model).toBe("");
  });

  it("never doubles a plan the build's row already stands for", () => {
    const plan = meta("idle", { threadType: "planning", title: "Search screen" });
    const build = meta("running", { planThreadId: plan.id });
    const rows = foldRows([plan, build], [plan, build], "m");
    const merged = mergeBatchChildren(rows, [{ sessionId: plan.id, environmentId: "local" }], "m");
    expect(merged).toHaveLength(1);
  });
});

describe("a plan and its build are one row", () => {
  it("gives the build the plan's row: its key, its title, the plan beside it", () => {
    const plan = meta("idle", { threadType: "planning", title: "Search screen", archived: true, implementationId: "build" });
    const build = meta("running", { id: "build", title: "Search: the results screen", planThreadId: plan.id });
    const other = meta("queued", { title: "Inbox" });
    const metas = [plan, build, other];
    const rows = foldRows(masterChildrenOf(metas, "m"), metas, "m");
    expect(rows.map((r) => r.key)).toEqual([plan.id, other.id]);
    expect(rows[0]).toMatchObject({ meta: build, plan, title: "Search screen" });
    expect(typeWord(rows[0].meta)).toBe("Implementation");
  });

  it("draws a plan still unarchived once as its build's row, and a plan without a build as itself", () => {
    const plan = meta("idle", { threadType: "planning", title: "Search screen" });
    const build = meta("running", { planThreadId: plan.id });
    const lone = meta("running", { threadType: "planning", title: "Settings" });
    const metas = [plan, build, lone];
    const rows = foldRows(masterChildrenOf(metas, "m"), metas, "m");
    expect(rows.map((r) => r.title)).toEqual(["Search screen", "Settings"]);
    expect(rows[1].plan).toBeNull();
  });

  it("a plan that started several builds: the first takes the plan's row, each later build is a row of its own, every key once", () => {
    const plan = meta("idle", { threadType: "planning", title: "Bots", implementationId: "b3" });
    const b1 = meta("idle", { id: "b1", title: "Bots: first pass", planThreadId: plan.id });
    const b2 = meta("idle", { id: "b2", title: "Bots: second pass", planThreadId: plan.id });
    const b3 = meta("running", { id: "b3", title: "Bots: third pass", planThreadId: plan.id });
    const metas = [plan, b1, b2, b3];
    const rows = foldRows(masterChildrenOf(metas, "m"), metas, "m");
    expect(rows.map((r) => r.key)).toEqual([plan.id, "b2", "b3"]);
    expect(rows.map((r) => r.title)).toEqual(["Bots", "Bots: second pass", "Bots: third pass"]);
    expect(rows.map((r) => r.plan?.id ?? null)).toEqual([plan.id, null, null]);
  });

  it.each(["starting", "running", "waiting", "watching", "paused", "queued"] as const)("shows the %s planner beside its builds until it rests", (status) => {
    const plan = meta(status, { threadType: "planning", title: "Search" });
    for (const buildStatus of ["idle", "running"] as const) {
      const a = meta(buildStatus, { planThreadId: plan.id, title: "Index" });
      const b = meta(buildStatus, { planThreadId: plan.id, title: "Query" });
      const all = [plan, a, b];
      const of = (id: string) => all.find((m) => m.id === id) ?? null;
      const layout = boardLayout("m", all, of, [], []);
      expect(layout.rows.map((r) => r.key)).toEqual([`planner:${plan.id}`, plan.id, b.id]);
      expect(layout.rows[0]).toMatchObject({ id: plan.id, planId: null, group: status === "waiting" ? "needs" : status === "queued" ? "waiting" : "working" });
      expect(boardLayout("m", all, of, [], [], layout)).toBe(layout);
      expect(foldRows(all, all, "m").map((r) => r.title)).toEqual(["Search", "Index", "Query"]);
      const rested = [{ ...plan, status: "idle" as const }, a, b];
      expect(foldRows(rested, rested, "m").map((r) => r.key)).toEqual([plan.id, b.id]);
    }
  });

  it("shows a running planner even before the archive flag clears", () => {
    const plan = meta("running", { threadType: "planning", archived: true });
    const build = meta("idle", { planThreadId: plan.id });
    const rows = foldRows([build], [plan, build], "m");
    expect(rows.map((r) => r.meta.id)).toEqual([plan.id, build.id]);
  });

  it("a prototype showing looks sits under Needs you, by its digest; once he has picked, under Landed", () => {
    const proto = meta("idle", { threadType: "prototype", title: "Menu looks" });
    const of = (id: string) => (id === proto.id ? proto : null);
    const showing = (on: boolean) => ({ digestOf: () => ({ looks: { count: 3, round: 1, showing: on, thumbs: [] } }) });
    expect(boardLayout("m", [proto], of, [], [], undefined, undefined, undefined, showing(true)).rows.map((r) => r.group)).toEqual(["needs"]);
    expect(boardLayout("m", [proto], of, [], [], undefined, undefined, undefined, showing(false)).rows.map((r) => r.group)).toEqual(["landed"]);
  });

  it("retires a failed row on landing or a later finish, and ignores a stale block after resume", () => {
    const m = meta("error", { updatedAt: 25 });
    const group = (facts: LayoutFacts) => boardLayout("m", [m], () => m, [], [], undefined, undefined, undefined, facts).rows[0].group;
    expect(group({ finishedAt: 20 })).toBe("needs");
    expect(group({ finishedAt: 30 })).toBe("landed");
    expect(group({ landed: [m.id] })).toBe("landed");
    expect(group({ landed: [m.id], landedAt: { [m.id]: 24 } })).toBe("needs");
    expect(group({ landed: [m.id], landedAt: { [m.id]: 26 } })).toBe("landed");
    m.status = "running";
    expect(group({ blocked: { sessionId: m.id, why: "errored" }, digestOf: () => ({ wait: { kind: "limit" } }) })).toBe("working");
  });

  it("the layout of a plan with several builds is the same object when read again: the board's snapshot settles", () => {
    const plans = [0, 1, 2].map((i) => meta("idle", { threadType: "planning", title: `Plan ${i}` }));
    const builds = [3, 2, 1].flatMap((count, i) =>
      Array.from({ length: count }, (_, j) => meta(j === count - 1 ? "running" : "idle", { title: `Build ${i}.${j}`, planThreadId: plans[i]!.id })),
    );
    const metas = [...plans, ...builds];
    const of = (id: string) => metas.find((m) => m.id === id) ?? null;
    const first = boardLayout("m", metas, of, [], []);
    expect(new Set(first.rows.map((r) => r.key)).size).toBe(first.rows.length);
    expect(first.rows).toHaveLength(6);
    expect(boardLayout("m", metas, of, [], [], first)).toBe(first);
  });

  it("a child the batch's list still names leaves once its host deleted it; one never seen is drawn from the list", () => {
    const home = meta("idle", { title: "Home" });
    const metas = [home];
    const of = (id: string) => metas.find((m) => m.id === id) ?? null;
    const listed = [
      { sessionId: home.id, environmentId: "local", status: "idle" as const },
      { sessionId: "gone", environmentId: "box", status: "running" as const, title: "Deleted on the box" },
      { sessionId: "far", environmentId: "box", status: "running" as const, title: "Not loaded yet" },
    ];
    const removed = (id: string) => id === "gone";
    const layout = boardLayout("m", metas, of, [], listed, undefined, () => true, removed);
    expect(layout.rows.map((r) => r.id)).toEqual([home.id, "far"]);
    // Without the store's word the list would stand it back up.
    expect(boardLayout("m", metas, of, [], listed).rows.map((r) => r.id)).toEqual([home.id, "gone", "far"]);
  });

  it("never folds against a plan outside the batch", () => {
    const foreign = meta("idle", { threadType: "planning", masterId: "other", title: "Elsewhere" });
    const build = meta("running", { title: "Build", planThreadId: foreign.id });
    const rows = foldRows([build], [foreign, build], "m");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: build.id, plan: null, title: "Build" });
  });
});

describe("the batch", () => {
  it("takes a batch push for this master, with its rules, and ignores anything else", () => {
    const steps = [{ id: "land", status: "running", detail: "1 of 3", at: 1 }];
    expect(batchFromPush({ push: "batch", state: { masterId: "m", steps, landed: ["a"], pending: [] } }, "m")).toEqual({
      masterId: "m",
      rules: DEFAULT_BATCH_RULES,
      steps,
      landed: ["a"],
      pending: [],
      held: [],
      blocked: null,
      finishedAt: null,
    });
    const rules = { ...DEFAULT_BATCH_RULES, deploy: "box", summary: "Land all seven" };
    expect(batchFromPush({ push: "batch", state: { masterId: "m", steps, rules } }, "m")?.rules).toEqual(rules);
    expect(batchFromPush({ push: "batch", state: { masterId: "m", steps } }, "m")?.landed).toEqual([]);
    // The host's done list survives a push, an empty one too, so Archive done keeps the host's count.
    expect(batchFromPush({ push: "batch", state: { masterId: "m", steps, done: ["a", "box:f"] } }, "m")?.done).toEqual(["a", "box:f"]);
    expect(batchFromPush({ push: "batch", state: { masterId: "m", steps, done: [] } }, "m")?.done).toEqual([]);
    expect(batchFromPush({ push: "batch", state: { masterId: "m", steps } }, "m")).not.toHaveProperty("done");
    const children = [{ sessionId: "a", environmentId: "box", status: "running" }];
    expect(batchChildrenOf(batchFromPush({ push: "batch", state: { masterId: "m", steps, children } }, "m"))).toEqual(children);
    // What the master raised for him rides the push, so the board's Needs you never waits for the next answer.
    const needs = [{ id: "n1", title: "Sign in to Purdue", at: 5, expiresAt: 900 }];
    expect(batchFromPush({ push: "batch-delta", state: { masterId: "m", steps, needs } }, "m")?.needs).toEqual(needs);
    expect(batchFromPush({ push: "batch-delta", state: { masterId: "m", steps, needs: [] } }, "m")?.needs).toEqual([]);
    expect(batchFromPush({ push: "batch-delta", state: { masterId: "m", steps, needs: "no" } }, "m")).not.toHaveProperty("needs");
    expect(batchFromPush({ push: "batch", masterId: "m", steps }, "m")).toBeNull();
    expect(batchFromPush({ push: "batch", state: { masterId: "x", steps } }, "m")).toBeNull();
    expect(batchFromPush({ push: "session" }, "m")).toBeNull();
  });
});

describe("the sections", () => {
  it("say the vocabulary's words: Needs you, Working, Queued, Done", () => {
    expect(GROUP_ORDER.map((id) => GROUP_LABEL[id])).toEqual(["Needs you", "Working", "Queued", "Done"]);
  });
});

describe("the digests", () => {
  it("prunes departed children and their signatures using whole-board membership", () => {
    const store = new BoardDigests();
    store.replace({ a: { last: "Local" }, b: { last: "Far" } });
    const b = store.get("b");
    store.replace({ a: { last: "Local again" } });
    expect(store.get("b")).toBe(b);
    let told = 0;
    store.subscribe(() => told++);
    store.retain(new Set(["b"]));
    expect(store.get("a")).toEqual({});
    expect(store.get("b")).toBe(b);
    expect(told).toBe(1);
    store.retain(new Set(["b"]));
    expect(told).toBe(1);
    store.set("a", { last: "Local again" });
    expect(store.get("a")).toEqual({ last: "Local again" });
    expect(told).toBe(2);
  });

  it("keep a digest's object while it reads the same, and tell subscribers only when one changed", () => {
    const store = new BoardDigests();
    let told = 0;
    store.subscribe(() => told++);
    store.replace({ a: { last: "One" }, b: { todos: [{ content: "x", status: "pending" }] } });
    expect(told).toBe(1);
    const a = store.get("a");
    store.replace({ a: { last: "One" }, b: { todos: [{ content: "x", status: "pending" }] } });
    expect(told).toBe(1);
    expect(store.get("a")).toBe(a);
    store.set("b", { todos: [{ content: "x", status: "completed" }] });
    expect(told).toBe(2);
    expect(store.get("a")).toBe(a);
    expect(store.get("zz")).toEqual({});
  });
});

describe("the digests' facts", () => {
  it("tell the layout only when a row's wait or its since moved, never for its tasks or its last words", () => {
    const store = new BoardDigests();
    let facts = 0;
    let all = 0;
    store.subscribeFacts(() => facts++);
    store.subscribe(() => all++);
    store.replace({ a: { last: "One", todos: [{ content: "x", status: "pending" }] } });
    // A child's first digest tells the layout once: it held no facts for it before.
    expect([all, facts]).toEqual([1, 1]);
    store.set("a", { last: "Two", todos: [{ content: "x", status: "in_progress" }] });
    expect([all, facts]).toEqual([2, 1]);
    store.set("a", { last: "Two", todos: [{ content: "x", status: "in_progress" }], wait: { kind: "gate-queue", ahead: 1 } });
    expect([all, facts]).toEqual([3, 2]);
    store.set("a", { last: "Three", todos: [{ content: "x", status: "completed" }], wait: { kind: "gate-queue", ahead: 1 } });
    expect([all, facts]).toEqual([4, 2]);
    store.set("a", { last: "Three", todos: [{ content: "x", status: "completed" }], wait: { kind: "gate-queue", ahead: 1 }, since: 40 });
    expect([all, facts]).toEqual([5, 3]);
    // Two digests in one answer, both moved: one call, as the layout reads them all at once.
    store.replace({ a: { wait: { kind: "gate-queue", ahead: 0 }, since: 40 }, b: { since: 7 } });
    expect([all, facts]).toEqual([6, 4]);
    // The same answer again moves nothing; a new last word on both moves the rows, never the layout.
    store.replace({ a: { wait: { kind: "gate-queue", ahead: 0 }, since: 40 }, b: { since: 7 } });
    expect([all, facts]).toEqual([6, 4]);
    store.replace({ a: { wait: { kind: "gate-queue", ahead: 0 }, since: 40, last: "Queued" }, b: { since: 7, last: "Done" } });
    expect([all, facts]).toEqual([7, 4]);
  });

  it("tell the layout when a prototype starts or stops showing looks, never for a look pinned while it still works", () => {
    const store = new BoardDigests();
    let facts = 0;
    store.subscribeFacts(() => facts++);
    const looks = { count: 1, round: 1, showing: false, thumbs: [{ id: "a", title: "Head" }] };
    store.set("p", { looks });
    expect(facts).toBe(1);
    store.set("p", { looks: { ...looks, count: 2, thumbs: [...looks.thumbs, { id: "b", title: "Feed" }] } });
    expect(facts).toBe(1);
    store.set("p", { looks: { ...looks, count: 2, showing: true } });
    expect(facts).toBe(2);
    store.set("p", { looks: { ...looks, count: 2, showing: false, picked: "Feed" } });
    expect(facts).toBe(3);
  });

  it("stop telling a listener once it unsubscribed", () => {
    const store = new BoardDigests();
    let facts = 0;
    const off = store.subscribeFacts(() => facts++);
    store.set("a", { since: 1 });
    off();
    store.set("a", { since: 2 });
    expect(facts).toBe(1);
  });
});

describe("the master's status in the holder", () => {
  const status = (line: string, at = 1): MasterStatus => ({ line, at, movedAt: null, stale: false });

  it("tells its own subscribers only on a change, never the batch's, and an undefined status from an older host changes nothing", () => {
    const holder = new BatchHolder("m1");
    let told = 0;
    let batch = 0;
    holder.subscribeStatus(() => told++);
    holder.subscribe(() => batch++);
    expect(holder.statusOf()).toBeNull();
    holder.setStatus(status("Landing the search screen"));
    expect(told).toBe(1);
    expect(holder.statusOf()).toEqual(status("Landing the search screen"));
    // The same line in a new object (the next answer) is no change.
    holder.setStatus(status("Landing the search screen"));
    expect(told).toBe(1);
    holder.setStatus(undefined);
    expect(told).toBe(1);
    expect(holder.statusOf()?.line).toBe("Landing the search screen");
    holder.setStatus(status("Landing the search screen", 2));
    expect(told).toBe(2);
    // A host that says no status now clears the head.
    holder.setStatus(null);
    expect(told).toBe(3);
    expect(holder.statusOf()).toBeNull();
    holder.setStatus(null);
    expect(told).toBe(3);
    expect(batch).toBe(0);
  });

  it("drops the times of the rows it is told to and keeps the rest of each digest, telling a row only when its own changed", () => {
    const digests = new BoardDigests();
    const eta = { at: 100, low: 90, high: 120, asOf: 5, basis: { from: "history" as const, samples: 3 } };
    digests.replace({ a: { state: "Wiring the list", eta }, b: { state: "Tests", eta }, c: { state: "No time" } });
    let told = 0;
    let facts = 0;
    digests.subscribe(() => told++);
    digests.subscribeFacts(() => facts++);
    const kept = digests.get("b");
    digests.dropTimes((id) => id !== "b");
    expect(digests.get("a")).toEqual({ state: "Wiring the list" });
    expect(digests.get("b")).toBe(kept);
    expect(digests.get("c")).toEqual({ state: "No time" });
    // A row losing its time moves what the layout reads (its group's heading may lose its word).
    expect([told, facts]).toEqual([1, 1]);
    digests.dropTimes(() => true);
    expect(digests.get("b")).toEqual({ state: "Tests" });
    digests.dropTimes(() => true);
    expect(told).toBe(2);
  });

  it("keeps the batch's times with listeners of their own: a time that reads the same tells nobody, and an answer with none clears them", () => {
    const holder = new BatchHolder("m1");
    let told = 0;
    let batch = 0;
    holder.subscribeEta(() => told++);
    holder.subscribe(() => batch++);
    expect(holder.etaOf()).toBeNull();
    const eta = (at: number) => ({ finish: { at, low: at - 1, high: at + 1, asOf: 5, basis: { from: "history" as const, samples: 3 } }, coming: [] });
    holder.setEta(eta(100));
    expect(told).toBe(1);
    holder.setEta(eta(100));
    // The same times worked out a moment later (each look stamps its own `asOf`) are no change.
    holder.setEta({ ...eta(100), finish: { ...eta(100).finish, asOf: 9 } });
    expect(told).toBe(1);
    expect(holder.etaOf()?.finish?.at).toBe(100);
    // The host can no longer say: the finish goes.
    holder.setEta({ coming: [] });
    expect(told).toBe(2);
    expect(holder.etaOf()).toEqual({ coming: [] });
    // A whole answer from a host that keeps no times takes what was held away.
    holder.setEta(null);
    expect(told).toBe(3);
    expect(holder.etaOf()).toBeNull();
    holder.setEta(null);
    expect(told).toBe(3);
    expect(batch).toBe(0);
  });

  it("takes a look worked out later as a new look while the batch's percent runs, and as the same look while it stands or is not sent", () => {
    const at = 100;
    const look = (asOf: number, progress?: { worked: number; total: number; rate: number }) => ({
      finish: { at, low: at - 1, high: at + 1, asOf, basis: { from: "history" as const, samples: 3 } },
      ...(progress ? { progress } : {}),
      coming: [],
    });
    const running = { worked: 600, total: 1_000, rate: 2 };
    // The percent runs: it is read from the finish's own instant, so a later look moves it and is told.
    const holder = new BatchHolder("m1");
    let told = 0;
    holder.subscribeEta(() => told++);
    holder.setEta(look(5, running));
    expect(told).toBe(1);
    holder.setEta(look(9, running));
    expect(told).toBe(2);
    expect(holder.etaOf()?.finish?.asOf).toBe(9);
    // The same instant again is still no change.
    holder.setEta(look(9, running));
    expect(told).toBe(2);
    // A look that only now starts its clock (rate 0 to rate > 0) is new as well.
    const starts = new BatchHolder("m2");
    let startTold = 0;
    starts.subscribeEta(() => startTold++);
    starts.setEta(look(5, { ...running, rate: 0 }));
    starts.setEta(look(9, running));
    expect(startTold).toBe(2);

    // A percent that stands (rate 0), and a look with no percent: a later instant is the same look, and keeps the held one.
    for (const progress of [{ ...running, rate: 0 }, undefined]) {
      const still = new BatchHolder("m3");
      let stillTold = 0;
      still.subscribeEta(() => stillTold++);
      const first = look(5, progress);
      still.setEta(first);
      still.setEta(look(9, progress));
      expect(stillTold).toBe(1);
      expect(still.etaOf()).toBe(first);
      expect(still.etaOf()?.finish?.asOf).toBe(5);
    }
  });

  it("stops telling a status subscriber once it unsubscribed", () => {
    const holder = new BatchHolder("m1");
    let told = 0;
    const off = holder.subscribeStatus(() => told++);
    off();
    holder.setStatus(status("Quiet"));
    expect(told).toBe(0);
  });
});

describe("the batch push's log deltas", () => {
  const state = (steps: unknown[]): BatchState => ({ ...emptyBatch("m"), steps: steps as BatchState["steps"] });
  const gate = (extra: Record<string, unknown>) => ({ id: "gate", name: "Gate", kind: "gate", status: "running", detail: "", at: 1, startedAt: 100, ...extra });

  it("appends the lines after what is held and drops an overlap", () => {
    const held = state([gate({ log: ["a", "b"], logCount: 2 })]);
    const next = foldBatchPush(held, state([gate({ log: { from: 2, lines: ["c", "d"] } })]));
    expect(next.gap).toBe(false);
    expect(next.state.steps[0].log).toEqual(["a", "b", "c", "d"]);
    expect(next.state.steps[0].logCount).toBe(4);
    const overlap = foldBatchPush(next.state, state([gate({ log: { from: 3, lines: ["d", "e"] } })]));
    expect(overlap.state.steps[0].log).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("starts a step that ran again from its first line, and calls a push past what is held a gap", () => {
    const held = state([gate({ log: ["a", "b"], logCount: 2 })]);
    const again = foldBatchPush(held, state([gate({ startedAt: 200, log: { from: 0, lines: ["fresh"] } })]));
    expect(again.state.steps[0].log).toEqual(["fresh"]);
    const missed = foldBatchPush(held, state([gate({ log: { from: 5, lines: ["f"] } })]));
    expect(missed.gap).toBe(true);
    expect(missed.state.steps[0].log).toEqual(["a", "b"]);
    const missedRestart = foldBatchPush(held, state([gate({ startedAt: 200, log: { from: 3, lines: ["x"] } })]));
    expect(missedRestart.gap).toBe(true);
  });

  it("keeps the newest 200 lines, and takes a whole log from an older host as it is", () => {
    const held = state([gate({ log: Array.from({ length: 200 }, (_, i) => `l${i}`), logCount: 200 })]);
    const next = foldBatchPush(held, state([gate({ log: { from: 200, lines: ["l200"] } })]));
    expect(next.state.steps[0].log).toHaveLength(200);
    expect(next.state.steps[0].log[0]).toBe("l1");
    const whole = foldBatchPush(held, state([gate({ log: ["only"] })]));
    expect(whole.state.steps[0].log).toEqual(["only"]);
  });
});

describe("the board's layout", () => {
  const child = (id: string, status: SessionStatus, extra: Partial<SessionMeta> = {}) => meta(status, { id, ...extra });
  const of = (metas: SessionMeta[]) => {
    const byId = new Map(metas.map((m) => [m.id, m]));
    return (id: string) => byId.get(id) ?? null;
  };

  it("is the same object while only what a row shows changed, and new when a row changes section", () => {
    const a = child("la", "running", { createdAt: 1 });
    const b = child("lb", "running", { createdAt: 2 });
    const first = boardLayout("m", [a, b], of([a, b]), [], []);
    expect(first.groups.map((g) => [g.id, g.rows.map((r) => r.id)])).toEqual([["working", ["la", "lb"]]]);
    const busier = { ...a, activity: "Running tests" } as SessionMeta;
    expect(boardLayout("m", [busier, b], of([busier, b]), [], [], first)).toBe(first);
    const waiting = { ...a, status: "waiting" } as SessionMeta;
    const moved = boardLayout("m", [waiting, b], of([waiting, b]), [], [], first);
    expect(moved).not.toBe(first);
    expect(moved.groups.map((g) => g.id)).toEqual(["needs", "working"]);
    // The untouched row keeps its ref, so its memoized row skips the render.
    expect(moved.rows.find((r) => r.id === "lb")).toBe(first.rows.find((r) => r.id === "lb"));
    // The layout keeps no counts of its own now: each group's rows are the count the head reads.
    expect(moved.groups.map((g) => [g.id, g.rows.length])).toEqual([
      ["needs", 1],
      ["working", 1],
    ]);
    expect(moved).not.toHaveProperty("counts");
  });

  it("lets the store's live meta speak for a child it follows from a host in reach, and the list for one out of reach", () => {
    const a = child("le", "waiting", { createdAt: 1 });
    const listed = [{ sessionId: "le", environmentId: "local", status: "running" as SessionStatus }];
    const inReach = boardLayout("m", [a], of([a]), [], listed, undefined, () => true);
    expect(inReach.rows[0]).toMatchObject({ group: "needs", override: null });
    const outOfReach = boardLayout("m", [a], of([a]), [], listed, undefined, () => false);
    expect(outOfReach.rows[0]).toMatchObject({ group: "working", override: { environmentId: "local", status: "running" } });
  });

  it("takes a child the answer names and the store does not hold as a row of its own, and the batch's word on a host", () => {
    const a = child("lc", "running", { createdAt: 1 });
    const answered = child("ld", "queued", { createdAt: 2 });
    const layout = boardLayout("m", [a], of([a]), [answered], [{ sessionId: "lc", environmentId: "box", status: "waiting" }]);
    expect(layout.rows.map((r) => [r.id, r.group, r.environmentId])).toEqual([
      ["lc", "needs", "box"],
      ["ld", "waiting", "local"],
    ]);
    // Queued for no sibling: it waits for a free slot, the fold's tail.
    expect(layout.rows[1].wait).toBe("slot");
    expect(layout.rows[0].override).toEqual({ environmentId: "box", status: "waiting" });
    expect(layout.rows[1].fallback).toBe(answered);
  });

  it("a fresh answer whose stand-in carries a new stamp of its limit is a new row, so the limit's row reads it", () => {
    const stop = (room: boolean) =>
      ({ kind: "rate_limited", account: "a@x.com", summary: "s", cause: "c.", limit: { window: { model: "Fable" }, resetsAt: 5_000, asOf: 1_000, room, fallback: true }, resume: { made: 3, state: "spent" } }) as SessionMeta["failure"];
    const out = child("le", "error", { createdAt: 1, canContinue: true, failure: stop(false) });
    const first = boardLayout("m", [], of([]), [out], []);
    expect(first.rows[0].wait).toBe("limit");
    // The same answer again lays nothing out; the host saying the model has room does.
    expect(boardLayout("m", [], of([]), [{ ...out }], [], first)).toBe(first);
    const back = { ...out, failure: stop(true) };
    const second = boardLayout("m", [], of([]), [back], [], first);
    expect(second).not.toBe(first);
    expect(second.rows[0].fallback).toBe(back);
  });
});

describe("the board's layout with the digests' facts and the batch's blocker", () => {
  const child = (id: string, status: SessionStatus, extra: Partial<SessionMeta> = {}) => meta(status, { id, ...extra });
  const of = (metas: SessionMeta[]) => {
    const byId = new Map(metas.map((m) => [m.id, m]));
    return (id: string) => byId.get(id) ?? null;
  };
  const digestsOf = (record: Record<string, BoardDigest>) => (id: string) => record[id];
  const lay = (metas: SessionMeta[], facts: LayoutFacts, listed: BatchChild[] = [], previous?: BoardLayout) =>
    boardLayout("m", metas, of(metas), [], listed, previous, () => true, () => false, facts);

  it("moves a running thread under Waiting once its digest says it only waits, and back when the wait clears", () => {
    const a = child("fw", "running", { createdAt: 1 });
    const first = lay([a], {});
    expect(first.rows[0]).toMatchObject({ group: "working", wait: null });
    // Its merge_branch sits in the host's gate queue: nothing for him to do, so not Working and not Needs you.
    const queued = lay([a], { digestOf: digestsOf({ fw: { wait: { kind: "gate-queue", ahead: 2 } } }) }, [], first);
    expect(queued).not.toBe(first);
    expect(queued.rows[0]).toMatchObject({ group: "waiting", wait: "gate-queue" });
    expect(queued.groups.map((g) => g.id)).toEqual(["waiting"]);
    const cleared = lay([a], { digestOf: digestsOf({ fw: {} }) }, [], queued);
    expect(cleared.rows[0]).toMatchObject({ group: "working", wait: null });
  });

  it("puts the child the batch names as its blocker under Needs you, by its id or as <env>:<id>, but never one blocked only by a host out of reach", () => {
    const home = child("fb", "idle", { createdAt: 1 });
    const far = child("ff", "running", { createdAt: 2, environmentId: "box" });
    expect(lay([home, far], {}).rows.map((r) => r.group)).toEqual(["landed", "working"]);
    // Idle on a turn it never completed: settled to the eye, yet only his press moves the batch on.
    expect(lay([home, far], { blocked: { sessionId: "fb", why: "no-turn" } }).rows.map((r) => r.group)).toEqual(["needs", "working"]);
    expect(lay([home, far], { blocked: { sessionId: "box:ff", why: "paused" } }).rows.map((r) => r.group)).toEqual(["landed", "needs"]);
    // A link that dropped mends itself: nothing for him to press.
    expect(lay([home, far], { blocked: { sessionId: "box:ff", why: "unreachable", environmentId: "box" } }).rows.map((r) => r.group)).toEqual(["landed", "working"]);
    // Another thread's id never pulls this one up.
    expect(lay([home, far], { blocked: { sessionId: "other", why: "errored" } }).rows.map((r) => r.group)).toEqual(["landed", "working"]);
  });

  it("a running row whose subagent waits on him is under Needs you; once the agent is answered it is back under Working (R1-O6)", () => {
    const busy = child("busy", "running", { createdAt: 1 });
    expect(lay([busy], { asks: (id) => id === "busy" }).rows.map((r) => r.group)).toEqual(["needs"]);
    expect(lay([busy], { asks: () => false }).rows.map((r) => r.group)).toEqual(["working"]);
  });

  it("a box master's child on this Mac, in the window's local slot, is the one the box names by the Mac's own id (R1-S6)", () => {
    const mine = child("proof", "running", { createdAt: 1, environmentId: "local" });
    const hostIdOf = (slot: string) => (slot === "local" ? "env_mac" : slot);
    expect(lay([mine], { blocked: { sessionId: "env_mac:proof", why: "paused" }, hostIdOf }).rows.map((r) => r.group)).toEqual(["needs"]);
  });

  it("puts a child the batch's list marks linkDown under Waiting on the host link, and an errored one there still needs him", () => {
    const listed: BatchChild[] = [
      { sessionId: "fl", environmentId: "box", title: "Far", status: "running", linkDown: true },
      { sessionId: "fe", environmentId: "box", title: "Far and failed", status: "error", linkDown: true },
      { sessionId: "fu", environmentId: "box", title: "Far and fine", status: "running" },
      // Last seen done: the batch's end waits for its host all the same (batch.ts `review`), and the row says why.
      { sessionId: "fd", environmentId: "box", title: "Far and done", status: "idle", linkDown: true },
    ];
    const layout = lay([], { blocked: { sessionId: "box:fd", why: "unreachable", environmentId: "box" } }, listed);
    expect(layout.rows.map((r) => [r.id, r.group, r.wait])).toEqual([
      ["fl", "waiting", "host-link"],
      ["fe", "needs", "host-link"],
      ["fu", "working", null],
      ["fd", "waiting", "host-link"],
    ]);
  });

  it("dates a Landed row by its digest's since, else its last change, and every live row at 0", () => {
    const settled = child("fs", "idle", { createdAt: 1, updatedAt: 4_000 });
    const quiet = child("fq", "done", { createdAt: 2, updatedAt: 5_000 });
    const busy = child("fr", "running", { createdAt: 3, updatedAt: 6_000 });
    const layout = lay([settled, quiet, busy], { digestOf: digestsOf({ fs: { since: 3_500 }, fr: { since: 5_900 } }) });
    expect(layout.rows.map((r) => [r.id, r.group, r.at])).toEqual([
      ["fs", "landed", 3_500],
      ["fq", "landed", 5_000],
      ["fr", "working", 0],
    ]);
  });

  it("holds a thread stopped on a usage limit under Waiting, until when from the digest's wait or else the failure's resetsAt", () => {
    const told = child("lt", "stopped", { createdAt: 1 });
    const failed = child("lf", "error", {
      createdAt: 2,
      failure: { kind: "rate_limited", account: null, summary: "", cause: "", limit: { resetsAt: 7_000 } } as unknown as SessionMeta["failure"],
    });
    const unknown = child("lu", "stopped", { createdAt: 3, failure: { kind: "quota", account: null, summary: "", cause: "" } as SessionMeta["failure"] });
    // Running again after the reset: no longer held, whatever the old failure says.
    const resumed = child("lr", "running", { createdAt: 4, failure: { kind: "quota", account: null, summary: "", cause: "" } as SessionMeta["failure"] });
    const layout = lay([told, failed, unknown, resumed], { digestOf: digestsOf({ lt: { wait: { kind: "limit", until: 9_000 }, since: 300 } }) });
    expect(layout.rows.map((r) => [r.id, r.group, r.wait, r.until, r.at])).toEqual([
      ["lt", "waiting", "limit", 9_000, 300],
      ["lf", "waiting", "limit", 7_000, 0],
      ["lu", "waiting", "limit", 0, 0],
      ["lr", "working", null, 0, 0],
    ]);
  });

  it("sends an errored or a stopped thread that hit no limit to Needs you", () => {
    const errored = child("ne", "error", { createdAt: 1, failure: { kind: "crash", account: null, summary: "", cause: "" } as unknown as SessionMeta["failure"] });
    const stopped = child("ns", "stopped", { createdAt: 2 });
    expect(lay([errored, stopped], {}).rows.map((r) => [r.group, r.wait])).toEqual([
      ["needs", null],
      ["needs", null],
    ]);
  });
});

describe("BatchHolder's seen mark", () => {
  it("takes the newer of two answers: a greater at; at one at, more seen one by one whatever the clock says; then the later look", () => {
    const holder = new BatchHolder("m1");
    const heard = vi.fn();
    holder.subscribeSeen(heard);
    holder.setSeen({ at: 100, lookedAt: 500 });
    expect(holder.seenOf()).toEqual({ at: 100, lookedAt: 500 });
    // Two answers in one millisecond: same at, same lookedAt, the second with one more read: taken.
    holder.setSeen({ at: 100, lookedAt: 500, also: [200] });
    holder.setSeen({ at: 100, lookedAt: 500, also: [200, 300] });
    expect(holder.seenOf()).toEqual({ at: 100, lookedAt: 500, also: [200, 300] });
    // Fewer read at the same at is the older answer, though its clock is later: refused.
    holder.setSeen({ at: 100, lookedAt: 900, also: [200] });
    expect(holder.seenOf()?.also).toEqual([200, 300]);
    // The same count: the later look wins, an earlier or equal one does not.
    holder.setSeen({ at: 100, lookedAt: 600, also: [200, 300] });
    expect(holder.seenOf()?.lookedAt).toBe(600);
    holder.setSeen({ at: 100, lookedAt: 600, also: [200, 300] });
    holder.setSeen({ at: 100, lookedAt: 550, also: [200, 300] });
    expect(holder.seenOf()?.lookedAt).toBe(600);
    // A greater at wins whatever it holds; a smaller one never does.
    holder.setSeen({ at: 300, lookedAt: 100 });
    expect(holder.seenOf()).toEqual({ at: 300, lookedAt: 100 });
    holder.setSeen({ at: 200, lookedAt: 9_999, also: [250, 260, 270] });
    expect(holder.seenOf()?.at).toBe(300);
    // An older host's silence changes nothing.
    holder.setSeen(undefined);
    expect(holder.seenOf()?.at).toBe(300);
    // Told once for each answer taken: 100, +200, +300, look at 600, at 300.
    expect(heard).toHaveBeenCalledTimes(5);
  });
});

describe("BatchHolder's word on the batch's past", () => {
  it("is false until the host says, takes the host's word, and an older host's silence changes nothing", () => {
    const holder = new BatchHolder("m1");
    const heard = vi.fn();
    holder.subscribeSeen(heard);
    expect(holder.pastOf()).toBe(false);
    holder.setPast(undefined);
    expect(heard).not.toHaveBeenCalled();
    holder.setPast(true);
    expect(holder.pastOf()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    // The same word again tells no one; silence keeps it.
    holder.setPast(true);
    holder.setPast(undefined);
    expect(holder.pastOf()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    holder.setPast(false);
    expect(holder.pastOf()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("batchHasPast", () => {
  const fresh = (): BatchState => emptyBatch("m", ["a"]);
  it("is false for a batch that has started nothing: every step pending, nothing landed, not finished", () => {
    expect(fresh().steps.every((s) => s.status === "pending")).toBe(true);
    expect(batchHasPast(fresh())).toBe(false);
  });
  it("is true once something landed, by the list or by the count alone", () => {
    expect(batchHasPast({ ...fresh(), landed: ["a"] })).toBe(true);
    expect(batchHasPast({ ...fresh(), landedCount: 3 })).toBe(true);
    expect(batchHasPast({ ...fresh(), landedCount: 0 })).toBe(false);
  });
  it("is true once it finished, or a step left pending", () => {
    expect(batchHasPast({ ...fresh(), finishedAt: 1 })).toBe(true);
    for (const status of ["running", "passed", "failed", "skipped"] as const) {
      const b = fresh();
      expect(batchHasPast({ ...b, steps: b.steps.map((s, i) => (i === 0 ? { ...s, status } : s)) as BatchState["steps"] })).toBe(true);
    }
  });
});

describe("boardShown", () => {
  const steps = (...statuses: string[]): BatchState["steps"] =>
    statuses.map((status, i) => ({ id: `s${i}`, name: `Step ${i}`, kind: "shell", status, detail: "", at: 0 })) as unknown as BatchState["steps"];
  const of = (metas: SessionMeta[]) => (id: string) => metas.find((m) => m.id === id) ?? null;

  it("is off with no rows and no running step", () => {
    expect(boardShown({ rows: [] }, stepRunning({ steps: steps() }))).toBe(false);
    expect(boardShown({ rows: [] }, stepRunning(emptyBatch("m")))).toBe(false);
  });

  it("is on with one row", () => {
    const a = meta("running");
    expect(boardShown(boardLayout("m", [a], of([a]), [], []), stepRunning(emptyBatch("m")))).toBe(true);
  });

  it("is on with no rows while a step runs", () => {
    expect(boardShown({ rows: [] }, stepRunning({ steps: steps("passed", "running", "pending") }))).toBe(true);
  });

  it("is off with no rows once every step settled", () => {
    expect(boardShown({ rows: [] }, stepRunning({ steps: steps("passed", "failed", "skipped") }))).toBe(false);
  });

  it("is on with no rows and no running step while the master raised something only he can do", () => {
    expect(boardShown({ rows: [] }, false, 1)).toBe(true);
    expect(boardShown({ rows: [] }, false, 0)).toBe(false);
  });

  it("is on with no rows once the master has named a thread it will start: what is coming is the board's to say", () => {
    const eta = (coming: { kind: "planned" | "step"; id: string; title: string }[]) => ({ coming });
    expect(hasPlanned(eta([{ kind: "planned", id: "p1", title: "Release notes" }]))).toBe(true);
    // The batch's own steps alone are no plan, and neither is a host with no times.
    expect(hasPlanned(eta([{ kind: "step", id: "gate", title: "Gate" }]))).toBe(false);
    expect(hasPlanned(null)).toBe(false);
    expect(boardShown({ rows: [] }, false, 0, true)).toBe(true);
  });
});

describe("the board's open clock", () => {
  it("stamps the first answer once: a later answer, a push or a renew moves nothing", () => {
    let clock = 10;
    const holder = new BatchHolder("m1", () => clock);
    holder.set(emptyBatch("m1"));
    expect(holder.answeredAt).toBeNull();
    clock = 250;
    holder.set(emptyBatch("m1"), { loaded: true });
    clock = 900;
    holder.set(emptyBatch("m1"), { loaded: true });
    holder.set(emptyBatch("m1"), { children: [] });
    expect(holder.answeredAt).toBe(250);
  });
});

describe("a batch whose reads failed", () => {
  it("is failed until a good state comes in, and a later failed read keeps the rules already read", () => {
    const holder = new BatchHolder("m1");
    holder.set(emptyBatch("m1"), { loaded: true, read: "failed" });
    expect(holder.answered()).toMatchObject({ loaded: true, failed: true });
    // A push of the host's own state is a good read too.
    holder.set(emptyBatch("m1"), { read: "ok" });
    expect(holder.answered().failed).toBe(false);
    holder.set(holder.get(), { loaded: true, read: "failed" });
    expect(holder.answered().failed).toBe(false);
  });

  it("a read that fails after one answered keeps what is held and reads stale until a read answers", () => {
    const holder = new BatchHolder("m1");
    holder.set(emptyBatch("m1"), { loaded: true, read: "ok" });
    expect(holder.answered()).toMatchObject({ failed: false, stale: false });
    const held = holder.get();
    let told = 0;
    holder.subscribe(() => told++);
    holder.set(holder.get(), { loaded: true, read: "failed" });
    // Not the first-read failure (the rules are known), and the state is what it was: the head says it could not refresh.
    expect(holder.answered()).toMatchObject({ failed: false, stale: true });
    expect(holder.get()).toBe(held);
    expect(told).toBe(1);
    // A push of the host's own state is a good read: the line goes.
    holder.set(holder.get(), { read: "ok" });
    expect(holder.answered().stale).toBe(false);
    // A first read that fails is `failed`, never `stale`: there is nothing held to call old.
    const cold = new BatchHolder("m2");
    cold.set(emptyBatch("m2"), { loaded: true, read: "failed" });
    expect(cold.answered()).toMatchObject({ failed: true, stale: false });
  });

  it("retries through the board's read while one is set, and answers at once without one", async () => {
    const holder = new BatchHolder("m1");
    await expect(holder.retry()).resolves.toBeUndefined();
    let asked = 0;
    const off = holder.reader(async () => void asked++);
    await holder.retry();
    expect(asked).toBe(1);
    off();
    await holder.retry();
    expect(asked).toBe(1);
  });
});
