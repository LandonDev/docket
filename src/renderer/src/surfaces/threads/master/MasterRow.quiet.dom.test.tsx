// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row's facts of what its thread runs (rowBody.ts `rowFacts`): the
 * amber one, when it has gone quiet too long (`[data-line-fact][data-quiet]`),
 * stands under the finish on the Done by edge whichever line the row shows; a
 * count or the last output joins the line of what it runs as one text, only
 * when that line is the row's. A thread busy without talking says its whole
 * line with no "Watching" before it.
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
const busyWith = (line: string, over: Partial<Busy> = {}) => ({ line, since: NOW - 30 * MIN, item: "t1", ...over }) as Busy;
const QUIET = { quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN };
const COUNTING = { lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } };
const chat = (busy: Busy) => ({ ...base.meta, threadType: "chat" as const, statusDetail: undefined, busyWith: busy });
/** The count joins the sentence with no-break spaces, so "14 of 40" never breaks across lines. */
const NB = "\u00a0";
const fact = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-line-fact]");

afterEach(cleanup);

describe("the row's fact", () => {
  it("a row whose line is the busy line says the count with its words, one text, nothing apart", () => {
    const c = row({ meta: chat(busyWith("Running the sign-in tests", COUNTING)), digest: { since: 0 } });
    const said = c.querySelector("[data-row-said]")!;
    expect(said.textContent).toBe(`Running the sign-in tests, 14${NB}of${NB}40`);
    expect(said.children).toHaveLength(0);
    expect(fact(c)).toBeNull();
    expect(c.querySelector("[data-line-age]")).toBeNull();
  });

  it("a row with its own status and a fresh count says no count", () => {
    const c = row({ meta: chat(busyWith("Running the sign-in tests", COUNTING)), digest: { since: 0, state: "Two tests are left" } });
    expect(c.querySelector("[data-row-said]")?.textContent).toBe("Two tests are left");
    expect(c.textContent).not.toMatch(/14\sof\s40/);
    expect(fact(c)).toBeNull();
  });

  it("a quiet row says the amber fact under the finish, with its own status or with the busy line, and never on the line", () => {
    for (const digest of [{ since: 0, state: "Large files stall" }, { since: 0 }] as BoardDigest[]) {
      const c = row({ meta: chat(busyWith("Running the upload test", QUIET)), digest });
      const f = fact(c)!;
      expect(f.textContent).toBe("no output for 11m");
      expect(c.querySelector("[data-due-cell]")!.lastElementChild).toBe(f);
      expect(f.getAttribute("data-quiet")).toBe("true");
      expect(classes(f)).toContain("text-warning");
      expect(c.querySelector("[data-row-status]")!.textContent).not.toContain("no output");
      expect(c.querySelector("[data-row-status]")!.textContent).not.toContain(",");
      cleanup();
    }
  });

  it("on a row with a task bar stands under the finish too, the sentence alone in the thread's column", () => {
    // The host's percent, so the Done column holds the figure and the bar as well as the press.
    const eta = { at: NOW + 40 * MIN, low: NOW, high: NOW + 80 * MIN, asOf: NOW, basis: { from: "history" as const, samples: 9 }, progress: { worked: 41 * 36_000, total: 3_600_000, rate: 0 } };
    const c = row({ due: true, clock: "7:52 AM", meta: { ...base.meta, threadType: "implementation", statusDetail: undefined, busyWith: busyWith("Running the upload test", QUIET) }, digest: { since: 0, todos, state: "Wiring the board", eta } });
    expect(c.querySelector('[data-done=""] [data-bar]')).not.toBeNull();
    expect(c.querySelector('[data-done=""] [data-task-press]')).not.toBeNull();
    const f = fact(c)!;
    expect(f.closest("[data-due-cell]")).not.toBeNull();
    expect(c.querySelector('[data-done=""]')!.contains(f)).toBe(false);
    expect(f.hasAttribute("data-quiet")).toBe(true);
    expect(f.textContent).toBe("no output for 11m");
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Wiring the board");
  });

  it("is said to a screen reader after the row's status", () => {
    const plain = row({ meta: chat(busyWith("Running the sign-in tests", COUNTING)), digest: { since: 0 } });
    expect(plain.querySelector('[aria-label$=", 14 of 40"]')?.getAttribute("aria-label")).toMatch(/Running the sign-in tests, 14 of 40$/);
    cleanup();
    const bar = row({ meta: { ...base.meta, threadType: "implementation", statusDetail: undefined, busyWith: busyWith("Running the upload test", QUIET) }, digest: { since: 0, todos, state: "Wiring the board" } });
    expect(bar.querySelector('[aria-label$=", no output for 11m"]')?.getAttribute("aria-label")).toMatch(/Wiring the board, no output for 11m$/);
  });

  it("is drawn on no Landed row, no Waiting row without a finish, no Waiting row that is not dense, and not without a clock", () => {
    const meta = chat(busyWith("Running the upload test", QUIET));
    for (const over of [
      { group: "waiting", dense: true, meta: { ...meta, status: "queued", activity: "Queued for a free slot" } },
      { group: "landed", dense: true, meta: { ...meta, status: "idle" } },
      { group: "waiting", meta: { ...meta, status: "queued" } },
      { now: 0, meta },
    ] as Over[]) {
      const c = row({ digest: { since: 0 }, ...over });
      expect(fact(c)).toBeNull();
      cleanup();
    }
  });

  it("is drawn on a dense Waiting row whose clock is its finish, under the clock", () => {
    const meta = chat(busyWith("Running the upload test", QUIET));
    const c = row({ group: "waiting", dense: true, due: true, clock: "7:40 AM", meta: { ...meta, status: "queued", activity: "Queued for a free slot" }, digest: { since: 0 } });
    expect(fact(c)?.textContent).toBe("no output for 11m");
    expect(fact(c)!.previousElementSibling!.hasAttribute("data-clock")).toBe(true);
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Waiting for a free slot");
  });
});

describe("a row busy without talking", () => {
  it("reads the line it runs with no Watching before it, and its status's name is that line", () => {
    const c = row({ now: 0, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Running the whole suite") }, digest: { since: 0 } });
    const status = c.querySelector("[data-row-status]")!;
    expect(status.querySelector("[data-slot=status-word]")).toBeNull();
    expect(status.textContent).toBe("Running the whole suite");
    expect(c.textContent).not.toContain("Watching");
    expect(status.getAttribute("aria-label")).toBe("Running the whole suite");
  });

  it("with live agent lines under it, drops a busy line (the lines say it) but keeps the thread's own status", () => {
    const agents = { lines: [{ id: "a1", environmentId: "local", title: "Rail rows", state: "working" as const, detail: "Editing Rail.tsx", agentType: null, threadType: null }], more: 0, moreWaiting: 0, done: 0 } as unknown as Parameters<typeof MasterRowView>[0]["agents"];
    const busy = row({ agents, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Waiting on Rail rows") }, digest: { since: 0 } });
    expect(busy.querySelector("[data-row-status]")!.textContent).toBe("");
    cleanup();
    const own = row({ agents, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Waiting on Rail rows") }, digest: { since: 0, state: "Two rows are left to wire" } });
    expect(own.querySelector("[data-row-status] [data-row-said]")?.textContent).toBe("Two rows are left to wire");
  });
});
