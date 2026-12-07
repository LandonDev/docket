// @vitest-environment jsdom
/** The board's expected times (docs/agents/etas.md "What he sees"): the head's finish, a row's finish in its clock
 *  column, a step's, each open task's, and the rows for what has not started. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { computeAccessibleName } from "dom-accessibility-api";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { Eta } from "@server/shared/contract-eta";
import { dueClock, etaWords } from "@shared/etaWords";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { wireMeta } from "../../../test/fakeMetaLink";
import { comingRows } from "./boardModel";
import { StatusHead, StatusStrip } from "./boardParts";
import { ComingRowView, FinishLine, HeadFinish } from "./boardTimes";
import { StepRow } from "./BoardRows";
import { MasterRowView } from "./MasterRow";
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

describe("the head's finish", () => {
  const head = (finish: Eta) => draw(<HeadFinish eta={{ finish, coming: [] }} now={NOW} />);

  it("says Done and the time on this device's clock, the time in medium weight, in the foreground and never cut", () => {
    head(eta(153));
    const finish = document.querySelector("[data-finish]")!;
    expect(finish.textContent).toBe(`Done ${etaWords(NOW + 153 * MIN, NOW)}`);
    expect(finish.textContent).toMatch(/^Done about \d{1,2}:\d\d [AP]M$/);
    expect(finish.querySelector(".font-medium")?.textContent).toBe(etaWords(NOW + 153 * MIN, NOW).replace(/^about /, ""));
    expect(classes(finish)).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap", "text-foreground"]));
    expect(classes(finish.parentElement)).toContain("tabular-nums");
    expect(finish.hasAttribute("data-late")).toBe(false);
    expect(document.querySelector("[data-finish-late]")).toBeNull();
  });

  it("says how far it has slipped in words after the time, muted: the same ink, no amber, and the words cut before the time is", () => {
    head(eta(60, { slip: 45 * MIN }));
    const finish = document.querySelector("[data-finish]")!;
    expect(finish.hasAttribute("data-late")).toBe(true);
    expect(finish.className).not.toContain("warning");
    expect(classes(finish)).toContain("text-foreground");
    const late = document.querySelector("[data-finish-late]")!;
    expect(late.previousElementSibling).toBe(finish);
    expect(finish.parentElement!.textContent).toBe(`Done ${etaWords(NOW + 60 * MIN, NOW)}, 45 min later than planned`);
    expect(classes(late)).toEqual(expect.arrayContaining(["text-muted-foreground", "truncate", "min-w-0"]));
    expect(late.className).not.toMatch(/warning|destructive/);
    cleanup();
    head(eta(60, { slip: 80 * MIN }));
    expect(document.querySelector("[data-finish-late]")!.textContent).toBe(", 1 hr 20 min later than planned");
    // The hover keeps the range and what the time rests on: how late is on the line, said once.
    expect(document.querySelector("[data-finish]")!.getAttribute("aria-description")).toMatch(/^Likely .+ to .+\. From 40 finished steps and threads like it, and its pace so far\.$/);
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
          <HeadFinish eta={{ finish: time, coming: [] }} now={now} />
          <ComingRowView coming={last} now={now} />
        </>,
      );
      const said = document.querySelector("[data-coming] [data-clock]")!.textContent!.replace(/^Done by /, "");
      expect(said).toBe(column);
      expect(document.querySelector("[data-finish]")!.textContent).toBe(`Done about ${said}`);
      // A thread row's clock says it the same way.
      expect(rowDue({ eta: time }, now)).toBe(column);
      cleanup();
    }
  });

  it("stands first on the head's second line, with the age giving way before it; with no status it has the line alone", () => {
    const status = { line: "Four of nine are done.", at: NOW - 2 * MIN, movedAt: null, stale: false };
    const finish = <HeadFinish eta={{ finish: eta(60), coming: [] }} now={NOW} />;
    draw(<StatusHead status={status} now={NOW} finish={finish} />);
    const line = document.querySelector("[data-finish-line]")!;
    const age = document.querySelector("[data-status-age]")!;
    expect(line.parentElement).toBe(age.parentElement);
    expect(line.parentElement!.firstElementChild).toBe(line);
    expect(line.firstElementChild).toBe(document.querySelector("[data-finish]"));
    expect(classes(age)).toContain("shrink-[999]");
    expect(classes(age)).not.toContain("shrink-0");
    cleanup();
    draw(<StatusHead status={null} now={NOW} finish={finish} />);
    expect(document.querySelector("[data-finish]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    // With no finish the age keeps its width, as before.
    draw(<StatusHead status={status} now={NOW} />);
    expect(classes(document.querySelector("[data-status-age]"))).toContain("shrink-0");
    cleanup();
    // A finish that ends in muted words (how late it is, why there is none) has the line at every width: the age
    // after it would be a second muted fact parted from it by space alone (the design council, round 7).
    draw(<StatusHead status={status} now={NOW} finish={<HeadFinish eta={{ finish: eta(60, { slip: 45 * MIN }), coming: [] }} now={NOW} />} finishLong />);
    expect(document.querySelector("[data-finish-line]")!.textContent).toMatch(/45 min later than planned$/);
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    draw(<StatusHead status={status} now={NOW} finish={<HeadFinish eta={{ heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] }} now={NOW} />} finishLong />);
    expect(document.querySelector("[data-no-finish]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    draw(<StatusHead status={status} now={NOW} finish={finish} />);
    expect(document.querySelector("[data-status-age]")).not.toBeNull();
  });

  it("says what holds the finish where the finish would stand, muted, when the host says why; nothing from a host that does not", () => {
    draw(<HeadFinish eta={{ heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] }} now={NOW} />);
    const none = document.querySelector("[data-no-finish]")!;
    expect(none.textContent).toBe("No finish yet: iPad layout has no estimate");
    expect(classes(none)).toEqual(expect.arrayContaining(["text-muted-foreground", "min-w-0"]));
    expect(document.querySelector("[data-finish]")).toBeNull();
    cleanup();
    draw(<HeadFinish eta={{ heldBy: { title: "iPad layout", more: 2, why: "no-time" }, coming: [] }} now={NOW} />);
    expect(document.querySelector("[data-no-finish]")!.textContent).toBe("No finish yet: iPad layout and 2 more have no estimate");
    cleanup();
    draw(<HeadFinish eta={{ heldBy: { title: "Tests", more: 0, why: "failed" }, coming: [] }} now={NOW} />);
    expect(document.querySelector("[data-no-finish]")!.textContent).toBe("No finish yet: Tests failed");
    cleanup();
    draw(<HeadFinish eta={{ heldBy: { title: "Foundation", more: 0, why: "missing" }, coming: [] }} now={NOW} />);
    expect(document.querySelector("[data-no-finish]")!.textContent).toBe("No finish yet: no thread is called Foundation");
    cleanup();
    // A long name gives way before what happened to it does: the name is the part that is cut.
    const long = "The second half of the phone board, with the conflict screen and the retry of failed sends in one pass";
    draw(<HeadFinish eta={{ heldBy: { title: long, more: 0, why: "failed" }, coming: [] }} now={NOW} />);
    const [lead, name, tail] = [...document.querySelector("[data-no-finish]")!.children];
    expect([lead.textContent, name.textContent, tail.textContent]).toEqual(["No finish yet: ", long, " failed"]);
    expect(classes(lead)).toContain("shrink-0");
    expect(classes(tail)).toContain("shrink-0");
    expect(classes(name)).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    cleanup();
    // An older host's answer has no reason: the head stays bare.
    const { container } = draw(<HeadFinish eta={{ coming: [] }} now={NOW} />);
    expect(container.textContent).toBe("");
  });

  it("draws no time for an estimate whose moment has passed with no new one, in the head, a row, a task and a thing not started", () => {
    // Sol: a 9:15 estimate that outlived a sleep until 9:30 read "Done about 9:30 AM".
    const stale = eta(-15);
    const { container } = draw(<HeadFinish eta={{ finish: stale, coming: [] }} now={NOW} />);
    expect(container.textContent).toBe("");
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
    // One that has only just passed is still said, as it was: the host's next look is on its way, and the minute
    // it is read in is a time nobody gave.
    draw(<HeadFinish eta={{ finish: eta(-1), coming: [] }} now={NOW} />);
    expect(document.querySelector("[data-finish]")!.textContent).toBe(`Done ${etaWords(NOW - MIN, NOW - MIN)}`);
    expect(etaWords(NOW - MIN, NOW)).toBe(etaWords(NOW - MIN, NOW - MIN));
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
    // With no finish the line is as it was: one row, the sentence taking what the age leaves.
    expect(classes(document.querySelector("[data-status-strip] [data-status-words]")!.parentElement)).not.toContain("flex-wrap");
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
    expect(classes(clock)).toEqual(expect.arrayContaining(["w-16", "shrink-0", "tabular-nums", "text-foreground", "justify-end"]));
  });

  it("is empty, with nothing said, for a row its host gave no time", () => {
    view({}, true);
    expect(document.querySelector("[data-clock]")!.textContent).toBe("");
  });

  it("says a finish that has slipped as the row's one fact after its line, muted, with the clock in the same ink", () => {
    const late: BoardDigest = { state: "Two columns work in landscape; portrait is next.", eta: eta(68, { slip: 20 * MIN }) };
    const row = (m: SessionMeta, due = true) =>
      draw(<MasterRowView meta={m} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={due ? rowDue(late, NOW) : "41m"} due={due} now={NOW} />);
    row(meta());
    const fact = document.querySelector("[data-line-fact]")!;
    expect(fact.textContent).toBe(", 20 min late");
    expect(classes(fact)).toContain("text-muted-foreground");
    expect(fact.className).not.toMatch(/warning|destructive/);
    // The clock is the revised time, in the foreground as every finish is, with no word of its own.
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.textContent).toBe(`Done by ${dueClock(NOW + 68 * MIN, NOW)}`);
    expect(classes(clock)).toContain("text-foreground");
    expect(clock.hasAttribute("aria-description")).toBe(false);
    // The row's name for a reader says it with the line.
    expect(document.querySelector("[data-row-status] [aria-label]")?.getAttribute("aria-label")).toBe("Working: Two columns work in landscape; portrait is next, 20 min late");
    cleanup();
    // Before the command's count or sign of life.
    row(meta({ busyWith: { line: "Running the tests", since: NOW - 5 * MIN, item: "t1", lastOutputAt: NOW - 20_000, count: { done: 14, total: 40 } } }));
    expect(document.querySelector("[data-line-fact]")!.textContent).toBe(", 20 min late");
    cleanup();
    // Where the row's clock is no finish (its heading says nothing over it), no lateness is said either.
    row(meta(), false);
    expect(document.querySelector("[data-line-fact]")).toBeNull();
  });

  it("parts the fact from the line's words with a muted comma, so the line and its fact read as one sentence and a slip", () => {
    const LINE = "Two columns work in landscape; portrait is next";
    const words = "Two columns work in landscape; portrait is next.";
    const late = (over: Partial<BoardDigest> = {}): BoardDigest => ({ state: words, eta: eta(68, { slip: 55 * MIN }), ...over });
    // The classes of the line's end, which holds the fact (and a status's age after it).
    const NARROW = ["-ms-2", "@max-[32rem]:order-last", "@max-[32rem]:ms-0", "@max-[32rem]:basis-full"];
    const working = (m: SessionMeta, digest: BoardDigest) =>
      draw(<MasterRowView meta={m} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(digest, NOW)} due now={NOW} />);

    // A Working row with no bar: the plain status line.
    working(meta({ threadType: "chat" }), late());
    let status = document.querySelector<HTMLElement>("[data-row-status]")!;
    let fact = status.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(status.textContent).toBe(`${LINE}, 55 min late`);
    expect(classes(fact.parentElement)).toEqual(expect.arrayContaining(NARROW));
    expect(classes(fact.firstElementChild)).toEqual(expect.arrayContaining(["text-muted-foreground", "@max-[32rem]:hidden"]));
    expect(fact.firstElementChild?.textContent).toBe(", ");
    expect(classes(status)).toContain("@max-[32rem]:flex-wrap");
    // The line's words take the room under 32rem; the spacer after the fact is gone there.
    expect(classes(status.querySelector("[aria-label]"))).toContain("@max-[32rem]:flex-1");
    expect(classes(fact.parentElement!.nextElementSibling)).toEqual(expect.arrayContaining(["flex-1", "@max-[32rem]:hidden"]));
    cleanup();

    // A Working row with a bar: the line under the bar.
    working(meta({ threadType: "implementation" }), late({ todos: [{ content: "Landscape", status: "completed" }, { content: "Portrait", status: "in_progress" }] }));
    expect(document.querySelector("[data-task-bar]")).not.toBeNull();
    status = document.querySelector<HTMLElement>("[data-task-bar] ~ [data-row-status], [data-row-status]:has([data-bar-aside])")!;
    fact = status.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(status.textContent).toBe(`${LINE}, 55 min late`);
    expect(classes(status)).toContain("@max-[32rem]:flex-wrap");
    expect(classes(fact.parentElement)).toEqual(expect.arrayContaining(NARROW));
    cleanup();

    // A Waiting row with a finish: the cause, then the slip.
    draw(<MasterRowView meta={meta()} digest={{ wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13, { slip: 55 * MIN }) }} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock="7:25 AM" due now={NOW} />);
    const cause = document.querySelector<HTMLElement>("[data-row-status]")!;
    fact = document.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(`${cause.textContent}${fact.textContent}`).toBe("Waiting to merge, 1 ahead, 55 min late");
    expect(classes(fact.parentElement)).toEqual(expect.arrayContaining(NARROW));
    expect(classes(fact.parentElement!.parentElement)).toContain("@max-[32rem]:flex-wrap");
  });

  it("keeps the comma muted when the fact is amber", () => {
    const quiet = meta({ threadType: "chat", busyWith: { line: "Running the upload test", since: NOW - 32 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } });
    draw(<MasterRowView meta={quiet} digest={{ state: "Large files stall on cellular." }} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" now={NOW} />);
    const fact = document.querySelector<HTMLElement>("[data-line-fact]")!;
    expect(classes(fact)).toContain("text-warning");
    const comma = fact.firstElementChild!;
    expect(comma.textContent).toBe(", ");
    expect(classes(comma)).toContain("text-muted-foreground");
    expect(classes(comma)).not.toContain("text-warning");
    expect(document.querySelector("[data-row-status]")!.textContent).toBe("Large files stall on cellular, no output for 11m");
  });

  it("says the slip once in the row's name, whichever shape the row has", () => {
    const late: BoardDigest = { state: "Running tests", eta: eta(68, { slip: 20 * MIN }), todos: [{ content: "Tests", status: "in_progress" }, { content: "Merge", status: "pending" }] };
    for (const tasksOpen of [false, true]) {
      draw(<MasterRowView meta={meta()} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(late, NOW)} due now={NOW} tasksOpen={tasksOpen} />);
      const name = computeAccessibleName(document.querySelector("[data-group='working']")!);
      expect(name.match(/20 min late/g)).toHaveLength(1);
      // The words on screen are the eye's: the label says them to a reader.
      expect(document.querySelector("[data-line-fact]")!.getAttribute("aria-hidden")).toBe("true");
      cleanup();
    }
  });

  it("says a Waiting row's slip after its cause, and mutes its clock when its command has gone quiet", () => {
    // A thread waiting to merge, twenty minutes past the time first shown for it.
    const late: BoardDigest = { wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13, { slip: 20 * MIN }) };
    const waiting = (m: SessionMeta) =>
      draw(<MasterRowView meta={m} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock={rowDue(late, NOW)} due now={NOW} />);
    waiting(meta());
    const fact = document.querySelector("[data-line-fact]")!;
    expect(fact.textContent).toBe(", 20 min late");
    expect(classes(fact)).toContain("text-muted-foreground");
    expect(fact.parentElement!.previousElementSibling).toBe(document.querySelector("[data-row-status]"));
    expect(classes(document.querySelector("[data-clock]"))).toContain("text-foreground");
    expect(computeAccessibleName(document.querySelector("[data-group='waiting']")!).match(/20 min late/g)).toHaveLength(1);
    cleanup();
    // Its command has printed nothing for eleven minutes: the amber fact, and a clock that is no fact to read.
    waiting(meta({ busyWith: { line: "Running the merge tests", since: NOW - 32 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } }));
    expect(document.querySelector("[data-line-fact]")!.textContent).toBe(", no output for 11m");
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.hasAttribute("data-unsure")).toBe(true);
    expect(classes(clock)).not.toContain("text-foreground");
    cleanup();
    // On time and alive, the row is as it was: its cause alone.
    draw(<MasterRowView meta={meta()} digest={{ wait: { kind: "gate-queue", ahead: 1 }, eta: eta(13) }} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="waiting" dense clock="7:25 AM" due now={NOW} />);
    expect(document.querySelector("[data-line-fact]")).toBeNull();
  });

  it("puts the amber quiet fact first, and mutes the clock of a thread that may be stuck", () => {
    const late: BoardDigest = { state: "Large files stall on cellular; trying smaller pieces.", eta: eta(53, { slip: 25 * MIN }) };
    const quiet = meta({ busyWith: { line: "Running the upload test", since: NOW - 32 * MIN, item: "t1", quietSince: NOW - 11 * MIN, lastOutputAt: NOW - 11 * MIN } });
    draw(<MasterRowView meta={quiet} digest={late} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={rowDue(late, NOW)} due now={NOW} />);
    const fact = document.querySelector("[data-line-fact]")!;
    expect(fact.textContent).toBe(", no output for 11m");
    expect(classes(fact)).toContain("text-warning");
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
    expect(document.querySelector("[data-bar-aside]")?.textContent).toBe("Write the rule");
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
    expect(classes(row().querySelector("[data-clock]"))).toEqual(expect.arrayContaining(["w-16", "text-foreground"]));
    expect(row().querySelector("button, a, [tabindex], [role='button']")).toBeNull();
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
    expect(classes(clock)).toContain("w-16");
  });
});
