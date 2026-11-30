// @vitest-environment jsdom
/**
 * Today's three LifeOS sources against a LifeOS in memory and hosts that
 * answer from memory: what each reads, what each act sends and what a
 * failure puts back (docs/agents/work-today.md "Where each row comes from").
 */
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { memo } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  calls: [] as { env: string; method: string; params: unknown }[],
  fail: new Set<string>(),
  toasts: [] as { line: string; undo?: () => void; error?: boolean; loading?: boolean }[],
  opened: [] as string[],
  started: [] as unknown[][],
}));

vi.mock("../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../lib/connection")>()),
  registry: {
    linkOf: (env: string) => ({
      request: async (method: string, params: unknown) => {
        world.calls.push({ env, method, params });
        if (world.fail.has(method)) throw new Error(`${method} was refused`);
        return method === "work.mail.nudge" ? { sessionId: "thread-9" } : { threadId: null, nextId: null };
      },
      onPush: () => () => undefined,
      onOpen: () => () => undefined,
      connected: true,
    }),
    onLink: () => () => undefined,
  },
}));
vi.mock("../../components/ui/toaster", () => {
  const toast = Object.assign((line: string, opts?: { action?: { onClick(): void } }) => void world.toasts.push({ line, ...(opts?.action ? { undo: opts.action.onClick } : {}) }), {
    error: (line: string) => void world.toasts.push({ line, error: true }),
    loading: (line: string) => (world.toasts.push({ line, loading: true }), "toast-1"),
    dismiss: () => {},
  });
  return { loadToast: () => Promise.resolve(toast) };
});
vi.mock("../shell/WorkColumn", () => ({ startThreadAbout: (...args: unknown[]) => void world.started.push(args) }));

import { openWorkView, workEnterPort, workOpenPort, workViewNow } from "../../lib/workSwitch";
import { projectStore } from "../../stores/project";
import { shell, shellStore } from "../../stores/shell";
import { resetLifeos } from "../shell/lifeos";
import { source as due } from "./due";
import { FakeConvex, fakeSession } from "./fakeLifeos";
import { source as meetings } from "./meetings";
import { dayBounds } from "./model";
import { goTo, openToday, TODAY, toggleToday } from "./open";
import { putAnswer, resetToday, todayNow } from "./store";
import type { TodayEnv, TodayRow, TodayWorkspace } from "./types";
import { source as waiting } from "./waiting";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const job = (environmentId: string, sector: string): TodayWorkspace => ({ environmentId, workspaceId: `${environmentId}-${sector}`, sector: sector as TodayWorkspace["sector"], name: sector, path: `/w/${sector}`, open: true });
const JOBS = [job("box", "purdue"), job("mac", "ref")];

let convex: FakeConvex;
function envNow(now = at(23, 9, 30)): TodayEnv {
  return { day: dayBounds(now), workspaces: JOBS, lifeos: fakeSession("box", convex), workspaceOf: (sector) => JOBS.find((w) => w.sector === sector) ?? null };
}
const rowOf = (rows: TodayRow[] | undefined, key: string): TodayRow => rows!.find((r) => r.key === key)!;

beforeEach(() => {
  vi.useFakeTimers({ now: at(23, 9, 30), toFake: ["Date", "setTimeout", "clearTimeout"] });
  convex = new FakeConvex().answer("auth:caller", { sectors: "all" });
  world.calls.length = 0;
  world.fail.clear();
  world.toasts.length = 0;
  world.opened.length = 0;
  world.started.length = 0;
  workOpenPort.set((id) => void world.opened.push(id));
  resetToday([]);
});
afterEach(() => {
  cleanup();
  resetLifeos();
  workOpenPort.set(null);
  openWorkView(null);
  vi.useRealTimers();
});

describe("the meetings source", () => {
  const EVENTS = [
    { _id: "e1", title: "Staff sync", sector: "purdue", startsAt: at(23, 10, 30), endsAt: at(23, 11), allDay: false, location: "CoRec 2212", attendees: [{ address: "dana@example.edu" }] },
    { _id: "e2", title: "Crew meeting", sector: "ref", startsAt: at(23, 18), endsAt: at(23, 19), allDay: false, leaveAt: at(23, 17, 10) },
    { _id: "e3", title: "Staff sync", sector: "purdue", startsAt: at(24, 9), endsAt: at(24, 10), allDay: false },
  ];

  it("reads two local days once for every job, and the people of each sector a job holds", () => {
    convex.answer("events:range", EVENTS).answer("people:directory", (args: Record<string, unknown>) => (args.sector === "purdue" ? [{ _id: "p1", name: "Dana Reyes", emails: ["dana@example.edu"] }] : []));
    const env = envNow();
    const { result } = renderHook(() => meetings.use(env));
    expect(convex.reads.filter((r) => r.name === "events:range").map((r) => r.args)).toEqual([{ from: at(23, 0), to: at(25, 0) }]);
    expect(convex.reads.filter((r) => r.name === "people:directory").map((r) => r.args.sector).sort()).toEqual(["purdue", "ref"]);
    expect(result.current.rows!.map((r) => [r.title, r.detail, r.when, r.whenLine])).toEqual([
      ["Staff sync", "CoRec 2212, with Dana Reyes", "10:30 AM", "in 60 min"],
      ["Crew meeting", undefined, "6:00 PM", "Leave 5:10 PM"],
    ]);
  });

  it("reads a sector's people through the session its meetings came through: the first session lacks that sector", async () => {
    // The box's session covers purdue alone; ref's meetings and its people are read on the Mac, narrowed to ref.
    convex.answer("auth:caller", { sectors: ["purdue"] }).answer("events:range", EVENTS.filter((e) => e.sector === "purdue")).answer("people:directory", []);
    const mac = new FakeConvex()
      .answer("events:range", [{ ...EVENTS[1]!, attendees: [{ address: "lee@example.org" }] }])
      .answer("people:directory", [{ _id: "p2", name: "Lee Park", emails: ["lee@example.org"] }]);
    fakeSession("mac", mac, "ref");
    const env = envNow();
    const { result } = renderHook(() => meetings.use(env));
    await vi.waitFor(() => expect(rowOf(result.current.rows, "event:e2")?.detail).toBe("With Lee Park"));
    expect(mac.reads.filter((r) => r.name === "people:directory").map((r) => r.args.sector)).toEqual(["ref"]);
  });

  it("the live line moves with the minute, and only the row it belongs to is a new row", async () => {
    convex.answer("events:range", EVENTS);
    const env = envNow();
    const { result } = renderHook(() => meetings.use(env));
    const before = result.current.rows!;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    const after = result.current.rows!;
    expect(after[0]!.whenLine).toBe("in 59 min");
    expect(after[0]).not.toBe(before[0]);
    // The other row says what it said: the same object, so its row does not redraw.
    expect(after[1]).toBe(before[1]);
  });

  it("is still to answer until LifeOS does, and says LifeOS's own refusal against the host that read it", () => {
    const env = envNow();
    const { result } = renderHook(() => meetings.use(env));
    expect(result.current).toEqual({ loading: true });
    act(() => void convex.answer("events:range", () => {
      throw new Error("events:range is gone");
    }));
    // Said in plain words where the read failed, with a Retry of its own: the host is not at fault.
    expect(result.current.failed).toEqual([{ environmentId: "box", error: "events:range is gone", said: "LifeOS could not read meetings", retry: expect.any(Function) }]);
    expect(result.current.rows).toEqual([]);
  });

  it("is not empty while the session has not said which jobs it covers: no section says nothing on half an answer", () => {
    convex.answer("auth:caller", undefined);
    convex.answer("events:range", []);
    const env = envNow();
    const { result } = renderHook(() => meetings.use(env));
    expect(result.current).toEqual({ rows: [], loading: true });
    act(() => void convex.answer("auth:caller", { sectors: "all" }));
    expect(result.current).toEqual({ rows: [] });
  });

  it("a row is made again when the session or the jobs it acts through are others, though it shows the same", () => {
    convex.answer("events:range", EVENTS);
    const first = envNow();
    const { result, rerender } = renderHook(({ env }) => meetings.use(env), { initialProps: { env: first } });
    const before = result.current.rows!;
    // The same env again: the same rows.
    rerender({ env: first });
    expect(result.current.rows![0]).toBe(before[0]);
    // Another host's session and jobs: no row keeps a press that closes over the old ones.
    rerender({ env: { ...first, workspaceOf: (sector) => first.workspaceOf(sector) } });
    expect(result.current.rows!.map((r) => r.title)).toEqual(before.map((r) => r.title));
    expect(result.current.rows![0]).not.toBe(before[0]);
  });

  it("Prepare starts a thread about the event in its job's workspace, and the press opens it in that job's Agenda", () => {
    convex.answer("events:range", EVENTS);
    const env = envNow();
    const { result } = renderHook(() => meetings.use(env));
    const crew = rowOf(result.current.rows, "event:e2");
    void crew.acts![0]!.run();
    expect(world.started).toEqual([[{ kind: "event", label: "Crew meeting", ref: { at: "lifeos", table: "events", id: "e2" } }, null, "/w/ref"]]);
    crew.open();
    expect(workViewNow()).toEqual({ workspaceId: "mac-ref", view: "agenda", event: "e2" });
    expect(projectStore.getState().projectCwd).toBe("/w/ref");
  });
});

describe("the due source", () => {
  const TASKS = [
    { _id: "t1", title: "Renew registration", sector: "ref", status: "todo", dueAt: at(21, 9) },
    { _id: "t2", title: "Order jerseys", sector: "purdue", status: "todo", dueAt: at(23, 15), dueTimed: true },
    { _id: "t3", title: "Next week's", sector: "purdue", status: "todo", dueAt: at(30, 9) },
  ];

  /**
   * The perf pass's M12: the rows a source hands the page are kept as the same objects while they say the same
   * (stable.ts), and TodayRowView is memoised on its row, so a row draws only when it is a new object. Counted here
   * by a memoised probe on the same props.
   */
  it("a minute tick with no word change draws no row; a push changing one task draws that row alone", () => {
    const draws = new Map<string, number>();
    const Counted = memo(function Counted({ row }: { row: TodayRow }) {
      draws.set(row.key, (draws.get(row.key) ?? 0) + 1);
      return null;
    });
    function Page({ env }: { env: TodayEnv }) {
      const answer = due.use(env);
      return (
        <>
          {(answer.rows ?? []).map((row) => (
            <Counted key={row.key} row={row} />
          ))}
        </>
      );
    }
    convex.answer("tasks:list", TASKS);
    const env = envNow();
    render(<Page env={env} />);
    expect([...draws]).toEqual([
      ["task:t1", 1],
      ["task:t2", 1],
    ]);
    // A minute goes by: "Nov 21" and "3:00 PM" read as they did.
    act(() => void vi.advanceTimersByTime(60_000));
    expect([...draws.values()]).toEqual([1, 1]);
    // A push: one task's title changed elsewhere.
    act(() => void convex.answer("tasks:list", [TASKS[0], { ...TASKS[1]!, title: "Order jerseys, size 12" }, TASKS[2]]));
    expect([...draws]).toEqual([
      ["task:t1", 1],
      ["task:t2", 2],
    ]);
  });

  it("reads every job's open tasks once and keeps today's", () => {
    convex.answer("tasks:list", TASKS);
    const env = envNow();
    const { result } = renderHook(() => due.use(env));
    expect(convex.reads.filter((r) => r.name === "tasks:list").map((r) => r.args)).toEqual([{}]);
    expect(result.current.rows!.map((r) => [r.key, r.when, r.late])).toEqual([
      ["task:t1", "Nov 21", true],
      ["task:t2", "3:00 PM", undefined],
    ]);
  });

  it("the tick completes the task through its job's host; the row leaves, and Undo reopens it and brings it back", async () => {
    convex.answer("tasks:list", TASKS);
    const env = envNow();
    const { result } = renderHook(() => due.use(env));
    // As the page does: the store holds what the source gives, so the row it takes off is one still given.
    putAnswer("due", result.current);
    const lead = rowOf(result.current.rows, "task:t1").lead;
    await act(async () => {
      if (lead?.kind === "tick") await lead.run();
    });
    // The task is the ref job's, which lives on the Mac: Done goes there, so a thread's link rides with it.
    expect(world.calls).toEqual([{ env: "mac", method: "work.tasks.done", params: { workspaceId: "mac-ref", taskId: "t1" } }]);
    expect(world.toasts.map((t) => t.line)).toEqual(["Marked done"]);
    expect(todayNow().leaving.has("task:t1")).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120);
    });
    expect(todayNow().leaving.has("task:t1")).toBe(false);
    expect(todayNow().closing.has("task:t1")).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180);
    });
    expect(todayNow().gone.has("task:t1")).toBe(true);
    await act(async () => {
      world.toasts[0]!.undo!();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(convex.writes).toEqual([{ name: "tasks:reopen", args: { id: "t1" } }]);
    expect(todayNow().gone.has("task:t1")).toBe(false);
  });

  it("a Done the host refuses says so and puts the row back, and the tick's run rejects so the box unticks", async () => {
    convex.answer("tasks:list", TASKS);
    world.fail.add("work.tasks.done");
    const env = envNow();
    const { result } = renderHook(() => due.use(env));
    const lead = rowOf(result.current.rows, "task:t2").lead;
    let failed = false;
    await act(async () => {
      if (lead?.kind === "tick") await lead.run().catch(() => (failed = true));
    });
    expect(failed).toBe(true);
    expect(world.toasts).toEqual([{ line: "Couldn't mark done", error: true }]);
    expect(todayNow().leaving.has("task:t2")).toBe(false);
    expect(todayNow().gone.has("task:t2")).toBe(false);
  });

  it("a task read through a sector's own session is written through it, and its Undo too: the first session lacks that sector", async () => {
    // The box's session covers purdue alone; ref's tasks are read on the Mac, through a session narrowed to ref.
    convex.answer("auth:caller", { sectors: ["purdue"] }).answer("tasks:list", []);
    const mac = new FakeConvex().answer("tasks:list", [{ _id: "t9", title: "Renew arbiter registration", sector: "ref", status: "todo", pinned: true }]);
    fakeSession("mac", mac, "ref");
    const env = envNow();
    const { result } = renderHook(() => due.use(env));
    await vi.waitFor(() => expect(result.current.rows?.map((r) => r.key)).toEqual(["task:t9"]));
    await act(async () => {
      await rowOf(result.current.rows, "task:t9").acts![0]!.run();
    });
    expect(mac.writes).toEqual([{ name: "tasks:snooze", args: { id: "t9", until: at(24, 9) } }]);
    expect(convex.writes).toEqual([]);
    await act(async () => {
      world.toasts[0]!.undo!();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mac.writes.at(-1)).toEqual({ name: "tasks:unsnooze", args: { id: "t9" } });
    expect(convex.writes).toEqual([]);
  });

  it("Tomorrow snoozes the task to the next morning in LifeOS, with Undo", async () => {
    convex.answer("tasks:list", TASKS);
    const env = envNow();
    const { result } = renderHook(() => due.use(env));
    await act(async () => {
      await rowOf(result.current.rows, "task:t2").acts![0]!.run();
    });
    expect(convex.writes).toEqual([{ name: "tasks:snooze", args: { id: "t2", until: at(24, 9) } }]);
    expect(world.toasts.map((t) => t.line)).toEqual(["Snoozed until tomorrow"]);
    expect(todayNow().leaving.has("task:t2")).toBe(true);
    await act(async () => {
      world.toasts[0]!.undo!();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(convex.writes.at(-1)).toEqual({ name: "tasks:unsnooze", args: { id: "t2" } });
    expect(todayNow().leaving.has("task:t2")).toBe(false);
  });

  it("the press opens the task's sheet in its job's Tasks view", () => {
    convex.answer("tasks:list", TASKS);
    const env = envNow();
    const { result } = renderHook(() => due.use(env));
    rowOf(result.current.rows, "task:t2").open();
    expect(workViewNow()).toEqual({ workspaceId: "box-purdue", view: "tasks", task: "t2" });
  });
});

describe("the waiting source", () => {
  const WAITS = [
    { _id: "m1", subject: "Sponsor deck", sector: "purdue", waiting: { since: at(17, 9), dueAt: at(20, 9), asked: false, to: [{ name: "Marcus Bell", address: "marcus@example.edu" }] } },
    { _id: "m2", subject: "Crew list", sector: "ref", waiting: { since: at(20, 14), dueAt: at(23, 9), asked: true, to: [{ address: "crew@example.com" }] } },
  ];

  it("reads one page of a hundred waits once for every job", () => {
    convex.answer("mailWaits:list", { page: WAITS, isDone: true, continueCursor: "" });
    const env = envNow();
    const { result } = renderHook(() => waiting.use(env));
    // One page: the same live query twice on one client is one subscription, and LifeOS said there is no more.
    expect([...new Set(convex.reads.filter((r) => r.name === "mailWaits:list").map((r) => JSON.stringify(r.args)))]).toEqual([JSON.stringify({ paginationOpts: { numItems: 100, cursor: null } })]);
    expect(result.current.rows!.map((r) => [r.title, r.when])).toEqual([
      ["Marcus Bell", "6 days"],
      ["crew@example.com", "3 days"],
    ]);
  });

  /** M2: the waits are ready after one answer, never a run of pages one after another. */
  it("is ready after one answer, though LifeOS says there is more past it; then it never says no one owes him", async () => {
    const elsewhere = Array.from({ length: 100 }, (_, i) => ({ ...WAITS[0]!, _id: `u${i}`, sector: "unify" }));
    convex.answer("mailWaits:list", { page: [WAITS[0], ...elsewhere], isDone: false, continueCursor: "c1" });
    const env = envNow();
    const { result } = renderHook(() => waiting.use(env));
    await vi.waitFor(() => expect(result.current.loading).toBeFalsy());
    expect([...new Set(convex.reads.filter((r) => r.name === "mailWaits:list").map((r) => (r.args.paginationOpts as { cursor: string | null }).cursor))]).toEqual([null]);
    expect(result.current.rows?.map((r) => r.key)).toEqual(["mail:m1"]);
    expect(result.current.away).toBe(true);
  });

  it("Nudge asks the job's host to start the drafting thread, then opens it", async () => {
    convex.answer("mailWaits:list", { page: WAITS });
    const env = envNow();
    shell.openWorkPlace(TODAY);
    const { result } = renderHook(() => waiting.use(env));
    await act(async () => {
      await rowOf(result.current.rows, "mail:m2").acts![0]!.run();
    });
    expect(world.calls).toEqual([{ env: "mac", method: "work.mail.nudge", params: { workspaceId: "mac-ref", threadId: "m2" } }]);
    expect(world.opened).toEqual(["thread-9"]);
    expect(shellStore.getState().workPlace).toBeNull();
    // A wait that left the row: nothing was dismissed.
    expect(convex.writes).toEqual([]);
  });

  it("a nudge the host refuses says why and opens nothing", async () => {
    convex.answer("mailWaits:list", { page: WAITS });
    world.fail.add("work.mail.nudge");
    const env = envNow();
    const { result } = renderHook(() => waiting.use(env));
    await act(async () => {
      await rowOf(result.current.rows, "mail:m1").acts![0]!.run();
    });
    expect(world.opened).toEqual([]);
    expect(world.toasts.at(-1)).toMatchObject({ line: "The nudge did not start", error: true });
  });

  it("Dismiss takes the wait off in LifeOS, fenced by when he wrote; Undo puts it back as it stood", async () => {
    convex.answer("mailWaits:list", { page: WAITS }).onWrite("mailWaits:dismiss", () => ({ state: "due", dueAt: at(20, 9), since: at(17, 9) }));
    const env = envNow();
    const { result } = renderHook(() => waiting.use(env));
    await act(async () => {
      await rowOf(result.current.rows, "mail:m1").acts![1]!.run();
    });
    expect(convex.writes).toEqual([{ name: "mailWaits:dismiss", args: { threadId: "m1", since: at(17, 9) } }]);
    expect(world.toasts.map((t) => t.line)).toEqual(["Dismissed"]);
    expect(todayNow().leaving.has("mail:m1")).toBe(true);
    await act(async () => {
      world.toasts[0]!.undo!();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(convex.writes.at(-1)).toEqual({ name: "mailWaits:putBack", args: { threadId: "m1", since: at(17, 9), state: "due", dueAt: at(20, 9) } });
    expect(todayNow().leaving.has("mail:m1")).toBe(false);
  });

  it("a Dismiss LifeOS refuses says so and puts the row back", async () => {
    convex.answer("mailWaits:list", { page: WAITS }).onWrite("mailWaits:dismiss", () => {
      throw new Error("stale");
    });
    const env = envNow();
    const { result } = renderHook(() => waiting.use(env));
    await act(async () => {
      await rowOf(result.current.rows, "mail:m1").acts![1]!.run()?.catch(() => {});
    });
    expect(world.toasts).toEqual([{ line: "Couldn't dismiss it", error: true }]);
    expect(todayNow().leaving.has("mail:m1")).toBe(false);
    expect(todayNow().gone.has("mail:m1")).toBe(false);
  });

  it("the press opens the mail in its job's Mail view", () => {
    convex.answer("mailWaits:list", { page: WAITS });
    const env = envNow();
    const { result } = renderHook(() => waiting.use(env));
    rowOf(result.current.rows, "mail:m2").open();
    expect(workViewNow()).toEqual({ workspaceId: "mac-ref", view: "mail", mail: "m2" });
    expect(projectStore.getState().projectCwd).toBe("/w/ref");
  });
});

describe("goTo and the page's own openers", () => {
  it("goTo closes Today, moves the window to the job's workspace and sets the view's target", () => {
    shell.openWorkPlace(TODAY);
    goTo(JOBS[0]!, { view: "tasks", task: "t2" });
    expect(shellStore.getState().workPlace).toBeNull();
    expect(projectStore.getState().projectCwd).toBe("/w/purdue");
    expect(workViewNow()).toEqual({ workspaceId: "box-purdue", view: "tasks", task: "t2" });
  });

  it("goTo enters the workspace as a press on its rail row does, where the window offers that, its view in the entry's own commit", () => {
    const entered: string[] = [];
    // The window's entry opens the job's saved view, then runs the page's own view after it, in one commit.
    workEnterPort.set((path, after) => {
      entered.push(path);
      openWorkView({ workspaceId: "mac-ref", view: "tasks" });
      after?.();
    });
    try {
      goTo(JOBS[1]!, { view: "mail", mail: "m2" });
      expect(entered).toEqual(["/w/ref"]);
      expect(workViewNow()).toEqual({ workspaceId: "mac-ref", view: "mail", mail: "m2" });
    } finally {
      workEnterPort.set(null);
    }
  });

  it("openToday opens the page; the key's toggle closes it when it is the page on screen", () => {
    shell.openWorkPlace(null);
    openToday();
    expect(shellStore.getState().workPlace).toBe("today");
    toggleToday();
    expect(shellStore.getState().workPlace).toBeNull();
    toggleToday();
    expect(shellStore.getState().workPlace).toBe("today");
    shell.openWorkPlace(null);
  });
});
