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
const QUIET = { line: "Running the upload test", since: NOW - 30 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } as Busy;
/** The age in the lead column (its twin under the sentence is `[data-line-age="under"]`). */
const age = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-row-lead] [data-line-age]");
/** The count joins the sentence with no-break spaces, so "14 of 40" never breaks across lines. */
const NB = "\u00a0";
const sentence = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-row-said]");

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

  it("stands in the lead column on a bar row too, the sentence whole in up to four lines at every width", () => {
    const c = row({ meta: build, digest: { ...said(125, "Wiring the board"), todos } });
    expect(age(c)!.textContent).toBe("5:07 AM");
    const words = sentence(c)!;
    expect(words.textContent).toBe("Wiring the board");
    expect(classes(words)).toEqual(expect.arrayContaining(["line-clamp-4", "[overflow-wrap:anywhere]"]));
    expect(classes(words).some((x) => x.includes("line-clamp-2"))).toBe(false);
  });

  it("stays muted on a status he has not seen, whose words read in the foreground", () => {
    const c = row({ newLine: true, meta: build, digest: { ...said(0, "Wiring the board"), todos } });
    expect(classes(sentence(c))).toContain("text-foreground");
    expect(age(c)!.textContent).toBe("just now");
    expect(classes(age(c))).toContain("text-muted-foreground");
    expect(classes(age(c))).not.toContain("text-foreground");
  });

  it("leaves the amber fact under the finish on a bar row, off the sentence's line", () => {
    const c = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    const fact = c.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(fact.textContent).toBe("no output for 11m");
    expect(fact.getAttribute("data-quiet")).toBe("true");
    expect(classes(fact)).toContain("text-warning");
    const cell = c.querySelector("[data-due-cell]")!;
    expect(cell.lastElementChild).toBe(fact);
    expect(cell.firstElementChild!.hasAttribute("data-clock")).toBe(true);
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Wiring the board");
  });

  it("leaves the amber fact under the finish on a row with no bar, whether its line has a time or not", () => {
    const c = row({ meta: { ...chat, busyWith: QUIET }, digest: said(7, "Large files stall") });
    const fact = c.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(fact.textContent).toBe("no output for 11m");
    expect(fact.getAttribute("aria-hidden")).toBe("true");
    expect(fact.closest("[data-due-cell]")).not.toBeNull();
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Large files stall");
    expect(age(c)!.textContent).toBe("7 min ago");
    cleanup();
    // Beside a line with no time too: what it runs, alone, and the amber fact in its own place.
    const untimed = row({ meta: { ...chat, busyWith: QUIET }, digest: { since: 0 } });
    expect(sentence(untimed)?.textContent).toBe("Running the upload test");
    expect(untimed.querySelector("[data-line-fact]")!.closest("[data-due-cell]")).not.toBeNull();
  });

  it("each in its own column on a row with no bar that has tasks: the age in the lead, the tally in Done, the fact in Done by", () => {
    const c = row({ meta: { ...chat, busyWith: QUIET }, digest: { ...said(7, "Large files stall"), todos } });
    expect(c.querySelector('[data-tally=""]')!.textContent).toBe("1 of 3 tasks");
    expect(c.querySelector("[data-row-status] [data-tally], [data-row-status] [data-line-fact]")).toBeNull();
    expect(c.querySelector("[data-due-cell] [data-line-fact]")).not.toBeNull();
    expect(age(c)!.textContent).toBe("7 min ago");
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

  it("names a bar row's status for a reader on the glyph, with its time and the fact", () => {
    const c = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    expect(c.querySelectorAll('[aria-label*="Wiring the board"]')).toHaveLength(1);
    expect(c.querySelector("[data-row-glyph] [aria-label]")?.getAttribute("aria-label")).toBe("Working: Wiring the board, 7 min ago, no output for 11m");
  });

  it("is said to a reader after the status, then the fact", () => {
    const plain = row({ meta: chat, digest: said(4) });
    expect(plain.querySelector("[data-row-status]")?.getAttribute("aria-label")).toBe("Working: Two tests are left, 4 min ago");
    cleanup();
    const quiet = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    expect(quiet.querySelector('[aria-label$=", no output for 11m"]')?.getAttribute("aria-label")).toMatch(/Wiring the board, 7 min ago, no output for 11m$/);
  });

  it("is not shown where the line is what the thread runs: that line keeps its last output after a comma, as one text", () => {
    const busy = { line: "Running the sign-in tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 4 * MIN } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0, stateAt: NOW - 9 * MIN } });
    expect(sentence(c)?.textContent).toBe(`Running the sign-in tests, last${NB}output${NB}4m${NB}ago`);
    expect(age(c)).toBeNull();
    expect(c.querySelector("[data-line-fact]")).toBeNull();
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
