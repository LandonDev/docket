// @vitest-environment jsdom
/** The board's expected times (docs/agents/etas.md "What he sees"): the head's finish, a row's finish in its clock
 *  column, a step's, each open task's, and the rows for what has not started. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { Eta } from "@server/shared/contract-eta";
import { clockShort, etaWords } from "@shared/etaWords";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { wireMeta } from "../../../test/fakeMetaLink";
import { comingRows } from "./boardModel";
import { StatusHead } from "./boardParts";
import { ComingRowView, HeadFinish } from "./boardTimes";
import { StepRow } from "./BoardRows";
import { MasterRowView } from "./MasterRow";
import { rowDue } from "./rowBody";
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
  it("says Done and the time on this device's clock, the time in medium weight, in the foreground and never cut", () => {
    draw(<HeadFinish finish={eta(153)} now={NOW} />);
    const finish = document.querySelector("[data-finish]")!;
    expect(finish.textContent).toBe(`Done ${etaWords(NOW + 153 * MIN, NOW)}`);
    expect(finish.textContent).toMatch(/^Done about \d{1,2}:\d\d [AP]M$/);
    expect(finish.querySelector(".font-medium")?.textContent).toBe(etaWords(NOW + 153 * MIN, NOW).replace(/^about /, ""));
    expect(classes(finish)).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap", "text-foreground", "tabular-nums"]));
    expect(finish.hasAttribute("data-late")).toBe(false);
  });

  it("is the same ink when it is late: no amber, the mark alone for whoever asks", () => {
    draw(<HeadFinish finish={eta(60, { late: 45 * MIN })} now={NOW} />);
    const finish = document.querySelector("[data-finish]")!;
    expect(finish.hasAttribute("data-late")).toBe(true);
    expect(finish.className).not.toContain("warning");
    expect(classes(finish)).toContain("text-foreground");
    // What the hover says is a screen reader's too: late first, then the range and what the time rests on.
    expect(finish.getAttribute("aria-description")).toMatch(/^Late by 45 min\. Likely .+ to .+\. From 40 finished steps and threads like it, and its pace so far\.$/);
  });

  it("stands first on the head's second line, with the age giving way before it; with no status it has the line alone", () => {
    const status = { line: "Four of nine are done.", at: NOW - 2 * MIN, movedAt: null, stale: false };
    draw(<StatusHead status={status} now={NOW} finish={<HeadFinish finish={eta(60)} now={NOW} />} />);
    const finish = document.querySelector("[data-finish]")!;
    const age = document.querySelector("[data-status-age]")!;
    expect(finish.parentElement).toBe(age.parentElement);
    expect(finish.parentElement!.firstElementChild).toBe(finish);
    expect(classes(age)).toContain("shrink");
    expect(classes(age)).not.toContain("shrink-0");
    cleanup();
    draw(<StatusHead status={null} now={NOW} finish={<HeadFinish finish={eta(60)} now={NOW} />} />);
    expect(document.querySelector("[data-finish]")).not.toBeNull();
    expect(document.querySelector("[data-status-age]")).toBeNull();
    cleanup();
    // With no finish the age keeps its width, as before.
    draw(<StatusHead status={status} now={NOW} />);
    expect(classes(document.querySelector("[data-status-age]"))).toContain("shrink-0");
  });
});

describe("a row's clock under Done by", () => {
  const view = (digest: BoardDigest, due: boolean) =>
    draw(<MasterRowView meta={meta()} digest={digest} agents={null} landed={false} host={null} hostGlyph={() => null} onOpen={() => {}} menu={menu} group="working" clock={due ? rowDue(digest, NOW) : "41m"} due={due} />);

  it("is the row's finish, bare, in the foreground, said as Done by to a screen reader", () => {
    view({ eta: eta(68) }, true);
    const clock = document.querySelector("[data-clock]")!;
    expect(clock.textContent).toBe(`Done by ${clockShort(NOW + 68 * MIN, NOW)}`);
    expect(clock.querySelector(".sr-only")?.textContent).toBe("Done by ");
    expect(clock.hasAttribute("data-due")).toBe(true);
    expect(classes(clock)).toEqual(expect.arrayContaining(["w-16", "shrink-0", "tabular-nums", "text-foreground", "justify-end"]));
  });

  it("is empty, with nothing said, for a row its host gave no time", () => {
    view({}, true);
    expect(document.querySelector("[data-clock]")!.textContent).toBe("");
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
    expect(rows.map((li) => li.querySelector("[data-task-due]")?.textContent ?? null)).toEqual([null, `Done by ${clockShort(NOW + 23 * MIN, NOW)}`, `Done by ${clockShort(NOW + 38 * MIN, NOW)}`, null]);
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
    expect(row().querySelector("[data-clock]")?.textContent).toBe(`Done by ${clockShort(NOW + 123 * MIN, NOW)}`);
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
