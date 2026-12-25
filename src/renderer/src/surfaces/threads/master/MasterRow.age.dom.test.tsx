// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row whose line is the thread's own status says when the thread
 * posted it in the lead column, on the sentence's own line (`[data-line-age]`,
 * rowBody.ts `statusWhen`), and the sentence alone in the thread's column; in
 * a pane under 28rem the age goes under the sentence instead
 * (`[data-line-age="under"]`). An amber fact or a slip stands under the
 * finish on the Done by edge, never on the sentence's line; the row's name
 * says all three to a reader. A line that says what the thread runs has no
 * time of its own, nor has a question, a cause or a landed row's summary.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
// Monday, December 7, 2026, 7:12 AM in America/Chicago.
const NOW = new Date(2026, 11, 7, 7, 12).getTime();
const MIN = 60_000;
const todos: BoardDigest["todos"] = [
  { content: "Write the rows", status: "completed" },
  { content: "Wire the board", status: "in_progress" },
  { content: "Prove it", status: "pending" },
];
type Over = Partial<Parameters<typeof MasterRowView>[0]>;
type Busy = NonNullable<typeof base.meta.busyWith>;
const row = (over: Over = {}) => render(<MasterRowView {...base} agents={null} now={NOW} {...over} />).container;
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
const chat = { ...base.meta, threadType: "chat" as const, statusDetail: undefined };
const build = { ...base.meta, threadType: "implementation" as const, statusDetail: undefined };
const saidAt = (at: number, state = "Two tests are left"): BoardDigest => ({ since: 0, state, stateAt: at });
const said = (minutes: number, state?: string): BoardDigest => saidAt(NOW - minutes * MIN, state);
/** The age in the lead column (its twin under the sentence is `[data-line-age="under"]`). */
const age = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-row-lead] [data-line-age]");
/** The count joins the sentence with no-break spaces, so "14 of 40" never breaks across lines. */
const NB = "\u00a0";
const sentence = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-row-said]");

afterEach(cleanup);

describe("a row's status time", () => {
  it("stands in the lead column on the sentence's line, the sentence alone in the thread's column with no comma", () => {
    const c = row({ meta: chat, digest: said(4) });
    const a = age(c)!;
    expect(a.textContent).toBe("4 min ago");
    // After the glyphs, on its own line of the lead column.
    expect(a.previousElementSibling!.hasAttribute("data-row-glyph")).toBe(true);
    expect(classes(a)).toEqual(expect.arrayContaining(["basis-full", "truncate", "text-muted-foreground", "tabular-nums"]));
    expect(a.getAttribute("aria-hidden")).toBe("true");
    const status = c.querySelector<HTMLElement>("[data-row-status]")!;
    expect(status.textContent).toBe("Two tests are left");
    expect(status.contains(a)).toBe(false);
    expect(c.querySelector("[data-line-fact]")).toBeNull();
    // Under 28rem the lead column is the glyph's alone: the age goes under the sentence, on its edge.
    expect(classes(a)).toContain("@max-[28rem]:hidden");
    const under = c.querySelector('[data-line-age="under"]')!;
    expect(under.textContent).toBe("4 min ago");
    expect(status.nextElementSibling).toBe(under);
    expect(classes(under)).toEqual(expect.arrayContaining(["hidden", "@max-[28rem]:block"]));
  });

  it("keeps a status and its time under the open task list though the task in hand has the same words", () => {
    const c = row({ tasksOpen: true, meta: build, digest: { ...said(4, "Wire the board"), todos } });
    expect(sentence(c)?.textContent).toBe("Wire the board");
    expect(age(c)?.textContent).toBe("4 min ago");
    cleanup();
    // The task in hand alone is said by the open list's running row, not twice.
    const task = row({ tasksOpen: true, meta: build, digest: { since: 0, todos } });
    expect(sentence(task)).toBeNull();
  });

  it("keeps a run line's count though the host wrote the line with a full stop", () => {
    const busy = { line: "Running the sign-in tests.", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0 } });
    expect(c.querySelector("[data-row-status]")!.textContent).toBe(`Running the sign-in tests, 14${NB}of${NB}40`);
  });

  it("takes no fact of the command when the status and the line it runs say the same words", () => {
    const busy = { line: "Running the tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0, state: "Running the tests", stateAt: NOW - 20_000 } });
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Running the tests");
    expect(age(c)!.textContent).toBe("just now");
    expect(c.querySelector("[data-line-fact]")).toBeNull();
  });

  it("is not shown on a paused thread's task though its status says the same words, nor on a master's last words", () => {
    const paused = row({ meta: { ...build, status: "paused" }, digest: { ...said(4, "Wire the board"), todos } });
    expect(paused.querySelector("[data-row-status]")!.textContent).toContain("Wire the board");
    expect(age(paused)).toBeNull();
    cleanup();
    // A master with no status of its own says its last words, which no status time is about.
    const master = row({ meta: { ...chat, isMaster: true }, digest: { since: 0, last: "Starting the three threads", stateAt: NOW - 4 * MIN } });
    expect(master.querySelector("[data-row-status]")!.textContent).toBe("Starting the three threads");
    expect(age(master)).toBeNull();
    cleanup();
    // One that posted a status says its time, as any thread does.
    expect(age(row({ meta: { ...chat, isMaster: true }, digest: said(4) }))!.textContent).toBe("4 min ago");
  });

  it("is shown on a row whose host is away: when it was posted is still true", () => {
    const c = row({ meta: chat, digest: said(4), host: { id: "mac", name: "This Mac", offline: true } });
    expect(age(c)!.textContent).toBe("4 min ago");
  });

  it("is not shown on a status with no time from its host, without a clock, or on a row that is not at work", () => {
    for (const over of [
      { meta: chat, digest: { since: 0, state: "Two tests are left" } },
      { now: 0, meta: chat, digest: said(4) },
      { group: "needs", meta: { ...chat, status: "waiting" }, digest: { ...said(4), question: "Ship it tonight?" } },
      { group: "needs", meta: { ...chat, status: "paused" }, digest: said(4) },
      { group: "waiting", dense: true, meta: { ...chat, status: "queued", activity: "Queued for a free slot" }, digest: said(4) },
      { group: "landed", dense: true, meta: { ...chat, threadType: "research", status: "idle" }, digest: said(4) },
    ] as Over[]) {
      const c = row(over);
      expect(c.querySelector("[data-line-age]")).toBeNull();
      cleanup();
    }
  });

  it("ticks with the board's clock", () => {
    const digest = said(4);
    const first = render(<MasterRowView {...base} agents={null} meta={chat} digest={digest} now={NOW} />);
    expect(age(first.container)!.textContent).toBe("4 min ago");
    first.rerender(<MasterRowView {...base} agents={null} meta={chat} digest={digest} now={NOW + MIN} />);
    expect(age(first.container)!.textContent).toBe("5 min ago");
    // Past the hour it turns to the clock time.
    first.rerender(<MasterRowView {...base} agents={null} meta={chat} digest={digest} now={NOW + 60 * MIN} />);
    expect(age(first.container)!.textContent).toBe("7:08 AM");
  });
});
