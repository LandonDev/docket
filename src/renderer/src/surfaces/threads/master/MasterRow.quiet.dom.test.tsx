// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A Working row whose thread has run quiet too long ends its line in one
 * amber fact (`silent`, rowBody.ts `quietFact`), and a thread busy without
 * talking says its whole line with no "Watching" before it.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
const todos: BoardDigest["todos"] = [
  { content: "Write the rows", status: "completed" },
  { content: "Wire the board", status: "in_progress" },
  { content: "Prove it", status: "pending" },
];
type Over = Partial<Parameters<typeof MasterRowView>[0]>;
const row = (over: Over = {}) => render(<MasterRowView {...base} agents={null} {...over} />).container;
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
const busyWith = (line: string) => ({ line, since: 0, item: "t1" }) as NonNullable<typeof base.meta.busyWith>;
const SILENT = "no output for 11m";

afterEach(cleanup);

describe("the quiet fact", () => {
  it("ends the plain status line in amber", () => {
    const c = row({ silent: SILENT, meta: { ...base.meta, threadType: "chat", statusDetail: "Editing Rail.tsx" }, digest: { since: 0 } });
    const quiet = c.querySelector("[data-quiet]")!;
    expect(quiet.textContent).toBe(SILENT);
    expect(classes(quiet)).toContain("text-warning");
    const line = c.querySelector("[data-row-status]")!;
    expect(line.lastElementChild).toBe(quiet);
  });

  it("ends the line under the task bar too", () => {
    const c = row({ silent: SILENT, meta: { ...base.meta, threadType: "implementation", statusDetail: undefined }, digest: { since: 0, todos, state: "Wiring the board" } });
    expect(c.querySelector("[data-task-bar]")).not.toBeNull();
    const quiet = c.querySelector("[data-quiet]")!;
    expect(quiet.closest("[data-row-status]")).not.toBeNull();
    expect(quiet.closest("[data-row-status]")!.lastElementChild).toBe(quiet);
    expect(classes(quiet)).toContain("text-warning");
  });

  it("is drawn on no dense row, and not at all when it is null", () => {
    const dense = row({ silent: SILENT, group: "waiting", dense: true, meta: { ...base.meta, status: "queued", threadType: "chat", activity: "Queued for a free slot" }, digest: { since: 0 } });
    expect(dense.querySelector("[data-quiet]")).toBeNull();
    cleanup();
    const quiet = row({ silent: null, meta: { ...base.meta, threadType: "chat", statusDetail: "Editing Rail.tsx" }, digest: { since: 0 } });
    expect(quiet.querySelector("[data-quiet]")).toBeNull();
  });

  it("is said to a screen reader after the row's status", () => {
    const plain = row({ silent: SILENT, meta: { ...base.meta, threadType: "chat", statusDetail: "Editing Rail.tsx" }, digest: { since: 0 } });
    expect(plain.querySelector(`[aria-label$=", ${SILENT}"]`)?.getAttribute("aria-label")).toMatch(/Editing Rail\.tsx, no output for 11m$/);
    cleanup();
    const bar = row({ silent: SILENT, meta: { ...base.meta, threadType: "implementation", statusDetail: undefined }, digest: { since: 0, todos, state: "Wiring the board" } });
    expect(bar.querySelector(`[aria-label$=", ${SILENT}"]`)?.getAttribute("aria-label")).toMatch(/Wiring the board, no output for 11m$/);
  });
});

describe("a row busy without talking", () => {
  it("reads the line it runs with no Watching before it, and its status's name is that line", () => {
    const c = row({ meta: { ...base.meta, status: "watching", busySince: null, threadType: "chat", busyWith: busyWith("Running the whole suite") }, digest: { since: 0 } });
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
