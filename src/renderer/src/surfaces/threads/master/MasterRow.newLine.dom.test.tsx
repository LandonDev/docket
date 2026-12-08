// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row whose own status line was written after what he has seen of
 * the batch reads that line in the foreground, not muted (`newLine`): the
 * one sign of something new on a thread. A dense row's cause stands under
 * its title at every width.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
const todos: BoardDigest["todos"] = [
  { content: "Write the rows", status: "completed" },
  { content: "Wire the board", status: "in_progress" },
  { content: "Prove it", status: "pending" },
];
type Over = Partial<Parameters<typeof MasterRowView>[0]>;
const row = (over: Over = {}) => render(<MasterRowView {...base} agents={null} newLine {...over} />).container;
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
const NEW_DETAIL = "**:data-[slot=status-detail]:text-foreground";
/** A Working row's plain sentence. */
const said = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-row-said]");

afterEach(cleanup);

describe("a Working row's new line", () => {
  it("on a bar row, says the sentence in the foreground and marks the row", () => {
    const c = row({ meta: { ...base.meta, threadType: "implementation", statusDetail: undefined }, digest: { since: 0, todos, state: "Wiring the board's two columns" } });
    // A bar row by its shape: the tally press (no host percent here, so no figure or bar).
    expect(c.querySelector("[data-task-press]")).not.toBeNull();
    expect(said(c)!.textContent).toBe("Wiring the board's two columns");
    expect(classes(said(c))).toContain("text-foreground");
    expect(classes(said(c))).not.toContain("text-muted-foreground");
    expect(c.querySelector("[data-new-line]")).not.toBeNull();
  });

  it("on a bar row he has seen, the sentence stays muted and the row unmarked", () => {
    const c = row({ newLine: false, meta: { ...base.meta, threadType: "implementation", statusDetail: undefined }, digest: { since: 0, todos, state: "Wiring the board's two columns" } });
    expect(classes(said(c))).toContain("text-muted-foreground");
    expect(c.querySelector("[data-new-line]")).toBeNull();
  });

  it("on a row with no bar, says the sentence in the foreground", () => {
    const c = row({ meta: { ...base.meta, threadType: "chat", statusDetail: undefined }, digest: { since: 0, state: "Reading the board's tests" } });
    expect(c.querySelector("[data-bar]")).toBeNull();
    expect(said(c)!.textContent).toBe("Reading the board's tests");
    expect(classes(said(c))).toContain("text-foreground");
    expect(c.querySelector("[data-new-line]")).not.toBeNull();
  });

  it("does nothing on a Working row whose line is not the thread's own status", () => {
    // No status of its own: the line is the host's detail, which says nothing he has not seen.
    const c = row({ meta: { ...base.meta, threadType: "chat", statusDetail: "Editing Rail.tsx" }, digest: { since: 0 } });
    expect(said(c)?.textContent).toContain("Editing Rail.tsx");
    expect(classes(said(c))).toContain("text-muted-foreground");
    expect(c.querySelector("[data-new-line]")).toBeNull();
  });

  it("works on a row busy without talking whose line is its own status, as on a working row", () => {
    const c = row({ meta: { ...base.meta, threadType: "chat", status: "watching", busySince: null, statusDetail: "Watching the gate" }, digest: { since: 0, state: "The list is built; wiring the rows.", stateAt: 5 } });
    expect(said(c)?.textContent).toBe("The list is built; wiring the rows");
    expect(c.querySelector("[data-new-line]")).not.toBeNull();
    expect(classes(said(c))).toContain("text-foreground");
  });

  it("does nothing on a Needs you row: a question keeps its own tone", () => {
    const c = row({ group: "needs", meta: { ...base.meta, status: "waiting", threadType: "chat" }, digest: { since: 0, state: "Asked about the deploy", question: "Ship it tonight?" } });
    expect(c.querySelector(`[class*="${NEW_DETAIL}"]`)).toBeNull();
    expect(c.querySelector("[data-new-line]")).toBeNull();
  });

  it("does nothing on a Waiting row", () => {
    const c = row({ group: "waiting", dense: true, meta: { ...base.meta, status: "queued", threadType: "chat", activity: "Queued for a free slot" }, digest: { since: 0, state: "Ready to start" } });
    expect(c.querySelector("[data-new-line]")).toBeNull();
    expect(classes(c.querySelector("[data-row-status]"))).toContain("text-muted-foreground");
  });
});

describe("a busy row's line", () => {
  it("shows the thread's own status before what it runs", () => {
    const c = row({ newLine: false, meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", statusDetail: "the gate" }, digest: { since: 0, state: "Old own words" } });
    expect(said(c)?.textContent).toBe("Old own words");
  });

  it("with no status of its own, says what it runs, and is never marked new: that line is not the thread's", () => {
    const busyWith = { line: "Running the whole suite", since: 0, item: "t1" } as NonNullable<typeof base.meta.busyWith>;
    const c = row({ meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith }, digest: { since: 0 } });
    expect(said(c)?.textContent).toBe("Running the whole suite");
    expect(c.querySelector("[data-new-line]")).toBeNull();
    expect(classes(said(c))).toContain("text-muted-foreground");
  });
});

describe("a row's line, whole at every width", () => {
  const ASK = ["@max-[32rem]:line-clamp-2", "@max-[32rem]:whitespace-normal"];
  const LINE = ["**:data-[slot=status-detail]:line-clamp-4", "**:data-[slot=status-detail]:whitespace-normal", "**:data-[slot=status-detail]:[overflow-wrap:anywhere]"];
  const asking = (over: Over = {}) => row({ newLine: false, group: "needs", meta: { ...base.meta, status: "waiting", threadType: "chat" }, digest: { since: 0, question: "Ship the inbox tonight, or wait for the review?" }, ...over });

  it("a Needs you row takes a second line for its title in a narrow pane, and its question is whole at any width", () => {
    const c = asking();
    expect(classes(c.querySelector("[data-row-title]"))).toEqual(expect.arrayContaining(ASK));
    const mark = c.querySelector('[data-slot="status-detail"]')!.closest(`[class*="line-clamp-4"]`);
    expect(classes(mark)).toEqual(expect.arrayContaining(LINE));
    // No narrow-pane prefix: at 800 the question wraps whole too.
    expect(classes(mark).some((x) => x.startsWith("@max-") && x.includes("status-detail"))).toBe(false);
  });

  it("a Working row keeps its title to one line, while its sentence takes up to four at every width", () => {
    const c = row({ newLine: false, meta: { ...base.meta, threadType: "chat", statusDetail: "Editing Rail.tsx" }, digest: { since: 0 } });
    expect(classes(c.querySelector("[data-row-title]"))).not.toContain("@max-[32rem]:line-clamp-2");
    expect(classes(c.querySelector("[data-row-title]"))).toContain("truncate");
    expect(classes(said(c))).toContain("line-clamp-4");
    expect(classes(said(c)).some((x) => x.includes("line-clamp-2"))).toBe(false);
  });

  it("a dense row's cause takes a second line in a pane under 32rem too", () => {
    const c = row({ newLine: false, group: "waiting", dense: true, meta: { ...base.meta, status: "queued", threadType: "chat", activity: "Queued for a free slot" }, digest: { since: 0 } });
    expect(classes(c.querySelector("[data-row-status]"))).toEqual(expect.arrayContaining(ASK));
  });
});

describe("a dense row's cause", () => {
  it("stands under the title on its left edge at every width, never trailing it", () => {
    const c = row({ newLine: false, group: "waiting", dense: true, meta: { ...base.meta, status: "queued", threadType: "chat", activity: "Queued for a free slot" }, digest: { since: 0 } });
    const cause = c.querySelector("[data-row-status]")!;
    expect(cause.textContent).toBe("Waiting for a free slot");
    expect(cause.previousElementSibling!.querySelector("[data-row-title]")).not.toBeNull();
    expect(classes(cause.parentElement)).toEqual(expect.arrayContaining(["flex", "flex-col"]));
    expect(classes(cause.parentElement)).not.toContain("flex-wrap");
    expect(classes(cause).some((x) => x.includes("order-last"))).toBe(false);
  });
});
