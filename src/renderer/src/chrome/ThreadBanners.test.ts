import { describe, expect, it } from "vitest";
import type { SessionMeta } from "../lib/tcserver/types";
import { STALE_WATCH_MS } from "@shared/watch";
import { limitOnlyRoots } from "@shared/limitStrip";
import { bannerThreads, namedThreads, namedWords, pausedText, staleText, staleWatchers } from "./ThreadBanners";

function meta(id: string, over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    environmentId: "local",
    id,
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: "chat",
    planPath: null,
    provider: "claude",
    model: "claude",
    reasoning: "medium",
    agentType: "implementer",
    title: id,
    cwd: "/a",
    status: "idle",
    pinned: false,
    archived: false,
    permission: "supervised",
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    createdAt: 1,
    updatedAt: 100,
    ...over,
  } as SessionMeta;
}

describe("bannerThreads", () => {
  it("leaves a root to the limits strip when every failed thread under it is stopped on a usage limit", () => {
    const limit = { kind: "rate_limited", account: "a@x.com", summary: "s", cause: "c.", limit: { window: "5h", resetsAt: null } } as SessionMeta["failure"];
    const onLimit = meta("l1", { treeCanContinue: true, canContinue: true, failure: limit });
    const kidOnLimit = meta("k1", { parentId: "m1", canContinue: true, failure: limit });
    const master = meta("m1", { treeCanContinue: true });
    const mixed = meta("x1", { treeCanContinue: true, canContinue: true, failure: limit });
    const broken = meta("x2", { parentId: "x1", canContinue: true, failure: { kind: "network", account: null, summary: "s", cause: "c." } as SessionMeta["failure"] });
    const metas = [onLimit, master, kidOnLimit, mixed, broken];
    const limited = limitOnlyRoots(metas);
    expect([...limited].sort()).toEqual(["l1", "m1"]);
    expect(bannerThreads(metas, null, undefined, new Map(), limited).recovery).toEqual([mixed]);
    // With no strip to speak for them, every one is the banner's.
    expect(bannerThreads(metas, null, undefined).recovery).toEqual([onLimit, master, mixed]);
  });

  it("leaves a paused tree out of Failed's Continue: his Resume of the tree is its way on (R22-S1)", () => {
    const pausedFailing = meta("pf", { status: "paused", treeHasPaused: true, treeCanContinue: true });
    const failing = meta("f", { treeCanContinue: true });
    const result = bannerThreads([pausedFailing, failing], null, undefined);
    expect(result.recovery).toEqual([failing]);
    expect(result.paused).toEqual([pausedFailing]);
  });

  it("collects paused and recovery across every project, not just one", () => {
    const paused = meta("p1", { treeHasPaused: true, projectId: "a" });
    const recovering = meta("r1", { treeCanContinue: true, projectId: "b" });
    const result = bannerThreads([paused, recovering], "a", undefined);
    expect(result.paused).toEqual([paused]);
    expect(result.recovery).toEqual([recovering]);
  });

  it("folds a batch thread paused with its master under the master, and counts it", () => {
    const master = meta("m", { treeHasPaused: true, projectId: "a" });
    const child = meta("c", { treeHasPaused: true, projectId: "a", masterId: "m" });
    const loner = meta("l", { treeHasPaused: true, projectId: "a", masterId: "other" });
    const result = bannerThreads([master, child, loner], "a", undefined);
    expect(result.paused.map((m) => m.id)).toEqual(["m", "l"]);
    expect(result.batchPaused).toBe(1);
  });

  it("scopes needs-you to the given project, unlike paused and recovery", () => {
    const here = meta("h1", { status: "waiting", projectId: "a" });
    const elsewhere = meta("e1", { status: "waiting", projectId: "b" });
    const result = bannerThreads([here, elsewhere], "a", undefined);
    expect(result.needsYou).toEqual([here]);
  });

  it("shows needs-you from every project when projectId is null", () => {
    const here = meta("h1", { status: "waiting", projectId: "a" });
    const elsewhere = meta("e1", { status: "waiting", projectId: "b" });
    const result = bannerThreads([here, elsewhere], null, undefined);
    expect(result.needsYou).toEqual([here, elsewhere]);
  });

  it("drops the thread already on screen from needs-you", () => {
    const open = meta("h1", { status: "waiting" });
    const result = bannerThreads([open], null, "h1");
    expect(result.needsYou).toEqual([]);
  });

  it("leaves a thread waiting on an approval out of needs-you: its toast asks already", () => {
    const approval = meta("a1", { status: "waiting" });
    const question = meta("q1", { status: "waiting" });
    const result = bannerThreads([approval, question], null, undefined, new Map([["a1", {}]]));
    expect(result.needsYou).toEqual([question]);
  });

  it("leaves the thread on screen out of paused, and out of recovery for its own failure", () => {
    const open = meta("o", { treeHasPaused: true, treeCanContinue: true, status: "error" });
    const other = meta("p", { treeHasPaused: true });
    const result = bannerThreads([open, other], null, "o");
    expect(result.paused).toEqual([other]);
    expect(result.recovery).toEqual([]);
  });

  it("keeps the thread on screen where nothing on it offers Continue", () => {
    // A descendant failed: the root's transcript has no failure card.
    const failedBelow = meta("f", { treeCanContinue: true, status: "idle" });
    expect(bannerThreads([failedBelow], null, "f").recovery).toEqual([failedBelow]);
  });

  it("leaves an orchestration thread on screen out of paused: its strip says it", () => {
    const orchestration = meta("o", { treeHasPaused: true, threadType: "orchestration" });
    expect(bannerThreads([orchestration], null, "o").paused).toEqual([]);
    expect(bannerThreads([orchestration], null, "x").paused).toEqual([orchestration]);
  });

  it("drops a master on screen with the batch threads folded under it", () => {
    const master = meta("m", { treeHasPaused: true });
    const child = meta("c", { treeHasPaused: true, masterId: "m" });
    const result = bannerThreads([master, child], null, "m");
    expect(result.paused).toEqual([]);
    expect(result.batchPaused).toBe(0);
  });

  it("skips archived and subagent-child threads everywhere", () => {
    const archived = meta("a1", { treeHasPaused: true, archived: true });
    const child = meta("c1", { treeCanContinue: true, parentId: "a1" });
    const result = bannerThreads([archived, child], null, undefined);
    expect(result.paused).toEqual([]);
    expect(result.recovery).toEqual([]);
  });
});

describe("pausedText", () => {
  it("names the one paused thread, or counts them, and the Mac jobs waiting with it", () => {
    expect(pausedText([{ title: "Build" }], 0)).toEqual({ subject: "Build", detail: null });
    expect(pausedText([{ title: "Build" }], 2)).toEqual({ subject: "Build", detail: "and 2 Mac jobs with it" });
    expect(pausedText([{ title: "A" }, { title: "B" }], 1)).toEqual({ subject: "2 threads", detail: "and 1 Mac job with it" });
  });
  it("counts the batch threads paused with their master before the Mac jobs", () => {
    expect(pausedText([{ title: "Master" }], 0, 3)).toEqual({ subject: "Master", detail: "and 3 batch threads with it" });
    expect(pausedText([{ title: "Master" }], 2, 1)).toEqual({
      subject: "Master",
      detail: "and 1 batch thread with it, and 2 Mac jobs with it",
    });
  });
});

describe("staleWatchers", () => {
  const now = 100 * STALE_WATCH_MS;
  const watching = (id: string, since: number, over: Partial<SessionMeta> = {}): SessionMeta =>
    meta(id, {
      status: "watching",
      projectId: "a",
      background: { tasks: [], agents: [], batch: null, watchingSince: since },
      ...over,
    });

  it("against an older host, lists roots watching past 30 minutes, oldest first, leaving out fresh ones and the thread on screen", () => {
    const old = watching("old", now - 3 * STALE_WATCH_MS);
    const older = watching("older", now - 5 * STALE_WATCH_MS);
    const fresh = watching("fresh", now - 60_000);
    const onScreen = watching("on-screen", now - 4 * STALE_WATCH_MS);
    const child = watching("child", now - 4 * STALE_WATCH_MS, { parentId: "older" });
    const elsewhere = watching("elsewhere", now - 4 * STALE_WATCH_MS, { projectId: "b" });
    const list = staleWatchers([old, older, fresh, onScreen, child, elsewhere], "a", "on-screen", now);
    expect(list.map((m) => m.id)).toEqual(["older", "old"]);
  });

  it("names one thread with its age and counts several", () => {
    const one = watching("Deploy watch", now - (2 * 3_600_000 + 14 * 60_000));
    expect(staleText([one], now)).toEqual({ subject: "Deploy watch", detail: "2h 14m" });
    expect(staleText([one, one], now)).toEqual({ subject: "2 threads", detail: "for over 30 min" });
  });

  it("lists a thread whose work has gone quiet or never started, the longest quiet first, never one for being old", () => {
    const busy = (id: string, busyWith: SessionMeta["busyWith"]): SessionMeta => watching(id, now - 5 * STALE_WATCH_MS, { busyWith });
    const working = busy("working", { line: "Running the whole suite", since: now - 5 * STALE_WATCH_MS });
    const quiet = busy("quiet", { line: "Running the build", since: 0, quietSince: now - 11 * 60_000 });
    const quieter = busy("quieter", { line: "Waiting for test.log", since: 0, quietSince: now - 40 * 60_000 });
    const unstarted = busy("unstarted", { line: "Not started Read the reply", since: now - 60_000, notStarted: true });
    expect(staleWatchers([working, quiet, quieter, unstarted], "a", undefined, now).map((m) => m.id)).toEqual(["quieter", "quiet", "unstarted"]);
    expect(staleText([quiet], now)).toEqual({ subject: "quiet", detail: "for 11m" });
    expect(staleText([unstarted], now)).toEqual({ subject: "unstarted", detail: "its command has not started" });
    expect(staleText([busy("silent", { line: "Running x", since: 0, quietSince: now - 31 * 60_000, neverPrinted: true })], now).detail).toBe("for 31m");
    expect(staleText([quiet, quieter], now)).toEqual({ subject: "2 threads", detail: "for a while" });
  });

  it("says the age in whole minutes, so the half-minute clock never jumps a second hand", () => {
    const one = watching("Deploy watch", now - (35 * 60_000 + 15_000));
    expect(staleText([one], now)).toEqual({ subject: "Deploy watch", detail: "35m" });
    expect(staleText([one], now + 1_000).detail).toBe("35m");
    expect(staleText([one], now + 30_000).detail).toBe("35m");
  });
});

describe("namedThreads", () => {
  it("names other threads as parts, two in full and the rest counted", () => {
    expect(namedThreads(["Ship"])).toEqual({ titles: ["Ship"], more: 0 });
    expect(namedThreads(["Ship", "Docs"])).toEqual({ titles: ["Ship", "Docs"], more: 0 });
    expect(namedThreads(["Ship", "Docs", "Fix", "Port", "Test"])).toEqual({ titles: ["Ship", "Docs"], more: 3 });
  });

  it("keeps titles and joins apart, so a title holding \"and\" still reads as one title", () => {
    expect(namedWords(namedThreads(["Ship"]))).toEqual(["Ship"]);
    expect(namedWords(namedThreads(["Code and work", "Docs"]))).toEqual(["Code and work", " and ", "Docs"]);
    expect(namedWords(namedThreads(["Ship", "Docs", "Fix", "Port", "Test"]))).toEqual(["Ship", ", ", "Docs", " and 3 more"]);
  });

  it("folds the second title into the count when narrow", () => {
    expect(namedWords(namedThreads(["Ship"]), true)).toEqual(["Ship"]);
    expect(namedWords(namedThreads(["Ship", "Docs"]), true)).toEqual(["Ship", " and 1 more"]);
    expect(namedWords(namedThreads(["Ship", "Docs", "Fix"]), true)).toEqual(["Ship", " and 2 more"]);
  });
});
