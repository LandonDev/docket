// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row whose line is the thread's own status says how long ago
 * the thread posted it, in the head's words for an age (boardModel.ts
 * `ageWords`, `[data-line-age]`): after
 * the line and the row's fact, muted, never cut. A line that says what the
 * thread runs has no age of its own, nor has a question, a cause or a
 * landed row's summary.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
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
const said = (minutes: number, state = "Two tests are left"): BoardDigest => ({ since: 0, state, stateAt: NOW - minutes * MIN });
const QUIET = { line: "Running the upload test", since: NOW - 30 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } as Busy;
const age = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-line-age]");

afterEach(cleanup);

describe("a row's status age", () => {
  it("follows the thread's own status after a comma, muted, and takes no room from the line's end", () => {
    const c = row({ meta: chat, digest: said(4) });
    const a = age(c)!;
    expect(a.textContent).toBe(", 4 min ago");
    // The sentence gives way, never the age, which never breaks inside; a spacer keeps the line's end free.
    const end = a.parentElement!;
    expect(classes(a)).toContain("whitespace-nowrap");
    expect(classes(end)).toEqual(expect.arrayContaining(["shrink-0", "-ms-2", "text-muted-foreground", "@max-[32rem]:basis-full"]));
    expect(end.getAttribute("aria-hidden")).toBe("true");
    expect(classes(end.nextElementSibling)).toContain("flex-1");
    expect(classes(c.querySelector("[data-slot=status-mark]")!.closest("[aria-label]"))).not.toContain("flex-1");
    // No fact of the command is claimed.
    expect(c.querySelector("[data-line-fact]")).toBeNull();
    // On a line of its own in a narrow pane it needs no comma.
    expect(classes(a.firstElementChild)).toContain("@max-[32rem]:hidden");
  });

  it("stands under the task bar at the line's end", () => {
    const c = row({ meta: build, digest: { ...said(125, "Wiring the board"), todos } });
    expect(c.querySelector("[data-bar-aside]")?.textContent).toBe("Wiring the board");
    const a = age(c)!;
    expect(a.textContent).toBe(", 2 hr 5 min ago");
    expect(a.closest("[data-row-status]")!.lastElementChild).toBe(a.parentElement);
  });

  it("stays muted on a status he has not seen, whose words read in the foreground", () => {
    const c = row({ newLine: true, meta: build, digest: { ...said(0, "Wiring the board"), todos } });
    expect(classes(c.querySelector("[data-bar-aside]"))).toContain("text-foreground");
    expect(age(c)!.textContent).toBe(", just now");
    expect(classes(age(c)!.parentElement)).toContain("text-muted-foreground");
    expect(age(c)!.className).not.toMatch(/text-foreground|warning/);
  });

  it("comes after the amber fact, in its own muted ink, and keeps its comma in a narrow pane", () => {
    const c = row({ meta: { ...chat, busyWith: QUIET }, digest: said(7, "Large files stall") });
    // The fact's own mark holds the fact alone; the age is its next sibling, outside the amber.
    const fact = c.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(fact.textContent).toBe(", no output for 11m");
    expect(fact.getAttribute("data-quiet")).toBe("true");
    expect(classes(fact)).toContain("text-warning");
    const a = age(c)!;
    expect(fact.nextElementSibling).toBe(a);
    expect(a.closest("[data-quiet]")).toBeNull();
    expect(classes(a.parentElement)).toContain("text-muted-foreground");
    expect(a.parentElement!.textContent).toBe(", no output for 11m, 7 min ago");
    expect(classes(a.firstElementChild)).not.toContain("@max-[32rem]:hidden");
  });

  it("is said to a reader after the status and its fact", () => {
    const plain = row({ meta: chat, digest: said(4) });
    expect(plain.querySelector("[data-row-status] [aria-label]")?.getAttribute("aria-label")).toBe("Working: Two tests are left, 4 min ago");
    cleanup();
    const quiet = row({ meta: { ...build, busyWith: QUIET }, digest: { ...said(7, "Wiring the board"), todos } });
    expect(quiet.querySelector('[aria-label$=", 7 min ago"]')?.getAttribute("aria-label")).toMatch(/Wiring the board, no output for 11m, 7 min ago$/);
  });

  it("is not shown where the line is what the thread runs: that line's own fact says its age", () => {
    const busy = { line: "Running the sign-in tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 4 * MIN } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0, stateAt: NOW - 9 * MIN } });
    expect(c.querySelector('[data-slot="status-detail"]')?.textContent).toBe("Running the sign-in tests");
    expect(age(c)).toBeNull();
    expect(c.querySelector("[data-line-fact]")?.textContent).toBe(", last output 4m ago");
  });

  it("takes no fact of the command when the status and the line it runs say the same words", () => {
    const busy = { line: "Running the tests", since: NOW - 30 * MIN, item: "t1", lastOutputAt: NOW - 20_000 } as Busy;
    const c = row({ meta: { ...chat, busyWith: busy }, digest: { since: 0, state: "Running the tests", stateAt: NOW - 20_000 } });
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Running the tests, just now");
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
    // One that posted a status says its age, as any thread does.
    expect(age(row({ meta: { ...chat, isMaster: true }, digest: said(4) }))!.textContent).toBe(", 4 min ago");
  });

  it("is shown on a row whose host is away: when it was posted is still true", () => {
    const c = row({ meta: chat, digest: said(4), host: { id: "mac", name: "This Mac", offline: true } });
    expect(age(c)!.textContent).toBe(", 4 min ago");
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
    expect(age(first.container)!.textContent).toBe(", 4 min ago");
    first.rerender(<MasterRowView {...base} agents={null} meta={chat} digest={digest} now={NOW + MIN} />);
    expect(age(first.container)!.textContent).toBe(", 5 min ago");
  });

  it("says a status stamped by a host whose clock runs ahead as just now", () => {
    expect(age(row({ meta: chat, digest: said(-5) }))!.textContent).toBe(", just now");
  });
});
