import { describe, expect, it } from "vitest";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { BoardDigest, BoardWait } from "@server/shared/contract-batch";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { clockTime } from "../../../lib/duration";
import { PERCENT_CASES, percentOf } from "@shared/etaPercent";
import { ETA_GRACE_MS, etaLive } from "@shared/etaWords";
import { agentTime, barShape, boardLine, doneBand, passLine, rowClock, rowDue, rowFact, rowFacts, rowPercent, rowStage, rowStatus, statusWhen, summaryLine, tallyWords, taskDues, taskInHand, taskProgress, taskTally, withHost } from "./rowBody";

const todos: TodoItem[] = [
  { content: "Read the brief", status: "completed" },
  { content: "Write the view", status: "in_progress" },
  { content: "Tests", status: "pending" },
];

const at = new Date(2026, 9, 27, 12, 8).getTime();
const m = (over: Partial<SessionMeta>) =>
  ({ status: "idle", activity: null, failure: null, updatedAt: at, threadType: "implementation", ...over }) as SessionMeta;

describe("the task list", () => {
  it("names the task in hand and tallies done of total", () => {
    expect(taskInHand(todos)).toBe("Write the view");
    expect(taskInHand(todos.slice(0, 1))).toBeNull();
    expect(taskTally(todos)).toBe("1/3");
    expect(taskTally([])).toBeNull();
  });

  it("the summary is the notes' State, else the last words", () => {
    expect(summaryLine({ state: "Composer done", last: "Looked." })).toBe("Composer done");
    expect(summaryLine({ last: "Looked." })).toBe("Looked.");
    expect(summaryLine({})).toBe("");
  });
});

describe("the task bar's share", () => {
  const seven = (done: number): TodoItem[] =>
    Array.from({ length: 7 }, (_, i) => ({ content: `Task ${String(i + 1)}`, status: i < done ? "completed" : i === done ? "in_progress" : "pending" }) as TodoItem);

  it("is done of total on an implementation or orchestration row with tasks, whatever its state", () => {
    for (const status of ["idle", "done", "stopped", "running", "waiting", "paused"] as const) {
      expect(taskProgress(m({ status, threadType: "implementation" }), { todos: seven(5) })).toEqual({ done: 5, total: 7 });
    }
    expect(taskProgress(m({ status: "running", threadType: "orchestration" }), { todos: seven(3) })).toEqual({ done: 3, total: 7 });
    expect(taskProgress(m({ status: "running", threadType: "implementation" }), { todos: seven(7) })).toEqual({ done: 7, total: 7 });
  });

  it("is null with no tasks yet", () => {
    expect(taskProgress(m({ threadType: "implementation" }), {})).toBeNull();
    expect(taskProgress(m({ status: "running", threadType: "implementation" }), { todos: [] })).toBeNull();
  });

  it("is null for a planning, chat, research or project-plan row, todos or not", () => {
    for (const threadType of ["planning", "chat", "research", "project-plan"] as const) {
      expect(taskProgress(m({ status: "running", threadType }), { todos: seven(3) })).toBeNull();
    }
  });
});

describe("a Working row's percent and tally words", () => {
  const T = 1_000_000;
  const eta = (progress?: NonNullable<BoardDigest["eta"]>["progress"], asOf = T, at = asOf + 3_600_000): NonNullable<BoardDigest["eta"]> => ({ at, low: asOf, high: asOf + 7_200_000, asOf, basis: { from: "history", samples: 9 }, ...(progress ? { progress } : {}) });

  it("names the bar's band by the percent: under 25, 25 to 49, 50 to 74, 75 and up", () => {
    expect([0, 1, 24].map(doneBand)).toEqual(["done-low", "done-low", "done-low"]);
    expect([25, 37, 49].map(doneBand)).toEqual(["done-some", "done-some", "done-some"]);
    expect([50, 63, 74].map(doneBand)).toEqual(["done-most", "done-most", "done-most"]);
    expect([75, 88, 99, 100].map(doneBand)).toEqual(["done-near", "done-near", "done-near", "done-near"]);
  });

  it("is null with no time from the host, or a time with no percent", () => {
    expect(rowPercent(null, T)).toBeNull();
    expect(rowPercent(undefined, T)).toBeNull();
    expect(rowPercent(eta(), T)).toBeNull();
  });

  it("is the host's percent, said by percentOf: every shared case agrees", () => {
    for (const [progress, asOf, now, percent] of PERCENT_CASES) {
      // A board with no clock (now 0) reads the percent at the host's instant: only cases with a clock of their own here.
      if (now <= 0) continue;
      // Its time still ahead, so the percent is drawn.
      const live = eta(progress, asOf, now + 3_600_000);
      expect(rowPercent(live, now), JSON.stringify([progress, asOf, now])).toBe(percent);
      expect(rowPercent(live, now)).toBe(percentOf(progress, asOf, now));
    }
  });

  it("says a subagent's time for its line as a row's is said: the host's percent on the row's clock, its finish in the row's words", () => {
    const sub = { at: T + 18 * 60_000, asOf: T, progress: { worked: 6 * 60_000, total: 24 * 60_000, rate: 1 } };
    expect(agentTime({ ...sub, finishing: true }, T)?.finishing).toBe(true);
    expect(agentTime(sub, T)).toEqual({ percent: 25, due: rowDue({ eta: eta(undefined, T, sub.at) }, T) });
    // Counted on between pushes, as a row's is; with no clock, at the host's instant.
    expect(agentTime(sub, T + 6 * 60_000)!.percent).toBe(50);
    expect(agentTime(sub, 0)!.percent).toBe(25);
    // A time and nothing to make a percent of: the finish alone.
    expect(agentTime({ at: sub.at, asOf: T }, T)).toEqual({ percent: null, due: rowDue({ eta: eta(undefined, T, sub.at) }, T) });
    // No time, or one whose moment passed with no new one: nothing, and the line says what it does.
    expect(agentTime(undefined, T)).toBeNull();
    expect(agentTime(sub, sub.at + 3 * 60_000)).toBeNull();
  });

  it("is never the share of tasks ticked: the host's 41% while 2 of 6 are done", () => {
    expect(rowPercent(eta({ worked: 41 * 36_000, total: 3_600_000, rate: 0 }), T)).toBe(41);
  });

  it("counts on with the board's clock while the host's runs, and stands while it stands", () => {
    const running = eta({ worked: 1_800_000, total: 3_600_000, rate: 1 });
    expect(rowPercent(running, T)).toBe(50);
    expect(rowPercent(running, T + 360_000)).toBe(60);
    const standing = eta({ worked: 1_800_000, total: 3_600_000, rate: 0 });
    expect(rowPercent(standing, T + 360_000)).toBe(50);
    // No board clock yet: read at the host's instant, never at the epoch.
    expect(rowPercent(running, 0)).toBe(50);
  });

  it("is never 100, and holds at the host's floor", () => {
    expect(rowPercent(eta({ worked: 3_600_000, total: 3_600_000, rate: 1 }), T)).toBe(99);
    expect(rowPercent(eta({ worked: 1_800_000, total: 3_600_000, rate: 1 }, T, T + 11 * 3_600_000), T + 10 * 3_600_000)).toBe(99);
    expect(rowPercent(eta({ worked: 1_000_000, total: 3_600_000, rate: 0, floor: 40 }), T)).toBe(40);
    expect(rowPercent(eta({ worked: 0, total: 0, rate: 0 }), T)).toBe(0);
  });

  it("is null once its time is no longer live: its moment passed, beyond the grace, with no new one", () => {
    const progress = { worked: 1_800_000, total: 3_600_000, rate: 0 };
    const at = T + 3_600_000;
    expect(etaLive({ at }, at + ETA_GRACE_MS - 1)).toBe(true);
    expect(rowPercent(eta(progress, T, at), at)).toBe(50);
    expect(rowPercent(eta(progress, T, at), at + ETA_GRACE_MS - 1)).toBe(50);
    expect(etaLive({ at }, at + ETA_GRACE_MS)).toBe(false);
    expect(rowPercent(eta(progress, T, at), at + ETA_GRACE_MS)).toBeNull();
    expect(rowPercent(eta(progress, T, at), at + 10 * 3_600_000)).toBeNull();
    // No board clock: judged at the host's own instant, where a time behind it is already gone.
    expect(rowPercent(eta(progress, T, T + 3_600_000), 0)).toBe(50);
    expect(rowPercent(eta(progress, T, T - ETA_GRACE_MS), 0)).toBeNull();
  });

  it("says the tally in words, one task in the singular", () => {
    expect(tallyWords(2, 6)).toBe("2 of 6 tasks");
    expect(tallyWords(0, 7)).toBe("0 of 7 tasks");
    expect(tallyWords(7, 7)).toBe("7 of 7 tasks");
    expect(tallyWords(0, 1)).toBe("0 of 1 task");
    expect(tallyWords(1, 1)).toBe("1 of 1 task");
  });
});

describe("a bar row's shape, the one rule the row draws by and the list sizes it by", () => {
  const at = { group: "working" as const, landed: false, blocked: null, wait: null, model: "" };
  const shapeOf = (meta: SessionMeta, digest: BoardDigest, open: boolean) => barShape(meta, digest, boardLine(meta, digest, at), "working", open);
  const impl = (over: Partial<SessionMeta> = {}) => m({ status: "running", threadType: "implementation", activity: "Editing", ...over });

  it("a working row with a task list has its bar, and its status line whether or not it has words while the list is folded", () => {
    expect(shapeOf(impl(), { todos, state: "Review round 2" }, false)).toEqual({ bar: { done: 1, total: 3 }, said: false, status: true });
    // No task in hand, no activity, no line of its own: the line keeps its room.
    const quiet = todos.map((t) => (t.status === "in_progress" ? { ...t, status: "pending" as const } : t));
    expect(shapeOf(impl({ activity: null }), { todos: quiet }, false)).toEqual({ bar: { done: 1, total: 3 }, said: false, status: true });
  });

  it("with the list open, a line that only repeats the task in hand is said by the list and gives way; a line of its own stays", () => {
    expect(shapeOf(impl(), { todos }, true)).toEqual({ bar: { done: 1, total: 3 }, said: true, status: false });
    expect(shapeOf(impl(), { todos, state: "Rebasing onto master" }, true)).toEqual({ bar: { done: 1, total: 3 }, said: false, status: true });
  });

  it("a paused row under Working says its word and draws no bar, list open or not; nor does a row of another group or type", () => {
    expect(shapeOf(impl({ status: "paused" }), { todos }, false)).toEqual({ bar: null, said: false, status: false });
    expect(shapeOf(impl({ status: "paused" }), { todos }, true)).toEqual({ bar: null, said: false, status: false });
    expect(shapeOf(impl({ threadType: "chat" }), { todos }, false).bar).toBeNull();
    const line = boardLine(impl(), { todos }, { ...at, group: "needs" });
    expect(barShape(impl(), { todos }, line, "needs", false).bar).toBeNull();
  });
});

describe("rowStatus", () => {
  it("at rest with its job open: waiting on the review, its line its own status or nothing, never Done", () => {
    const eta = { at: at + 60_000, low: at, high: at + 120_000, asOf: at, job: { now: "review", by: "master" as const, between: true } };
    expect(rowStatus(m({ status: "idle" }), { state: "Sent to the master for review.", eta }, false)).toEqual({ state: "watching", detail: "Sent to the master for review" });
    expect(rowStatus(m({ status: "done" }), { todos, eta }, false)).toEqual({ state: "watching", detail: "" });
    expect(rowStatus(m({ status: "idle" }), { eta: { ...eta, job: { now: "review" } } }, false).state).toBe("done");
  });

  it("working: the thread's own status line first (its notes' State, which a review's round and score ride)", () => {
    const line = "Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes";
    expect(rowStatus(m({ status: "running", activity: "Running ios:test" }), { todos, state: line }, false)).toEqual({ state: "working", detail: line });
    expect(rowStatus(m({ status: "running", threadType: "chat", activity: "Reading" }), { state: "Drafting the plan." }, false)).toEqual({ state: "working", detail: "Drafting the plan" });
    // Its own line is a working row's alone: a question still leads a row that needs him.
    expect(rowStatus(m({ status: "waiting" }), { state: line, question: "Which icon?" }, false).detail).toBe("Which icon?");
  });

  it("working: with no line of its own, an implementation's task in hand, else the activity", () => {
    expect(rowStatus(m({ status: "running", activity: "Running ios:test" }), { todos }, false)).toEqual({ state: "working", detail: "Write the view" });
    expect(rowStatus(m({ status: "running", activity: "Running ios:test" }), {}, false)).toEqual({ state: "working", detail: "Running ios:test" });
    expect(rowStatus(m({ status: "starting", threadType: "chat", activity: "Reading" }), { todos }, false)).toEqual({ state: "working", detail: "Reading" });
  });

  it("waiting: the open question, else approve and what it was doing, with no old prefix", () => {
    expect(rowStatus(m({ status: "waiting", activity: "Running rm" }), { question: "Which build, ad hoc or debug?" }, false)).toEqual({ state: "waiting", detail: "Which build, ad hoc or debug?" });
    expect(rowStatus(m({ status: "waiting", activity: "Bash" }), {}, false)).toEqual({ state: "waiting", detail: "Approve Bash" });
    expect(rowStatus(m({ status: "waiting" }), {}, false)).toEqual({ state: "waiting", detail: "" });
  });

  it("failed: the digest's failure, else the meta's summary", () => {
    expect(rowStatus(m({ status: "error" }), { failure: "Rate limited until 14:00" }, false)).toEqual({ state: "failed", detail: "Rate limited until 14:00" });
    expect(rowStatus(m({ status: "error", failure: { summary: "Usage cap" } as SessionMeta["failure"] }), {}, false).detail).toBe("Usage cap");
  });

  it("watching says its whole line, the lead put back on a bare subject; queued strips the lead its word says", () => {
    expect(rowStatus(m({ status: "watching", activity: "Waiting on 3 subagents" }), {}, false)).toEqual({ state: "watching", detail: "Waiting on 3 subagents" });
    expect(rowStatus(m({ status: "queued", activity: "Queued · waiting for Home" }), {}, false)).toEqual({ state: "queued", detail: "Waiting for Home" });
  });

  it("paused says what it was doing, never the word again; stopped says nothing unless it blocks the batch", () => {
    expect(rowStatus(m({ status: "paused", activity: "Running bun test" }), {}, false)).toEqual({ state: "paused", detail: "Running bun test" });
    expect(rowStatus(m({ status: "paused", activity: "Paused" }), {}, false)).toEqual({ state: "paused", detail: "" });
    // The host clears the activity on a pause: an implementation still says its task in hand.
    expect(rowStatus(m({ status: "paused", activity: null }), { todos }, false)).toEqual({ state: "paused", detail: "Write the view" });
    expect(rowStatus(m({ status: "stopped" }), {}, false)).toEqual({ state: "stopped", detail: "" });
    expect(rowStatus(m({ status: "stopped" }), {}, false, "was stopped")).toEqual({ state: "stopped", detail: "Was stopped" });
  });

  it("a child watching its own background task is watching what it watches, never working", () => {
    const background = { tasks: [{ id: "t", label: "Sleep 180 seconds in the background", kind: "shell", startedAt: 0 }], agents: [] } as unknown as SessionMeta["background"];
    expect(rowStatus(m({ status: "watching", activity: "Waiting on Sleep 180 seconds in the background", background }), {}, false)).toEqual({
      state: "watching",
      detail: "Waiting on Sleep 180 seconds in the background",
    });
    const agents = { tasks: [], agents: ["a", "b"] } as unknown as SessionMeta["background"];
    expect(rowStatus(m({ status: "idle", background: agents }), {}, false)).toEqual({ state: "watching", detail: "Waiting on 2 subagents" });
  });

  it("the child that blocks the batch says why: one that ended without completing, one that errored with no failure line", () => {
    expect(rowStatus(m({ status: "idle" }), { todos }, false, "ended its turn without completing")).toEqual({ state: "done", detail: "Ended its turn without completing" });
    expect(rowStatus(m({ status: "error" }), {}, false, "errored")).toEqual({ state: "failed", detail: "Errored" });
    expect(rowStatus(m({ status: "error" }), { failure: "Usage cap" }, false, "errored").detail).toBe("Usage cap");
  });

  it("working: its own status, else what it runs, else an implementation's task in hand, else the host's detail, else its activity", () => {
    const busyWith = { line: "Running the sign-in tests on a phone", since: at - 60_000, item: "t1" } as SessionMeta["busyWith"];
    expect(rowStatus(m({ status: "running", busyWith }), { state: "Writing the rule" }, false).detail).toBe("Writing the rule");
    // What it runs now comes before the task it is on: the row then carries the command's fact (its count).
    expect(rowStatus(m({ status: "running", busyWith }), { todos }, false).detail).toBe("Running the sign-in tests on a phone");
    expect(rowStatus(m({ status: "running" }), { todos }, false).detail).toBe("Write the view");
    expect(rowStatus(m({ status: "running", threadType: "chat", busyWith, statusDetail: "Editing a.ts", activity: "Bash" }), { todos }, false).detail).toBe("Running the sign-in tests on a phone");
    expect(rowStatus(m({ status: "running", threadType: "chat", statusDetail: "Editing a.ts", activity: "Bash" }), {}, false).detail).toBe("Editing a.ts");
    expect(rowStatus(m({ status: "running", threadType: "chat", activity: "Bash" }), {}, false).detail).toBe("Bash");
  });

  it("watching: its own status, else what it runs, else its older line made whole", () => {
    const busyWith = { line: "Running the whole suite", since: at - 60_000, item: "t1" } as SessionMeta["busyWith"];
    expect(rowStatus(m({ status: "watching", busyWith, statusDetail: "3 subagents" }), { state: "Waiting on the gate to finish" }, false).detail).toBe("Waiting on the gate to finish");
    expect(rowStatus(m({ status: "watching", busyWith, statusDetail: "3 subagents" }), {}, false).detail).toBe("Running the whole suite");
    // From an older host: a bare subject takes the lead, a sentence of its own stays, and nothing at all says so.
    expect(rowStatus(m({ status: "watching", statusDetail: "3 subagents" }), {}, false).detail).toBe("Waiting on 3 subagents");
    expect(rowStatus(m({ status: "watching", statusDetail: "Blocked, A errored" }), {}, false).detail).toBe("Blocked, A errored");
    expect(rowStatus(m({ status: "watching" }), {}, false).detail).toBe("Waiting on background work");
  });

  it("the row's fact: quiet is said whatever the line; a count or the last output only when the line is the busy one", () => {
    const busy = (over: Partial<NonNullable<SessionMeta["busyWith"]>>) => ({ busyWith: { line: "Running tests", since: at - 3_600_000, item: "t1", ...over } as SessionMeta["busyWith"] });
    // Quiet: amber, the row's own status shown or not.
    expect(rowFact(busy({ quietSince: at - 11 * 60_000, lastOutputAt: at - 11 * 60_000 }), at, false)).toEqual({ text: "no output for 11m", warn: true });
    expect(rowFact(busy({ quietSince: at - 11 * 60_000, lastOutputAt: at - 11 * 60_000 }), at, true)).toEqual({ text: "no output for 11m", warn: true });
    expect(rowFact(busy({ quietSince: at - 31 * 60_000, neverPrinted: true }), at, false)).toEqual({ text: "no output in 31m", warn: true });
    // Fresh output with a count: only on the busy line, and said with that line (`run`), not apart from it.
    const counting = busy({ lastOutputAt: at - 20_000, count: { done: 14, total: 40 } });
    expect(rowFact(counting, at, true)).toEqual({ text: "14 of 40", warn: false, run: true });
    expect(rowFact(counting, at, false)).toBeNull();
    // Older output: when it last printed, on the busy line only.
    expect(rowFact(busy({ lastOutputAt: at - 4 * 60_000 }), at, true)).toEqual({ text: "last output 4m ago", warn: false, run: true });
    expect(rowFact(busy({ lastOutputAt: at - 4 * 60_000 }), at, false)).toBeNull();
    // Not started, nothing running, or no clock: none.
    expect(rowFact(busy({ notStarted: true, quietSince: at - 11 * 60_000 }), at, true)).toBeNull();
    expect(rowFact({}, at, true)).toBeNull();
    // A finish that has slipped comes between them: after the amber fact, before the count or the sign of life,
    // and only where the row's clock is its finish (`eta` passed) and that time still stands.
    const late = { at: at + 40 * 60_000, low: at, high: at + 80 * 60_000, asOf: at, slip: 20 * 60_000, basis: { from: "history" as const, samples: 9 } };
    expect(rowFact({}, at, false, late)).toEqual({ text: "20 min late", warn: false });
    expect(rowFact(counting, at, true, late)).toEqual({ text: "20 min late", warn: false });
    expect(rowFact(busy({ quietSince: at - 11 * 60_000, lastOutputAt: at - 11 * 60_000 }), at, true, late)).toEqual({ text: "no output for 11m", warn: true });
    expect(rowFact(counting, at, true, { ...late, slip: undefined })).toEqual({ text: "14 of 40", warn: false, run: true });
    expect(rowFact(counting, at, true, null)).toEqual({ text: "14 of 40", warn: false, run: true });
    expect(rowFact({}, at, false, { ...late, at: at - 15 * 60_000 })).toBeNull();
    expect(rowFact(counting, 0, true)).toBeNull();
  });

  it("the row's facts, each in its own place: late and quiet under the finish, the count with the line it runs", () => {
    const busy = (over: Partial<NonNullable<SessionMeta["busyWith"]>>) => ({ busyWith: { line: "Running tests", since: at - 3_600_000, item: "t1", ...over } as SessionMeta["busyWith"] });
    const quiet = busy({ quietSince: at - 11 * 60_000, lastOutputAt: at - 11 * 60_000 });
    const counting = busy({ lastOutputAt: at - 20_000, count: { done: 14, total: 40 } });
    const late = { at: at + 40 * 60_000, low: at, high: at + 80 * 60_000, asOf: at, slip: 20 * 60_000, basis: { from: "history" as const, samples: 9 } };
    // Nothing to say: no command, no finish, or no clock.
    expect(rowFacts({}, at, true)).toEqual({ late: "", quiet: "", run: "" });
    expect(rowFacts(counting, 0, true)).toEqual({ late: "", quiet: "", run: "" });
    // Late alone, only while the finish still stands and has slipped.
    expect(rowFacts({}, at, false, late)).toEqual({ late: "20 min late", quiet: "", run: "" });
    expect(rowFacts({}, at, false, { ...late, slip: undefined })).toEqual({ late: "", quiet: "", run: "" });
    expect(rowFacts({}, at, false, { ...late, at: at - 15 * 60_000 })).toEqual({ late: "", quiet: "", run: "" });
    expect(rowFacts({}, at, false, null)).toEqual({ late: "", quiet: "", run: "" });
    // Quiet, whichever line the row shows; never a count beside it.
    expect(rowFacts(quiet, at, false)).toEqual({ late: "", quiet: "no output for 11m", run: "" });
    expect(rowFacts(quiet, at, true)).toEqual({ late: "", quiet: "no output for 11m", run: "" });
    expect(rowFacts(busy({ quietSince: at - 31 * 60_000, neverPrinted: true }), at, false).quiet).toBe("no output in 31m");
    // Both late and quiet: each is said, where rowFact said only the amber one.
    expect(rowFacts(quiet, at, true, late)).toEqual({ late: "20 min late", quiet: "no output for 11m", run: "" });
    expect(rowFact(quiet, at, true, late)).toEqual({ text: "no output for 11m", warn: true });
    // The run: the count or the last output, only when the line is the busy one, and beside a slip too.
    expect(rowFacts(counting, at, true)).toEqual({ late: "", quiet: "", run: "14 of 40" });
    expect(rowFacts(counting, at, false)).toEqual({ late: "", quiet: "", run: "" });
    expect(rowFacts(busy({ lastOutputAt: at - 4 * 60_000 }), at, true).run).toBe("last output 4m ago");
    expect(rowFacts(counting, at, true, late)).toEqual({ late: "20 min late", quiet: "", run: "14 of 40" });
    // A command not started yet says nothing.
    expect(rowFacts(busy({ notStarted: true, quietSince: at - 11 * 60_000 }), at, true)).toEqual({ late: "", quiet: "", run: "" });
  });

  it("says when a status was posted: an age under an hour, then the clock time today, Yesterday, the weekday, the day", () => {
    // Monday, December 7, 2026, 7:12 AM.
    const now = new Date(2026, 11, 7, 7, 12).getTime();
    const min = 60_000;
    expect(statusWhen(now - 20_000, now, "en-US")).toBe("just now");
    expect(statusWhen(now - 4 * min, now, "en-US")).toBe("4 min ago");
    expect(statusWhen(now - 59 * min, now, "en-US")).toBe("59 min ago");
    expect(statusWhen(now - 60 * min, now, "en-US")).toBe("6:12 AM");
    expect(statusWhen(now - 125 * min, now, "en-US")).toBe("5:07 AM");
    // Just after midnight, a status from before it is yesterday's, though under a day ago.
    expect(statusWhen(new Date(2026, 11, 6, 22, 41).getTime(), now, "en-US")).toBe("Yesterday");
    expect(statusWhen(new Date(2026, 11, 6, 0, 5).getTime(), now, "en-US")).toBe("Yesterday");
    // Inside a week: the short weekday; a week or more back, the day alone.
    expect(statusWhen(new Date(2026, 11, 5, 15, 0).getTime(), now, "en-US")).toBe("Sat");
    expect(statusWhen(new Date(2026, 11, 1, 9, 0).getTime(), now, "en-US")).toBe("Tue");
    expect(statusWhen(new Date(2026, 10, 30, 9, 0).getTime(), now, "en-US")).toBe("Nov 30");
    // A host clock ahead of this one: just now.
    expect(statusWhen(now + 5 * min, now, "en-US")).toBe("just now");
  });

  it("a detail keeps its capital and loses its full stop", () => {
    expect(rowStatus(m({ status: "error", failure: { summary: "The Claude Code process died mid-turn." } as SessionMeta["failure"] }), {}, false).detail).toBe(
      "The Claude Code process died mid-turn",
    );
  });

  it("prefers the host's statusDetail over the legacy line", () => {
    expect(rowStatus(m({ status: "queued", activity: "Queued  waiting for Home", statusDetail: "Waiting for Home" }), {}, false).detail).toBe("Waiting for Home");
    expect(rowStatus(m({ status: "watching", activity: "Waiting on sleep 45 seconds", statusDetail: "sleep 45 seconds" }), {}, false).detail).toBe("Waiting on sleep 45 seconds");
    expect(rowStatus(m({ status: "running", activity: "Editing a.ts", statusDetail: "Editing a.ts", threadType: "chat" }), {}, false).detail).toBe("Editing a.ts");
  });

  it("an idle row is done: when it landed, else a research or orchestration summary, else nothing", () => {
    expect(rowStatus(m({}), {}, true)).toEqual({ state: "done", detail: `Landed ${clockTime(at)}` });
    expect(rowStatus(m({ threadType: "research" }), { state: "Composer done", last: "x" }, false)).toEqual({ state: "done", detail: "Composer done" });
    expect(rowStatus(m({ status: "done", threadType: "orchestration" }), { last: "Looked at three sources." }, false).detail).toBe("Looked at three sources");
    expect(rowStatus(m({ threadType: "chat" }), { last: "x" }, false)).toEqual({ state: "done", detail: "" });
  });
});

describe("boardLine", () => {
  const at = (group: Parameters<typeof boardLine>[2]["group"], over: Partial<Parameters<typeof boardLine>[2]> = {}) => ({ group, landed: false, blocked: null, wait: null, model: "Opus 5.5", ...over });

  it("Needs you: a question in amber with no word, a failure in red after its word, a stopped thread under its word", () => {
    expect(boardLine(m({ status: "waiting", activity: "Bash" }), {}, at("needs"))).toEqual({ state: "waiting", word: false, detail: "Approve Bash", toned: true, where: "" });
    expect(boardLine(m({ status: "error" }), { failure: "Usage cap" }, at("needs"))).toEqual({ state: "failed", word: "Failed", detail: "Usage cap", toned: true, where: "" });
    expect(boardLine(m({ status: "stopped" }), {}, at("needs"))).toEqual({ state: "stopped", word: "Stopped", detail: "", toned: false, where: "" });
  });

  it("Needs you: the settled thread that blocks the batch's end reads as a thing he must act on", () => {
    expect(boardLine(m({ status: "idle" }), {}, at("needs", { blocked: "ended its turn without completing" }))).toEqual({
      state: "waiting",
      word: false,
      detail: "Ended its turn without completing",
      toned: true,
      where: "",
    });
  });

  it("Needs you: a prototype showing looks asks for his pick in amber, the pictures saying how many; its own question or stop comes first (R1-S16)", () => {
    const thumbs = ["a", "b", "c", "d"].map((id) => ({ id, title: id }));
    const looks = { count: 4, round: 1, showing: true, thumbs };
    const proto = (over: Partial<SessionMeta> = {}) => m({ threadType: "prototype", ...over });
    expect(boardLine(proto(), { looks }, at("needs"))).toEqual({ state: "waiting", word: false, detail: "Pick a look", toned: true, where: "" });
    // More looks than the strip draws: the line says the rest are in the thread.
    expect(boardLine(proto(), { looks: { ...looks, count: 7 } }, at("needs")).detail).toBe("Pick a look, 3 more in the thread");
    // Watching the preview it left running: the line is the looks, never the server's command.
    expect(boardLine(proto({ status: "watching", statusDetail: "bun run dev" }), { looks: { ...looks, count: 1, thumbs: thumbs.slice(0, 1) } }, at("needs")).detail).toBe("Pick a look");
    expect(boardLine(proto({ status: "waiting" }), { looks, question: "Which page?" }, at("needs")).detail).toBe("Which page?");
    expect(boardLine(proto({ status: "stopped" }), { looks }, at("needs"))).toMatchObject({ state: "stopped", word: "Stopped" });
  });

  it("Landed: a prototype says the look he picked", () => {
    const looks = { count: 4, round: 1, showing: false, picked: "Two modes", thumbs: [] };
    expect(boardLine(m({ threadType: "prototype" }), { looks }, at("landed")).detail).toBe("Picked Two modes");
    expect(boardLine(m({ threadType: "prototype", status: "watching", statusDetail: "bun run dev" }), { looks }, at("landed")).detail).toBe("Picked Two modes");
  });

  it("Working: the line alone, busy or at plain work, with no word before it; Paused keeps its word", () => {
    expect(boardLine(m({ status: "running" }), { todos }, at("working"))).toEqual({ state: "working", word: false, detail: "Write the view", toned: false, where: "" });
    expect(boardLine(m({ status: "paused", activity: "Running bun test" }), {}, at("working"))).toEqual({ state: "paused", word: "Paused", detail: "Running bun test", toned: false, where: "" });
    // Watching is never a word on the board: the line is whole.
    expect(boardLine(m({ status: "watching", statusDetail: "3 subagents" }), {}, at("working"))).toEqual({ state: "watching", word: false, detail: "Waiting on 3 subagents", toned: false, where: "" });
    const busyWith = { line: "Running the whole suite", since: 0, item: "t1" } as SessionMeta["busyWith"];
    expect(boardLine(m({ status: "watching", busyWith }), {}, at("working"))).toMatchObject({ word: false, detail: "Running the whole suite" });
    // A master keeps its own status first.
    expect(boardLine(m({ status: "watching", isMaster: true, busyWith }), { state: "Four of nine are done" }, at("working"))).toMatchObject({ word: false, detail: "Four of nine are done" });
  });

  it("the bar: a watching implementation row with a task list gets it too, its line under the bar", () => {
    const meta = m({ status: "watching", statusDetail: "3 subagents" });
    const line = boardLine(meta, { todos }, at("working"));
    expect(barShape(meta, { todos }, line, "working", false)).toEqual({ bar: { done: 1, total: 3 }, said: false, status: true });
    // Paused keeps its word, and so no bar.
    const paused = m({ status: "paused", activity: "Running bun test" });
    expect(barShape(paused, { todos }, boardLine(paused, { todos }, at("working")), "working", false).bar).toBeNull();
  });

  it("Waiting: the cause alone, never the word, and a limit by its model", () => {
    expect(boardLine(m({ status: "running" }), {}, at("waiting", { wait: { kind: "gate-queue", ahead: 2 } }))).toEqual({ state: "queued", word: false, detail: "Waiting to merge, 2 ahead", toned: false, where: "" });
    expect(boardLine(m({ status: "queued", statusDetail: "Waiting for Home" }), {}, at("waiting", { wait: { kind: "sibling", sessionId: "h" } })).detail).toBe("Waiting for Home");
    expect(boardLine(m({ status: "queued" }), {}, at("waiting", { wait: { kind: "slot" } })).detail).toBe("Waiting for a free slot");
    expect(boardLine(m({ status: "error", failure: { kind: "rate_limited", summary: "Personal hit its 5-hour limit" } as SessionMeta["failure"] }), {}, at("waiting", { wait: { kind: "limit" }, model: "Fable 5.2" })).detail).toBe(
      "Fable 5.2 limit",
    );
    expect(boardLine(m({ status: "idle" }), {}, at("waiting", { wait: { kind: "host-link" }, hostName: "the Mac" })).detail).toBe("Waiting on the link to the Mac");
    // A host this window also finds unable to take work: the one state says why, once (src/shared/hostState.ts).
    expect(boardLine(m({ status: "idle" }), {}, at("waiting", { wait: { kind: "host-link" }, hostName: "Mac mini", hostSaid: "Mac mini is asleep", named: "Mac mini" }))).toMatchObject({ detail: "Mac mini is asleep", where: "" });
  });

  it("names its host after its words only when it is given one, and never in an amber line or an empty one", () => {
    const named = (group: Parameters<typeof boardLine>[2]["group"], over: Partial<Parameters<typeof boardLine>[2]> = {}) => at(group, { named: "Mac mini", ...over });
    expect(boardLine(m({ status: "running" }), { todos }, at("working")).where).toBe("");
    expect(boardLine(m({ status: "running" }), { todos }, named("working"))).toEqual({ state: "working", word: false, detail: "Write the view", toned: false, where: "on Mac mini" });
    expect(boardLine(m({ status: "paused", activity: "Running bun test" }), {}, named("working")).where).toBe("on Mac mini");
    // A question, an approval and a failure say their words alone; a stopped row with no line takes no host.
    expect(boardLine(m({ status: "waiting", activity: "Bash" }), {}, named("needs")).where).toBe("");
    expect(boardLine(m({ status: "error" }), { failure: "Usage cap" }, named("needs")).where).toBe("");
    expect(boardLine(m({ status: "stopped" }), {}, named("needs")).where).toBe("");
    expect(boardLine(m({ status: "idle" }), { todos }, named("landed", { landed: true })).where).toBe("");
    expect(boardLine(m({ status: "idle", threadType: "research" }), { state: "Found three causes" }, named("landed")).where).toBe("on Mac mini");
  });

  it("Waiting: a slot is the host's own words, a link names its host already, any other cause takes it after", () => {
    const named = (wait: BoardWait) => at("waiting", { wait, named: "Mac mini" });
    expect(boardLine(m({ status: "queued" }), {}, named({ kind: "slot" }))).toEqual({ state: "queued", word: false, detail: "Waiting for a free slot on Mac mini", toned: false, where: "" });
    expect(boardLine(m({ status: "idle" }), {}, at("waiting", { wait: { kind: "host-link" }, hostName: "Mac mini", named: "Mac mini" }))).toMatchObject({ detail: "Waiting on the link to Mac mini", where: "" });
    expect(boardLine(m({ status: "running" }), {}, named({ kind: "gate-queue", ahead: 2 }))).toMatchObject({ detail: "Waiting to merge, 2 ahead", where: "on Mac mini" });
  });

  it("withHost joins the host after the row's words, and nothing to no words", () => {
    expect(withHost("Running the sign-in tests, 14 of 40", "on Mac mini")).toBe("Running the sign-in tests, 14 of 40, on Mac mini");
    expect(withHost("Running the sign-in tests", "")).toBe("Running the sign-in tests");
    expect(withHost("", "on Mac mini")).toBe("");
  });

  it("Landed: nothing, since the clock says when; a thread that never lands says its summary", () => {
    expect(boardLine(m({ status: "idle" }), { todos }, at("landed", { landed: true }))).toEqual({ state: "done", word: false, detail: "", toned: false, where: "" });
    expect(boardLine(m({ status: "idle", threadType: "research" }), { state: "Found three causes" }, at("landed")).detail).toBe("Found three causes");
    expect(boardLine(m({ status: "idle", threadType: "chat" }), { last: "x" }, at("landed")).detail).toBe("");
  });

  it("Landed: a thread that works toward a branch and settled without landing says so, since its time would read as a landing", () => {
    expect(boardLine(m({ status: "idle", threadType: "implementation" }), { todos }, at("landed")).detail).toBe("Not landed");
    expect(boardLine(m({ status: "idle", threadType: "implementation" }), { todos }, at("landed", { landed: true })).detail).toBe("");
    expect(boardLine(m({ status: "idle", threadType: "planning" }), {}, at("landed")).detail).toBe("");
  });

  it("Needs you for a subagent's ask: the running thread's own line stays plain, the agent's line says the ask (R1-O6)", () => {
    expect(boardLine(m({ status: "running", activity: "Running ios:test" }), {}, at("needs"))).toMatchObject({ state: "working", toned: false });
  });

  it("Landed: a finished Work build owes no branch and says Finished, never Not landed (R1-S14)", () => {
    expect(boardLine(m({ status: "idle", threadType: "implementation", scope: "work" }), { todos }, at("landed")).detail).toBe("Finished");
    expect(boardLine(m({ status: "idle", threadType: "implementation", scope: "code" }), { todos }, at("landed")).detail).toBe("Not landed");
    // Nor does a build in a folder that is no repo.
    expect(boardLine(m({ status: "idle", threadType: "implementation", scope: "code" }), { todos }, at("landed", { noBranch: true })).detail).toBe("Finished");
  });

  it("a master of its own batch says its own status, one line, wherever it is not asking him something", () => {
    const own = { state: "Four of nine landed. Complications is in review round 2." };
    const line = "Four of nine landed. Complications is in review round 2";
    // Watching its batch is a master's plain work: the line stands alone, no word before it.
    expect(boardLine(m({ status: "watching", isMaster: true, statusDetail: "its batch" }), own, at("working"))).toEqual({ state: "watching", word: false, detail: line, toned: false, where: "" });
    expect(boardLine(m({ status: "idle", isMaster: true }), own, at("landed", { landed: true })).detail).toBe(line);
    expect(boardLine(m({ status: "waiting", isMaster: true }), { ...own, question: "Ship it?" }, at("needs")).detail).toBe("Ship it?");
  });
});

describe("rowClock", () => {
  const now = new Date(2026, 9, 27, 12, 49).getTime();
  it("is the row's time in its state, a working row's from its turn's start before the host says", () => {
    expect(rowClock(m({ status: "waiting" }), { since: now - 6 * 60_000 }, "needs", now)).toBe("6m");
    expect(rowClock(m({ status: "running", busySince: now - 41 * 60_000 }), {}, "working", now)).toBe("41m");
    expect(rowClock(m({ status: "queued" }), {}, "waiting", now)).toBe("");
  });

  it("is when a Landed row landed: the clock time today, the day alone before", () => {
    expect(rowClock(m({ updatedAt: at }), {}, "landed", now)).toBe(clockTime(at));
    expect(rowClock(m({ updatedAt: at }), { since: at - 60 * 60_000 }, "landed", now)).toBe(clockTime(at - 60 * 60_000));
    expect(rowClock(m({ updatedAt: new Date(2026, 9, 24, 21, 31).getTime() }), {}, "landed", now)).toBe(new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(2026, 9, 24)));
  });
});

describe("a row's finish", () => {
  const CT = "America/Chicago";
  /** Monday 2026-12-07, 3:00 PM Central. */
  const now = Date.UTC(2026, 11, 7, 21, 0);
  const eta = (minutes: number, more: Partial<NonNullable<BoardDigest["eta"]>> = {}): NonNullable<BoardDigest["eta"]> => ({ at: now + minutes * 60_000, low: now, high: now + 2 * minutes * 60_000, asOf: now, basis: { from: "history", samples: 9 }, ...more });

  it("is the host's time as a bare clock time, the day and the hour for another day, and nothing with no time", () => {
    expect(rowDue({ eta: eta(43) }, now, CT)).toBe("3:45 PM");
    expect(rowDue({ eta: eta(42 * 60) }, now, CT)).toBe("Wed 9 AM");
    expect(rowDue({}, now, CT)).toBe("");
  });

  it("is a range in the instant's place while the job's forecast is weak, and the instant when the ends read as one time", () => {
    const weak = eta(40, { low: now + 10 * 60_000, high: now + 50 * 60_000, job: { now: "build", weak: true } });
    expect(rowDue({ eta: weak }, now, CT)).toBe("3:10 to 3:50 PM");
    expect(rowDue({ eta: { ...weak, job: { now: "build" } } }, now, CT)).toBe("3:40 PM");
    expect(rowDue({ eta: { ...weak, low: weak.at, high: weak.at } }, now, CT)).toBe("3:40 PM");
  });

  it("names the job's stage where it is not the build, and nothing for an older host's row or a time that has passed", () => {
    expect(rowStage({ eta: eta(40, { job: { now: "review", by: "master", between: true } }) }, now)).toBe("In review");
    expect(rowStage({ eta: eta(40, { job: { now: "fixes" } }) }, now)).toBe("Fixing");
    expect(rowStage({ eta: eta(40, { job: { now: "landing", by: "merge" } }) }, now)).toBe("Landing");
    expect(rowStage({ eta: eta(40, { job: { now: "build" } }) }, now)).toBe("");
    expect(rowStage({ eta: eta(40) }, now)).toBe("");
    expect(rowStage({}, now)).toBe("");
    expect(rowStage({ eta: eta(-30, { job: { now: "review" } }) }, now)).toBe("");
  });

  it("names the task in hand without the minutes its name ends with", () => {
    expect(taskInHand([{ content: "Write the view (40m)", status: "in_progress" }])).toBe("Write the view");
    expect(taskInHand([{ content: "Write the view (beta)", status: "in_progress" }])).toBe("Write the view (beta)");
  });

  it("gives each task not done its step's end, by its place among the tasks not done", () => {
    const list: TodoItem[] = [
      { content: "Read the brief", status: "completed" },
      { content: "Write the view (40m)", status: "in_progress" },
      { content: "Tests (15m)", status: "pending" },
      { content: "Merge", status: "pending" },
    ];
    const steps = [
      { name: "Write the view", status: "in_progress" as const, at: now + 20 * 60_000, minutes: 40 },
      { name: "Tests", status: "pending" as const, at: now + 43 * 60_000, minutes: 15 },
      { name: "Merge", status: "pending" as const },
    ];
    expect(taskDues(list, eta(50, { steps }), now, CT)).toEqual([undefined, "3:20 PM", "3:45 PM", undefined]);
    // The list moved since the host looked: each end rests on the steps before it, so no task is given a time.
    expect(taskDues([list[0], { content: "Rework the view", status: "in_progress" }, list[2], list[3]], eta(50, { steps }), now, CT)).toEqual([undefined, undefined, undefined, undefined]);
    // An earlier task's own minutes grew: the one after it, unchanged, keeps no old end.
    expect(taskDues([list[0], { content: "Write the view (2h)", status: "in_progress" }, list[2], list[3]], eta(50, { steps }), now, CT)).toEqual([undefined, undefined, undefined, undefined]);
    // A task finished since: the list is one shorter than the steps.
    expect(taskDues([list[0], { ...list[1], status: "completed" }, { ...list[2], status: "in_progress" }, list[3]], eta(50, { steps }), now, CT)).toEqual([undefined, undefined, undefined, undefined]);
    // Two tasks of one name swapped since the host looked: their own minutes tell them apart, and neither is said.
    const twins: TodoItem[] = [
      { content: "Review (60m)", status: "in_progress" },
      { content: "Review (10m)", status: "pending" },
    ];
    const twinSteps = [
      { name: "Review", status: "in_progress" as const, at: now + 10 * 60_000, minutes: 10 },
      { name: "Review", status: "pending" as const, at: now + 70 * 60_000, minutes: 60 },
    ];
    expect(taskDues(twins, eta(80, { steps: twinSteps }), now, CT)).toEqual([undefined, undefined]);
    expect(taskDues([{ ...twins[1], status: "in_progress" }, { ...twins[0], status: "pending" }], eta(80, { steps: twinSteps }), now, CT)).toEqual(["3:10 PM", "4:10 PM"]);
    // A list longer than the host lists is timed as far as its steps go, and a thread with no steps or no time has none.
    expect(taskDues(list, eta(50, { steps: steps.slice(0, 1), more: 2 }), now, CT)).toEqual([undefined, "3:20 PM", undefined, undefined]);
    expect(taskDues(list, eta(50, { steps: steps.slice(0, 1) }), now, CT)).toEqual([undefined, undefined, undefined, undefined]);
    expect(taskDues(list, eta(50), now, CT)).toEqual([undefined, undefined, undefined, undefined]);
    expect(taskDues(list, undefined, now, CT)).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("passLine", () => {
  it("is the row's status, else its last words", () => {
    const digest = { last: "Wrote the empty state." } as BoardDigest;
    expect(passLine(m({ status: "running", activity: "Running tests", threadType: "chat" }), digest, false)).toEqual({ state: "working", detail: "Running tests" });
    expect(passLine(m({ status: "waiting" }), { question: "Which icon?" } as BoardDigest, false).state).toBe("waiting");
    expect(passLine(m({ threadType: "chat" }), digest, false)).toEqual({ state: "done", detail: "Wrote the empty state." });
  });
});
