// @vitest-environment jsdom
/** A working implementation row on the master board shows the host's
 *  percent, its bar and its tally in the Done column, and folds open to its
 *  task list only when he presses the tally (docs/LAYOUT.md "Master"); with
 *  no percent from the host the tally press stands alone. Every other live
 *  row with tasks says the tally in that column, and a row is never taller
 *  than its lines at rest. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta, ThreadType } from "../../../lib/tcserver/types";
import { sessionStore } from "../../../lib/tcserver/store";
import { FakeMetaLink, wireMeta } from "../../../test/fakeMetaLink";
import { boardGroupOf, waitOf } from "./boardModel";
import { DONE_COLUMN_CLASS, MasterRow, MasterRowView } from "./MasterRow";
import { resetTaskFolds } from "./taskFold";
import { rowDue } from "./rowBody";
import { BoardDigestContext, BoardDigests, type BoardRowRef } from "./useMasterModel";

const seven = (done: number, inProgress = true): TodoItem[] =>
  Array.from({ length: 7 }, (_, i) => ({ content: `Task ${String(i + 1)}`, status: i < done ? "completed" : i === done && inProgress ? "in_progress" : "pending" }) as TodoItem);

// Monday, December 7, 2026, 7:12 AM.
const NOW = new Date(2026, 11, 7, 7, 12).getTime();
/** The host's time for the row, with its percent as its parts: `percent` of an hour's work behind it at NOW. */
const hosted = (percent: number, rate = 0, at = NOW + 40 * 60_000): NonNullable<BoardDigest["eta"]> => ({ at, low: NOW, high: NOW + 80 * 60_000, asOf: NOW, basis: { from: "history", samples: 9 }, progress: { worked: percent * 36_000, total: 3_600_000, rate } });

const meta = (over: Partial<SessionMeta> = {}) => ({ ...wireMeta("c1"), environmentId: "local", status: "running", activity: "Editing", ...over }) as SessionMeta;
const menu = { rowsFor: () => [], onPick: () => {}, onOpenChange: () => {} };
const noGlyph = () => null;

/** The row as the board would draw it: in the group its state puts it in, one line where that group is Waiting or Landed,
 *  under a heading that draws times (its clock is its finish), on the board's clock. */
function view(m: SessionMeta, digest: BoardDigest, extra: { tasksOpen?: boolean; onTasksOpen?: (choice: boolean | undefined) => void; onOpen?: (id: string) => void; landed?: boolean } = {}) {
  const group = boardGroupOf(m, { wait: waitOf(m, digest.wait)?.kind ?? null, blocked: false, between: digest.eta?.job?.between });
  return render(
    <MasterRowView
      meta={m}
      digest={digest}
      agents={null}
      landed={extra.landed ?? false}
      host={null}
      hostGlyph={noGlyph}
      onOpen={extra.onOpen ?? (() => {})}
      menu={menu}
      group={group}
      dense={group === "waiting" || group === "landed"}
      due
      clock={rowDue(digest, NOW)}
      now={NOW}
      tasksOpen={extra.tasksOpen}
      onTasksOpen={extra.onTasksOpen}
    />,
  );
}

const row = (container: HTMLElement) => container.querySelector("[data-menu-id]")!;
/** The Done column's own press (its twin under the status is for a pane under 28rem). */
const trigger = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('[data-done=""] [data-task-press]');
const indicator = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-done=""] [data-slot="progress-indicator"]');
/** The row's sentence: a Working row's plain words. */
const said = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-row-said]");

afterEach(() => {
  cleanup();
  resetTaskFolds();
});

describe("the task bar", () => {
  it("fills to the host's percent and says the tally once, in the Done column", () => {
    const { container } = view(meta(), { todos: seven(3), eta: hosted(41) });
    // The host says 41% though 3 of 7 tasks are ticked: the bar fills to the percent the column says.
    expect(container.querySelector('[data-done=""] [data-percent]')?.textContent).toBe("41% done");
    expect(indicator(container)?.style.transform).toBe("translateX(-59%)");
    expect(container.querySelector('[data-done=""] [data-bar-tally]')?.textContent).toBe("3 of 7 tasks");
    expect(container.querySelector("[data-tally]")).toBeNull();
    // The status glyph in the lead column carries the status for readers.
    expect(container.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("aria-label")).toBe("Working: Task 4");
    // Folded, the task in hand is the row's sentence, said once (the narrow twin of the Done column is not text he reads twice).
    expect(said(container)?.textContent).toBe("Task 4");
    expect(container.querySelector("[data-row-status]")!.textContent?.match(/Task 4/g)).toHaveLength(1);
  });

  // His word: the status read badly squeezed beside the bar, so it has the thread's own column, the bar its own.
  it("keeps the row's sentence under the title in the thread's column, apart from the bar's column", () => {
    const { container } = view(meta(), { todos: seven(3), state: "Review round 2, Opus 8 and Sol 7" });
    const status = container.querySelector("[data-row-status]")!;
    expect(status.children).toHaveLength(1);
    expect(said(container)!.textContent).toBe("Review round 2, Opus 8 and Sol 7");
    expect(status.querySelector("svg, [data-bar], [data-task-press]")).toBeNull();
    expect(status.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-4", "min-w-0"]));
    const classes = said(container)!.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["text-xs", "text-muted-foreground", "line-clamp-4"]));
    expect(classes.some((c) => c.includes("line-clamp-2"))).toBe(false);
    expect(classes.some((c) => /^(ms|ml|ps|pl|mx|px)-/.test(c))).toBe(false);
    expect(container.querySelector('[data-done=""]')!.contains(status)).toBe(false);
  });

  it("keeps the status line's room with nothing to say, so every bar row is one height at rest", () => {
    // No task in hand, no activity and no line of its own: nothing to say, and the line is still there.
    const { container } = view(meta({ activity: "" }), { todos: seven(3, false) });
    expect(said(container)).toBeNull();
    const status = container.querySelector("[data-row-status]")!;
    expect(status.textContent).toBe("");
    expect(status.className.split(/\s+/)).toContain("min-h-4");
  });

  it("says the thread's own status line when it has one: a review's round and score", () => {
    const line = "Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes";
    const { container } = view(meta(), { todos: seven(3), state: line });
    expect(said(container)!.textContent).toBe(line);
    expect(container.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("aria-label")).toBe(`Working: ${line}`);
  });

  it("with its list open, drops a line that only repeats the task in hand and keeps the thread's own", () => {
    const repeat = view(meta(), { todos: seven(3) }, { tasksOpen: true });
    expect(said(repeat.container)).toBeNull();
    expect(row(repeat.container).querySelector("[data-row-status]")!.textContent).toBe("");
    // The open list's running row says the task.
    expect(repeat.container.querySelector("[data-task-fold]")!.textContent).toContain("Task 4");
    repeat.unmount();
    const own = view(meta(), { todos: seven(3), state: "Rebasing onto master" }, { tasksOpen: true });
    expect(said(own.container)?.textContent).toBe("Rebasing onto master");
    // The open list sits under the row's lines, its own row of the grid.
    const fold = own.container.querySelector("[data-task-fold]")!;
    expect(fold.previousElementSibling!.contains(own.container.querySelector("[data-row-status]"))).toBe(true);
  });

  it("names its press by the tasks and says it is folded until he opens it", () => {
    const { container } = view(meta(), { todos: seven(3) });
    expect(trigger(container)?.getAttribute("aria-label")).toBe("Tasks: 3 of 7 done");
    expect(trigger(container)?.getAttribute("aria-expanded")).toBe("false");
  });

  it("is a working row's alone, a busy one's included: a row under its own word, or one that needs him, says the tally in the Done column", () => {
    const working = view(meta({ status: "running" }), { todos: seven(3), eta: hosted(41) });
    // At work the fill wears its percent's band (41: orange).
    expect(working.container.querySelector('[data-done=""] [data-slot="progress"]')?.getAttribute("data-fill")).toBe("done-some");
    working.unmount();
    // A thread busy without talking is at its plain work: it keeps the bar.
    const busy = view(meta({ status: "watching", activity: null }), { todos: seven(3), eta: hosted(41) });
    expect(busy.container.querySelector("[data-bar]")).not.toBeNull();
    busy.unmount();
    // Under Needs you a row draws no percent, though its host sends one: its tally in the Done column.
    for (const status of ["waiting", "error", "stopped"] as const) {
      const { container, unmount } = view(meta({ status, activity: null }), { todos: seven(3), eta: hosted(41) });
      expect(container.querySelector("[data-bar]"), status).toBeNull();
      expect(container.querySelector("[data-percent]"), status).toBeNull();
      expect(container.querySelector("[data-task-press]"), status).toBeNull();
      expect(container.querySelector('[data-tally=""]')?.textContent, status).toBe("3 of 7 tasks");
      expect(container.querySelector("[data-row-status] [data-tally]"), status).toBeNull();
      unmount();
    }
  });

  it("a paused row (Working, under its own word) has no task bar: no press, and with no percent from its host its tally", () => {
    const { container } = view(meta({ status: "paused", activity: null }), { todos: seven(3) });
    expect(row(container).getAttribute("data-group")).toBe("working");
    expect(container.querySelector("[data-task-press]")).toBeNull();
    expect(container.querySelector("[data-bar]")).toBeNull();
    expect(container.querySelector('[data-tally=""]')?.textContent).toBe("3 of 7 tasks");
  });

  it("a paused row with the host's percent says it muted, its clock standing, and no task press", () => {
    const { container } = view(meta({ status: "paused", activity: null }), { todos: seven(3), eta: hosted(41) });
    expect(container.querySelector('[data-done=""] [data-percent]')?.textContent).toBe("41% done");
    expect(container.querySelector('[data-done=""] [data-percent]')!.className.split(/\s+/)).toContain("text-muted-foreground");
    expect(container.querySelector('[data-done=""] [data-bar]')?.getAttribute("data-fill")).toBe("muted");
    expect(container.querySelector("[data-task-press]")).toBeNull();
  });

  it("a paused row with the host's percent keeps its tally under the bar: figure, bar, tally, on the column's edge", () => {
    const { container } = view(meta({ status: "paused", activity: null }), { todos: seven(3), eta: hosted(41) });
    const column = container.querySelector('[data-done=""]')!;
    const parts = [...column.children];
    expect(parts.map((el) => (el.hasAttribute("data-percent") ? "percent" : el.querySelector("[data-bar]") ? "bar" : el.hasAttribute("data-tally") ? "tally" : "?"))).toEqual(["percent", "bar", "tally"]);
    const tally = parts[2]!;
    expect(tally.getAttribute("data-tally")).toBe("");
    expect(tally.textContent).toBe("3 of 7 tasks");
    expect(tally.className.split(/\s+/)).toEqual(expect.arrayContaining(["text-xs", "leading-4", "text-muted-foreground", "tabular-nums"]));
    expect(tally.tagName.toLowerCase()).not.toBe("button");
    // Its narrow twin says the same under the thread's status.
    const under = container.querySelector('[data-done="under"]')!;
    expect(under.querySelector('[data-tally="under"]')?.textContent).toBe("3 of 7 tasks");
    // No tally said twice in the column, and none outside it.
    expect(column.parentElement!.querySelectorAll(':scope > [data-tally]')).toHaveLength(0);
  });

  it("shows on an orchestration row too", () => {
    const { container } = view(meta({ threadType: "orchestration" }), { todos: seven(2), eta: hosted(30) });
    expect(container.querySelector('[data-done=""] [data-bar]')).not.toBeNull();
    expect(trigger(container)?.getAttribute("aria-label")).toBe("Tasks: 2 of 7 done");
  });

  it("is absent with no tasks yet, and on planning, chat and research rows, which keep their tally", () => {
    const none = view(meta(), {});
    expect(none.container.querySelector("[data-bar]")).toBeNull();
    expect(none.container.querySelector("[data-tally]")).toBeNull();
    none.unmount();
    for (const threadType of ["planning", "chat", "research"] as ThreadType[]) {
      const { container, unmount } = view(meta({ threadType }), { todos: seven(3) });
      expect(container.querySelector("[data-bar]")).toBeNull();
      expect(container.querySelector('[data-tally=""]')?.textContent).toBe("3 of 7 tasks");
      unmount();
    }
  });

  it("is absent from a row that waits or has landed: one line, no bar and no tally", () => {
    for (const over of [{ status: "idle" }, { status: "done" }, { status: "queued" }] as const) {
      const { container, unmount } = view(meta({ ...over, activity: null }), { todos: seven(5, false) });
      expect(row(container).hasAttribute("data-dense")).toBe(true);
      expect(container.querySelector("[data-bar]")).toBeNull();
      expect(container.querySelector("[data-task-fold]")).toBeNull();
      expect(container.querySelector("[data-tally]")).toBeNull();
      expect(row(container).textContent).not.toMatch(/of 7 task/);
      unmount();
    }
  });

  it("a settled row whose subagents still work keeps its bar and its tally, its line whole with no word", () => {
    const watching = view(meta({ status: "idle", activity: null, background: { tasks: [], agents: ["s1"] } as unknown as SessionMeta["background"] }), { todos: seven(7, false), eta: hosted(88) });
    expect(row(watching.container).getAttribute("data-group")).toBe("working");
    expect(watching.container.querySelector('[data-done=""] [data-bar]')).not.toBeNull();
    expect(watching.container.querySelector('[data-done=""] [data-bar-tally]')?.textContent).toBe("7 of 7 tasks");
    expect(watching.container.textContent).not.toContain("Watching");
    expect(said(watching.container)?.textContent).toBe("Waiting on a subagent");
  });
});

describe("the fold", () => {
  it("is folded at rest: the bar and its tally are enough, and no task is listed", () => {
    const { container } = view(meta(), { todos: seven(3) });
    expect(trigger(container)?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll("[data-task-fold] li")).toHaveLength(0);
  });

  it("opens on the bar's click without opening the thread, his choice", () => {
    const onOpen = vi.fn();
    const onTasksOpen = vi.fn();
    const { container } = view(meta(), { todos: seven(3) }, { onOpen, onTasksOpen });
    fireEvent.click(trigger(container)!);
    expect(onTasksOpen).toHaveBeenCalledWith(true);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("folds back on a second click, which clears the choice", () => {
    const onTasksOpen = vi.fn();
    const { container } = view(meta(), { todos: seven(3) }, { tasksOpen: true, onTasksOpen });
    expect(trigger(container)?.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(trigger(container)!);
    expect(onTasksOpen).toHaveBeenCalledWith(undefined);
  });

  it("keeps Enter and Space on the bar off the row", () => {
    const onOpen = vi.fn();
    const { container } = view(meta(), { todos: seven(3) }, { onOpen });
    for (const key of ["Enter", " "]) fireEvent.keyDown(trigger(container)!, { key });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opened, lists every task at the compact size, the running one with the cursor", () => {
    const { container } = view(meta(), { todos: seven(3) }, { tasksOpen: true });
    const list = container.querySelector("[data-task-fold] ul")!;
    expect(list.getAttribute("data-size")).toBe("compact");
    expect([...list.querySelectorAll(".task-mark")].map((m) => m.getAttribute("data-state"))).toEqual(["done", "done", "done", "active", "pending", "pending", "pending"]);
    expect(list.querySelector(".task-cursor")).not.toBeNull();
  });

  it("leaves a working row exactly one moving mark with its fold open", () => {
    const { container } = view(meta(), { todos: seven(3) }, { tasksOpen: true });
    expect(container.querySelectorAll("[data-slot=spinner][data-turning]")).toHaveLength(1);
  });
});

describe("the fold's memory", () => {
  let link: FakeMetaLink;
  const ref = (id: string): BoardRowRef => ({ key: id, id, planId: null, group: "working", wait: null, at: 0, until: 0, environmentId: "local", fallback: null, override: null });
  const digests = new BoardDigests();

  beforeEach(async () => {
    sessionStore.reset();
    link = new FakeMetaLink();
    link.metas = [wireMeta("a", { status: "running" }), wireMeta("b", { status: "running" })];
    sessionStore.attach(link);
    await sessionStore.ready();
    digests.set("a", { todos: seven(3) });
    digests.set("b", { todos: seven(1) });
  });
  afterEach(() => sessionStore.reset());

  const board = (ids: string[]) => (
    <BoardDigestContext.Provider value={digests}>
      {ids.map((id) => (
        <MasterRow key={id} masterId="m1" rowRef={ref(id)} landed={false} host={null} onOpen={() => {}} menu={menu} />
      ))}
    </BoardDigestContext.Provider>
  );
  const barOf = (id: string) => document.querySelector<HTMLButtonElement>(`[data-menu-id='${id}'] [data-done=""] [data-task-press]`);

  it("keeps a list he opened open across its row's unmount and remount, and each row apart", async () => {
    const { rerender } = render(board(["a", "b"]));
    await act(async () => {
      fireEvent.click(barOf("a")!);
    });
    expect(barOf("a")?.getAttribute("aria-expanded")).toBe("true");
    expect(barOf("b")?.getAttribute("aria-expanded")).toBe("false");
    // The virtualizer drops the row, then brings it back.
    rerender(board(["b"]));
    expect(barOf("a")).toBeNull();
    rerender(board(["a", "b"]));
    expect(barOf("a")?.getAttribute("aria-expanded")).toBe("true");
    expect(barOf("b")?.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("the task bar's preview fixture", () => {
  it("draws no bar with no tasks, 3 of 7 folded and 3 of 7 opened, a paused and a stopped row with their tally, and one line for the landed row", async () => {
    const { TaskBarPreview } = await import("./board.preview");
    render(<TaskBarPreview />);
    const column = (id: string, part: string) => document.querySelector(`[data-menu-id='${id}'] ${part}`);
    expect(column("fresh", "[data-bar]")).toBeNull();
    expect(column("tokens", "[data-bar]")).toBeNull();
    expect(column("tokens", "[data-tally]")).toBeNull();
    expect(document.querySelector("[data-menu-id='tokens']")?.hasAttribute("data-dense")).toBe(true);
    for (const id of ["type", "icons"]) {
      expect(column(id, "[data-bar]")).toBeNull();
      expect(column(id, '[data-tally=""]')?.textContent).toBe("5 of 7 tasks");
    }
    const presses = [...document.querySelectorAll('[data-done=""] [data-task-press]')];
    expect(presses.map((b) => b.querySelector("[data-bar-tally]")?.textContent)).toEqual(["3 of 7 tasks", "3 of 7 tasks"]);
    expect(presses.map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
  });
});

describe("the bar's one width", () => {
  it("is the Done column's whole width, and the open list is the row's", () => {
    const { container } = view(meta(), { todos: seven(3), eta: hosted(41) }, { tasksOpen: true });
    const column = container.querySelector('[data-done=""]')!;
    expect(column.className.split(/\s+/)).toEqual(expect.arrayContaining(DONE_COLUMN_CLASS.split(" ")));
    const bar = column.querySelector("[data-bar]")!;
    expect(bar.className.split(/\s+/)).toContain("w-full");
    expect(bar.className).not.toContain("cqw");
    const press = trigger(container)!;
    expect(press.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-fit", "max-w-[calc(100%+8px)]"]));
    const list = container.querySelector("[data-task-fold] ul")!;
    expect(list.className).not.toContain("cqw");
    expect(list.className).not.toMatch(/(^| )w-\[/);
  });

  it("puts the percent over the bar and the tally with its chevron under it, one stack on the column's left edge", () => {
    const { container } = view(meta(), { todos: seven(3), eta: hosted(41) });
    const column = container.querySelector('[data-done=""]')!;
    expect([...column.children].map((el) => (el.hasAttribute("data-percent") ? "percent" : el.querySelector("[data-bar]") ? "bar" : el.hasAttribute("data-task-press") ? "press" : "?"))).toEqual(["percent", "bar", "press"]);
    const parts = [...trigger(container)!.children];
    expect(parts.map((el) => (el.hasAttribute("data-bar-tally") ? "tally" : el.tagName.toLowerCase()))).toEqual(["tally", "svg"]);
    expect(parts[0]!.className).not.toContain("ml-auto");
  });

  it("is one width on every row whose lists differ: each bar fills its Done column", () => {
    const rows = [
      [seven(1), hosted(12)],
      [seven(4), hosted(57)],
      [seven(6), hosted(80)],
    ] as const;
    const bars = rows.map(([todos, eta]) => {
      const { container } = view(meta(), { todos: [...todos], eta });
      return container.querySelector<HTMLElement>('[data-done=""] [data-bar]')!;
    });
    expect(new Set(bars.map((b) => b.className)).size).toBe(1);
    expect(new Set(bars.map((b) => b.closest("[data-done]")!.className)).size).toBe(1);
    expect(bars.map((b) => b.getAttribute("aria-valuenow"))).toEqual(["12", "57", "80"]);
  });

  it("the preview of lists that differ (no times from its host) draws one tally press per row in one Done column, in a pane that is a size container", async () => {
    const { TaskBarWidthPreview } = await import("./board.preview");
    render(<TaskBarWidthPreview />);
    const pane = document.querySelector<HTMLElement>("[data-board-pane]")!;
    expect(pane.className.split(" ")).toContain("@container");
    const presses = [...document.querySelectorAll<HTMLElement>('[data-done=""] [data-task-press]')];
    expect(presses).toHaveLength(3);
    expect(new Set(presses.map((b) => b.closest("[data-done]")!.className)).size).toBe(1);
    expect(presses.every((b) => pane.contains(b) && b.closest(".\\@container") === pane)).toBe(true);
    expect(document.querySelector("[data-bar], [data-percent]")).toBeNull();
    expect([...document.querySelectorAll('[data-done=""] [data-bar-tally]')].map((t) => t.textContent)).toEqual(["1 of 3 tasks", "4 of 12 tasks", "2 of 5 tasks"]);
  });
});

describe("press and hover", () => {
  it("the row hovers at /5 over --dur-hover and presses to /12 at once, but not for a press on a control inside it", () => {
    const { container } = view(meta(), { todos: seven(3) });
    const cls = row(container).className;
    for (const c of ["hover:bg-foreground/5", "duration-(--dur-hover)", "active:bg-foreground/12", "active:transition-none", "[&:has(button:active)]:bg-foreground/5"])
      expect(cls).toContain(c);
  });

  it("the tally's press reaches up over the bar and stops at its own line's foot, so a press on the row's sentence opens the thread", () => {
    const onOpen = vi.fn();
    const { container } = view(meta(), { todos: seven(3), state: "Rebasing onto master", eta: hosted(41) }, { onOpen });
    const classes = trigger(container)!.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["after:-top-3", "after:bottom-0"]));
    expect(classes).not.toContain("after:-inset-y-1");
    fireEvent.click(said(container)!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("the task press presses as a row too, and its chevron is the one disclosure", () => {
    const { container } = view(meta(), { todos: seven(3) });
    const bar = trigger(container)!;
    expect(bar.className).toContain("active:bg-foreground/12");
    const chevron = bar.querySelector("svg")!.getAttribute("class")!;
    expect(chevron).toContain("duration-(--dur-base)");
    expect(chevron).not.toMatch(/transition-\[rotate\]/);
  });
});

describe("the host's percent", () => {
  const percent = (c: HTMLElement) => c.querySelector('[data-done=""] [data-percent]')?.textContent ?? null;
  const bar = (c: HTMLElement) => c.querySelector('[data-done=""] [data-bar]');

  it("is the host's number, not the share of tasks ticked: 2 of 6 ticked at 41% reads 41%", () => {
    const six = seven(2).slice(0, 6);
    const { container } = view(meta(), { todos: six, eta: hosted(41) });
    expect(percent(container)).toBe("41% done");
    expect(bar(container)?.getAttribute("aria-valuenow")).toBe("41");
    expect(bar(container)?.getAttribute("aria-valuemax")).toBe("100");
    expect(container.querySelector('[data-done=""] [data-bar-tally]')?.textContent).toBe("2 of 6 tasks");
  });

  it("counts on with the board's clock while the host's clock runs, and stands while it stands", () => {
    const draw = (rate: number, now: number) =>
      render(<MasterRowView meta={meta()} digest={{ todos: seven(3), eta: hosted(41, rate) }} agents={null} landed={false} host={null} hostGlyph={noGlyph} onOpen={() => {}} menu={menu} group="working" due now={now} />).container;
    // An hour's work: 36 seconds is a point.
    expect(percent(draw(1, NOW))).toBe("41% done");
    cleanup();
    expect(percent(draw(1, NOW + 6 * 60_000))).toBe("51% done");
    cleanup();
    expect(percent(draw(0, NOW + 6 * 60_000))).toBe("41% done");
    cleanup();
    cleanup();
    // With no clock of the board's, it reads at the host's instant.
    expect(percent(draw(1, 0))).toBe("41% done");
  });

  it("is never 100, however long past its work, while its time stands", () => {
    const { container } = render(<MasterRowView meta={meta()} digest={{ todos: seven(3), eta: hosted(41, 1, NOW + 4 * 3_600_000) }} agents={null} landed={false} host={null} hostGlyph={noGlyph} onOpen={() => {}} menu={menu} group="working" due now={NOW + 3 * 3_600_000} />);
    expect(percent(container)).toBe("99% done");
  });

  it("is not drawn once its time has passed with no new one: no figure, no bar, the tally press alone", () => {
    // The finish is 40 minutes on; the grace past it is two minutes (etaWords.ts ETA_GRACE_MS).
    const draw = (now: number) =>
      render(<MasterRowView meta={meta()} digest={{ todos: seven(3), eta: hosted(41) }} agents={null} landed={false} host={null} hostGlyph={noGlyph} onOpen={() => {}} menu={menu} group="working" due now={now} />).container;
    const live = draw(NOW + 42 * 60_000 - 1);
    expect(percent(live)).toBe("41% done");
    cleanup();
    const gone = draw(NOW + 42 * 60_000);
    expect(gone.querySelector("[data-percent]")).toBeNull();
    expect(gone.querySelector("[data-bar]")).toBeNull();
    const column = gone.querySelector('[data-done=""]')!;
    expect(column.children).toHaveLength(1);
    expect(column.firstElementChild!.hasAttribute("data-task-press")).toBe(true);
    expect(column.querySelector("[data-bar-tally]")?.textContent).toBe("3 of 7 tasks");
  });

  it("holds at the host's floor until the work passes it", () => {
    const eta = { ...hosted(45), progress: { worked: 45 * 36_000, total: 3_600_000, rate: 0, floor: 50 } };
    const { container } = view(meta(), { todos: seven(3), eta });
    expect(percent(container)).toBe("50% done");
  });

  it("is absent with tasks and no percent from the host: the tally press stands alone and still opens the list", () => {
    const onTasksOpen = vi.fn();
    const onOpen = vi.fn();
    // No time at all, and a time with no percent in it.
    for (const digest of [{ todos: seven(3) }, { todos: seven(3), eta: { ...hosted(41), progress: undefined } }] as BoardDigest[]) {
      const { container, unmount } = view(meta(), digest, { onTasksOpen, onOpen });
      const column = container.querySelector('[data-done=""]')!;
      expect(column.querySelector("[data-percent]")).toBeNull();
      expect(column.querySelector("[data-bar]")).toBeNull();
      expect([...column.children]).toEqual([trigger(container)]);
      const press = trigger(container)!;
      // Its own 20px line, its hit area 2px above and under: 24px.
      expect(press.className.split(/\s+/)).toEqual(expect.arrayContaining(["h-5", "leading-5", "after:-inset-y-0.5"]));
      expect(press.className.split(/\s+/)).not.toContain("after:-top-3");
      expect(press.className.split(/\s+/)).not.toContain("after:bottom-0");
      expect(press.querySelector("[data-bar-tally]")?.textContent).toBe("3 of 7 tasks");
      fireEvent.click(press);
      expect(onTasksOpen).toHaveBeenLastCalledWith(true);
      expect(onOpen).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("is the figure and its bar alone on a working row with a percent and no tasks", () => {
    const { container } = view(meta({ threadType: "chat" }), { eta: hosted(64) });
    const column = container.querySelector('[data-done=""]')!;
    expect(percent(container)).toBe("64% done");
    expect(bar(container)?.getAttribute("aria-valuenow")).toBe("64");
    expect(column.querySelector("[data-task-press]")).toBeNull();
    expect(column.children).toHaveLength(2);
  });

  it("is not drawn where the row's clock is no finish, for a host out of reach, on a dense row, or under Needs you", () => {
    const at = (over: Partial<Parameters<typeof MasterRowView>[0]>) =>
      render(<MasterRowView meta={meta()} digest={{ todos: seven(3), eta: hosted(41) }} agents={null} landed={false} host={null} hostGlyph={noGlyph} onOpen={() => {}} menu={menu} group="working" due now={NOW} {...over} />).container;
    for (const over of [
      { due: false },
      { host: { id: "mac", name: "This Mac", offline: true } },
      { group: "waiting", dense: true, meta: meta({ status: "queued", activity: null }) },
      { group: "needs", meta: meta({ status: "paused", activity: null }) },
    ] as Partial<Parameters<typeof MasterRowView>[0]>[]) {
      const c = at(over);
      expect(c.querySelector("[data-percent]")).toBeNull();
      expect(c.querySelector("[data-bar]")).toBeNull();
      cleanup();
    }
  });

  it("says its figure and fill muted on a row that does not work itself", () => {
    const { container } = view(meta({ status: "idle", activity: null, background: { tasks: [], agents: ["s1"] } as unknown as SessionMeta["background"] }), { todos: seven(5), eta: hosted(70) });
    expect(row(container).getAttribute("data-group")).toBe("working");
    expect(container.querySelector('[data-done=""] [data-percent]')!.className.split(/\s+/)).toContain("text-muted-foreground");
    expect(bar(container)?.getAttribute("data-fill")).toBe("muted");
  });
});

it("shows Finishing beside the forecast, and Estimating with no percent on an untimed Persistent row", () => {
  const v = view(meta(), { todos: seven(7), eta: { ...hosted(97), finishing: true } });
  expect(v.container.querySelector("[data-forecast-state]")?.textContent).toBe("Finishing");
  expect(v.container.querySelector("[data-percent]")?.textContent).toContain("97%");
  v.unmount();
  const waiting = view(meta({ provider: "codex", model: "gpt-6.3-astra", reasoning: "persistent" }), { todos: seven(1) });
  expect(waiting.container.querySelector("[data-forecast-state]")?.textContent).toBe("Estimating");
  expect(waiting.container.querySelector("[data-percent]")).toBeNull();
});

it("says the job's stage under the finish where it is not the build, once, and a weak forecast as a range on two lines", () => {
  const review = view(meta(), { todos: seven(5), eta: { ...hosted(70), job: { now: "review", by: "own", round: 1 } } });
  expect(review.container.querySelector("[data-forecast-state]")?.textContent).toBe("In review");
  expect(review.container.textContent!.match(/In review/g)).toHaveLength(1);
  review.unmount();
  // Finishing wins the slot; the build and an older host's row say nothing there.
  const finishing = view(meta(), { todos: seven(7), eta: { ...hosted(97), finishing: true, job: { now: "landing" } } });
  expect(finishing.container.querySelector("[data-forecast-state]")?.textContent).toBe("Finishing");
  finishing.unmount();
  const build = view(meta(), { todos: seven(2), eta: { ...hosted(30), job: { now: "build" } } });
  expect(build.container.querySelector("[data-forecast-state]")).toBeNull();
  build.unmount();
  expect(view(meta(), { todos: seven(2), eta: hosted(30) }).container.querySelector("[data-forecast-state]")).toBeNull();
  cleanup();
  const at = hosted(30).at;
  const weak = view(meta(), { todos: seven(2), eta: { ...hosted(30), low: at - 20 * 60_000, high: at + 30 * 60_000, job: { now: "build", weak: true } } });
  const clock = weak.container.querySelector("[data-clock][data-due]")!;
  expect(clock.querySelector("br")).not.toBeNull();
  expect(clock.textContent).toMatch(/^Done by \d+:\d\d(?: [AP]M)? to\d+:\d\d [AP]M$/);
});

it("keeps a thread between turns under Working with its stage and its live time", () => {
  const { container } = view(meta({ status: "idle", activity: null }), { state: "Sent to the master for review", todos: seven(5), eta: { ...hosted(80), job: { now: "review", by: "master", between: true } } });
  expect(row(container).getAttribute("data-group")).toBe("working");
  expect(container.querySelector("[data-forecast-state]")?.textContent).toBe("In review");
  expect(container.querySelector("[data-clock][data-due]")!.textContent).toMatch(/\d+:\d\d [AP]M$/);
  expect(container.textContent).toContain("Sent to the master for review");
});
