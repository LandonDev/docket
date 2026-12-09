// @vitest-environment jsdom
/** The board's expected times (docs/agents/etas.md "What he sees"): the head's cells (its percent and finish), a row's finish in its clock
 *  column, a step's, each open task's, and the rows for what has not started. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { computeAccessibleName } from "dom-accessibility-api";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { BatchEta, Eta } from "@server/shared/contract-eta";
import { percentOf } from "@shared/etaPercent";
import { dueClock, etaTitle, etaWords } from "@shared/etaWords";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { wireMeta } from "../../../test/fakeMetaLink";
import { comingRows } from "./boardModel";
import { StatusHead, StatusStrip } from "./boardParts";
import { ComingRowView, FinishLine, HeadCells, HeadFinish } from "./boardTimes";
import { StepRow } from "./BoardRows";
import { MasterRowView } from "./MasterRow";
import { CLOCK_COLUMN_CLASS, CLOCK_WIDTH_CLASS, COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, DONE_WIDTH_CLASS, FIGURE_CLASS, LEAD_GRID_CLASS, MODEL_COLUMN_CLASS } from "./columns";
import { rowDue, taskDues } from "./rowBody";
import type { LiveStep } from "./steps";

afterEach(cleanup);

const MIN = 60_000;
const NOW = new Date(2026, 11, 7, 7, 12).getTime();
const eta = (minutes: number, more: Partial<Eta> = {}): Eta => ({ at: NOW + minutes * MIN, low: NOW + (minutes - 10) * MIN, high: NOW + (minutes + 30) * MIN, asOf: NOW, basis: { from: "history", samples: 40 }, ...more });
const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
const menu = { rowsFor: () => [], onPick: () => {}, onOpenChange: () => {} };
const meta = (over: Partial<SessionMeta> = {}) => ({ ...wireMeta("c1"), environmentId: "local", status: "running", activity: "Editing", ...over }) as SessionMeta;

describe("the head's cells", () => {
  const cells = (finish: Eta, more: Partial<BatchEta> = {}, now = NOW) => draw(<HeadCells eta={{ finish, coming: [], ...more }} now={now} />);
  const finishCell = () => document.querySelector("[data-finish]")!;
  /** The finish cell's three lines: the quiet word, the clock, how late. */
  const lines = () => [...finishCell().children];

  it("says Done about over the time on this device's clock, the time a figure in the foreground, never cut", () => {
    cells(eta(153));
    const [word, clock] = lines();
    const said = etaWords(NOW + 153 * MIN, NOW);
    expect(`${word.textContent} ${clock.textContent}`).toBe(`Done ${said}`);
    expect(word.textContent).toBe("Done about");
    expect(clock.textContent).toMatch(/^\d{1,2}:\d\d [AP]M$/);
    // The word is quiet and over the figure; the figure is the rows' 13px semibold, in the foreground.
    expect(classes(word)).toEqual(expect.arrayContaining(["text-xs", "text-muted-foreground"]));
    expect(classes(clock)).toEqual(expect.arrayContaining([...FIGURE_CLASS.split(" "), "text-foreground"]));
    // The cells never give way: the sentence beside them does.
    expect(classes(document.querySelector("[data-head-cells]"))).toContain("shrink-0");
    expect(finishCell().hasAttribute("data-late")).toBe(false);
    expect(document.querySelector("[data-finish-late]")).toBeNull();
  });

  it("stands on the rows' columns: the finish on the Done by edge (its 96px, right-aligned), the percent on Done's 112px; under 28rem the percent on the left edge and the finish still on the right", () => {
    cells(eta(60), { progress: { worked: 58 * 180_000, total: 18_000_000, rate: 5 } });
    const box = document.querySelector("[data-head-cells]")!;
    expect(classes(box)).toEqual(expect.arrayContaining([...COLUMN_GAP_CLASS.split(" "), "@max-[28rem]/head:w-full"]));
    const [done, finish] = [...box.children];
    expect(done.hasAttribute("data-head-done")).toBe(true);
    expect(finish).toBe(finishCell());
    // The widths are the columns' own (columns.ts), so the head cannot drift off them.
    expect(classes(done)).toEqual(expect.arrayContaining([DONE_WIDTH_CLASS, "flex-col", "@max-[28rem]/head:w-auto"]));
    expect(DONE_COLUMN_CLASS.split(" ")).toContain(DONE_WIDTH_CLASS);
    expect(classes(finish)).toEqual(expect.arrayContaining([CLOCK_WIDTH_CLASS, "ms-auto", "flex-col", "items-end", "@max-[28rem]/head:w-auto"]));
    expect(CLOCK_COLUMN_CLASS.split(" ")).toContain(CLOCK_WIDTH_CLASS);
    expect(classes(finish)).not.toContain("@max-[28rem]/head:items-start");
  });

  it("says how late under the finish, on its edge, in the rows' words: the foreground, no amber", () => {
    cells(eta(60, { slip: 45 * MIN }));
    expect(finishCell().hasAttribute("data-late")).toBe(true);
    const late = document.querySelector("[data-finish-late]")!;
    expect(late.textContent).toBe("45 min late");
    // The cell's last line, under the clock.
    expect(lines()).toHaveLength(3);
    expect(lines()[2]).toBe(late);
    expect(classes(late)).toEqual(expect.arrayContaining(["text-xs", "font-medium", "text-foreground", "whitespace-nowrap"]));
    expect(late.className).not.toMatch(/warning|destructive|muted/);
    // The clock stays in the foreground beside a slip.
    expect(classes(lines()[1])).toContain("text-foreground");
    cleanup();
    cells(eta(60, { slip: 80 * MIN }));
    expect(document.querySelector("[data-finish-late]")!.textContent).toBe("1 hr 20 min late");
    cleanup();
    // Under a minute is no slip to say.
    cells(eta(60, { slip: 30_000 }));
    expect(document.querySelector("[data-finish-late]")).toBeNull();
  });

  it("keeps the range and what the time rests on for the hover and a reader: etaTitle, how late said once on the cell", () => {
    const finish = eta(60, { slip: 45 * MIN });
    cells(finish);
    const said = finishCell().getAttribute("aria-description")!;
    expect(said).toBe(etaTitle(finish, NOW));
    expect(said).toMatch(/^Likely .+ to .+\. From 40 finished steps and threads like it, and its pace so far\.$/);
    expect(said).not.toMatch(/late/);
  });

  it("is the same instant in the same words as the last row under it (the design council, round 6)", () => {
    // Opus's table, read at 11:50 PM on Monday, December 7, and Sol's instant, Tuesday 11:35 PM read that Monday.
    const late = new Date(2026, 11, 7, 23, 50).getTime();
    const table: [number, number, string][] = [
      [late, new Date(2026, 11, 8, 0, 20).getTime(), "Tue 12:20 AM"],
      [late, new Date(2026, 11, 8, 1, 40).getTime(), "Tue 1:40 AM"],
      [late, new Date(2026, 11, 8, 2, 25).getTime(), "Tue 2:25 AM"],
      [late, new Date(2026, 11, 9, 11, 10).getTime(), "Wed 11 AM"],
      [NOW, new Date(2026, 11, 8, 23, 35).getTime(), "Tue 11:35 PM"],
    ];
    for (const [now, at, column] of table) {
      const time: Eta = { at, low: at - 10 * MIN, high: at + 30 * MIN, asOf: now, basis: { from: "history", samples: 40 } };
      const [last] = comingRows([{ kind: "step", id: "release", title: "Release", stepKind: "release", eta: time }]);
      draw(
        <>
          <HeadCells eta={{ finish: time, coming: [] }} now={now} />
          <ComingRowView coming={last} now={now} />
        </>,
      );
      const said = document.querySelector("[data-coming] [data-clock]")!.textContent!.replace(/^Done by /, "");
      expect(said).toBe(column);
      expect(lines()[1].textContent).toBe(said);
      // A thread row's clock says it the same way.
      expect(rowDue({ eta: time }, now)).toBe(column);
      cleanup();
    }
  });

  it("draws nothing for a finish whose moment has passed with no new one, and a row, a task and a thing not started draw no time either", () => {
    // Sol: a 9:15 estimate that outlived a sleep until 9:30 read "Done about 9:30 AM".
    const stale = eta(-15);
    const { container } = cells(stale, { progress: { worked: 1, total: 2, rate: 1 } });
    expect(container.textContent).toBe("");
    expect(document.querySelector("[data-head-cells]")).toBeNull();
    expect(rowDue({ eta: stale }, NOW)).toBe("");
    expect(taskDues([{ content: "Tests", status: "in_progress" }], { ...stale, steps: [{ name: "Tests", status: "in_progress", at: NOW - 15 * MIN }] }, NOW)).toEqual([undefined]);
    // A task's own time that has passed says nothing while the thread's finish still stands (a 6:57 task at 7:12).
    const live = { ...eta(30), steps: [{ name: "Tests", status: "in_progress" as const, at: NOW - 15 * MIN }, { name: "Merge", status: "pending" as const, at: NOW + 30 * MIN }] };
    expect(taskDues([{ content: "Tests", status: "in_progress" }, { content: "Merge", status: "pending" }], live, NOW)).toEqual([undefined, dueClock(NOW + 30 * MIN, NOW)]);
    cleanup();
    const [gone] = comingRows([{ kind: "step", id: "release", title: "Release", stepKind: "release", eta: stale }]);
    draw(<ComingRowView coming={gone} now={NOW} />);
    expect(document.querySelector("[data-coming] [data-clock]")!.textContent).toBe("");
    expect(document.querySelector("[data-coming] [data-due]")).toBeNull();
    cleanup();
    // In the head: the expired finish leaves the sentence and its age, and no cells.
    const status = { line: "Four of nine are done.", at: NOW - 2 * MIN, movedAt: null, stale: false };
    draw(<StatusHead status={status} now={NOW} cells={<HeadCells eta={{ finish: stale, coming: [] }} now={NOW} />} />);
    expect(document.querySelector("[data-head-cells]")).toBeNull();
    expect(document.querySelector("[data-status-words]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).not.toBeNull();
  });

  it("says a finish that has only just passed as it was, unsure as it is: the host's next look is on its way", () => {
    // The minute it is read in is a time nobody gave.
    cells(eta(-1));
    const said = etaWords(NOW - MIN, NOW - MIN);
    expect(`${lines()[0].textContent} ${lines()[1].textContent}`).toBe(`Done ${said}`);
    expect(etaWords(NOW - MIN, NOW)).toBe(said);
  });
});

describe("the head's percent", () => {
  // The batch's own percent as the host sends it: 58% of five hours of expected work behind it, five clocks running.
  const progress = { worked: 58 * 180_000, total: 18_000_000, rate: 5 };
  const percent = () => document.querySelector("[data-head-percent]");

  it("leads the finish under Done with how far through its work the batch is: the host's number, a figure", () => {
    const finish = eta(60);
    draw(<HeadCells eta={{ finish, progress, coming: [] }} now={NOW} />);
    const el = percent()!;
    const said = percentOf(progress, finish.asOf, NOW);
    expect(said).toBe(58);
    expect(el.textContent).toBe(`${said}%`);
    // Under its quiet word, which says what it is to the eye and to a reader alike.
    const cell = el.closest("[data-head-done]")!;
    expect(cell.firstElementChild!.textContent).toBe("Done");
    expect(cell.lastElementChild).toBe(el);
    expect(cell.textContent).toBe("Done58%");
    // Before the finish, in the cells' reading order.
    expect(cell.nextElementSibling).toBe(document.querySelector("[data-finish]"));
    expect(classes(el)).toEqual(expect.arrayContaining([...FIGURE_CLASS.split(" "), "text-foreground"]));
  });

  it("reads on the clock it is handed: the host's worked clock counted on to now", () => {
    const finish = eta(60);
    const later = NOW + 6 * MIN;
    const { rerender } = draw(<HeadCells eta={{ finish, progress, coming: [] }} now={NOW} />);
    expect(percent()!.textContent).toBe("58%");
    rerender(
      <TooltipProvider>
        <HeadCells eta={{ finish, progress, coming: [] }} now={later} />
      </TooltipProvider>,
    );
    const moved = percentOf(progress, finish.asOf, later);
    expect(moved).toBeGreaterThan(58);
    expect(percent()!.textContent).toBe(`${moved}%`);
  });

  it("is the host's number as percentOf says it, floor and ceiling included", () => {
    for (const p of [
      { worked: 2_220_000, total: 3_600_000, rate: 0 },
      { worked: 1_800_000, total: 4_000_000, rate: 1, floor: 50 },
      { worked: 3_600_000, total: 3_600_000, rate: 1 },
    ]) {
      const finish = eta(60);
      draw(<HeadCells eta={{ finish, progress: p, coming: [] }} now={NOW} />);
      expect(percent()!.textContent).toBe(`${percentOf(p, finish.asOf, NOW)}%`);
      cleanup();
    }
    // Never 100 while the work goes on.
    draw(<HeadCells eta={{ finish: eta(60), progress: { worked: 3_600_000, total: 3_600_000, rate: 1 }, coming: [] }} now={NOW} />);
    expect(percent()!.textContent).toBe("99%");
  });

  it("beside something that waits on him the finish says it holds only once he has acted: needs you first, under the time on its edge, in amber", () => {
    const finishCell = () => document.querySelector("[data-finish]")!;
    draw(<HeadCells eta={{ finish: eta(60, { slip: 25 * MIN }), coming: [] }} now={NOW} needs />);
    const said = [...finishCell().children].map((el) => el.textContent);
    // The quiet word, the clock, how late, then the condition: one column, one edge.
    expect(said).toEqual(["Done about", expect.any(String), "25 min late", "needs you first"]);
    const needs = finishCell().querySelector("[data-finish-needs]")!;
    expect(classes(needs)).toEqual(expect.arrayContaining(["text-xs", "text-warning", "whitespace-nowrap"]));
    // A screen reader hears it with the time.
    expect(finishCell().getAttribute("aria-description")).toMatch(/, needs you first$/);
    cleanup();
    // With nothing waiting on him the finish is the plain promise it was.
    draw(<HeadCells eta={{ finish: eta(60), coming: [] }} now={NOW} />);
    expect(finishCell().querySelector("[data-finish-needs]")).toBeNull();
    expect(finishCell().getAttribute("aria-description")).not.toMatch(/needs you/);
  });

  it("is not drawn without the host's progress, without a finish, or with a finish whose moment has passed", () => {
    draw(<HeadCells eta={{ finish: eta(60), coming: [] }} now={NOW} />);
    expect(percent()).toBeNull();
    expect(document.querySelector("[data-head-done]")).toBeNull();
    // The finish keeps its cell alone.
    expect(document.querySelector("[data-head-cells]")!.children).toHaveLength(1);
    cleanup();
    const { container } = draw(<HeadCells eta={{ progress, heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] }} now={NOW} />);
    expect(percent()).toBeNull();
    expect(container.textContent).toBe("");
    cleanup();
    const bare = draw(<HeadCells eta={{ finish: eta(-15), progress, coming: [] }} now={NOW} />);
    expect(percent()).toBeNull();
    expect(bare.container.textContent).toBe("");
  });
});

describe("the head with no finish", () => {
  it("says what holds the finish under the sentence, muted, when the host says why; nothing from a host that does not", () => {
    draw(<HeadFinish eta={{ heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] }} />);
    const none = document.querySelector("[data-no-finish]")!;
    expect(none.textContent).toBe("No finish yet: iPad layout has no estimate");
    expect(classes(none)).toEqual(expect.arrayContaining(["text-muted-foreground", "min-w-0"]));
    expect(document.querySelector("[data-finish]")).toBeNull();
    cleanup();
    draw(<HeadFinish eta={{ heldBy: { title: "iPad layout", more: 2, why: "no-time" }, coming: [] }} />);
    expect(document.querySelector("[data-no-finish]")!.textContent).toBe("No finish yet: iPad layout and 2 more have no estimate");
    cleanup();
    draw(<HeadFinish eta={{ heldBy: { title: "Tests", more: 0, why: "failed" }, coming: [] }} />);
    expect(document.querySelector("[data-no-finish]")!.textContent).toBe("No finish yet: Tests failed");
    cleanup();
    draw(<HeadFinish eta={{ heldBy: { title: "Foundation", more: 0, why: "missing" }, coming: [] }} />);
    expect(document.querySelector("[data-no-finish]")!.textContent).toBe("No finish yet: no thread is called Foundation");
    cleanup();
    // A long name gives way before what happened to it does: the name is the part that is cut.
    const long = "The second half of the phone board, with the conflict screen and the retry of failed sends in one pass";
    draw(<HeadFinish eta={{ heldBy: { title: long, more: 0, why: "failed" }, coming: [] }} />);
    const [lead, name, tail] = [...document.querySelector("[data-no-finish]")!.children];
    expect([lead.textContent, name.textContent, tail.textContent]).toEqual(["No finish yet: ", long, " failed"]);
    expect(classes(lead)).toContain("shrink-0");
    expect(classes(tail)).toContain("shrink-0");
    expect(classes(name)).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    cleanup();
    // An older host's answer has no reason: the head stays bare.
    const { container } = draw(<HeadFinish eta={{ coming: [] }} />);
    expect(container.textContent).toBe("");
  });

  it("is nothing once the batch has a finish, live or not: the finish is the cells'", () => {
    for (const finish of [eta(60), eta(-15)]) {
      const { container } = draw(<HeadFinish eta={{ finish, heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] }} />);
      expect(container.textContent).toBe("");
      cleanup();
    }
  });

  it("stands first on the head's second line, under the sentence; told it is long, the line is its alone", () => {
    const status = { line: "Four of nine are done.", at: NOW - 2 * MIN, movedAt: null, stale: false };
    const held = <HeadFinish eta={{ heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] }} />;
    draw(<StatusHead status={status} now={NOW} finish={held} />);
    const none = document.querySelector("[data-no-finish]")!;
    const age = document.querySelector("[data-status-age]")!;
    expect(none.parentElement).toBe(age.parentElement);
    expect(none.parentElement!.firstElementChild).toBe(none);
    expect(classes(age)).toContain("shrink-[999]");
    cleanup();
    // After a finish that ends in muted words the age is not drawn at any width (the design council, round 7).
    draw(<StatusHead status={status} now={NOW} finish={held} finishLong />);
    expect(document.querySelector("[data-no-finish]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    draw(<StatusHead status={null} now={NOW} finish={held} />);
    expect(document.querySelector("[data-no-finish]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    // With no finish the age keeps its width, as before.
    draw(<StatusHead status={status} now={NOW} />);
    expect(classes(document.querySelector("[data-status-age]"))).toContain("shrink-0");
  });
});

describe("the head with its cells", () => {
  const status = { line: "Four of nine are done.", at: NOW - 2 * MIN, movedAt: null, stale: false };
  const progress = { worked: 58 * 180_000, total: 18_000_000, rate: 5 };
  const withCells = (s: typeof status | null = status, loaded = true) =>
    draw(<StatusHead status={s} now={NOW} loaded={loaded} cells={<HeadCells eta={{ finish: eta(60, { slip: 45 * MIN }), progress, coming: [] }} now={NOW} />} />);

  it("holds the sentence and the cells in one grid, the sentence first in reading order, the cells beside it and under it in a narrow head", () => {
    withCells();
    const words = document.querySelector("[data-status-words]")!;
    const box = document.querySelector("[data-head-cells]")!;
    expect(words.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The sentence's block, which takes what the cells leave, then the cells in their own.
    const figures = box.parentElement!;
    expect(figures.hasAttribute("data-head-figures")).toBe(true);
    const grid = figures.parentElement!;
    expect(grid.firstElementChild!.contains(words)).toBe(true);
    expect(classes(grid)).toEqual(expect.arrayContaining(["grid", "items-start", "grid-cols-[minmax(0,1fr)_auto]", "@max-[28rem]/head:grid-cols-1"]));
    expect(classes(figures)).toEqual(expect.arrayContaining(["col-start-2", "row-start-1", "@max-[40rem]/head:row-start-2", "@max-[28rem]/head:row-start-3"]));
    // Each fact once: the percent, the finish and how late in the cells, none on the line under the sentence.
    expect(document.querySelectorAll("[data-head-percent]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-finish]")).toHaveLength(1);
    expect(document.querySelector("[data-finish-late]")!.closest("[data-head-cells]")).toBe(box);
    expect(document.querySelector("[data-finish-line]")).toBeNull();
  });

  it("keeps the age under the sentence, on its left edge, at its own width", () => {
    withCells();
    const age = document.querySelector("[data-status-age]")!;
    const row = document.querySelector("[data-head-cells]")!.parentElement!;
    expect(age.textContent).toBe("Updated 2 min ago");
    // The line under the row, not in it.
    expect(row.contains(age)).toBe(false);
    expect(row.compareDocumentPosition(age) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(age.parentElement!.parentElement).toBe(row.parentElement);
    expect(classes(age)).toContain("shrink-0");
  });

  it("draws the cells with no status too, and none while the status is loading", () => {
    withCells(null);
    expect(document.querySelector("[data-head-cells]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    withCells(status, false);
    // The cells handed wait with the status; the bones draw a sample's in their place, in the inert drawing.
    expect([...document.querySelectorAll("[data-head-cells]")].every((el) => el.closest("[skullet-loading]"))).toBe(true);
  });
});

describe("the folded strip's finish", () => {
  const status = { line: "Four of nine are done.", at: NOW - 2 * MIN, movedAt: null, stale: false };

  it("stands ahead of the age on the strip's first line, in the head's own words, and takes no hover of its own inside the press", () => {
    draw(<StatusStrip status={status} needs="" now={NOW} onShow={() => {}} finish={<FinishLine finish={eta(60, { slip: 45 * MIN })} now={NOW} />} />);
    const line = document.querySelector("[data-status-strip] [data-finish-line]")!;
    const age = document.querySelector("[data-status-strip] [data-status-age]")!;
    const words = document.querySelector("[data-status-strip] [data-status-words]")!;
    // The finish and the age are one group after the sentence: beside it, or under it together.
    expect(words.nextElementSibling).toBe(line.parentElement);
    expect(line.parentElement!.hasAttribute("data-strip-times")).toBe(true);
    expect(line.nextElementSibling).toBe(age);
    expect(line.textContent).toBe(`Done ${etaWords(NOW + 60 * MIN, NOW)}, 45 min later than planned`);
    // The sentence keeps the width that holds it whole: with no room beside it the finish and the age go under it.
    expect(classes(words)).toEqual(expect.arrayContaining(["basis-[22rem]", "flex-1", "line-clamp-2"]));
    expect(classes(words.parentElement)).toContain("flex-wrap");
    // The age never takes a line of its own: with no room beside the finish it wraps out of the group's one line.
    expect(classes(line.parentElement)).toEqual(expect.arrayContaining(["flex-wrap", "h-4", "overflow-hidden"]));
    expect(line.querySelector("[data-finish]")!.hasAttribute("aria-description")).toBe(false);
    expect(line.closest("button")).toBe(document.querySelector("[data-strip-press]"));
    // Told the finish ends in muted words, the strip draws no age after it, as the head does not.
    cleanup();
    draw(<StatusStrip status={status} needs="" now={NOW} onShow={() => {}} finish={<FinishLine finish={eta(60, { slip: 45 * MIN })} now={NOW} />} finishLong />);
    expect(document.querySelector("[data-status-strip] [data-finish-line]")).not.toBeNull();
    expect(document.querySelector("[data-status-strip] [data-status-age]")).toBeNull();
  });

  it("is said with no status too, and nothing is drawn with no finish", () => {
    draw(<StatusStrip status={null} needs="" now={NOW} onShow={() => {}} finish={<FinishLine finish={eta(60)} now={NOW} />} />);
    expect(document.querySelector("[data-status-strip] [data-finish]")!.textContent).toBe(`Done ${etaWords(NOW + 60 * MIN, NOW)}`);
    cleanup();
    draw(<StatusStrip status={status} needs="" now={NOW} onShow={() => {}} />);
    expect(document.querySelector("[data-status-strip] [data-finish]")).toBeNull();
    // With no finish the age alone stands beside the sentence, and wraps under it where the strip is too narrow for both.
    expect(classes(document.querySelector("[data-status-strip] [data-status-words]")!.parentElement)).toContain("flex-wrap");
  });
});

describe("a row's clock under Done by", () => {
  const view = (digest: BoardDigest, due: boolean) =>
    draw(<MasterRowView meta={meta()} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={due ? rowDue(digest, NOW) : "41m"} due={due} />);

  it("is the row's finish, bare, in the foreground, said as Done by to a screen reader", () => {
    view({ eta: eta(68) }, true);
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.textContent).toBe(`Done by ${dueClock(NOW + 68 * MIN, NOW)}`);
    expect(clock.querySelector(".sr-only")?.textContent).toBe("Done by ");
    expect(clock.hasAttribute("data-due")).toBe(true);
    // The Done by column's 96px, its figure on the right edge: the row's 13px in semibold, in the foreground.
    expect(classes(clock)).toEqual(expect.arrayContaining(["w-24", "shrink-0", "tabular-nums", "text-foreground", "justify-end", "text-[13px]", "font-semibold"]));
    expect(classes(clock)).not.toContain("text-muted-foreground");
    // It heads the due cell, the row's last column.
    const cell = document.querySelector("[data-due-cell]")!;
    expect(cell.firstElementChild).toBe(clock);
    expect(cell.parentElement!.lastElementChild).toBe(cell);
    expect(classes(cell)).toEqual(expect.arrayContaining(["flex-col", "items-end"]));
  });

  it("is empty, with nothing said, for a row its host gave no time", () => {
    view({}, true);
    expect(document.querySelector("[data-clock]")!.textContent).toBe("");
  });

  it("says a finish that has slipped under the clock on its right edge, in the foreground at medium weight, never amber", () => {
    const late: BoardDigest = { state: "Two columns work in landscape; portrait is next.", eta: eta(68, { slip: 20 * MIN }) };
    const row = (m: SessionMeta, due = true) =>
      draw(<MasterRowView meta={m} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={due ? rowDue(late, NOW) : "41m"} due={due} now={NOW} />);
    row(meta());
    const fact = document.querySelector("[data-line-late]")!;
    expect(fact.textContent).toBe("20 min late");
    // Under the finish, on the Done by edge: the cell's second line.
    const clock = document.querySelector("[data-clock]")!;
    expect(fact.previousElementSibling).toBe(clock);
    expect(fact.parentElement!.hasAttribute("data-due-cell")).toBe(true);
    expect(classes(fact)).toEqual(expect.arrayContaining(["text-xs", "font-medium", "text-foreground", "whitespace-nowrap"]));
    expect(fact.className).not.toMatch(/warning|destructive|muted/);
    // The sentence is the sentence alone: how late is never on its line.
    expect(document.querySelector("[data-row-status]")!.textContent).toBe("Two columns work in landscape; portrait is next");
    // The clock is the revised time, in the foreground as every finish is, with no word of its own.
    expect(clock.textContent).toBe(`Done by ${dueClock(NOW + 68 * MIN, NOW)}`);
    expect(classes(clock)).toContain("text-foreground");
    expect(clock.hasAttribute("aria-description")).toBe(false);
    // The row's name for a reader says it with the line.
    expect(document.querySelector("[data-row-status]")?.getAttribute("aria-label")).toBe("Working: Two columns work in landscape; portrait is next, 20 min late");
    cleanup();
    // With the command's count or sign of life too, how late is still said in its place.
    row(meta({ busyWith: { line: "Running the tests", since: NOW - 5 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } }));
    expect(document.querySelector("[data-line-late]")!.textContent).toBe("20 min late");
    cleanup();
    // Where the row's clock is no finish (its heading says nothing over it), no lateness is said either.
    row(meta(), false);
    expect(document.querySelector("[data-line-late]")).toBeNull();
  });

  it("stands how late under the finish on every shape: a Working row with no bar, one with a bar, and a Waiting row", () => {
    const LINE = "Two columns work in landscape; portrait is next";
    const words = "Two columns work in landscape; portrait is next.";
    const late = (over: Partial<BoardDigest> = {}): BoardDigest => ({ state: words, eta: eta(68, { slip: 55 * MIN }), ...over });
    const working = (m: SessionMeta, digest: BoardDigest) =>
      draw(<MasterRowView meta={m} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(digest, NOW)} due now={NOW} />);
    const underClock = () => {
      const fact = document.querySelector<HTMLElement>("[data-line-late]")!;
      expect(fact.textContent).toBe("55 min late");
      expect(fact.previousElementSibling).toBe(document.querySelector("[data-clock]"));
      expect(fact.parentElement!.hasAttribute("data-due-cell")).toBe(true);
      // Never on the status's line.
      expect(fact.closest("[data-row-status]")).toBeNull();
    };

    // A Working row with no bar.
    working(meta({ threadType: "chat" }), late());
    underClock();
    expect(document.querySelector("[data-row-status]")!.textContent).toBe(LINE);
    cleanup();

    // A Working row with a bar: the same place; the status under the title is the sentence alone.
    working(meta({ threadType: "implementation" }), late({ todos: [{ content: "Landscape", status: "completed" }, { content: "Portrait", status: "in_progress" }] }));
    expect(document.querySelector("[data-task-bar]")).not.toBeNull();
    underClock();
    expect(document.querySelector("[data-row-status]")!.textContent).toBe(LINE);
    cleanup();

    // A Waiting row with a finish: its cause under its title, the slip under its clock; no comma joins them.
    draw(<MasterRowView meta={meta()} digest={{ wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13, { slip: 55 * MIN }) }} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock="7:25 AM" due now={NOW} />);
    underClock();
    const cause = document.querySelector<HTMLElement>("[data-row-status]")!;
    expect(cause.textContent).toBe("Waiting to merge, 1 ahead");
    expect(cause.previousElementSibling!.querySelector("[data-row-title]")).not.toBeNull();
  });

  it("keeps a Waiting row's amber fact under its clock, apart from its cause", () => {
    const quiet = meta({ busyWith: { line: "Running the merge tests", since: NOW - 32 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } });
    draw(<MasterRowView meta={quiet} digest={{ wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13) }} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock="7:25 AM" due now={NOW} />);
    const fact = document.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(fact.hasAttribute("data-quiet")).toBe(true);
    expect(fact.textContent).toBe("no output for 11m");
    expect(classes(fact)).toContain("text-warning");
    expect(fact.parentElement!.hasAttribute("data-due-cell")).toBe(true);
    expect(document.querySelector("[data-row-status]")!.textContent).toBe("Waiting to merge, 1 ahead");
    // On time: nothing says late.
    expect(document.querySelector("[data-line-late]")).toBeNull();
  });

  it("says the slip once in the row's name, whichever shape the row has", () => {
    const late: BoardDigest = { state: "Running tests", eta: eta(68, { slip: 20 * MIN }), todos: [{ content: "Tests", status: "in_progress" }, { content: "Merge", status: "pending" }] };
    for (const tasksOpen of [false, true]) {
      draw(<MasterRowView meta={meta()} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(late, NOW)} due now={NOW} tasksOpen={tasksOpen} />);
      const name = computeAccessibleName(document.querySelector("[data-group='working']")!);
      expect(name.match(/20 min late/g)).toHaveLength(1);
      // The words on screen are the eye's: the label says them to a reader.
      expect(document.querySelector("[data-line-late]")!.getAttribute("aria-hidden")).toBe("true");
      cleanup();
    }
  });

  it("says a Waiting row's slip under its clock, and both it and the amber fact, its clock muted, when its command has gone quiet", () => {
    // A thread waiting to merge, twenty minutes past the time first shown for it.
    const late: BoardDigest = { wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13, { slip: 20 * MIN }) };
    const waiting = (m: SessionMeta) =>
      draw(<MasterRowView meta={m} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock={rowDue(late, NOW)} due now={NOW} />);
    waiting(meta());
    const fact = document.querySelector("[data-line-late]")!;
    expect(fact.textContent).toBe("20 min late");
    expect(classes(fact)).toContain("text-foreground");
    expect(fact.previousElementSibling).toBe(document.querySelector("[data-clock]"));
    expect(document.querySelector("[data-line-fact]")).toBeNull();
    expect(classes(document.querySelector("[data-clock]"))).toContain("text-foreground");
    expect(computeAccessibleName(document.querySelector("[data-group='waiting']")!).match(/20 min late/g)).toHaveLength(1);
    cleanup();
    // Its command has printed nothing for eleven minutes: late and quiet, each said, in that order under the clock.
    waiting(meta({ busyWith: { line: "Running the merge tests", since: NOW - 32 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } }));
    const cell = document.querySelector("[data-due-cell]")!;
    expect([...cell.children].map((c) => c.textContent)).toEqual([`Done by ${rowDue(late, NOW)}`, "20 min late", "no output for 11m"]);
    // The finish is unsure, so how late it is reads muted with it; the amber fact keeps its tone.
    expect(classes(cell.children[1])).toContain("text-muted-foreground");
    expect(classes(cell.children[1])).not.toContain("text-foreground");
    expect(classes(cell.children[2])).toContain("text-warning");
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.hasAttribute("data-unsure")).toBe(true);
    expect(classes(clock)).not.toContain("text-foreground");
    const name = computeAccessibleName(document.querySelector("[data-group='waiting']")!);
    expect(name).toMatch(/20 min late, no output for 11m/);
    cleanup();
    // On time and alive, the row is as it was: its cause alone.
    draw(<MasterRowView meta={meta()} digest={{ wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13) }} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock="7:25 AM" due now={NOW} />);
    expect(document.querySelector("[data-line-fact]")).toBeNull();
    expect(document.querySelector("[data-line-late]")).toBeNull();
  });

  it("says a Working row both late and quiet, the amber fact under how late, and mutes the clock of a thread that may be stuck", () => {
    const late: BoardDigest = { state: "Large files stall on cellular; trying smaller pieces.", eta: eta(53, { slip: 25 * MIN }) };
    const quiet = meta({ busyWith: { line: "Running the upload test", since: NOW - 32 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } });
    draw(<MasterRowView meta={quiet} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(late, NOW)} due now={NOW} />);
    const fact = document.querySelector("[data-line-fact]")!;
    expect(fact.textContent).toBe("no output for 11m");
    expect(fact.hasAttribute("data-quiet")).toBe(true);
    expect(classes(fact)).toContain("text-warning");
    // Each in its own place on the Done by edge: the finish, how late, then the amber fact.
    const late25 = document.querySelector("[data-line-late]")!;
    expect(late25.textContent).toBe("25 min late");
    expect(late25.nextElementSibling).toBe(fact);
    // Read off a finish that may itself be later, how late is no surer: muted with the clock, never amber.
    expect(classes(late25)).toContain("text-muted-foreground");
    expect(classes(late25)).not.toContain("text-foreground");
    expect(late25.className).not.toMatch(/warning/);
    expect(fact.closest("[data-row-status]")).toBeNull();
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.textContent).toBe(`Done by ${dueClock(NOW + 53 * MIN, NOW)}`);
    expect(clock.hasAttribute("data-unsure")).toBe(true);
    expect(classes(clock)).toContain("text-muted-foreground");
    expect(classes(clock)).not.toContain("text-foreground");
  });

  it("is how long, muted, where the heading says nothing over it", () => {
    view({ eta: eta(68) }, false);
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.textContent).toBe("41m");
    expect(clock.hasAttribute("data-due")).toBe(false);
    expect(classes(clock)).toContain("text-muted-foreground");
    expect(classes(clock)).not.toContain("text-foreground");
  });

  it("ends each open task not done with when it is expected done, the one in hand in the foreground, and shows task names without their minutes", () => {
    const todos: TodoItem[] = [
      { content: "Read the brief (10m)", status: "completed" },
      { content: "Write the rule (40m)", status: "in_progress" },
      { content: "Tests (15m)", status: "pending" },
      { content: "Merge", status: "pending" },
    ];
    const steps = [
      { name: "Write the rule", status: "in_progress" as const, at: NOW + 23 * MIN, minutes: 40 },
      { name: "Tests", status: "pending" as const, at: NOW + 38 * MIN, minutes: 15 },
      { name: "Merge", status: "pending" as const },
    ];
    const digest: BoardDigest = { todos, eta: { ...eta(68), steps } };
    draw(<MasterRowView meta={meta()} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(digest, NOW)} due now={NOW} tasksOpen />);
    const rows = [...document.querySelectorAll("[data-task-fold] li")];
    expect(rows.map((li) => li.querySelector(".task-label")?.textContent)).toEqual(["Read the brief", "Write the rule", "Tests", "Merge"]);
    expect(rows.map((li) => li.querySelector("[data-task-due]")?.textContent ?? null)).toEqual([null, `Done by ${dueClock(NOW + 23 * MIN, NOW)}`, `Done by ${dueClock(NOW + 38 * MIN, NOW)}`, null]);
    expect(classes(rows[1].querySelector("[data-task-due]"))).toContain("text-foreground");
    expect(classes(rows[2].querySelector("[data-task-due]"))).toContain("text-muted-foreground");
    // The row's own line names the task in hand without its minutes.
    cleanup();
    draw(<MasterRowView meta={meta()} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock="" />);
    expect(document.querySelector("[data-row-said]")?.textContent).toBe("Write the rule");
    // Where the row shows no finish (its heading says nothing), its tasks show none either.
    expect(document.querySelector("[data-task-due]")).toBeNull();
  });
});

describe("a running step under Done by", () => {
  const step: LiveStep = { id: "gate", name: "Gate", kind: "gate", status: "running", detail: "", startedAt: NOW - 5 * MIN, log: [] };
  const clock = () => document.querySelector("[data-step='gate'] [data-clock]")!;

  it("says when it will be done in place of how long it has run, or nothing with no time; elsewhere how long", () => {
    draw(<StepRow step={step} rules={{ land: "as-they-finish" }} clock={NOW} due="7:25 AM" />);
    expect(clock().textContent).toBe("Done by 7:25 AM");
    expect(classes(clock())).toContain("text-foreground");
    cleanup();
    draw(<StepRow step={step} rules={{ land: "as-they-finish" }} clock={NOW} due="" />);
    expect(clock().textContent).toBe("");
    cleanup();
    draw(<StepRow step={step} rules={{ land: "as-they-finish" }} clock={NOW} />);
    expect(clock().textContent).toBe("5m");
    expect(clock().hasAttribute("data-due")).toBe(false);
  });

  it("keeps how long ago for a step that failed, whatever the heading says", () => {
    draw(<StepRow step={{ ...step, status: "failed", endedAt: NOW - 2 * MIN }} rules={{ land: "as-they-finish" }} clock={NOW} due="7:25 AM" />);
    expect(clock().textContent).toBe("2m");
  });
});

describe("a thing that has not started", () => {
  const [planned, tests, release] = comingRows([
    { kind: "planned", id: "p1", title: "Release notes", after: ["Conflict screen"], eta: eta(123) },
    { kind: "step", id: "gate", title: "Gate", stepKind: "gate", eta: eta(135) },
    { kind: "step", id: "release", title: "Release", stepKind: "release" },
  ]);
  const row = () => document.querySelector("[data-coming]")!;

  it("is its name, why it waits and when it will be done, on a waiting row's columns, and takes no press", () => {
    draw(<ComingRowView coming={planned} now={NOW} />);
    expect(row().getAttribute("data-coming")).toBe("planned");
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Release notes");
    expect(row().querySelector("[data-row-status]")?.textContent).toBe("After Conflict screen");
    expect(row().querySelector("[data-clock]")?.textContent).toBe(`Done by ${dueClock(NOW + 123 * MIN, NOW)}`);
    expect(classes(row().querySelector("[data-clock]"))).toEqual(expect.arrayContaining(["w-24", "text-foreground", "font-semibold"]));
    expect(row().querySelector("button, a, [tabindex], [role='button']")).toBeNull();
  });

  it("stands on the board's columns: the glyph in the 72px lead, the title with why it waits under it, then an empty Model and Done and its finish", () => {
    draw(<ComingRowView coming={planned} now={NOW} />);
    // The lead column every row keeps (16px under 28rem), so the titles start on one edge down the board.
    expect(classes(row())).toEqual(expect.arrayContaining(LEAD_GRID_CLASS.split(" ")));
    // No border of its own: its glyph on the pane's 8px, where a thread row's stands.
    expect(classes(row())).toEqual(expect.arrayContaining(["border-0", "px-2"]));
    const [lead, body] = [...row().children];
    expect(lead.querySelector("svg")).not.toBeNull();
    expect(classes(lead)).not.toContain("justify-center");
    // The thread's cell: the title, and on its left edge under it why it waits.
    const [thread, ends] = [...body.children];
    expect(classes(body)).toEqual(expect.arrayContaining(COLUMN_GAP_CLASS.split(" ")));
    expect(thread.firstElementChild!.contains(row().querySelector("[data-row-title]"))).toBe(true);
    expect(thread.lastElementChild!.contains(row().querySelector("[data-row-status]"))).toBe(true);
    expect(classes(thread)).toEqual(expect.arrayContaining(["flex-col", "flex-1", "min-w-0"]));
    // The ends: Model's column and Done's, kept empty on their widths, then the clock on the right edge.
    const [model, done, clock] = [...ends.children];
    expect(classes(ends)).toEqual(expect.arrayContaining(COLUMN_GAP_CLASS.split(" ")));
    expect(classes(model)).toEqual(expect.arrayContaining(MODEL_COLUMN_CLASS.split(" ")));
    expect(classes(done)).toEqual(expect.arrayContaining(DONE_COLUMN_CLASS.split(" ")));
    expect(model.textContent).toBe("");
    expect(done.textContent).toBe("");
    expect(clock).toBe(row().querySelector("[data-clock]"));
    expect(classes(clock)).toEqual(expect.arrayContaining(CLOCK_COLUMN_CLASS.split(" ").filter((c) => !["text-xs", "text-muted-foreground"].includes(c))));
    // Its cause takes a second line in a narrow pane rather than be cut.
    expect(classes(row().querySelector("[data-row-status]"))).toEqual(expect.arrayContaining(["@max-[32rem]:line-clamp-2", "@max-[32rem]:whitespace-normal"]));
  });

  it("says a step by the word the board uses for it", () => {
    draw(<ComingRowView coming={tests} now={NOW} />);
    expect(row().getAttribute("data-coming")).toBe("step");
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Tests");
    expect(row().querySelector("[data-row-status]")?.textContent).toBe("When every thread is done");
  });

  it("has no time, and keeps its column, when the host cannot say", () => {
    draw(<ComingRowView coming={release} now={NOW} />);
    expect(row().querySelector("[data-row-status]")?.textContent).toBe("After the tests");
    const clock = row().querySelector("[data-clock]")!;
    expect(clock.textContent).toBe("");
    expect(classes(clock)).toContain("w-24");
    expect(clock.hasAttribute("data-due")).toBe(false);
    // The ends keep their columns with no time too.
    expect(clock.parentElement!.children).toHaveLength(3);
  });
});
