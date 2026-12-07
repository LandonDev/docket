// @vitest-environment jsdom
/** A working implementation row on the master board seats its task bar on
 *  line two and folds open to its task list only when he opens it
 *  (docs/LAYOUT.md "Master"); every other row with tasks ends its line in
 *  the tally, and a row is never taller than its lines at rest. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardDigest } from "@server/shared/contract-batch";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta, ThreadType } from "../../../lib/tcserver/types";
import { sessionStore } from "../../../lib/tcserver/store";
import { FakeMetaLink, wireMeta } from "../../../test/fakeMetaLink";
import { boardGroupOf, waitOf } from "./boardModel";
import { MasterRow, MasterRowView } from "./MasterRow";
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
const trigger = (container: HTMLElement) => container.querySelector<HTMLButtonElement>("[data-task-bar] [data-slot='collapsible-trigger']");
const indicator = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-task-bar] [data-slot='progress-indicator']");

afterEach(() => {
  cleanup();
  resetTaskFolds();
});

describe("the task bar", () => {
  it("fills done of total and says the tally once, seated on line two under the spinner", () => {
    const { container } = view(meta(), { todos: seven(3) });
    expect(indicator(container)?.style.transform).toBe("translateX(-57.14%)");
    expect(container.querySelector("[data-bar-tally]")?.textContent).toBe("3/7");
    expect(container.querySelector("[data-tally]")).toBeNull();
    expect(row(container).textContent?.match(/3\/7/g)).toHaveLength(1);
    // The bar is line two: right after the status glyph, which carries the status for readers.
    const glyph = container.querySelector("[data-row-glyph]")!;
    expect(glyph.nextElementSibling?.matches("[data-task-bar]")).toBe(true);
    expect(glyph.querySelector("[data-slot=status-mark]")?.getAttribute("aria-label")).toBe("Working: Task 4");
    // Folded, the task in hand is the line under the bar, said once.
    expect(container.querySelector("[data-bar-aside]")?.textContent).toBe("Task 4");
    expect(row(container).textContent?.match(/Task 4/g)).toHaveLength(1);
  });

  // His word: the status read badly squeezed beside the bar, so it has the line under it.
  it("keeps the bar and its tally a line of their own, and puts the row's line under the bar: its left edge, the full width, the muted ink", () => {
    const { container } = view(meta(), { todos: seven(3), state: "Review round 2, Opus 8 and Sol 7" });
    const bar = container.querySelector("[data-task-bar]")!;
    const [barLine, statusLine] = [...bar.children];
    // Line two: the bar's button alone, nothing beside it.
    expect(barLine!.hasAttribute("data-bar-line")).toBe(true);
    expect([...barLine!.children]).toEqual([trigger(container)]);
    expect(barLine!.querySelector("[data-bar-aside]")).toBeNull();
    // Line three: the status, 16px, starting where the bar starts (no inset, no chevron or mark before it).
    expect(statusLine!.hasAttribute("data-row-status")).toBe(true);
    // 16px at rest, and room for a second line in a pane under 32rem.
    expect(statusLine!.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-4", "min-w-0"]));
    const aside = statusLine!.firstElementChild!;
    expect(statusLine!.children).toHaveLength(1);
    expect(aside.textContent).toBe("Review round 2, Opus 8 and Sol 7");
    const classes = aside.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["truncate", "text-xs", "text-muted-foreground", "@max-[32rem]:line-clamp-2", "@max-[32rem]:whitespace-normal"]));
    expect(classes.some((c) => /^(ms|ml|ps|pl|mx|px)-/.test(c))).toBe(false);
    expect(statusLine!.querySelector("svg")).toBeNull();
  });

  it("keeps the status line's room with nothing to say, so every bar row is one height at rest", () => {
    const said = view(meta(), { todos: seven(3), state: "Rebasing onto master" });
    const heights = (c: HTMLElement) => [...c.querySelector("[data-task-bar]")!.children].filter((el) => !el.hasAttribute("data-task-fold")).map((el) => el.className.split(/\s+/).some((c) => c === "h-4" || c === "min-h-4"));
    expect(heights(said.container)).toEqual([true, true]);
    said.unmount();
    // No task in hand, no activity and no line of its own: nothing to say, and the line is still there.
    const quiet = view(meta({ activity: "" }), { todos: seven(3, false) });
    expect(quiet.container.querySelector("[data-bar-aside]")).toBeNull();
    expect(heights(quiet.container)).toEqual([true, true]);
    expect(quiet.container.querySelector("[data-task-bar] [data-row-status]")?.textContent).toBe("");
  });

  it("says the thread's own status line under the bar when it has one: a review's round and score", () => {
    const line = "Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes";
    const { container } = view(meta(), { todos: seven(3), state: line });
    const aside = container.querySelector("[data-bar-aside]")!;
    expect(aside.textContent).toBe(line);
    // One line, cut with an ellipsis; the whole of it is the tooltip's.
    expect(aside.className.split(/\s+/)).toContain("truncate");
    expect(container.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("aria-label")).toBe(`Working: ${line}`);
  });

  it("with its list open, drops a line that only repeats the task in hand and keeps the thread's own", () => {
    const repeat = view(meta(), { todos: seven(3) }, { tasksOpen: true });
    expect(repeat.container.querySelector("[data-bar-aside]")).toBeNull();
    expect(row(repeat.container).textContent?.match(/Task 4/g)).toHaveLength(1);
    // Open with nothing to say, the line gives way: the list's running row says the task, right under the bar.
    expect([...repeat.container.querySelector("[data-task-bar]")!.children].map((el) => (el.hasAttribute("data-bar-line") ? "bar" : el.hasAttribute("data-row-status") ? "status" : "list"))).toEqual(["bar", "list"]);
    repeat.unmount();
    // The open list sits under both lines.
    const own = view(meta(), { todos: seven(3), state: "Rebasing onto master" }, { tasksOpen: true });
    expect(own.container.querySelector("[data-bar-aside]")?.textContent).toBe("Rebasing onto master");
    expect([...own.container.querySelector("[data-task-bar]")!.children].map((el) => (el.hasAttribute("data-bar-line") ? "bar" : el.hasAttribute("data-row-status") ? "status" : "list"))).toEqual(["bar", "status", "list"]);
  });

  it("names its button by the tasks and says it is folded until he opens it", () => {
    const { container } = view(meta(), { todos: seven(3) });
    expect(trigger(container)?.getAttribute("aria-label")).toBe("Tasks: 3 of 7 done");
    expect(trigger(container)?.getAttribute("aria-expanded")).toBe("false");
  });

  it("is a working row's alone, a busy one's included: a row under its own word, or one that needs him, ends its line in the tally", () => {
    const working = view(meta({ status: "running" }), { todos: seven(3) });
    expect(working.container.querySelector("[data-task-bar] [data-slot='progress']")?.getAttribute("data-fill")).toBe("foreground");
    working.unmount();
    // A thread busy without talking is at its plain work: it keeps the bar.
    const busy = view(meta({ status: "watching", activity: null }), { todos: seven(3) });
    expect(busy.container.querySelector("[data-task-bar]")).not.toBeNull();
    busy.unmount();
    for (const status of ["paused", "waiting", "error", "stopped"] as const) {
      const { container, unmount } = view(meta({ status, activity: null }), { todos: seven(3) });
      expect(container.querySelector("[data-task-bar]"), status).toBeNull();
      expect(container.querySelector("[data-row-status] [data-tally]")?.textContent, status).toBe("3/7");
      unmount();
    }
  });

  it("shows on an orchestration row too", () => {
    const { container } = view(meta({ threadType: "orchestration" }), { todos: seven(2) });
    expect(container.querySelector("[data-task-bar]")).not.toBeNull();
  });

  it("is absent with no tasks yet, and on planning, chat and research rows, which keep their end tally", () => {
    const none = view(meta(), {});
    expect(none.container.querySelector("[data-task-bar]")).toBeNull();
    expect(none.container.querySelector("[data-tally]")).toBeNull();
    none.unmount();
    for (const threadType of ["planning", "chat", "research"] as ThreadType[]) {
      const { container, unmount } = view(meta({ threadType }), { todos: seven(3) });
      expect(container.querySelector("[data-task-bar]")).toBeNull();
      expect(container.querySelector("[data-tally]")?.textContent).toBe("3/7");
      unmount();
    }
  });

  it("is absent from a row that waits or has landed: one line, no bar and no tally", () => {
    for (const over of [{ status: "idle" }, { status: "done" }, { status: "queued" }] as const) {
      const { container, unmount } = view(meta({ ...over, activity: null }), { todos: seven(5, false) });
      expect(row(container).hasAttribute("data-dense")).toBe(true);
      expect(container.querySelector("[data-task-bar]")).toBeNull();
      expect(container.querySelector("[data-task-fold]")).toBeNull();
      expect(container.querySelector("[data-tally]")).toBeNull();
      expect(row(container).textContent).not.toMatch(/\d\/7/);
      unmount();
    }
  });

  it("a settled row whose subagents still work keeps its bar and its tally, its line whole under the bar with no word", () => {
    const watching = view(meta({ status: "idle", activity: null, background: { tasks: [], agents: ["s1"] } as unknown as SessionMeta["background"] }), { todos: seven(7, false) });
    expect(row(watching.container).getAttribute("data-group")).toBe("working");
    expect(watching.container.querySelector("[data-task-bar]")).not.toBeNull();
    expect(watching.container.querySelector("[data-bar-tally]")?.textContent).toBe("7/7");
    expect(watching.container.textContent).not.toContain("Watching");
    expect(watching.container.querySelector("[data-bar-aside]")?.textContent).toBe("Waiting on a subagent");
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
  const barOf = (id: string) => document.querySelector<HTMLButtonElement>(`[data-menu-id='${id}'] [data-task-bar] [data-slot='collapsible-trigger']`);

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
  it("draws no bar with no tasks, 3/7 folded and 3/7 opened, a paused and a stopped row with their tally, and one line for the landed row", async () => {
    const { TaskBarPreview } = await import("./board.preview");
    render(<TaskBarPreview />);
    const bars = [...document.querySelectorAll("[data-task-bar]")];
    expect(document.querySelector("[data-menu-id='fresh'] [data-task-bar]")).toBeNull();
    expect(document.querySelector("[data-menu-id='tokens'] [data-task-bar]")).toBeNull();
    expect(document.querySelector("[data-menu-id='tokens'] [data-tally]")).toBeNull();
    expect(document.querySelector("[data-menu-id='tokens']")?.hasAttribute("data-dense")).toBe(true);
    for (const id of ["type", "icons"]) {
      expect(document.querySelector(`[data-menu-id='${id}'] [data-task-bar]`)).toBeNull();
      expect(document.querySelector(`[data-menu-id='${id}'] [data-tally]`)?.textContent).toBe("5/7");
    }
    expect(bars.map((b) => b.querySelector("[data-bar-tally]")?.textContent)).toEqual(["3/7", "3/7"]);
    expect(bars.map((b) => b.querySelector("[data-slot='collapsible-trigger']")?.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
  });
});

describe("the bar's one width", () => {
  it("is 35% of the board pane, never under 160px, with no cap, and the open list keeps the column's width", () => {
    const { container } = view(meta(), { todos: seven(3) }, { tasksOpen: true });
    const bar = container.querySelector("[data-task-bar] [data-bar]")!;
    expect(bar.className).toContain("w-[max(160px,35cqw)]");
    expect(bar.className).not.toContain("min(");
    expect(bar.className.split(" ")).toContain("shrink");
    expect(bar.className).toContain("min-w-0");
    // No size container between the bar and the pane, so cqw reads the pane.
    expect(container.querySelector("[data-task-bar]")!.className.split(" ")).not.toContain("@container");
    const line = trigger(container)!;
    expect(line.className).toContain("w-fit");
    expect(line.className).toContain("max-w-[calc(100%+8px)]");
    expect(line.querySelector("[data-bar-tally]")!.className).toContain("shrink-0");
    const list = container.querySelector("[data-task-fold] ul")!;
    expect(list.className).not.toContain("cqw");
    expect(list.className).not.toMatch(/(^| )w-\[/);
  });

  it("puts the tally and the chevron right after the bar, one group at the column's start", () => {
    const { container } = view(meta(), { todos: seven(3) });
    const parts = [...trigger(container)!.children];
    expect(parts.map((el) => (el.hasAttribute("data-bar") ? "bar" : el.hasAttribute("data-bar-tally") ? "tally" : el.tagName.toLowerCase()))).toEqual(["bar", "tally", "svg"]);
    expect(parts[1]!.className).not.toContain("ml-auto");
  });

  it("is one width on every row of a board whose lists differ, measured on the pane that holds them", async () => {
    const { TaskBarWidthPreview } = await import("./board.preview");
    render(<TaskBarWidthPreview />);
    const pane = document.querySelector<HTMLElement>("[data-board-pane]")!;
    expect(pane.className.split(" ")).toContain("@container");
    const bars = [...document.querySelectorAll<HTMLElement>("[data-task-bar] [data-bar]")];
    expect(bars).toHaveLength(3);
    expect(new Set(bars.map((b) => b.className)).size).toBe(1);
    expect(bars.every((b) => pane.contains(b) && b.closest(".\\@container") === pane)).toBe(true);
    expect([...document.querySelectorAll("[data-bar-tally]")].map((t) => t.textContent)).toEqual(["1/3", "4/12", "2/5"]);
  });
});

describe("press and hover", () => {
  it("the row hovers at /5 over --dur-hover and presses to /12 at once, but not for a press on a control inside it", () => {
    const { container } = view(meta(), { todos: seven(3) });
    const cls = row(container).className;
    for (const c of ["hover:bg-foreground/5", "duration-(--dur-hover)", "active:bg-foreground/12", "active:transition-none", "[&:has(button:active)]:bg-foreground/5"])
      expect(cls).toContain(c);
  });

  it("the bar's press reaches up into the title's line and stops at its own line's foot, so a press on the status line under it opens the thread", () => {
    const onOpen = vi.fn();
    const { container } = view(meta(), { todos: seven(3), state: "Rebasing onto master" }, { onOpen });
    const classes = trigger(container)!.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["after:-top-1", "after:bottom-0"]));
    expect(classes).not.toContain("after:-inset-y-1");
    fireEvent.click(container.querySelector("[data-bar-aside]")!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("the task bar presses as a row too, and its chevron is the one disclosure", () => {
    const { container } = view(meta(), { todos: seven(3) });
    const bar = trigger(container)!;
    expect(bar.className).toContain("active:bg-foreground/12");
    const chevron = bar.querySelector("svg")!.getAttribute("class")!;
    expect(chevron).toContain("duration-(--dur-base)");
    expect(chevron).not.toMatch(/transition-\[rotate\]/);
  });
});
