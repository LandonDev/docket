// @vitest-environment jsdom
/** A working implementation row on the master board shows its percent, its
 *  bar and its tally in the Done column, and folds open to its task list
 *  only when he presses the tally (docs/LAYOUT.md "Master"); every other
 *  live row with tasks says the tally in that column, and a row is never
 *  taller than its lines at rest. */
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
import { BoardDigestContext, BoardDigests, type BoardRowRef } from "./useMasterModel";

const seven = (done: number, inProgress = true): TodoItem[] =>
  Array.from({ length: 7 }, (_, i) => ({ content: `Task ${String(i + 1)}`, status: i < done ? "completed" : i === done && inProgress ? "in_progress" : "pending" }) as TodoItem);

const meta = (over: Partial<SessionMeta> = {}) => ({ ...wireMeta("c1"), environmentId: "local", status: "running", activity: "Editing", ...over }) as SessionMeta;
const menu = { rowsFor: () => [], onPick: () => {}, onOpenChange: () => {} };
const noGlyph = () => null;

/** The row as the board would draw it: in the group its state puts it in, one line where that group is Waiting or Landed. */
function view(m: SessionMeta, digest: BoardDigest, extra: { tasksOpen?: boolean; onTasksOpen?: (choice: boolean | undefined) => void; onOpen?: (id: string) => void; landed?: boolean } = {}) {
  const group = boardGroupOf(m, { wait: waitOf(m, digest.wait)?.kind ?? null, blocked: false });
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
  it("fills to the percent of the tasks ticked and says the tally once, in the Done column", () => {
    const { container } = view(meta(), { todos: seven(3) });
    // 3 of 7 is 42.9%, said as 43: the bar fills to the percent the column says.
    expect(container.querySelector('[data-done=""] [data-percent]')?.textContent).toBe("43% done");
    expect(indicator(container)?.style.transform).toBe("translateX(-57%)");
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
    const working = view(meta({ status: "running" }), { todos: seven(3) });
    expect(working.container.querySelector('[data-done=""] [data-slot="progress"]')?.getAttribute("data-fill")).toBe("foreground");
    working.unmount();
    // A thread busy without talking is at its plain work: it keeps the bar.
    const busy = view(meta({ status: "watching", activity: null }), { todos: seven(3) });
    expect(busy.container.querySelector("[data-bar]")).not.toBeNull();
    busy.unmount();
    for (const status of ["paused", "waiting", "error", "stopped"] as const) {
      const { container, unmount } = view(meta({ status, activity: null }), { todos: seven(3) });
      expect(container.querySelector("[data-bar]"), status).toBeNull();
      expect(container.querySelector("[data-task-press]"), status).toBeNull();
      expect(container.querySelector('[data-tally=""]')?.textContent, status).toBe("3 of 7 tasks");
      expect(container.querySelector("[data-row-status] [data-tally]"), status).toBeNull();
      unmount();
    }
  });

  it("shows on an orchestration row too", () => {
    const { container } = view(meta({ threadType: "orchestration" }), { todos: seven(2) });
    expect(container.querySelector('[data-done=""] [data-bar]')).not.toBeNull();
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
    const watching = view(meta({ status: "idle", activity: null, background: { tasks: [], agents: ["s1"] } as unknown as SessionMeta["background"] }), { todos: seven(7, false) });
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
    const { container } = view(meta(), { todos: seven(3) }, { tasksOpen: true });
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
    const { container } = view(meta(), { todos: seven(3) });
    const column = container.querySelector('[data-done=""]')!;
    expect([...column.children].map((el) => (el.hasAttribute("data-percent") ? "percent" : el.querySelector("[data-bar]") ? "bar" : el.hasAttribute("data-task-press") ? "press" : "?"))).toEqual(["percent", "bar", "press"]);
    const parts = [...trigger(container)!.children];
    expect(parts.map((el) => (el.hasAttribute("data-bar-tally") ? "tally" : el.tagName.toLowerCase()))).toEqual(["tally", "svg"]);
    expect(parts[0]!.className).not.toContain("ml-auto");
  });

  it("is one width on every row of a board whose lists differ, in a pane that is a size container", async () => {
    const { TaskBarWidthPreview } = await import("./board.preview");
    render(<TaskBarWidthPreview />);
    const pane = document.querySelector<HTMLElement>("[data-board-pane]")!;
    expect(pane.className.split(" ")).toContain("@container");
    const bars = [...document.querySelectorAll<HTMLElement>('[data-done=""] [data-bar]')];
    expect(bars).toHaveLength(3);
    expect(new Set(bars.map((b) => b.className)).size).toBe(1);
    expect(new Set(bars.map((b) => b.closest("[data-done]")!.className)).size).toBe(1);
    expect(bars.every((b) => pane.contains(b) && b.closest(".\\@container") === pane)).toBe(true);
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
    const { container } = view(meta(), { todos: seven(3), state: "Rebasing onto master" }, { onOpen });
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
