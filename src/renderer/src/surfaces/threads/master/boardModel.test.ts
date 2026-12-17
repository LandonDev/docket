import { describe, expect, it } from "vitest";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { limitLinesOf } from "@shared/limitStrip";
import {
  ageWords,
  BOARD_GROUP_LABEL,
  BOARD_GROUPS,
  boardGroupOf,
  boardItems,
  causeWords,
  clockOf,
  comingRows,
  DONE_BY,
  expiryOf,
  expiryParts,
  inOrder,
  isHeading,
  isStale,
  isWorkingSort,
  keptLimitRows,
  landedFold,
  limitRows,
  limitRowsOf,
  limitStopOf,
  needsHim,
  needsLine,
  nextSort,
  sortBy,
  openNeeds,
  rowTimed,
  SORT_NAME,
  stepRowsOf,
  stickyHeader,
  waitOf,
  waitingFold,
  workingOrder,
  type BoardGroupId,
  type ListThread,
  type RowFacts,
  type WorkingSort,
} from "./boardModel";
import type { AccountItem } from "./accountModel";

const NOW = new Date(2026, 11, 6, 21, 33).getTime();
const min = (n: number) => NOW - n * 60_000;
const facts = (patch: Partial<RowFacts> = {}): RowFacts => ({ wait: null, blocked: false, ...patch });
const row = (key: string, group: BoardGroupId, patch: Partial<ListThread> = {}): ListThread => ({ key, id: key, group, wait: null, at: 0, ...patch });

describe("the group headings", () => {
  // R2-S4: the last group holds what settled, merged or not; a row says its own merge word ("Landed", "Not landed",
  // Work's "Finished"), so the heading over them all says only that they finished.
  it("names the settled group Finished, never Landed", () => {
    expect(BOARD_GROUPS.map((g) => g.label)).toEqual(["Needs you", "Working", "Waiting", "Finished"]);
    expect(BOARD_GROUP_LABEL.landed).toBe("Finished");
  });
});

describe("where a thread sits", () => {
  it("a question is his, work is Working, a settled thread is Landed", () => {
    expect(boardGroupOf({ status: "waiting" }, facts())).toBe("needs");
    expect(boardGroupOf({ status: "running" }, facts())).toBe("working");
    expect(boardGroupOf({ status: "watching" }, facts())).toBe("working");
    expect(boardGroupOf({ status: "paused" }, facts())).toBe("working");
    expect(boardGroupOf({ status: "idle" }, facts())).toBe("landed");
    expect(boardGroupOf({ status: "done" }, facts())).toBe("landed");
    // Between turns with its job open (in review by its master, waiting to land): still Working, not Landed.
    expect(boardGroupOf({ status: "idle" }, facts({ between: true }))).toBe("working");
    expect(boardGroupOf({ status: "idle" }, facts({ between: true, blocked: true }))).toBe("needs");
    expect(boardGroupOf({ status: "stopped" }, facts({ between: true }))).toBe("needs");
  });

  it("a failed or stopped thread, and the one that blocks the batch's end, need him", () => {
    expect(boardGroupOf({ status: "error" }, facts())).toBe("needs");
    expect(boardGroupOf({ status: "stopped" }, facts())).toBe("needs");
    expect(boardGroupOf({ status: "idle" }, facts({ blocked: true }))).toBe("needs");
  });

  it("a prototype showing looks needs him: the pick is his; picked, it is Landed, its preview still running", () => {
    expect(boardGroupOf({ status: "idle" }, facts({ showing: true }))).toBe("needs");
    const server = { tasks: [{ id: "t", label: "bun run dev", kind: "shell" as const, startedAt: 1 }], agents: [], batch: null, watchingSince: 1 };
    expect(boardGroupOf({ status: "watching", threadType: "prototype", background: server }, facts({ showing: true }))).toBe("needs");
    expect(boardGroupOf({ status: "watching", threadType: "prototype", background: server }, facts())).toBe("landed");
    // Still building the round, or a subagent out: it works.
    expect(boardGroupOf({ status: "running", threadType: "prototype" }, facts())).toBe("working");
    expect(boardGroupOf({ status: "watching", threadType: "prototype", background: { ...server, agents: ["s"] } }, facts())).toBe("working");
  });

  it("a thread a limit stopped only waits: the limit's own row asks him", () => {
    expect(boardGroupOf({ status: "error" }, facts({ wait: "limit" }))).toBe("waiting");
  });

  it("whatever only waits is Waiting, a running thread in the gate queue included", () => {
    expect(boardGroupOf({ status: "queued" }, facts())).toBe("waiting");
    expect(boardGroupOf({ status: "running" }, facts({ wait: "gate-queue" }))).toBe("waiting");
    expect(boardGroupOf({ status: "idle" }, facts({ wait: "host-link" }))).toBe("waiting");
    // His question outranks a wait: only he can answer it.
    expect(boardGroupOf({ status: "waiting" }, facts({ wait: "gate-queue" }))).toBe("needs");
  });

  it("reads why a row waits from the host's digest, else from its meta", () => {
    const meta = (patch: object) => ({ status: "idle", failure: null, after: null, ...patch }) as never;
    expect(waitOf(meta({ status: "running" }), { kind: "gate-queue", ahead: 2 })).toEqual({ kind: "gate-queue", ahead: 2 });
    expect(waitOf(meta({ status: "error", failure: { kind: "rate_limited" } }), undefined)).toEqual({ kind: "limit" });
    expect(waitOf(meta({ status: "running", failure: { kind: "quota" } }), undefined)).toBeNull();
    expect(waitOf(meta({ status: "queued", after: "s1" }), undefined)).toEqual({ kind: "sibling", sessionId: "s1" });
    expect(waitOf(meta({ status: "queued" }), undefined)).toEqual({ kind: "slot" });
    expect(waitOf(meta({ status: "running" }), undefined, true)).toEqual({ kind: "host-link" });
    expect(waitOf(meta({ status: "idle" }), undefined)).toBeNull();
  });

  it("says a cause in one line, and a limit by its model alone", () => {
    expect(causeWords({ kind: "gate-queue", ahead: 2 }, "Opus 5.5")).toBe("Waiting to merge, 2 ahead");
    expect(causeWords({ kind: "slot" }, "Opus 5.5")).toBe("Waiting for a free slot");
    expect(causeWords({ kind: "slot", host: "Mac mini" }, "Opus 5.5")).toBe("Waiting for a free slot on Mac mini");
    expect(causeWords({ kind: "sibling", title: "Design tokens" }, "Opus 5.5")).toBe("Waiting for Design tokens");
    expect(causeWords({ kind: "sibling", sessionId: "s1" }, "Opus 5.5", "Waiting for Home")).toBe("Waiting for Home");
    expect(causeWords({ kind: "host-link" }, "Opus 5.5", "", "the Mac")).toBe("Waiting on the link to the Mac");
    // A host this window also finds unable to take work says its one state, not the link.
    expect(causeWords({ kind: "host-link" }, "Opus 5.5", "", "Mac mini", "Mac mini is asleep")).toBe("Mac mini is asleep");
    // The time is the limit row's to say, once.
    expect(causeWords({ kind: "limit", until: NOW }, "Fable 5.2")).toBe("Fable 5.2 limit");
    expect(causeWords({ kind: "limit" }, "")).toBe("Usage limit");
  });
});

describe("a limit is one row", () => {
  it("groups the threads it holds by model, with the earliest reset and the first stop", () => {
    const until = new Date(2026, 11, 6, 22, 0).getTime();
    const rows = limitRows([
      { id: "a", title: "Inbox swipe", model: "Fable 5.2", environmentId: "local", since: min(18), until },
      { id: "b", title: "Board bones", model: "Fable 5.2", environmentId: "local", since: min(12), until: until + 60_000 },
      { id: "c", title: "Survey", model: "GPT-6.2 Sol", environmentId: "local", since: min(5) },
    ]);
    expect(rows.map((r) => [r.title, r.detail, r.ids])).toEqual([
      ["Fable 5.2 limit", `2 threads wait until ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(until)}`, ["a", "b"]],
      ["GPT-6.2 Sol limit", "Survey waits", ["c"]],
    ]);
    expect(rows[0].since).toBe(min(18));
    expect(rows[1].until).toBeNull();
  });

  it("is none when no thread is held", () => {
    expect(limitRows([])).toEqual([]);
  });

  it("a row with no stamp offers Resume only when session.resume moves every thread: stopped or paused, never errored (R1-S11)", () => {
    const held = (id: string, status: SessionMeta["status"]) => ({ id, title: id, model: "Fable 5.2", environmentId: "local", status });
    // A paused root counts on the row and is no target: the row's Resume sends only its stopped threads (R23-S6).
    const mixed = limitRows([held("a", "stopped"), held("b", "paused"), { ...held("c", "stopped"), treeHasPaused: true }])[0];
    expect([mixed.ids, mixed.resumable, mixed.resumeIds]).toEqual([["a", "b", "c"], true, ["a"]]);
    // A row of paused trees alone offers no Resume: his tree Resume is the way on.
    expect(limitRows([held("b", "paused")])[0].resumable).toBeUndefined();
    expect(limitRows([held("a", "stopped"), held("b", "error")])[0].resumable).toBeUndefined();
    expect(limitRows([{ id: "a", title: "a", model: "Fable 5.2", environmentId: "local" }])[0].resumable).toBeUndefined();
  });

  it("says a limit the hosts stamped as the rail's limits strip does, with the threads each press would move", () => {
    const now = new Date(2026, 11, 6, 14, 0).getTime();
    const until = now + 70 * 60_000;
    const stop = (id: string, limit: Record<string, unknown>) => ({
      id,
      provider: "claude" as const,
      canContinue: true,
      failure: { kind: "rate_limited" as const, account: "a@x.com", summary: "s", cause: "c.", limit: { window: { model: "Fable" }, resetsAt: until, asOf: now, room: false, ...limit }, resume: { made: 3, state: "spent" as const } },
    });
    const lines = limitLinesOf([stop("a", { fallback: true }), stop("b", { fallback: true }), stop("c", { room: true })], () => "3:10 PM", now);
    const rows = limitRowsOf(lines, [
      { id: "a", title: "Inbox swipe", model: "Fable 5.2", environmentId: "box", since: min(18) },
      { id: "b", title: "Board bones", model: "Fable 5.2", environmentId: "mac", since: min(12) },
      { id: "c", title: "Rail foot", model: "Fable 5.2", environmentId: "box", since: min(30) },
      // Its host stamped no limit on the failure: no line covers it, and it keeps the row by its model.
      { id: "old", title: "Survey", model: "GPT-6.2 Sol", environmentId: "box", since: min(5) },
    ]);
    // The host has given up resuming them (`spent`): the row asks him.
    expect(rows[0].quiet).toBeUndefined();
    // While the host owes every thread a resume the row asks nothing.
    const owed = (id: string) => ({ ...stop(id, {}), failure: { ...stop(id, {}).failure, resume: { made: 1, state: "owed" as const } } });
    const self = limitRowsOf(limitLinesOf([owed("a"), owed("b")], () => "3:10 PM", now), [
      { id: "a", title: "Inbox swipe", model: "Fable 5.2", environmentId: "box" },
      { id: "b", title: "Board bones", model: "Fable 5.2", environmentId: "box" },
    ]);
    expect(self.map((r) => [r.detail, r.quiet, r.targets])).toEqual([["2 threads resume then", true, { resume: [], fallback: [] }]]);
    // Owed, and Opus is a way on he may take now: the host clears it by itself, so the row stays quiet under Waiting
    // and keeps the press, muted (R1-S10).
    const opus = limitRowsOf(limitLinesOf([{ ...owed("a"), failure: { ...owed("a").failure, limit: { ...owed("a").failure.limit, fallback: true } } }], () => "3:10 PM", now), [
      { id: "a", title: "Inbox swipe", model: "Fable 5.2", environmentId: "box" },
    ]);
    expect(opus.map((r) => [r.quiet, r.targets?.fallback])).toEqual([[true, [{ id: "a", environmentId: "box" }]]]);
    // Each press names its threads on the host the board lists them on.
    expect(rows.map((r) => [r.key, r.title, r.detail, r.ids, r.targets])).toEqual([
      [
        "limit:claude:Fable",
        "Fable is out until\u00a03:10 PM",
        "3 threads stopped",
        ["a", "b", "c"],
        { resume: [{ id: "c", environmentId: "box" }], fallback: [{ id: "a", environmentId: "box" }, { id: "b", environmentId: "mac" }] },
      ],
      ["limit:GPT-6.2 Sol", "GPT-6.2 Sol limit", "Survey waits", ["old"], undefined],
    ]);
    expect(rows[0]).toMatchObject({ hosts: ["box", "mac"], since: min(30), until, model: "Fable" });
    expect(rows.map((r) => r.threads.map((t) => `${t.id}@${t.environmentId}`))).toEqual([["a@box", "b@mac", "c@box"], ["old@box"]]);
    // Titles and details hold the board's caps.
    expect(rows[0].title.length).toBeLessThanOrEqual(60);
    expect(rows[0].detail.length).toBeLessThanOrEqual(80);
  });

  it("gives no row by its model to a thread the strip's rule let go: one a press has just continued, one that runs again", () => {
    const held = [
      { id: "a", title: "Inbox swipe", model: "Fable 5.2", environmentId: "box", ruled: true },
      { id: "b", title: "Tabs", model: "Fable 5.2", environmentId: "box", ruled: true },
    ];
    // No line covers either (the board's word of them is older than their metas), and neither falls back to "Fable 5.2 limit".
    expect(limitRowsOf([], held)).toEqual([]);
    expect(limitRowsOf([], [...held, { id: "old", title: "Survey", model: "GPT-6.2 Sol", environmentId: "box" }]).map((r) => r.ids)).toEqual([["old"]]);
  });

  it("reads a held thread by what the board knows of it: the store's stamp, a stand-in's, and neither once the batch lists it elsewhere", () => {
    const stamp = { kind: "rate_limited", account: "a@x.com", summary: "s", cause: "c.", limit: { resetsAt: 5_000 } };
    const m = (over: Record<string, unknown>) => ({ id: "a", environmentId: "mac", status: "error", ...over }) as never;
    const row = { environmentId: "mac", fallback: null, override: null };
    // Stamped: the strip's rule judges it and alone decides.
    const stamped = m({ failure: stamp });
    expect(limitStopOf(row, stamped)).toEqual({ meta: stamped, judged: stamped, ruled: true });
    // An older host stamped nothing: judged (and let go), it keeps the row by its model.
    expect(limitStopOf(row, m({ failure: { ...stamp, limit: undefined } })).ruled).toBe(false);
    // It runs again though the board's digest is older: no row.
    expect(limitStopOf(row, m({ status: "running", failure: null })).ruled).toBe(true);
    // The batch lists it running on the box: the Mac's old stamp is not its state, and it is in no row.
    expect(limitStopOf({ ...row, environmentId: "box", override: { environmentId: "box", status: "running" } }, stamped)).toEqual({ meta: stamped, judged: null, ruled: true });
    // Stopped on the box, whose stamp nobody here holds: the row by its model.
    expect(limitStopOf({ ...row, environmentId: "box", override: { environmentId: "box", status: "error" } }, stamped)).toMatchObject({ judged: null, ruled: false });
    // Known from the batch's answer alone: a stamped stand-in is judged; one with no failure (a digest's word only) still waits.
    const standIn = m({ failure: stamp });
    expect(limitStopOf({ ...row, fallback: standIn }, null)).toEqual({ meta: standIn, judged: standIn, ruled: true });
    expect(limitStopOf({ ...row, fallback: m({ status: "waiting" }) }, null).ruled).toBe(false);
    expect(limitStopOf(row, null)).toEqual({ meta: null, judged: null, ruled: false });
  });

  it("keeps a limit row's object while it says the same, and the list while every row does", () => {
    const row = (key: string, detail: string) => ({ key, model: "Fable", ids: ["a"], hosts: ["box"], threads: [{ id: "a", environmentId: "box" }], title: "Fable is back", detail, since: null, until: 5_000, targets: { resume: [{ id: "a", environmentId: "box" }], fallback: [] } });
    const before = [row("limit:x", "1 thread stopped"), row("limit:y", "2 threads stopped")];
    expect(keptLimitRows(before, [row("limit:x", "1 thread stopped"), row("limit:y", "2 threads stopped")])).toBe(before);
    const next = keptLimitRows(before, [row("limit:x", "1 thread stopped"), row("limit:y", "3 threads stopped")]);
    expect(next).not.toBe(before);
    expect(next[0]).toBe(before[0]);
    expect(next[1]).not.toBe(before[1]);
    expect(keptLimitRows(before, [])).toEqual([]);
  });
});

describe("steps as rows", () => {
  it("a running step is a Working row, a failed one a Needs you row, the rest are not rows", () => {
    expect(
      stepRowsOf([
        { id: "land", kind: "land", status: "running" },
        { id: "gate", kind: "gate", status: "running" },
        { id: "shots", kind: "shell", status: "failed" },
        { id: "release", kind: "release", status: "pending" },
        { id: "deploy", kind: "deploy", status: "passed" },
        { id: "skip", kind: "shell", status: "skipped" },
      ]),
      // The steps that are over are named too: no row, and no longer coming.
    ).toEqual({ working: ["gate"], needs: ["shots"], settled: ["deploy", "skip"] });
  });

  it("the land step is no row while it runs, its landings being the threads' rows, and a Needs you row once it failed", () => {
    expect(stepRowsOf([{ id: "land", kind: "land", status: "running" }])).toEqual({ working: [], needs: [], settled: [] });
    expect(stepRowsOf([{ id: "land", kind: "land", status: "failed" }])).toEqual({ working: [], needs: ["land"], settled: [] });
  });
});

describe("the folds", () => {
  it("Waiting shows the rows with a cause of their own, then the next three of the queue", () => {
    const rows = [
      row("q1", "waiting", { wait: "slot" }),
      row("g", "waiting", { wait: "gate-queue" }),
      row("q2", "waiting", { wait: "slot" }),
      row("l", "waiting", { wait: "limit" }),
      ...Array.from({ length: 58 }, (_, i) => row(`q${String(i + 3)}`, "waiting", { wait: "slot" })),
    ];
    const fold = waitingFold(rows);
    expect(fold.shown.map((r) => r.key)).toEqual(["g", "l", "q1", "q2", "q3"]);
    expect(fold.rest).toHaveLength(57);
  });

  it("a queue of four shows whole: a fold of one row is no fold", () => {
    const rows = Array.from({ length: 4 }, (_, i) => row(`q${String(i)}`, "waiting", { wait: "slot" }));
    expect(waitingFold(rows)).toEqual({ shown: rows, rest: [] });
  });

  it("Landed is newest first; what is new to him stays, and more than three seen rows fold", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((n) => row(`l${String(n)}`, "landed", { at: min(n * 10) }));
    // He last looked 25 minutes ago: two landed since.
    const fold = landedFold(rows, min(25));
    expect(fold.shown.map((r) => r.key)).toEqual(["l1", "l2"]);
    expect(fold.earlier.map((r) => r.key)).toEqual(["l3", "l4", "l5", "l6"]);
    expect([...fold.fresh].map((r) => r.key)).toEqual(["l1", "l2"]);
    // Three seen rows or fewer show.
    const few = landedFold(rows.slice(0, 5), min(25));
    expect(few.shown.map((r) => r.key)).toEqual(["l1", "l2", "l3", "l4", "l5"]);
    expect(few.earlier).toEqual([]);
  });

  it("with nothing new, a long Landed is its fold line alone", () => {
    const rows = [1, 2, 3, 4, 5].map((n) => row(`l${String(n)}`, "landed", { at: min(n * 10) }));
    const fold = landedFold(rows, NOW);
    expect(fold.shown).toEqual([]);
    expect(fold.earlier).toHaveLength(5);
  });
});

describe("the list", () => {
  const input = {
    threads: [
      row("ask", "needs"),
      row("work", "working"),
      row("gq", "waiting", { wait: "gate-queue" }),
      ...Array.from({ length: 6 }, (_, i) => row(`q${String(i)}`, "waiting", { wait: "slot" })),
      row("new", "landed", { at: min(2) }),
      ...Array.from({ length: 5 }, (_, i) => row(`old${String(i)}`, "landed", { at: min(100 + i) })),
    ],
    needs: [{ id: "n1" }],
    limits: limitRows([{ id: "x", title: "Inbox swipe", model: "Fable 5.2", environmentId: "local" }]),
    steps: { working: ["gate"], needs: ["shots"] },
    open: { queue: false, landed: false },
    lookedAt: min(30),
  };
  const words = (items: ReturnType<typeof boardItems>) =>
    items.map((i) => (i.kind === "header" ? `# ${i.label}` : i.kind === "thread" ? `${i.row.key}${i.dense ? " dense" : ""}${i.fresh ? " fresh" : ""}` : i.kind === "fold" ? `> ${i.label}` : i.kind === "step" ? `step ${i.stepId}` : i.kind === "need" ? `need ${i.id}` : i.kind === "limit" ? i.limit.title : i.kind));

  it("lays the four groups out in order, the folds closed", () => {
    expect(words(boardItems(input))).toEqual([
      "# Needs you",
      "need n1",
      "ask",
      "Fable 5.2 limit",
      "step shots",
      "# Working",
      "step gate",
      "work",
      "# Waiting",
      "gq dense",
      "q0 dense",
      "q1 dense",
      "q2 dense",
      "> 3 more in the queue",
      "# Finished",
      "new dense fresh",
      "> 5 earlier",
    ]);
  });

  it("a limit its host clears by itself asks nothing: it heads Waiting, and is no reason for Needs you", () => {
    const quiet = { ...limitRows([{ id: "x", title: "Inbox swipe", model: "Fable 5.2", environmentId: "local" }])[0], key: "limit:q", title: "Fable is out until 3:10 PM", quiet: true as const };
    const items = words(boardItems({ ...input, limits: [...input.limits, quiet] }));
    expect(items.slice(0, items.indexOf("# Working"))).toEqual(["# Needs you", "need n1", "ask", "Fable 5.2 limit", "step shots"]);
    expect(items.slice(items.indexOf("# Waiting"), items.indexOf("# Waiting") + 3)).toEqual(["# Waiting", "Fable is out until 3:10 PM", "gq dense"]);
    // Alone on the board it draws Waiting, and no Needs you.
    expect(words(boardItems({ ...input, threads: [], needs: [], limits: [quiet], steps: { working: [], needs: [] } }))).toEqual(["# Waiting", "Fable is out until 3:10 PM"]);
  });

  it("an opened fold lists its rows after its line", () => {
    const items = words(boardItems({ ...input, open: { queue: true, landed: true } }));
    expect(items.slice(items.indexOf("> 3 more in the queue"), items.indexOf("# Finished"))).toEqual(["> 3 more in the queue", "q3 dense", "q4 dense", "q5 dense"]);
    expect(items.slice(-6)).toEqual(["> 5 earlier", "old0 dense", "old1 dense", "old2 dense", "old3 dense", "old4 dense"]);
  });

  it("draws no empty group, and Needs you for a failed step alone", () => {
    expect(words(boardItems({ ...input, threads: [], needs: [], limits: [], steps: { working: [], needs: ["shots"] } }))).toEqual(["# Needs you", "step shots"]);
    expect(boardItems({ ...input, threads: [], needs: [], limits: [], steps: { working: [], needs: [] } })).toEqual([]);
  });

  describe("with the host's times", () => {
    const eta = (minutes: number) => ({ at: NOW + minutes * 60_000, low: NOW, high: NOW + 2 * minutes * 60_000, asOf: NOW, basis: { from: "history" as const, samples: 20 } });
    const coming = [
      { kind: "step" as const, id: "gate", title: "Gate", stepKind: "gate", eta: eta(12) },
      { kind: "planned" as const, id: "p1", title: "Release notes", after: ["Search", "Inbox"], eta: eta(40) },
      { kind: "step" as const, id: "release", title: "Release", stepKind: "release", eta: eta(50) },
      { kind: "step" as const, id: "ship", title: "Send to TestFlight", stepKind: "shell", eta: eta(60) },
      { kind: "step" as const, id: "tell", title: "Notify", stepKind: "shell" },
    ];
    const timed = { ...input, threads: input.threads.map((t) => (t.key === "work" || t.key === "gq" ? { ...t, timed: true } : t)), eta: { coming } };

    it("says why each thing that has not started waits: a planned thread by what it waits for, a step by the one before it", () => {
      expect(comingRows(coming).map((c) => [c.title, c.cause])).toEqual([
        ["Tests", "When every thread is done"],
        ["Release notes", "After Search and Inbox"],
        ["Release", "After the tests"],
        ["Send to TestFlight", "After the release"],
        ["Notify", "After Send to TestFlight"],
      ]);
      expect(comingRows([{ kind: "planned", id: "a", title: "Alone" }, { kind: "planned", id: "b", title: "One", after: ["Storage"] }, { kind: "planned", id: "c", title: "Many", after: ["A", "B", "C", "D"] }]).map((c) => c.cause)).toEqual(["Not started", "After Storage", "After A and 3 more"]);
      expect(comingRows(undefined)).toEqual([]);
    });

    it("says a check a landing still owes comes after that thread merges, and the end step after the check", () => {
      const owed = comingRows([
        { kind: "step", id: "landing:tests", title: "Tests", stepKind: "shell", landing: { after: "Sync engine" } },
        { kind: "step", id: "landing:shots", title: "Screenshots", stepKind: "shell", landing: { after: "Sync engine" } },
        { kind: "step", id: "release", title: "Release", stepKind: "release" },
      ]);
      expect(owed.map((c) => [c.title, c.cause])).toEqual([
        ["Tests", "After Sync engine merges"],
        ["Screenshots", "After Sync engine merges"],
        ["Release", "After the screenshots"],
      ]);
      // Left of a run in hand: after the check that runs now (a row already), or after the merge that began the run.
      const left = [{ kind: "step" as const, id: "typecheck", title: "Typecheck" }, { kind: "step" as const, id: "landing:tests", title: "Tests", landing: {} }];
      expect(comingRows(left, new Set(["typecheck"])).map((c) => [c.title, c.cause])).toEqual([["Tests", "After the typecheck"]]);
      expect(comingRows(left.slice(1)).map((c) => c.cause)).toEqual(["After the last merge"]);
    });

    it("says Done by only over a time that still stands: one passed two minutes ago is none, for the heading as for its row (the design council, round 7)", () => {
      // The working thread was due 9:10 and its host has said nothing since; the gate runs and is due 9:12.
      const due = new Map([["work", { at: NOW }], ["gq", { at: NOW + 30 * 60_000 }]]);
      const etaOf = (id: string) => due.get(id);
      const at = (now: number) => {
        const expired = expiryOf(timed.threads, etaOf, coming, now);
        const items = boardItems({ ...timed, expired });
        return { expired, working: items.find((i) => i.key === "h:working")!, waiting: items.find((i) => i.key === "h:waiting")!, row: items.find((i) => i.key === "r:work")! };
      };
      // 9:11: inside the two minutes the time still stands, and the word with it.
      const grace = at(NOW + 60_000);
      expect(expiryParts(grace.expired)).toEqual({ next: NOW + 2 * 60_000, gone: new Set() });
      expect(grace.working).toMatchObject({ times: DONE_BY });
      // 9:12: the thread's time is none. The gate still has one, so the word stays and the row shows nothing.
      const one = at(NOW + 2 * 60_000);
      expect(expiryParts(one.expired).gone).toEqual(new Set(["t:work"]));
      expect(one.working).toMatchObject({ times: DONE_BY });
      expect(one.row).toMatchObject({ times: true });
      // 9:15: the gate's has gone too. Nothing under Working has a time: no word, and its rows show their own clocks.
      const none = at(NOW + 15 * 60_000);
      expect(expiryParts(none.expired).gone).toEqual(new Set(["c:gate", "t:work"]));
      expect(none.working).not.toHaveProperty("times");
      expect(none.row).not.toHaveProperty("times");
      expect(none.waiting).toMatchObject({ times: DONE_BY });
      // An hour and a half on every time has passed: no word anywhere, and nothing more to wait for.
      const late = at(NOW + 90 * 60_000);
      expect(late.waiting).not.toHaveProperty("times");
      expect(expiryParts(late.expired).next).toBeNull();
      // The word is the same from one tick to the next while nothing more passes.
      expect(expiryOf(timed.threads, etaOf, coming, NOW + 16 * 60_000)).toBe(none.expired);
      expect(expiryParts(undefined)).toEqual({ next: null, gone: new Set() });
    });

    it("leaves out a step that is a row already, and the step after it still comes after it", () => {
      expect(comingRows(coming, new Set(["gate"])).map((c) => [c.id, c.cause])).toEqual([
        ["p1", "After Search and Inbox"],
        ["release", "After the tests"],
        ["ship", "After the release"],
        ["tell", "After Send to TestFlight"],
      ]);
    });

    it("lists what has not started under Waiting after its threads, and says Done by over a group whose rows have finish times", () => {
      const items = boardItems(timed);
      const at = (key: string) => items.find((i) => i.key === key)!;
      // The running gate is Working's row; the failed shots step is Needs you's: neither is listed again.
      const waiting = items.slice(items.findIndex((i) => i.key === "h:waiting"), items.findIndex((i) => i.key === "h:landed")).map((i) => i.key);
      expect(waiting).toEqual(["h:waiting", "r:gq", "r:q0", "r:q1", "r:q2", "f:queue", "c:p1", "c:release", "c:ship", "c:tell"]);
      expect(at("h:working")).toMatchObject({ times: DONE_BY });
      expect(at("h:waiting")).toMatchObject({ times: DONE_BY });
      expect(at("h:needs")).not.toHaveProperty("times");
      expect(at("h:landed")).not.toHaveProperty("times");
      // Every row under the word shows its finish or nothing, a thread with no time among them.
      expect(at("r:work")).toMatchObject({ times: true });
      expect(at("s:gate")).toMatchObject({ times: true });
      expect(at("r:q0")).toMatchObject({ times: true });
      expect(at("r:ask")).not.toHaveProperty("times");
      expect(at("s:shots")).not.toHaveProperty("times");
      expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    });

    it("says nothing over a column with no finish under it: the rows keep how long", () => {
      // No thread has a time and nothing that is coming has one: a host that cannot say.
      const blind = boardItems({ ...input, eta: { coming: coming.map(({ eta: _eta, ...c }) => c) } });
      expect(blind.filter((i) => i.kind === "header").every((i) => !("times" in i))).toBe(true);
      expect(blind.filter((i) => i.kind === "thread").every((i) => !("times" in i))).toBe(true);
      // What has not started is still listed, with no time.
      expect(blind.filter((i) => i.kind === "coming").map((i) => i.kind === "coming" && i.coming.eta)).toEqual([null, null, null, null]);
      // A running step with a time is enough for Working; Waiting's word needs one of its own.
      const step = boardItems({ ...input, eta: { coming: [coming[0]] } });
      expect(step.find((i) => i.key === "h:working")).toMatchObject({ times: DONE_BY });
      expect(step.find((i) => i.key === "h:waiting")).not.toHaveProperty("times");
    });

    it("leaves out a step that is over, whatever an older look still lists", () => {
      const items = boardItems({ ...timed, steps: { working: [], needs: [], settled: ["gate", "release"] } });
      expect(items.filter((i) => i.kind === "coming").map((i) => i.key)).toEqual(["c:p1", "c:ship", "c:tell"]);
    });

    it("says no finish and no word while the master's host is out of reach: what has not started stays, with no time", () => {
      const items = boardItems({ ...timed, untimed: true });
      expect(items.some((i) => "times" in i)).toBe(false);
      expect(items.filter((i) => i.kind === "coming").map((i) => i.kind === "coming" && [i.coming.title, i.coming.eta])).toEqual([["Release notes", null], ["Release", null], ["Send to TestFlight", null], ["Notify", null]]);
    });

    it("needs a finish in view for Waiting's word: a row behind the queue's closed fold is not one, and a limit that clears by itself says no time under it", () => {
      const quiet = { ...limitRows([{ id: "x", title: "Inbox swipe", model: "Fable 5.2", environmentId: "local" }])[0], key: "limit:q", title: "Fable is out until 3:10 PM", quiet: true as const };
      // Only the last row of the queue has a time, and it is folded away: no word.
      const folded = { ...input, limits: [quiet], threads: input.threads.map((t) => (t.key === "q5" ? { ...t, timed: true } : t)) };
      expect(boardItems(folded).find((i) => i.key === "h:waiting")).not.toHaveProperty("times");
      expect(boardItems(folded).find((i) => i.key === "limit:q")).not.toHaveProperty("times");
      // He opens the fold: the row shows, and so does the word; the limit's row then says no time of its own.
      const open = boardItems({ ...folded, open: { queue: true, landed: false } });
      expect(open.find((i) => i.key === "h:waiting")).toMatchObject({ times: DONE_BY });
      expect(open.find((i) => i.key === "limit:q")).toMatchObject({ times: true });
    });

    it("draws Waiting for what has not started alone, and nothing more from a host with no times", () => {
      expect(boardItems({ ...input, threads: [], needs: [], limits: [], steps: { working: [], needs: [] }, eta: { coming: [coming[1]] } }).map((i) => i.key)).toEqual(["h:waiting", "c:p1"]);
      expect(boardItems({ ...input, eta: null })).toEqual(boardItems(input));
    });
  });

  it("keeps a row's key whatever group it sits in, and names the heading that stays on top", () => {
    const items = boardItems(input);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    const waiting = items.findIndex((i) => i.kind === "header" && i.group === "waiting");
    expect(stickyHeader(items, waiting + 2)).toBe(waiting);
    expect(stickyHeader(items, 0)).toBe(0);
    expect(stickyHeader(items, 999)).toBe(items.findIndex((i) => i.kind === "header" && i.group === "landed"));
  });
});

describe("the Updates section", () => {
  const account: AccountItem[] = [
    { kind: "head", key: "a:head", lines: false, messages: true },
    { kind: "update", key: "a:u2", at: min(1), text: "The inbox landed.", unseen: true },
    { kind: "rule", key: "a:rule", lookedAt: min(20), never: false, newest: min(1), day: "" },
    { kind: "earlier", key: "a:earlier", open: false, seen: true },
  ];
  const input = {
    threads: [row("ask", "needs"), row("work", "working"), row("q0", "waiting", { wait: "slot" }), row("new", "landed", { at: min(2) })],
    needs: [{ id: "n1" }],
    limits: [],
    steps: { working: [], needs: [] },
    open: { queue: false, landed: false },
    lookedAt: min(30),
    account,
  };
  const words = (items: ReturnType<typeof boardItems>) =>
    items.map((i) => (i.kind === "header" ? `# ${i.label}` : i.kind === "account" ? `@ ${i.item.kind}` : i.kind === "thread" ? i.row.key : i.kind === "need" ? `need ${i.id}` : i.kind));

  it("sits after Needs you and before Working", () => {
    expect(words(boardItems(input))).toEqual(["# Needs you", "need n1", "ask", "@ head", "@ update", "@ rule", "@ earlier", "# Working", "work", "# Waiting", "q0", "# Finished", "new"]);
  });

  it("leads the list when nothing needs him", () => {
    const items = boardItems({ ...input, threads: input.threads.filter((t) => t.group !== "needs"), needs: [] });
    expect(words(items).slice(0, 5)).toEqual(["@ head", "@ update", "@ rule", "@ earlier", "# Working"]);
    // Its rows keep their own keys beside the threads'.
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("is absent with no account", () => {
    expect(words(boardItems({ ...input, account: undefined }))).not.toContain("@ head");
  });

  it("its head is a heading, and the one that stays on top over its rows", () => {
    const items = boardItems(input);
    const head = items.findIndex((i) => i.kind === "account" && i.item.kind === "head");
    expect(isHeading(items[head])).toBe(true);
    expect(isHeading(items[head + 1])).toBe(false);
    expect(isHeading(items[0])).toBe(true);
    expect(isHeading(items[1])).toBe(false);
    expect(isHeading(undefined)).toBe(false);
    expect(stickyHeader(items, head + 2)).toBe(head);
    expect(stickyHeader(items, head - 1)).toBe(0);
    expect(stickyHeader(items, head + 4)).toBe(items.findIndex((i) => i.kind === "header" && i.group === "working"));
  });
});

describe("the head", () => {
  it("says the status's age in his words", () => {
    expect(ageWords(20_000)).toBe("just now");
    expect(ageWords(2 * 60_000)).toBe("2 min ago");
    expect(ageWords(70 * 60_000)).toBe("1 hr 10 min ago");
  });

  it("is stale only when the batch moved after a status older than ten minutes", () => {
    expect(isStale({ at: min(47), movedAt: min(5) }, NOW)).toBe(true);
    expect(isStale({ at: min(47), movedAt: min(50) }, NOW)).toBe(false);
    expect(isStale({ at: min(4), movedAt: min(1) }, NOW)).toBe(false);
    expect(isStale({ at: min(47), movedAt: null }, NOW)).toBe(false);
  });

  it("a row's clock is its time in state, and nothing before the host says since when", () => {
    expect(clockOf(min(41), NOW)).toBe("41m");
    expect(clockOf(min(125), NOW)).toBe("2h 5m");
    expect(clockOf(undefined, NOW)).toBe("");
  });

  it("hides a needs-you item the moment it is past, and names what needs him in one line", () => {
    const needs = [
      { id: "a", title: "Enter the code", at: min(3), expiresAt: min(1) },
      { id: "b", title: "Press Publish", at: min(2) },
    ];
    expect(openNeeds(needs, NOW).map((n) => n.id)).toEqual(["b"]);
    expect(openNeeds(undefined, NOW)).toEqual([]);
    expect(needsLine(["Watch face looks", "", "Fable 5.2 limit"])).toBe("Watch face looks, Fable 5.2 limit");
  });
});

describe("sorting Working by finish", () => {
  // Working, in the board's own order: a, b, c, d, e. Their finishes, minutes from now; c and e have none.
  const due: Record<string, number | null> = { a: 30, b: 10, c: null, d: 30, e: null };
  const working = ["a", "b", "c", "d", "e"].map((k) => row(k, "working", { timed: due[k] !== null }));
  const others = [row("ask", "needs"), row("q1", "waiting", { wait: "slot", timed: true }), row("q2", "waiting", { wait: "slot", timed: true }), row("old", "landed", { at: 1 })];
  const threads = [others[0], ...working, others[1], others[2], others[3]];
  const dueOf = (r: ListThread) => (due[r.key] ?? null);
  const items = (sort: WorkingSort, order: readonly string[] | null) =>
    boardItems({ threads, needs: [], limits: [], steps: { working: ["gate"], needs: [] }, open: { queue: false, landed: false }, lookedAt: 0, sort, order });
  const keys = (list: ReturnType<typeof boardItems>) => list.map((i) => (i.kind === "header" ? `# ${i.group}` : i.kind === "thread" ? i.row.key : i.kind === "step" ? `step ${i.stepId}` : i.kind));

  it("cycles from the board's order to soonest, to latest, and back, and names each", () => {
    expect(nextSort("board")).toBe("soonest");
    expect(nextSort("soonest")).toBe("latest");
    expect(nextSort("latest")).toBe("board");
    expect(SORT_NAME).toEqual({ board: "In the board's order", soonest: "Soonest first", latest: "Latest first", most: "Most done first", least: "Least done first" });
    expect(["board", "soonest", "latest", "most", "least"].every(isWorkingSort)).toBe(true);
    for (const bad of ["", "Soonest", "earliest", null, undefined, 3, {}]) expect(isWorkingSort(bad)).toBe(false);
  });

  it("cycles by percent done from the board's order to most done, to least, and back; a press on the other word starts that word's sort", () => {
    expect(nextSort("board", "percent")).toBe("most");
    expect(nextSort("most", "percent")).toBe("least");
    expect(nextSort("least", "percent")).toBe("board");
    // One sort at a time: from a sort by the other column, the pressed word's first way.
    expect(nextSort("soonest", "percent")).toBe("most");
    expect(nextSort("latest", "percent")).toBe("most");
    expect(nextSort("most", "finish")).toBe("soonest");
    expect(nextSort("least")).toBe("soonest");
    expect(["board", "soonest", "latest", "most", "least"].map(sortBy)).toEqual([null, "finish", "finish", "percent", "percent"]);
  });

  it("orders by percent done each way: most done first or least, ties in the board's order, a row with no percent last both ways", () => {
    const percent: Record<string, number> = { a: 41, b: 78, d: 41 };
    const percentOf = (r: ListThread) => percent[r.key] ?? null;
    expect(workingOrder(threads, "most", percentOf)).toEqual(["b", "a", "d", "c", "e"]);
    expect(workingOrder(threads, "least", percentOf)).toEqual(["a", "d", "b", "c", "e"]);
    // Zero is a percent: it sorts, and is never taken for none.
    expect(workingOrder(threads, "least", (r) => (r.key === "c" ? 0 : percentOf(r)))).toEqual(["c", "a", "d", "b", "e"]);
    expect(workingOrder(threads, "most", (r) => (r.key === "c" ? 0 : percentOf(r)))).toEqual(["b", "a", "d", "c", "e"]);
  });

  it("orders soonest first, ties in the board's order, and the rows with no finish after, in the board's order", () => {
    expect(workingOrder(threads, "soonest", dueOf)).toEqual(["b", "a", "d", "c", "e"]);
  });

  it("orders latest first, ties still in the board's order, and the rows with no finish still last", () => {
    expect(workingOrder(threads, "latest", dueOf)).toEqual(["a", "d", "b", "c", "e"]);
  });

  it("is no order at all for the board's own, and names only Working's threads", () => {
    expect(workingOrder(threads, "board", dueOf)).toBeNull();
    // Needs you, Waiting and Landed rows are never in it, though Waiting's have finishes.
    expect(workingOrder(threads, "soonest", (r) => (r.group === "working" ? dueOf(r) : 1))).not.toEqual(expect.arrayContaining(["ask", "q1", "q2", "old"]));
    expect(workingOrder(threads, "soonest", dueOf)).toHaveLength(5);
  });

  it("moves no row for anything but its finish: dueOf is all it reads", () => {
    // A stuck thread's amber fact is not among what the order is given: the same finishes give the same order.
    const seen: string[] = [];
    workingOrder(threads, "soonest", (r) => (seen.push(r.key), dueOf(r)));
    expect(new Set(seen)).toEqual(new Set(["a", "b", "c", "d", "e"]));
  });

  it("draws Working's threads in the held order, the running steps first, the other groups in their own", () => {
    const order = workingOrder(threads, "soonest", dueOf);
    expect(keys(items("soonest", order))).toEqual(["# needs", "ask", "# working", "step gate", "b", "a", "d", "c", "e", "# waiting", "q1", "q2", "# landed", "old"]);
    expect(keys(items("board", null))).toEqual(["# needs", "ask", "# working", "step gate", "a", "b", "c", "d", "e", "# waiting", "q1", "q2", "# landed", "old"]);
  });

  it("puts a row the held order does not name yet after the named ones, in the board's order", () => {
    // f began to work after the order was taken; a too, but it is named.
    const fresh = [...working.slice(0, 2), row("f", "working", { timed: true }), ...working.slice(2)];
    expect(inOrder(fresh, ["d", "b", "a"]).map((r) => r.key)).toEqual(["d", "b", "a", "f", "c", "e"]);
    expect(inOrder(fresh, null)).toBe(fresh);
    expect(inOrder(fresh, undefined)).toBe(fresh);
  });

  it("puts the sort on Working's heading only where it says Done by", () => {
    const heads = (list: ReturnType<typeof boardItems>) => Object.fromEntries(list.filter((i) => i.kind === "header").map((i) => [i.kind === "header" ? i.group : "", i]));
    const timed = heads(items("latest", null));
    expect(timed.working).toMatchObject({ times: DONE_BY, sort: "latest" });
    // Waiting says Done by too, and has no press.
    expect(timed.waiting).toMatchObject({ times: DONE_BY });
    expect(timed.waiting).not.toHaveProperty("sort");
    // The board's order is a sort too: the press is there to choose one.
    expect(heads(items("board", null)).working).toMatchObject({ sort: "board" });
    // No Working row has a finish: no word, and so no press.
    const untimed = boardItems({ threads: threads.map((t) => (t.group === "working" ? { ...t, timed: false } : t)), needs: [], limits: [], steps: { working: [], needs: [] }, open: { queue: false, landed: false }, lookedAt: 0, sort: "soonest" });
    const working = untimed.find((i) => i.kind === "header" && i.group === "working");
    expect(working).not.toHaveProperty("times");
    expect(working).not.toHaveProperty("sort");
  });

  it("judges a row timed by its host's time, a passed moment and a host out of reach", () => {
    const r = row("a", "working", { timed: true, environmentId: "box" });
    expect(rowTimed(r, {})).toBe(true);
    expect(rowTimed(row("a", "working"), {})).toBe(false);
    expect(rowTimed(r, { untimed: true })).toBe(false);
    expect(rowTimed(r, { gone: new Set(["t:a"]) })).toBe(false);
    expect(rowTimed(r, { away: (env) => env === "box" })).toBe(false);
    expect(rowTimed(r, { away: (env) => env === "mac" })).toBe(true);
  });
});

describe("needsHim: something on the board waits on him", () => {
  const limit = (quiet: boolean) => ({ kind: "limit", key: "l", limit: { quiet } }) as unknown as Parameters<typeof needsHim>[0][number];
  const thread = (group: string) => ({ kind: "thread", key: "t", row: { group }, dense: false, fresh: false }) as unknown as Parameters<typeof needsHim>[0][number];
  it("is what the master raised, a thread that asks, a limit that asks him, a failed step", () => {
    expect(needsHim([{ kind: "need", key: "n", id: "n1" }])).toBe(true);
    expect(needsHim([thread("needs")])).toBe(true);
    expect(needsHim([limit(false)])).toBe(true);
    expect(needsHim([{ kind: "step", key: "s", stepId: "gate", group: "needs" }])).toBe(true);
  });
  it("is not a limit its host clears by itself, a running step, or a thread at work", () => {
    expect(needsHim([limit(true), { kind: "step", key: "s", stepId: "gate", group: "working" }, thread("working")])).toBe(false);
    expect(needsHim([])).toBe(false);
  });
});
