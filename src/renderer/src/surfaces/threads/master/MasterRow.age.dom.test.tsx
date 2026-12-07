// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row whose line is the thread's own status says when the thread
 * posted it, first, in a quiet column of its own (`[data-line-age]`,
 * rowBody.ts `statusWhen`), then the sentence alone. An amber fact or a
 * slip stands apart at the end of the row's second line, with no comma; the
 * row's name says all three to a reader. A line that says what the thread
 * runs has no time of its own, nor has a question, a cause or a landed
 * row's summary.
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
const QUIET = { line: "Running the upload test", since: NOW - 30 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } as Busy;
const age = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-line-age]");
/** The status line under the bar: the one that holds the status's words. */
const barStatus = (c: HTMLElement) => c.querySelector("[data-bar-aside]")!.closest<HTMLElement>("[data-row-status]")!;
const NARROW_END = ["@max-[32rem]:order-last", "@max-[32rem]:basis-full", "@max-[32rem]:justify-end"];

afterEach(cleanup);

describe("a row's status time", () => {
  it("says when the status was posted, at each age", () => {
    const words = (at: number) => age(row({ meta: chat, digest: saidAt(at) }))?.textContent;
    const cases: [number, string][] = [
      [NOW - 20_000, "just now"],
      [NOW - 4 * MIN, "4 min ago"],
      [NOW - 59 * MIN, "59 min ago"],
      // Past an hour, today: its clock time.
      [NOW - 125 * MIN, "5:07 AM"],
      [new Date(2026, 11, 6, 22, 41).getTime(), "Yesterday"],
      // Inside a week: the short weekday.
      [new Date(2026, 11, 5, 15, 0).getTime(), "Sat"],
      // Before that: the day alone.
      [new Date(2026, 10, 28, 9, 0).getTime(), "Nov 28"],
      // A host whose clock runs ahead: just now.
      [NOW + 5 * MIN, "just now"],
    ];
    for (const [at, expected] of cases) {
      expect(words(at)).toBe(expected);
      cleanup();
    }
  });

  it("stands first on a row with no bar, in its own column, then the sentence alone with no comma", () => {
    const c = row({ meta: chat, digest: said(4) });
    const status = c.querySelector<HTMLElement>("[data-row-status]")!;
    const a = age(c)!;
    expect(status.firstElementChild).toBe(a);
    expect(a.textContent).toBe("4 min ago");
    expect(status.textContent).toBe("4 min agoTwo tests are left");
    expect(status.textContent).not.toContain(",");
    // A column that never wraps or gives way, muted, and the eye's alone.
    expect(classes(a)).toEqual(expect.arrayContaining(["w-[72px]", "shrink-0", "truncate", "text-muted-foreground"]));
    expect(a.getAttribute("aria-hidden")).toBe("true");
    // Beside the column the status wraps whole in a narrow pane.
    expect(classes(status.querySelector("[aria-label]"))).toEqual(expect.arrayContaining(["@max-[32rem]:**:data-[slot=status-detail]:line-clamp-4", "@max-[32rem]:**:data-[slot=status-detail]:whitespace-normal"]));
    expect(c.querySelector("[data-line-fact]")).toBeNull();
  });

  it("stands first on the status line under the task bar", () => {
    const c = row({ meta: build, digest: { ...said(125, "Wiring the board"), todos } });
    const status = barStatus(c);
    expect(status.firstElementChild).toBe(age(c));
    expect(age(c)!.textContent).toBe("5:07 AM");
    const words = c.querySelector("[data-bar-aside]")!;
    expect(words.textContent).toBe("Wiring the board");
    expect(classes(words)).toEqual(expect.arrayContaining(["@max-[32rem]:line-clamp-4", "@max-[32rem]:whitespace-normal", "@max-[32rem]:[overflow-wrap:anywhere]"]));
  });

  it("stays muted on a status he has not seen, whose words read in the foreground", () => {
    const c = row({ newLine: true, meta: build, digest: { ...said(0, "Wiring the board"), todos } });
    expect(classes(c.querySelector("[data-bar-aside]"))).toContain("text-foreground");
    expect(age(c)!.textContent).toBe("just now");
    expect(classes(age(c))).toContain("text-muted-foreground");
    expect(classes(age(c))).not.toContain("text-foreground");
  });

  it("leaves the amber fact apart at the end of the bar's line, with no comma", () => {
    const c = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    const fact = c.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(fact.textContent).toBe("no output for 11m");
    expect(fact.getAttribute("data-quiet")).toBe("true");
    expect(classes(fact)).toContain("text-warning");
    expect(c.querySelector("[data-bar-line]")!.lastElementChild).toBe(fact.parentElement);
    expect(classes(fact.parentElement)).toContain("ms-auto");
    // Not on the status's line: that line is its time and the sentence.
    expect(barStatus(c).querySelector("[data-line-fact]")).toBeNull();
    expect(barStatus(c).textContent).toBe("7 min agoWiring the board");
  });

  it("leaves the amber fact apart at the end of a row with no bar, on a line of its own in a narrow pane", () => {
    const c = row({ meta: { ...chat, busyWith: QUIET }, digest: said(7, "Large files stall") });
    const status = c.querySelector<HTMLElement>("[data-row-status]")!;
    const fact = c.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(fact.textContent).toBe("no output for 11m");
    expect(fact.getAttribute("data-quiet")).toBe("true");
    expect(classes(fact)).toContain("text-warning");
    expect(fact.getAttribute("aria-hidden")).toBe("true");
    const wrapper = fact.parentElement!;
    expect(status.lastElementChild).toBe(wrapper);
    expect(classes(wrapper)).toEqual(expect.arrayContaining(NARROW_END));
    expect(status.firstElementChild).toBe(age(c));
    expect(status.textContent).toBe("7 min agoLarge files stallno output for 11m");
    cleanup();
    // Beside a line with no time too: an amber fact never squeezes the words in a narrow pane.
    const untimed = row({ meta: { ...chat, busyWith: QUIET }, digest: { since: 0 } });
    expect(untimed.querySelector("[data-row-status] [data-slot=status-detail]")?.textContent).toBe("Running the upload test");
    expect(classes(untimed.querySelector("[data-line-fact]")!.parentElement)).toEqual(expect.arrayContaining(NARROW_END));
  });

  it("stands after the tally, at the line's very end under the clock, on a row with no bar that has tasks", () => {
    const c = row({ meta: { ...chat, busyWith: QUIET }, digest: { ...said(7, "Large files stall"), todos } });
    const status = c.querySelector<HTMLElement>("[data-row-status]")!;
    const tally = status.querySelector("[data-tally]")!;
    const wrapper = status.querySelector("[data-line-fact]")!.parentElement!;
    expect(tally.textContent).toBe("1/3");
    expect(tally.nextElementSibling).toBe(wrapper);
    expect(status.lastElementChild).toBe(wrapper);
  });

  it("keeps a status and its time under the open task list though the task in hand has the same words", () => {
    const c = row({ tasksOpen: true, meta: build, digest: { ...said(4, "Wire the board"), todos } });
    expect(c.querySelector("[data-bar-aside]")?.textContent).toBe("Wire the board");
    expect(age(c)?.textContent).toBe("4 min ago");
    cleanup();
    // The task in hand alone is said by the open list's running row, not twice.
    const task = row({ tasksOpen: true, meta: build, digest: { since: 0, todos } });
    expect(task.querySelector("[data-bar-aside]")).toBeNull();
  });

  it("keeps a run line's count though the host wrote the line with a full stop", () => {
    const busy = { line: "Running the sign-in tests.", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0 } });
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Running the sign-in tests, 14 of 40");
  });

  it("names a bar row's status once for a reader: the glyph's label, with the words on screen hidden from one", () => {
    const c = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    expect(barStatus(c).getAttribute("aria-hidden")).toBe("true");
    expect(c.querySelectorAll('[aria-label*="Wiring the board"]')).toHaveLength(1);
  });

  it("is said to a reader after the status, then the fact", () => {
    const plain = row({ meta: chat, digest: said(4) });
    expect(plain.querySelector("[data-row-status] [aria-label]")?.getAttribute("aria-label")).toBe("Working: Two tests are left, 4 min ago");
    cleanup();
    const quiet = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    expect(quiet.querySelector('[aria-label$=", no output for 11m"]')?.getAttribute("aria-label")).toMatch(/Wiring the board, 7 min ago, no output for 11m$/);
  });

  it("is not shown where the line is what the thread runs: that line keeps its count or last output after a comma", () => {
    const busy = { line: "Running the sign-in tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 4 * MIN } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0, stateAt: NOW - 9 * MIN } });
    expect(c.querySelector('[data-slot="status-detail"]')?.textContent).toBe("Running the sign-in tests");
    expect(age(c)).toBeNull();
    expect(c.querySelector("[data-line-fact]")?.textContent).toBe(", last output 4m ago");
  });

  it("takes no fact of the command when the status and the line it runs say the same words", () => {
    const busy = { line: "Running the tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0, state: "Running the tests", stateAt: NOW - 20_000 } });
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("just nowRunning the tests");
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
      expect(age(c)).toBeNull();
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
