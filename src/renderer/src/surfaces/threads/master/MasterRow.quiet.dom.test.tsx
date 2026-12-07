// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row says one fact of what its thread runs after its line
 * (rowBody.ts `rowFact`, `[data-line-fact]`): amber when it has gone quiet
 * too long (`data-quiet`), whichever line the row shows; a count or the last
 * output, muted, only when the line is the busy line. A thread busy without
 * talking says its whole line with no "Watching" before it.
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
const fact = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-line-fact]");

afterEach(cleanup);

describe("the row's fact", () => {
  it("a row whose line is the busy line shows the muted count after its words, the line's end kept free", () => {
    const c = row({ meta: chat(busyWith("Running the sign-in tests", COUNTING)), digest: { since: 0 } });
    const f = fact(c)!;
    // One comma sentence with the line of what the thread runs: the comma muted, the count hugging the words.
    expect(f.textContent).toBe(", 14 of 40");
    expect(f.firstElementChild?.textContent).toBe(", ");
    expect(classes(f)).toContain("-ms-2");
    expect(f.hasAttribute("data-quiet")).toBe(false);
    expect(classes(f)).toContain("text-muted-foreground");
    // The fact follows the line's words, which no longer stretch; a spacer takes the rest of the line.
    const line = c.querySelector("[data-row-status]")!;
    const mark = line.querySelector("[data-slot=status-mark]")!.closest("[aria-label]")!;
    expect(classes(mark)).not.toContain("flex-1");
    expect(classes(f.nextElementSibling)).toContain("flex-1");
    expect(c.querySelector("[data-line-age]")).toBeNull();
  });

  it("a row with its own status and a fresh count shows no fact", () => {
    const c = row({ meta: chat(busyWith("Running the sign-in tests", COUNTING)), digest: { since: 0, state: "Two tests are left" } });
    expect(c.querySelector('[data-slot="status-detail"]')?.textContent).toBe("Two tests are left");
    expect(fact(c)).toBeNull();
  });

  it("a quiet row shows the amber fact apart, with no comma, with its own status or with the busy line", () => {
    for (const digest of [{ since: 0, state: "Large files stall" }, { since: 0 }] as BoardDigest[]) {
      const c = row({ meta: chat(busyWith("Running the upload test", QUIET)), digest });
      const f = fact(c)!;
      expect(f.textContent).toBe("no output for 11m");
      // At the end of the row's line, after its words.
      expect(c.querySelector("[data-row-status]")!.lastElementChild).toBe(f.parentElement);
      expect(f.getAttribute("data-quiet")).toBe("true");
      expect(classes(f)).toContain("text-warning");
      cleanup();
    }
  });

  it("ends the bar's line on a row with a task bar, the status line under it the sentence alone", () => {
    const c = row({ meta: { ...base.meta, threadType: "implementation", statusDetail: undefined, busyWith: busyWith("Running the upload test", QUIET) }, digest: { since: 0, todos, state: "Wiring the board" } });
    expect(c.querySelector("[data-task-bar]")).not.toBeNull();
    const f = fact(c)!;
    // At the bar line's end, pushed there by its own wrapper.
    expect(c.querySelector("[data-bar-line]")!.lastElementChild).toBe(f.parentElement);
    expect((f.parentElement!.getAttribute("class") ?? "").split(/\s+/)).toContain("ms-auto");
    expect(f.hasAttribute("data-quiet")).toBe(true);
    expect(f.textContent).toBe("no output for 11m");
    expect(c.querySelector("[data-bar-aside]")!.closest("[data-row-status]")!.textContent).toBe("Wiring the board");
  });

  it("is said to a screen reader after the row's status", () => {
    const plain = row({ meta: chat(busyWith("Running the sign-in tests", COUNTING)), digest: { since: 0 } });
    expect(plain.querySelector('[aria-label$=", 14 of 40"]')?.getAttribute("aria-label")).toMatch(/Running the sign-in tests, 14 of 40$/);
    cleanup();
    const bar = row({ meta: { ...base.meta, threadType: "implementation", statusDetail: undefined, busyWith: busyWith("Running the upload test", QUIET) }, digest: { since: 0, todos, state: "Wiring the board" } });
    expect(bar.querySelector('[aria-label$=", no output for 11m"]')?.getAttribute("aria-label")).toMatch(/Wiring the board, no output for 11m$/);
  });

  it("is drawn on no dense row, no Waiting or Landed row, and not without a clock", () => {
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
});

describe("a row busy without talking", () => {
  it("reads the line it runs with no Watching before it, and its status's name is that line", () => {
    const c = row({ now: 0, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Running the whole suite") }, digest: { since: 0 } });
    const status = c.querySelector("[data-row-status]")!;
    expect(status.querySelector("[data-slot=status-word]")).toBeNull();
    expect(status.textContent).toBe("Running the whole suite");
    expect(c.textContent).not.toContain("Watching");
    expect(status.querySelector("[aria-label]")?.getAttribute("aria-label")).toBe("Running the whole suite");
  });

  it("with live agent lines under it, drops a busy line (the lines say it) but keeps the thread's own status", () => {
    const agents = { lines: [{ id: "a1", environmentId: "local", title: "Rail rows", state: "working" as const, detail: "Editing Rail.tsx", agentType: null, threadType: null }], more: 0, moreWaiting: 0, done: 0 } as unknown as Parameters<typeof MasterRowView>[0]["agents"];
    const busy = row({ agents, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Waiting on Rail rows") }, digest: { since: 0 } });
    expect(busy.querySelector("[data-row-status] [data-slot=status-detail]")).toBeNull();
    cleanup();
    const own = row({ agents, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Waiting on Rail rows") }, digest: { since: 0, state: "Two rows are left to wire" } });
    expect(own.querySelector("[data-row-status] [data-slot=status-detail]")?.textContent).toBe("Two rows are left to wire");
  });
});
