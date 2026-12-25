// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { CLOCK_COLUMN_CLASS, COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, DUE_CLOCK_CLASS, DUE_UNSURE_CLASS, FIGURE_CLASS, LEAD_GRID_CLASS, MODEL_COLUMN_CLASS, MasterRowView, TASK_FOLD_CLASS } from "./MasterRow";
import { COLUMNS_CLASS } from "./columns";
import FIXTURES from "./MasterRow.fixtures";

/**
 * A board row on its columns (master/columns.ts; docs/LAYOUT.md "Master", "The rows"): every text grounded to an
 * edge that repeats down the board. The lead column holds the glyphs and when the status was said; then the thread
 * (title, its sentence under it), Model (the mark, the name and effort, the hover actions over it), Done (the
 * percent, its bar, the tally that opens the tasks) and Done by (the finish, how late, the amber quiet fact). A
 * Waiting or Landed row keeps the same ends, its cause stacked under its title. jsdom applies no container query:
 * the narrow rules are asserted as the classes that make them.
 */
const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
// Monday, December 7, 2026, 7:12 AM.
const NOW = new Date(2026, 11, 7, 7, 12).getTime();
const MIN = 60_000;
type Over = Partial<Parameters<typeof MasterRowView>[0]>;
type Busy = NonNullable<SessionMeta["busyWith"]>;
const tasks = (length: number, done: number): TodoItem[] =>
  Array.from({ length }, (_, i) => ({ content: `Task ${String(i + 1)}`, status: i < done ? "completed" : i === done ? "in_progress" : "pending" }) as TodoItem);
const six = (done: number) => tasks(6, done);
const seven = (done: number) => tasks(7, done);
const build = { ...base.meta, threadType: "implementation" as const, statusDetail: undefined };
const chat = { ...base.meta, threadType: "chat" as const, statusDetail: undefined };
const QUIET = { line: "Running the upload test", since: NOW - 30 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } as Busy;
/** A finish 20 minutes later than it was first said, still ahead. */
const LATE: NonNullable<BoardDigest["eta"]> = { at: NOW + 40 * MIN, low: NOW, high: NOW + 80 * MIN, asOf: NOW, slip: 20 * MIN, basis: { from: "history", samples: 9 } };
/** The host's time with its percent: `percent` of an hour's work behind it at NOW, its clock standing. */
const HOSTED = (percent: number): NonNullable<BoardDigest["eta"]> => ({ ...LATE, slip: undefined, progress: { worked: percent * 36_000, total: 3_600_000, rate: 0 } });
const saidAt = (state: string, minutes = 4): BoardDigest => ({ since: 0, state, stateAt: NOW - minutes * MIN });

const draw = (over: Over = {}) => render(<MasterRowView {...base} agents={null} now={NOW} {...over} />).container;
const classes = (el: Element | null | undefined) => (el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
const split = (cls: string) => cls.split(/\s+/).filter(Boolean);
const rowOf = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-menu-id]")!;
/** The grid after the lead column: thread, Model, Done, Done by. */
const columnsOf = (c: HTMLElement) => c.querySelector("[data-row-lead]")!.nextElementSibling as HTMLElement;
const nameOf = (el: Element) => (el.hasAttribute("data-model-column") ? "model" : el.hasAttribute("data-due-cell") ? "due" : el.hasAttribute("data-done") || el.hasAttribute("data-tally") ? "done" : el.querySelector("[data-row-title]") ? "thread" : el.textContent === "" ? "empty" : "?");

afterEach(cleanup);

describe("a Working row's grid", () => {
  it("is the lead column and the columns after it, inside a Collapsible that draws no box", () => {
    const c = draw({ meta: build, digest: { ...saidAt("Wiring the board"), todos: six(2) } });
    const row = rowOf(c);
    expect(classes(row)).toEqual(expect.arrayContaining(split(LEAD_GRID_CLASS)));
    const fold = row.firstElementChild!;
    expect(fold.getAttribute("data-slot")).toBe("collapsible");
    expect(classes(fold)).toContain("contents");
    expect(fold.firstElementChild!.hasAttribute("data-row-lead")).toBe(true);
    const columns = columnsOf(c);
    expect(classes(columns)).toEqual(expect.arrayContaining([...split(COLUMNS_CLASS), ...split(COLUMN_GAP_CLASS), "grid"]));
    expect([...columns.children].map(nameOf)).toEqual(["thread", "model", "done", "due"]);
  });

  it("keeps every column with nothing to fill it, so the due cell keeps its edge", () => {
    const c = draw({ meta: chat, digest: saidAt("Two tests are left") });
    const columns = [...columnsOf(c).children];
    expect(columns.map(nameOf)).toEqual(["thread", "model", "empty", "due"]);
    expect(classes(columns[2])).toEqual(split(DONE_COLUMN_CLASS));
  });
});

describe("the lead column", () => {
  it("holds the type's glyph, the state's glyph and when the status was said, in that order", () => {
    const c = draw({ meta: build, digest: { ...saidAt("Wiring the board"), todos: six(2) } });
    const lead = c.querySelector("[data-row-lead]")!;
    const [type, glyph, age] = [...lead.children];
    expect(type!.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Implementation");
    expect(glyph!.hasAttribute("data-row-glyph")).toBe(true);
    expect(glyph!.querySelector("[data-slot=status-mark]")?.getAttribute("data-state")).toBe("working");
    expect(age!.hasAttribute("data-line-age")).toBe(true);
    expect(age!.getAttribute("data-line-age")).not.toBe("under");
    expect(age!.textContent).toBe("4 min ago");
    expect(lead.children).toHaveLength(3);
  });

});

describe("the thread cell", () => {
  const cellOf = (c: HTMLElement) => columnsOf(c).firstElementChild!;

  it("is the title's line, then the row's sentence under it on the same left edge", () => {
    const c = draw({ meta: chat, digest: saidAt("Two tests are left") });
    const cell = cellOf(c);
    expect(classes(cell)).toEqual(expect.arrayContaining(["flex", "flex-col", "min-w-0"]));
    const [titleLine, status] = [...cell.children];
    expect(titleLine!.querySelector("[data-row-title]")?.textContent).toBe("Home screen");
    expect(status!.hasAttribute("data-row-status")).toBe(true);
    const said = status!.querySelector("[data-row-said]")!;
    expect(said.textContent).toBe("Two tests are left");
  });

});

describe("the Done column", () => {
  const done = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-done=""]')!;

  it("holds the host's percent, its bar and the press that opens the tasks, in that order", () => {
    // The host says 33%; the tally is the tasks ticked, said apart.
    const c = draw({ due: true, meta: build, digest: { ...saidAt("Wiring the board"), todos: six(2), eta: HOSTED(33) } });
    const cell = done(c);
    expect(columnsOf(c).children[2]).toBe(cell);
    expect(classes(cell)).toEqual(expect.arrayContaining([...split(DONE_COLUMN_CLASS), "flex", "flex-col"]));
    const [percent, barLine, press] = [...cell.children];
    expect(percent!.hasAttribute("data-percent")).toBe(true);
    expect(percent!.textContent).toBe("33% done");
    expect(percent!.querySelector(".sr-only")?.textContent).toBe(" done");
    expect(classes(percent)).toEqual(expect.arrayContaining([...split(FIGURE_CLASS), "text-foreground"]));
    const bar = barLine!.querySelector("[data-bar]")!;
    expect(bar.getAttribute("aria-valuenow")).toBe("33");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    // The fill wears its percent's band (33: orange); the figure keeps the foreground.
    expect(bar.getAttribute("data-fill")).toBe("done-some");
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(press!.hasAttribute("data-task-press")).toBe(true);
    expect(press!.getAttribute("aria-label")).toBe("Tasks: 2 of 6 done");
    expect(press!.getAttribute("aria-expanded")).toBe("false");
    expect([...press!.children].map((el) => (el.hasAttribute("data-bar-tally") ? "tally" : el.tagName.toLowerCase()))).toEqual(["tally", "svg"]);
    expect(press!.querySelector("[data-bar-tally]")!.textContent).toBe("2 of 6 tasks");
    expect(cell.children).toHaveLength(3);
  });

  it("colours the bar's fill by how far along, in four bands, and nothing else: red under 25, orange to 49, yellow to 74, green from 75", () => {
    for (const [percent, fill, tint] of [
      [0, "done-low", "bg-done-low"],
      [24, "done-low", "bg-done-low"],
      [25, "done-some", "bg-done-some"],
      [49, "done-some", "bg-done-some"],
      [50, "done-most", "bg-done-most"],
      [74, "done-most", "bg-done-most"],
      [75, "done-near", "bg-done-near"],
      [99, "done-near", "bg-done-near"],
    ] as const) {
      const c = draw({ due: true, meta: build, digest: { ...saidAt("Wiring the board"), todos: six(2), eta: HOSTED(percent) } });
      const cell = done(c);
      const bar = cell.querySelector("[data-bar]")!;
      expect(bar.getAttribute("data-fill"), String(percent)).toBe(fill);
      const indicator = bar.querySelector("[data-slot='progress-indicator']")!;
      expect(classes(indicator), String(percent)).toContain(tint);
      // A change of band eases with the fill's slide: the board's bar asks for it, the shared bar's default is the slide alone.
      expect(classes(bar)).toContain("[&_[data-slot=progress-indicator]]:transition-[transform,background-color]");
      expect(classes(indicator)).toContain("transition-transform");
      // The colour is the fill's alone: the figure and the tally keep their ink at every percent.
      expect(classes(cell.querySelector("[data-percent]"))).toContain("text-foreground");
      expect(cell.querySelector("[data-percent]")!.className).not.toMatch(/done-|warning|destructive|success/);
      expect(cell.querySelector("[data-task-press]")!.className).not.toMatch(/done-|warning|destructive|success/);
      cleanup();
    }
  });

  it("fills the bar muted on a row that does not work itself: a thread whose subagents still work", () => {
    const meta = { ...build, status: "idle", busySince: null, activity: null, background: { tasks: [], agents: ["s1"] } } as unknown as SessionMeta;
    const c = draw({ due: true, meta, digest: { since: 0, todos: seven(7), eta: HOSTED(120) } });
    expect(done(c).querySelector("[data-bar]")!.getAttribute("data-fill")).toBe("muted");
    expect(classes(done(c).querySelector("[data-percent]"))).toContain("text-muted-foreground");
    // Past all its expected work, a row still at work reads 99, never 100.
    expect(done(c).querySelector("[data-percent]")!.textContent).toBe("99% done");
    expect(done(c).querySelector("[data-bar-tally]")!.textContent).toBe("7 of 7 tasks");
  });

  it("has a twin under the thread's status for a pane under 28rem, where the column itself is gone", () => {
    const c = draw({ due: true, meta: build, digest: { ...saidAt("Wiring the board"), todos: six(2), eta: HOSTED(33) } });
    const under = c.querySelector<HTMLElement>('[data-done="under"]')!;
    expect(columnsOf(c).firstElementChild!.contains(under)).toBe(true);
    expect(classes(under)).toEqual(expect.arrayContaining(["hidden", "@max-[28rem]:flex"]));
    expect(classes(under)).not.toContain("w-[112px]");
    expect(classes(done(c))).toContain("@max-[28rem]:hidden");
    expect(under.querySelector("[data-percent]")!.textContent).toBe("33% done");
    expect(under.querySelector("[data-task-press]")!.getAttribute("aria-label")).toBe("Tasks: 2 of 6 done");
  });

  it("says a row's tasks with no bar as a tally in the column", () => {
    // A chat keeps no bar; its tasks are counted all the same.
    const c = draw({ meta: chat, digest: { ...saidAt("Two tests are left"), todos: seven(4) } });
    const tally = c.querySelector('[data-tally=""]')!;
    expect(columnsOf(c).children[2]).toBe(tally);
    expect(tally.textContent).toBe("4 of 7 tasks");
    expect(classes(tally)).toEqual(expect.arrayContaining(split(DONE_COLUMN_CLASS)));
    expect(c.querySelector("[data-bar]")).toBeNull();
    expect(c.querySelector("[data-task-press]")).toBeNull();
    const under = c.querySelector('[data-tally="under"]')!;
    expect(under.textContent).toBe("4 of 7 tasks");
    expect(classes(under)).toEqual(expect.arrayContaining(["hidden", "@max-[28rem]:block"]));
  });
});

describe("the Done by cell", () => {
  const cell = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-due-cell]")!;
  const parts = (c: HTMLElement) => [...cell(c).children].map((el) => (el.hasAttribute("data-clock") ? "clock" : el.hasAttribute("data-line-late") ? "late" : el.hasAttribute("data-quiet") ? "quiet" : "?"));

  it("is the finish as a figure on the right edge, in the foreground", () => {
    const c = draw({ due: true, clock: "7:52 AM", meta: chat, digest: { ...saidAt("Two tests are left"), eta: { ...LATE, slip: undefined } } });
    expect(columnsOf(c).lastElementChild).toBe(cell(c));
    expect(classes(cell(c))).toEqual(expect.arrayContaining(["flex", "flex-col", "items-end"]));
    expect(parts(c)).toEqual(["clock"]);
    const clock = c.querySelector("[data-clock]")!;
    expect(classes(clock)).toEqual(expect.arrayContaining([...split(CLOCK_COLUMN_CLASS).filter((x) => x !== "text-muted-foreground" && x !== "text-xs"), ...split(DUE_CLOCK_CLASS)]));
    expect(clock.hasAttribute("data-unsure")).toBe(false);
    expect(clock.textContent).toBe("Done by 7:52 AM");
    expect(clock.querySelector(".sr-only")?.textContent).toBe("Done by ");
  });

  it("says how late under the finish, then the amber quiet fact, and a row both late and quiet says both", () => {
    const c = draw({ due: true, clock: "7:52 AM", meta: { ...chat, busyWith: QUIET }, digest: { ...saidAt("Large files stall", 7), eta: LATE } });
    expect(parts(c)).toEqual(["clock", "late", "quiet"]);
    const late = c.querySelector("[data-line-late]")!;
    expect(late.textContent).toBe("20 min late");
    // Read off a finish that may itself be later, it is no surer than that finish: muted with it.
    expect(classes(late)).toEqual(expect.arrayContaining(["text-xs", "font-medium", "text-muted-foreground"]));
    expect(classes(late)).not.toContain("text-foreground");
    expect(late.getAttribute("aria-hidden")).toBe("true");
    const quiet = c.querySelector("[data-line-fact][data-quiet]")!;
    expect(quiet.textContent).toBe("no output for 11m");
    expect(classes(quiet)).toEqual(expect.arrayContaining(["text-xs", "text-warning"]));
    expect(quiet.getAttribute("aria-hidden")).toBe("true");
    // The finish of a thread gone quiet may well be later: the figure's weight in the muted ink.
    const clock = c.querySelector("[data-clock]")!;
    expect(clock.getAttribute("data-unsure")).toBe("true");
    expect(classes(clock)).toEqual(expect.arrayContaining([...split(DUE_UNSURE_CLASS), "text-muted-foreground"]));
    expect(classes(clock)).not.toContain("text-foreground");
    // Neither is on the sentence's line; a reader hears both after the status.
    expect(c.querySelector("[data-row-status]")!.textContent).toBe("Large files stall");
    expect(c.querySelector("[data-row-status]")!.getAttribute("aria-label")).toBe("Working: Large files stall, 7 min ago, 20 min late, no output for 11m");
  });

  it("says how late in the foreground under a finish that stands", () => {
    const c = draw({ due: true, clock: "7:52 AM", meta: chat, digest: { ...saidAt("Large files stall", 7), eta: LATE } });
    expect(parts(c)).toEqual(["clock", "late"]);
    const late = c.querySelector("[data-line-late]")!;
    expect(late.textContent).toBe("20 min late");
    expect(classes(late)).toContain("text-foreground");
    expect(classes(late)).not.toContain("text-muted-foreground");
    expect(classes(c.querySelector("[data-clock]"))).toContain("text-foreground");
  });

  it("says no late on a row whose clock is no finish", () => {
    const c = draw({ clock: "4m", meta: { ...chat, busyWith: QUIET }, digest: { ...saidAt("Large files stall", 7), eta: LATE } });
    expect(parts(c)).toEqual(["clock", "quiet"]);
    expect(c.querySelector("[data-clock]")!.hasAttribute("data-unsure")).toBe(false);
  });
});

describe("the task press", () => {
  function Board({ onOpen }: { onOpen: (id: string) => void }) {
    const [open, setOpen] = useState<boolean | undefined>(undefined);
    return <MasterRowView {...base} agents={null} now={NOW} meta={build} digest={{ ...saidAt("Wiring the board"), todos: six(2) }} onOpen={onOpen} tasksOpen={open === true} onTasksOpen={setOpen} />;
  }

  it("opens the list in place on the row's own columns, and never opens the thread", () => {
    const onOpen = vi.fn();
    const { container } = render(<Board onOpen={onOpen} />);
    const press = container.querySelector<HTMLElement>('[data-done=""] [data-task-press]')!;
    expect(container.querySelectorAll("[data-task-fold] li")).toHaveLength(0);
    fireEvent.click(press);
    expect(onOpen).not.toHaveBeenCalled();
    expect(press.getAttribute("aria-expanded")).toBe("true");
    const fold = container.querySelector("[data-task-fold]")!;
    // Its own row of the row's grid, the whole width: a child of the disclosure, not of the Done column.
    expect(fold.parentElement!.getAttribute("data-slot")).toBe("collapsible");
    expect(classes(fold)).toContain("col-span-full");
    const list = fold.querySelector("ul")!;
    expect(classes(list)).toEqual(expect.arrayContaining(split(TASK_FOLD_CLASS)));
    expect(list.querySelectorAll(".task-mark")).toHaveLength(6);
    // And closes again, the thread still shut.
    fireEvent.click(press);
    expect(press.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll("[data-task-fold] li")).toHaveLength(0);
    expect(onOpen).not.toHaveBeenCalled();
  });

});

describe("a subagent's line", () => {
  const agent = (id: string, title: string, state: "working" | "waiting") => ({ id, environmentId: "local", title, state, detail: state === "working" ? "Editing Rail.tsx" : "Approve Bash", agentType: undefined, threadType: undefined });
  const agents = { lines: [agent("a1", "Rail rows", "working"), agent("a2", "A much longer subagent title", "waiting")], more: 0, moreWaiting: 0, done: 0 } as unknown as NonNullable<Parameters<typeof MasterRowView>[0]["agents"]>;

  it("stands on the row's own columns: the title in the thread's, what it does from the Model column's edge", () => {
    const c = render(<MasterRowView {...base} now={NOW} meta={build} digest={saidAt("Wiring the board")} agents={agents} />).container;
    const lines = [...c.querySelectorAll<HTMLElement>("[data-agent]")];
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      // The same grid and gap as the row's columns, so the second cell starts where the Model column does at every width.
      expect(classes(line)).toEqual(expect.arrayContaining([...split(COLUMNS_CLASS), ...split(COLUMN_GAP_CLASS), "grid"]));
      expect(classes(line)).not.toContain("flex");
      const [thread, what] = [...line.children];
      expect(thread!.querySelector("[data-agent-title]")).toBeTruthy();
      expect(classes(thread!.querySelector("[data-agent-title]"))).not.toContain("w-[40%]");
      // Model, Done and Done by.
      expect(classes(what)).toContain("col-span-3");
      expect(what!.querySelector("[data-agent-what]")).toBeTruthy();
    }
  });

});

describe("a dense row", () => {
  const waiting = (over: Over = {}) =>
    draw({ group: "waiting", dense: true, due: true, clock: "7:52 AM", meta: { ...chat, status: "queued", activity: "Queued for a free slot", busyWith: QUIET }, digest: { since: 0, eta: LATE }, ...over });

  it("stacks its cause under its title, alone, with no fact after it", () => {
    const c = waiting();
    const row = rowOf(c);
    expect(row.hasAttribute("data-dense")).toBe(true);
    const cause = c.querySelector("[data-row-status]")!;
    expect(cause.textContent).toBe("Waiting for a free slot");
    expect(cause.textContent).not.toContain(",");
    expect(cause.previousElementSibling!.querySelector("[data-row-title]")).not.toBeNull();
    expect(classes(cause.parentElement)).toEqual(expect.arrayContaining(["flex", "flex-col"]));
    expect(cause.querySelector("[data-line-fact], [data-line-late]")).toBeNull();
    // A reader hears the facts after the cause.
    expect(cause.getAttribute("aria-label")).toBe("Queued: Waiting for a free slot, 20 min late, no output for 11m");
  });

  it("ends in the same columns: Model, an empty Done, and the due cell with late and quiet under the clock", () => {
    const c = waiting();
    const stack = c.querySelector("[data-row-status]")!.parentElement!;
    const ends = stack.nextElementSibling!;
    expect(classes(ends)).toContain(COLUMN_GAP_CLASS);
    const [model, done, due] = [...ends.children];
    expect(model!.hasAttribute("data-model-column")).toBe(true);
    expect(classes(model)).toEqual(expect.arrayContaining(split(MODEL_COLUMN_CLASS)));
    expect(classes(done)).toEqual(split(DONE_COLUMN_CLASS));
    expect(done!.textContent).toBe("");
    expect(due!.hasAttribute("data-due-cell")).toBe(true);
    expect([...due!.children].map((el) => (el.hasAttribute("data-clock") ? "clock" : el.hasAttribute("data-line-late") ? "late" : el.hasAttribute("data-quiet") ? "quiet" : "?"))).toEqual(["clock", "late", "quiet"]);
    expect(ends.children).toHaveLength(3);
  });

  it("keeps its actions at the row's end, over the ends, which yield to them", () => {
    const c = waiting();
    const actions = c.querySelector("[data-actions]")!;
    expect(actions.parentElement).toBe(rowOf(c));
    expect(c.querySelector("[data-model-column]")!.contains(actions)).toBe(false);
    expect(classes(c.querySelector("[data-clock]"))).toContain("group-hover:opacity-0");
  });

  it("on a Landed row says no late and no quiet, only when it landed", () => {
    const c = draw({ group: "landed", dense: true, landed: true, clock: "6:40 AM", meta: { ...chat, status: "idle", busySince: null, busyWith: QUIET }, digest: { since: 0, last: "Shipped the rows.", eta: LATE } });
    expect(rowOf(c).hasAttribute("data-dense")).toBe(true);
    expect(c.querySelector("[data-due-cell]")!.children).toHaveLength(1);
    expect(c.querySelector("[data-clock]")!.textContent).toBe("6:40 AM");
    expect(c.querySelector("[data-line-late], [data-line-fact]")).toBeNull();
  });
});

/** What a reader hears of a node, roughly as a name from content: an aria-hidden subtree says nothing, a node with
 *  its own aria-label says that label in place of its content. */
function heard(el: Element): string {
  if (el.getAttribute("aria-hidden") === "true") return "";
  const label = el.getAttribute("aria-label");
  if (label !== null) return ` ${label} `;
  return [...el.childNodes].map((n) => (n.nodeType === Node.TEXT_NODE ? (n.textContent ?? "") : n instanceof Element ? heard(n) : "")).join("");
}
const times = (text: string, words: string) => text.split(words).length - 1;

describe("what a reader hears of a Working row", () => {
  it("a row with no bar: its status once, by the status line's own name, the glyph hidden", () => {
    const c = draw({ meta: chat, digest: saidAt("Two tests are left") });
    expect(c.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("aria-hidden")).toBe("true");
    const status = c.querySelector("[data-row-status]")!;
    expect(status.getAttribute("role")).toBe("group");
    expect(status.getAttribute("aria-label")).toBe("Working: Two tests are left, 4 min ago");
    // The words on screen are inside the named line, so its name stands for them; nothing else names the status.
    expect(status.contains(c.querySelector("[data-row-said]"))).toBe(true);
    expect(c.querySelectorAll('[aria-label*="Two tests are left"]')).toHaveLength(1);
    expect(times(heard(rowOf(c)), "Two tests are left")).toBe(1);
  });

  it("a bar row says its sentence once: the words on screen are the eye's alone", () => {
    const c = draw({ meta: build, digest: { ...saidAt("Wiring the board"), todos: six(2) } });
    const status = c.querySelector("[data-row-status]")!;
    expect(status.getAttribute("aria-hidden")).toBe("true");
    expect(status.hasAttribute("role")).toBe(false);
    expect(status.querySelector("[data-row-said]")!.textContent).toBe("Wiring the board");
    expect(times(heard(rowOf(c)), "Wiring the board")).toBe(1);
    expect(heard(rowOf(c))).toContain("Working: Wiring the board, 4 min ago");
  });
});

describe("a subagent's line with its host's time", () => {
  const timed = FIXTURES.find((f) => f.name === "working, its subagents timed")!.props as Parameters<typeof MasterRowView>[0];
  const lineOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-agent="${id}"]`)!;

  it("stands on the row's own columns: what it does in Model, its percent and bar in Done, its finish on the Done by edge", () => {
    const c = render(<MasterRowView {...timed} />).container;
    const line = lineOf(c, "a1");
    expect(classes(line)).toEqual(expect.arrayContaining(split(COLUMNS_CLASS)));
    expect([...line.children].map((el) => Object.keys((el as HTMLElement).dataset)[0])).toEqual(["agentThread", "agentColumns", "agentDone", "agentDue"]);
    // 14 of 20 minutes behind it: 70%, in the band a row's bar wears at 70.
    expect(line.querySelector("[data-agent-percent]")!.textContent).toBe("70% done");
    expect(line.querySelector("[data-bar]")!.getAttribute("data-fill")).toBe("done-most");
    expect(lineOf(c, "a2").querySelector("[data-bar]")!.getAttribute("data-fill")).toBe("done-low");
    // The finish in the words the row's own finish is said in (its day too, past midnight), on the clock column's right edge, in the line's size.
    const due = line.querySelector("[data-agent-due]")!;
    expect(due.textContent).toMatch(/^Done by (?:\w{3} )?\d{1,2}:\d{2} [AP]M$/);
    expect(classes(due)).toEqual(expect.arrayContaining(["text-right", "text-xs", "tabular-nums"]));
    // Under 28rem: the title and the finish on the first line, the percent under the title on its edge, and no
    // third line for the cell that held what it does.
    expect(classes(line.querySelector("[data-agent-thread]"))).toContain("@max-[28rem]:col-span-2");
    // Never `hidden`: what it does leaves the eye under 38rem and stays in the line's name for a screen reader.
    expect(classes(line.querySelector("[data-agent-columns]"))).toEqual(expect.arrayContaining(["@max-[38rem]:*:sr-only", "@max-[28rem]:sr-only"]));
    expect(line.textContent).toContain("Reading host.ts");
    expect(classes(line.querySelector("[data-agent-done]"))).toEqual(expect.arrayContaining(["@max-[28rem]:col-span-full", "@max-[28rem]:row-start-2", "@max-[28rem]:ps-[22px]"]));
    expect(classes(due)).toEqual(expect.arrayContaining(["@max-[28rem]:col-start-3", "@max-[28rem]:row-start-1"]));
    // One size on the line: no figure in the row's 13px.
    expect(line.querySelector(".text-\\[13px\\]")).toBeNull();
  });

  it("draws no subagent time where the row draws none: off a Done by heading, and from a host out of reach", () => {
    for (const over of [{ due: false }, { host: { name: "Box", offline: true } as never }]) {
      const c = render(<MasterRowView {...timed} {...over} />).container;
      expect(c.querySelector("[data-agent-done]")).toBeNull();
      expect(lineOf(c, "a1").textContent).toContain("Reading host.ts");
      cleanup();
    }
  });

  it("goes back to what it does once its time has passed with no new one", () => {
    const c = render(<MasterRowView {...timed} now={timed.now! + 3 * 60 * 60_000} />).container;
    expect(lineOf(c, "a1").querySelector("[data-agent-done]")).toBeNull();
  });
});
