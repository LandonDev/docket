// @vitest-environment jsdom
/** The board's parts that are not thread rows: the head, the strip above the composer, a group's heading, a fold's line, and the need and limit rows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MasterStatus } from "@server/shared/contract-batch";
import { resetTooltips, tooltipChunk, TooltipProvider, warmTooltips } from "../../../components/ui/tooltip";
import { FoldLine, GroupHeading, StatusAge, StatusHead, StatusStrip } from "./boardParts";
import { settleBoardMotionForTest } from "./boardMotion";
import { LimitRowView, NeedRow } from "./BoardRows";
import { COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, MODEL_COLUMN_CLASS } from "./columns";
import { LIVE_HOLD_MS } from "./liveLine";
import { MotionGlobalConfig } from "motion/react";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * A ResizeObserver that answers when told. The suite's own stand-in (test/domSetup.ts) never calls back, so CutTip
 * would never measure; this one reports an element only on `resize(el)`, the layout jsdom never runs. Stubbed before
 * the first render because cutTip.tsx makes its one shared observer on first use and keeps it.
 */
const watched = new Map<Element, Set<FakeObserver>>();
class FakeObserver {
  constructor(private readonly tell: ResizeObserverCallback) {}
  observe(el: Element) {
    watched.set(el, (watched.get(el) ?? new Set()).add(this));
  }
  unobserve(el: Element) {
    watched.get(el)?.delete(this);
  }
  disconnect() {
    for (const set of watched.values()) set.delete(this);
  }
  takeRecords() {
    return [];
  }
  fire(el: Element) {
    this.tell([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
}
vi.stubGlobal("ResizeObserver", FakeObserver);
const resize = (el: Element) => act(() => watched.get(el)?.forEach((o) => o.fire(el)));

const NOW = new Date(2026, 11, 6, 21, 42).getTime();
const MIN = 60_000;
const noop = () => {};

/** Written two minutes ago, and nothing moved since: fresh. */
const fresh = (line = "Four of nine have landed and the gate runs on the merged tree."): MasterStatus => ({ line, at: NOW - 2 * MIN, movedAt: null, stale: false });
/** Written 15 minutes ago, and the batch moved after it: past the ten-minute rule, so stale. */
const stale = (line = "Three threads run and the gate waits on them."): MasterStatus => ({ line, at: NOW - 15 * MIN, movedAt: NOW - 5 * MIN, stale: true });

const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const head = () => document.querySelector("[data-status-head]") as HTMLElement;
const words = () => document.querySelector("[data-status-words]") as HTMLElement | null;
const age = () => document.querySelector("[data-status-age]") as HTMLElement | null;
const ask = () => document.querySelector("[data-ask]") as HTMLButtonElement | null;
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

/** jsdom lays nothing out, so every box measures 0 and nothing is ever cut; a cut sentence is one whose words are taller than their box. */
function cutWords(cut: boolean) {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return cut && this.hasAttribute("data-status-words") ? 66 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-status-words") ? 44 : 0;
  });
}

describe("the board's head", () => {
  it("clamps the master's words to two lines, and to three in a narrow head", () => {
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(classes(words())).toEqual(expect.arrayContaining(["line-clamp-2", "@max-[32rem]/head:line-clamp-3", "@max-[22rem]/head:line-clamp-4"]));
    // The narrow rule is a container query on the head itself, so the head must be that container.
    expect(classes(head())).toContain("@container/head");
  });

  it("keeps its content in the rows' measure: one box, 1104px at most, centred, holding the words and the line under them", () => {
    draw(<StatusHead status={fresh()} now={NOW} onShowUnseen={noop} />);
    const measure = head().firstElementChild!;
    expect(head().children).toHaveLength(1);
    expect(classes(measure)).toEqual(expect.arrayContaining(["mx-auto", "w-full", "max-w-[1104px]"]));
    expect(measure.contains(words())).toBe(true);
    expect(measure.contains(age())).toBe(true);
    expect(measure.contains(document.querySelector("[data-show-unseen]"))).toBe(true);
    // The head's own frame stays outside it: the rule under it runs the pane's width.
    expect(classes(head())).toEqual(expect.arrayContaining(["border-b", "px-3"]));
    expect(classes(measure)).not.toContain("border-b");
    cleanup();
    // A read that failed says so in the same measure.
    draw(<StatusHead status={null} now={NOW} failed onRetry={async () => {}} />);
    expect(head().firstElementChild!.contains(document.querySelector("[data-board-read-failed]"))).toBe(true);
    expect(classes(head().firstElementChild)).toContain("max-w-[1104px]");
  });

  it("a refresh that failed keeps the head it holds and says so in one red line with Retry under it", async () => {
    const onRetry = vi.fn(async () => {});
    draw(<StatusHead status={fresh()} now={NOW} refreshFailed onRetry={onRetry} />);
    // What was held stays: the sentence and its age.
    expect(words()).toBeTruthy();
    expect(age()).toBeTruthy();
    const line = document.querySelector("[data-board-read-failed]")!;
    expect(line.querySelector("[role=alert]")?.textContent).toBe("Couldn't refresh the batch");
    expect(head().firstElementChild!.contains(line)).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    cleanup();
    // The first read's failure keeps its own words, and a head that read well says neither.
    draw(<StatusHead status={null} now={NOW} failed onRetry={async () => {}} />);
    expect(document.querySelector("[data-board-read-failed] [role=alert]")?.textContent).toBe("Couldn't load the batch");
    cleanup();
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(document.querySelector("[data-board-read-failed]")).toBeNull();
  });

  it("sets what it is handed as cells beside the sentence, after it in reading order; under 40rem under it beside the age's line, under 28rem the last line", () => {
    draw(<StatusHead status={fresh()} now={NOW} cells={<span data-cells-probe>58%</span>} />);
    const probe = document.querySelector("[data-cells-probe]")!;
    const figures = probe.parentElement!;
    expect(figures.hasAttribute("data-head-figures")).toBe(true);
    const grid = figures.parentElement!;
    // One grid: the sentence, the figures, the age's line, and the live line's row under it.
    expect(classes(grid)).toEqual(expect.arrayContaining(["grid", "items-start", "grid-cols-[minmax(0,1fr)_auto]", "gap-x-6", "@max-[28rem]/head:grid-cols-1", "grid-rows-[auto_auto_1fr]"]));
    expect(grid.firstElementChild!.contains(words())).toBe(true);
    expect(words()!.compareDocumentPosition(probe) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Beside the sentence; under 40rem the sentence has the width and the figures the second row's end; under 28rem a row of their own, last.
    expect(classes(grid.firstElementChild)).toEqual(expect.arrayContaining(["col-start-1", "row-start-1", "min-w-0", "@max-[40rem]/head:col-span-full"]));
    expect(classes(figures)).toEqual(expect.arrayContaining(["col-start-2", "row-start-1", "@max-[40rem]/head:row-start-2", "@max-[28rem]/head:col-start-1", "@max-[28rem]/head:row-start-4"]));
    // From 40rem the figures span the sentence's row, the age's and the live line's, and the last row takes what they
    // need past the sentence (`1fr`): however tall the figures stand ("needs you first" under a late finish), the age
    // is 6px under its sentence, never pushed down to the figures' foot.
    expect(classes(figures)).toContain("@min-[40rem]/head:row-[1/span_3]");
    // The age is on the line under the sentence at every width, in the sentence's column.
    const line = age()!.parentElement!;
    expect(line.parentElement).toBe(grid);
    expect(figures.contains(age())).toBe(false);
    expect(classes(line)).toEqual(expect.arrayContaining(["col-span-1", "col-start-1", "row-start-2", "mt-1.5"]));
    expect(classes(line)).not.toContain("col-span-full");
    // Beside the figures the sentence has less room: a third line under 50rem, two again where it has the width.
    expect(classes(words())).toEqual(expect.arrayContaining(["line-clamp-2", "@max-[50rem]/head:line-clamp-3", "@max-[40rem]/head:line-clamp-2", "@max-[32rem]/head:line-clamp-3", "@max-[22rem]/head:line-clamp-4"]));
    cleanup();
    // While the status loads, the cells wait with it; with none handed, the grid is one column and the sentence's clamp as it was.
    draw(<StatusHead status={fresh()} now={NOW} loaded={false} cells={<span data-cells-probe>58%</span>} />);
    expect(document.querySelector("[data-cells-probe]")).toBeNull();
    cleanup();
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(document.querySelector("[data-head-figures]")).toBeNull();
    const alone = age()!.parentElement!.parentElement!;
    expect(classes(alone)).toContain("grid-cols-1");
    expect(classes(alone)).not.toContain("gap-x-6");
    expect(classes(words())).not.toContain("@max-[50rem]/head:line-clamp-3");
    expect(classes(age()!.parentElement)).toContain("col-span-full");
  });

  it("holds the batch's figures' room in its bones, on the same grid the answer lands in", () => {
    // The bones are the head drawn from a sample: the sentence, the age's line and a batch at work's two figures
    // (the room a split pane under 28rem gives them is a third block), so nothing under the head moves when the answer lands.
    draw(<StatusHead status={null} now={NOW} loaded={false} needs />);
    const drawing = document.querySelector("[skullet-loading]") as HTMLElement;
    expect(drawing).toBeTruthy();
    const figures = drawing.querySelector("[data-head-figures]")!;
    expect(figures).toBeTruthy();
    expect(figures.querySelector("[data-head-percent]")).toBeTruthy();
    expect(figures.querySelector("[data-finish]")?.textContent).toContain("Done about");
    // He is waited on: the sample says so as the answer will, so its room is the answer's.
    expect(figures.querySelector("[data-finish-needs]")).toBeTruthy();
    const grid = figures.parentElement!;
    expect(grid.hasAttribute("data-head-grid")).toBe(true);
    expect(classes(grid)).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(drawing.querySelector("[data-status-words]")).toBeTruthy();
    expect(drawing.querySelector("[data-status-age]")!.parentElement!.parentElement).toBe(grid);
    cleanup();
    // Not waited on: the sample's finish has no line for it.
    draw(<StatusHead status={null} now={NOW} loaded={false} />);
    expect(document.querySelector("[skullet-loading] [data-finish-needs]")).toBeNull();
  });


  it("lets Ask and Show unseen wrap under the age in its own track, which takes their height, rather than run into the figures", () => {
    draw(<StatusHead status={stale()} now={NOW} cells={<span data-cells-probe>58%</span>} onAsk={async () => {}} onShowUnseen={noop} />);
    const line = age()!.parentElement!;
    expect(line.hasAttribute("data-head-line")).toBe(true);
    // The age first, then the two presses, all in the sentence's track (never the figures').
    expect([...line.children].filter((el) => !el.classList.contains("sr-only")).map((el) => (el.hasAttribute("data-status-age") ? "age" : el.querySelector("[data-ask]") || el.hasAttribute("data-ask") ? "ask" : el.hasAttribute("data-show-unseen") ? "unseen" : "?"))).toEqual(["age", "ask", "unseen"]);
    expect(classes(line)).toEqual(expect.arrayContaining(["flex", "flex-wrap", "min-h-5", "gap-x-3", "gap-y-1", "col-start-1", "col-span-1"]));
    // No fixed height: a wrapped line makes the track taller, and the figures keep their columns.
    expect(classes(line)).not.toContain("h-5");
    expect(document.querySelector("[data-head-figures]")!.contains(line)).toBe(false);
  });

  it("keeps a 140-character status whole in the DOM: only the clamp cuts it, never the text", () => {
    const long = "a".repeat(60) + " " + "b".repeat(79);
    expect(long).toHaveLength(140);
    draw(<StatusHead status={fresh(long)} now={NOW} />);
    expect(words()?.textContent).toBe(long);
  });

  it("says how old the status is, muted while it is fresh", () => {
    draw(<StatusHead status={fresh()} now={NOW} onAsk={async () => {}} />);
    expect(age()?.textContent).toBe("Updated 2 min ago");
    expect(age()?.hasAttribute("data-stale")).toBe(false);
    expect(classes(age())).toContain("text-muted-foreground");
    expect(head().hasAttribute("data-stale")).toBe(false);
    // A fresh status needs no new one, so there is nothing to ask for.
    expect(ask()).toBeNull();
  });

  it("marks the status stale once the batch moved and it is past ten minutes, and keeps the words and the age's quiet tone: amber is for what needs him", () => {
    draw(<StatusHead status={stale()} now={NOW} />);
    expect(age()?.textContent).toBe("Updated 15 min ago");
    expect(age()?.getAttribute("data-stale")).toBe("true");
    expect(classes(age())).toContain("text-muted-foreground");
    expect(classes(age())).not.toContain("text-warning");
    expect(head().getAttribute("data-stale")).toBe("true");
    expect(words()?.textContent).toBe("Three threads run and the gate waits on them.");
  });

  it("offers Ask on a stale status only when the key may send, and spins it until the master answers", async () => {
    let answer: () => void = noop;
    const onAsk = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    const { rerender } = draw(<StatusHead status={stale()} now={NOW} />);
    // No onAsk: a key that may not send gets no button it cannot use.
    expect(ask()).toBeNull();
    rerender(
      <TooltipProvider>
        <StatusHead status={stale()} now={NOW} onAsk={onAsk} />
      </TooltipProvider>,
    );
    const button = ask()!;
    expect(button.getAttribute("aria-label")).toBe("Ask for an update");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.disabled).toBe(true);
    // A second press while the first is out sends nothing more.
    fireEvent.click(button);
    expect(onAsk).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(button.disabled).toBe(false);
  });

  it("settles Ask even when the request fails, so the button is never left spinning", async () => {
    const onAsk = vi.fn(() => Promise.reject(new Error("The master's host is not connected")));
    draw(<StatusHead status={stale()} now={NOW} onAsk={onAsk} />);
    await act(async () => void fireEvent.click(ask()!));
    expect(ask()!.hasAttribute("aria-busy")).toBe(false);
    expect(ask()!.disabled).toBe(false);
  });

  it("holds Ask while the master's host is away, its reason on the held wrapper", () => {
    const onAsk = vi.fn(async () => {});
    draw(<StatusHead status={stale()} now={NOW} onAsk={onAsk} held="This Mac is not connected" />);
    const button = ask()!;
    expect(button.disabled).toBe(true);
    expect(button.closest("[data-held]")).not.toBeNull();
    fireEvent.click(button);
    expect(onAsk).not.toHaveBeenCalled();
  });

  it("has no view switch and no press on the words: the words are the update alone", () => {
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector("[data-status-press]")).toBeNull();
    expect(words()?.textContent).toBe("Four of nine have landed and the gate runs on the merged tree.");
  });

  it("reads the update in the title's semibold while he has not seen it, and in medium weight once he has: it leads either way", () => {
    const { rerender } = draw(<StatusHead status={fresh()} now={NOW} unseen />);
    expect(words()?.getAttribute("data-unseen")).toBe("true");
    expect(classes(words())).toContain("font-semibold");
    expect(classes(words())).not.toContain("font-medium");
    rerender(
      <TooltipProvider>
        <StatusHead status={fresh()} now={NOW} />
      </TooltipProvider>,
    );
    expect(words()?.hasAttribute("data-unseen")).toBe(false);
    expect(classes(words())).toContain("font-medium");
    expect(classes(words())).not.toContain("font-semibold");
  });

  it("sets the sentence at the title's size, the board's largest text, with room over and under it", () => {
    draw(<StatusHead status={fresh()} now={NOW} />);
    // 16px on 24px at the title's tracking (DESIGN.md "Type scale"), one step over the rows' 13px.
    expect(classes(words())).toEqual(expect.arrayContaining(["text-base", "leading-6", "tracking-[-0.01em]", "text-foreground"]));
    // A long identifier in a status breaks where it must: a sentence inside the cap is never cut by one word.
    expect(classes(words())).toContain("[overflow-wrap:anywhere]");
    const head = document.querySelector("[data-status-head]")!;
    expect(classes(head)).toEqual(expect.arrayContaining(["px-3", "pt-3", "pb-2.5"]));
    // The line under it (the finish, the age) is the quiet 12px, 6px below.
    expect(classes(age()!.parentElement)).toEqual(expect.arrayContaining(["mt-1.5", "min-h-5"]));
    expect(classes(age())).toEqual(expect.arrayContaining(["text-xs", "text-muted-foreground"]));
    cleanup();
    // With no status the words are there in the same size, muted and regular: nothing leads yet.
    draw(<StatusHead status={null} now={NOW} />);
    expect(classes(words())).toEqual(expect.arrayContaining(["text-base", "font-normal", "text-muted-foreground"]));
  });

  it("says when the batch will be done ahead of the age, on the age's line", () => {
    draw(<StatusHead status={fresh()} now={NOW} finish={<span data-finish>Done about 9:40 AM</span>} />);
    const finish = document.querySelector("[data-finish]")!;
    expect(finish.parentElement).toBe(age()!.parentElement);
    expect(finish.compareDocumentPosition(age()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says Not seen yet to a screen reader while the update is unseen, and nothing once it is seen", () => {
    const { rerender } = draw(<StatusHead status={fresh()} now={NOW} unseen />);
    const said = () => [...head().querySelectorAll(".sr-only")].map((e) => e.textContent);
    expect(said()).toContain("Not seen yet");
    rerender(
      <TooltipProvider>
        <StatusHead status={fresh()} now={NOW} />
      </TooltipProvider>,
    );
    expect(said()).not.toContain("Not seen yet");
  });

  it("watches the head with its update's time only while the update is unseen, and stops when it is seen", () => {
    const stop = vi.fn();
    const watch = vi.fn((_el: Element, _at: number) => stop);
    const { rerender } = draw(<StatusHead status={fresh()} now={NOW} watch={watch} />);
    // Seen: nothing to watch.
    expect(watch).not.toHaveBeenCalled();
    rerender(
      <TooltipProvider>
        <StatusHead status={fresh()} now={NOW} watch={watch} unseen />
      </TooltipProvider>,
    );
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0][0]).toBe(head());
    expect(watch.mock.calls[0][1]).toBe(NOW - 2 * MIN);
    expect(stop).not.toHaveBeenCalled();
    rerender(
      <TooltipProvider>
        <StatusHead status={fresh()} now={NOW} watch={watch} />
      </TooltipProvider>,
    );
    expect(stop).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("draws Show unseen at the end of the age's line only when handed the press, and it calls it", () => {
    const onShowUnseen = vi.fn();
    const { rerender } = draw(<StatusHead status={fresh()} now={NOW} />);
    expect(document.querySelector("[data-show-unseen]")).toBeNull();
    rerender(
      <TooltipProvider>
        <StatusHead status={fresh()} now={NOW} unseen onShowUnseen={onShowUnseen} />
      </TooltipProvider>,
    );
    const press = screen.getByRole("button", { name: "Show unseen" });
    expect(press.hasAttribute("data-show-unseen")).toBe(true);
    // With no figures beside the line it ends the line, on the clock column's edge.
    expect(classes(press)).toEqual(expect.arrayContaining(["ms-auto", "-me-2"]));
    expect(press.parentElement).toBe(age()!.parentElement);
    expect(press.parentElement!.lastElementChild).toBe(press);
    fireEvent.click(press);
    expect(onShowUnseen).toHaveBeenCalledTimes(1);
    cleanup();
    // Beside the batch's figures it follows the age on its edge (so a wrap starts its word under "Updated"), and
    // ends the line only under 28rem, where the figures stand under it.
    draw(<StatusHead status={fresh()} now={NOW} onShowUnseen={noop} cells={<span>58%</span>} />);
    const beside = document.querySelector("[data-show-unseen]")!;
    expect(classes(beside)).toEqual(expect.arrayContaining(["-ms-2", "@max-[28rem]/head:ms-auto", "@max-[28rem]/head:-me-2"]));
    expect(classes(beside)).not.toContain("ms-auto");
  });

  it("draws no Show unseen before the first answer", () => {
    draw(<StatusHead status={fresh()} now={NOW} loaded={false} onShowUnseen={noop} />);
    expect(document.querySelector("[data-show-unseen]")).toBeNull();
  });

  it("with no status, draws the second line for Show unseen alone: the press, and no age", () => {
    const onShowUnseen = vi.fn();
    draw(<StatusHead status={null} now={NOW} onShowUnseen={onShowUnseen} />);
    expect(words()?.textContent).toBe("No status yet");
    expect(age()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show unseen" }));
    expect(onShowUnseen).toHaveBeenCalledTimes(1);
    cleanup();
    // Nor a second line with neither.
    draw(<StatusHead status={null} now={NOW} />);
    expect(document.querySelector("[data-status-head] .mt-1\\.5")).toBeNull();
  });

  it("says Updated at every width: the age has its own line, so the word never gives way", () => {
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(age()!.textContent).toBe("Updated 2 min ago");
    expect(age()!.innerHTML).not.toContain("hidden");
  });

  it("says Summarized for a summary he asked for, and Updated for any other status", () => {
    draw(<StatusHead status={{ ...fresh(), summary: true }} now={NOW} />);
    expect(age()?.textContent).toBe("Summarized 2 min ago");
    expect(age()?.getAttribute("data-summary")).toBe("true");
    cleanup();
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(age()?.textContent).toBe("Updated 2 min ago");
    expect(age()?.hasAttribute("data-summary")).toBe(false);
  });

  it("StatusAge alone says the same", () => {
    draw(<StatusAge status={{ ...stale(), summary: true }} now={NOW} />);
    expect(age()?.textContent).toBe("Summarized 15 min ago");
    expect(age()?.getAttribute("data-summary")).toBe("true");
    expect(age()?.getAttribute("data-stale")).toBe("true");
    cleanup();
    draw(<StatusAge status={stale()} now={NOW} />);
    expect(age()?.textContent).toBe("Updated 15 min ago");
    expect(age()?.hasAttribute("data-summary")).toBe(false);
  });

  it("is bones before the board's first answer: no words, no age, no Ask", () => {
    draw(<StatusHead status={stale()} now={NOW} onAsk={async () => {}} loaded={false} />);
    const region = document.querySelector("[data-region]") as HTMLElement;
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(region.hasAttribute("data-bones")).toBe(true);
    expect(document.body.textContent).not.toContain("Three threads run");
    expect(document.body.textContent).not.toContain("No status yet");
    // The one age is the sample's, in the inert drawing.
    expect(age()?.closest("[skullet-loading]")).toBeTruthy();
    expect(ask()).toBeNull();
  });

  it("says the batch could not be read, with Retry that spins until its read settles", async () => {
    let settle: () => void = noop;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    draw(<StatusHead status={null} now={NOW} failed onRetry={onRetry} />);
    const line = document.querySelector("[data-board-read-failed]") as HTMLElement;
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load the batch");
    // The failure takes the head's place: no words, no age.
    expect(words()).toBeNull();
    expect(age()).toBeNull();
    const retry = line.querySelector("button") as HTMLButtonElement;
    expect(retry.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Retry");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    await act(async () => settle());
    expect(retry.disabled).toBe(false);
  });

  it("says the batch could not be read without a Retry when there is nothing to retry with", () => {
    draw(<StatusHead status={null} now={NOW} failed />);
    expect(document.querySelector("[data-board-read-failed] button")).toBeNull();
  });

  it("says No status yet, muted, with no age line, before the master has written one", () => {
    draw(<StatusHead status={null} now={NOW} onAsk={async () => {}} />);
    expect(words()?.textContent).toBe("No status yet");
    expect(classes(words())).toContain("text-muted-foreground");
    expect(age()).toBeNull();
    // Nothing to ask about and nothing to weigh: Ask and the unseen weight belong to a status.
    expect(ask()).toBeNull();
  });

  it("treats an empty status line as no status at all", () => {
    draw(<StatusHead status={{ ...fresh(), line: "" }} now={NOW} />);
    expect(words()?.textContent).toBe("No status yet");
    expect(age()).toBeNull();
  });
});

describe("the head's tooltip on cut words", () => {
  beforeEach(async () => {
    // The real tooltip, not the cold stand-in that renders its trigger alone, so an open tooltip shows in the DOM.
    await tooltipChunk.load();
    warmTooltips();
  });
  afterEach(() => resetTooltips());

  const long = "a".repeat(60) + " " + "b".repeat(79);
  const hover = (el: Element) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
  };
  const tip = () => document.querySelector('[data-slot="tooltip-content"]');

  // The words themselves are the tooltip's trigger: its handlers must reach their span.
  it("shows the whole sentence on hover when the clamp cut it", async () => {
    cutWords(true);
    draw(<StatusHead status={fresh(long)} now={NOW} />);
    resize(words()!);
    hover(words()!);
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
  });

  it("shows no tooltip on words that fit, since it would say them twice", async () => {
    cutWords(false);
    draw(<StatusHead status={fresh("Short and whole.")} now={NOW} />);
    resize(words()!);
    hover(words()!);
    // Past the tooltip's 300 ms delay: a tooltip that was going to open has opened.
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(tip()).toBeNull();
  });

  it("shows the whole sentence of an unseen update on hover too", async () => {
    cutWords(true);
    draw(<StatusHead status={fresh(long)} now={NOW} unseen />);
    resize(words()!);
    hover(words()!);
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
  });
});

describe("the strip above the composer", () => {
  it("is the status whole on two lines with its age when nothing needs him", () => {
    draw(<StatusStrip status={fresh()} needs="" now={NOW} onShow={noop} />);
    const strip = document.querySelector("[data-status-strip]") as HTMLElement;
    expect(strip.querySelector("[data-status-words]")?.textContent).toBe("Four of nine have landed and the gate runs on the merged tree.");
    // Two lines, never cut to one.
    // Two lines, and a third in a narrow pane, so the cap's hundred characters are whole there as in the head.
    expect(classes(strip.querySelector("[data-status-words]"))).toEqual(expect.arrayContaining(["line-clamp-2", "@max-[24rem]/strip:line-clamp-3"]));
    expect(classes(strip)).toContain("@container/strip");
    expect(classes(strip.querySelector("[data-status-words]"))).not.toContain("truncate");
    expect(strip.querySelector("[data-status-age]")?.textContent).toBe("Updated 2 min ago");
    expect(strip.querySelector("[data-strip-needs]")).toBeNull();
    // The sentence keeps 22rem before anything stands beside it: in a narrower strip the age wraps under it, on
    // its edge, and never squeezes it to a cut ("I need your…").
    expect(classes(strip.querySelector("[data-status-words]"))).toEqual(expect.arrayContaining(["flex-1", "basis-[22rem]"]));
    expect(classes(strip.querySelector("[data-status-words]")!.parentElement)).toContain("flex-wrap");
  });

  it("says what needs him under the status, led by the word Needs you", () => {
    draw(<StatusStrip status={stale()} needs="Approve the deploy" now={NOW} onShow={noop} />);
    const need = document.querySelector("[data-strip-needs]") as HTMLElement;
    expect(need.querySelector('[data-slot="status-word"]')?.textContent).toBe("Needs you");
    expect(need.textContent).toContain("Approve the deploy");
    expect(document.querySelector("[data-status-age]")?.getAttribute("data-stale")).toBe("true");
  });

  it("says No status yet over the needs line when the master has written no status", () => {
    draw(<StatusStrip status={null} needs="Approve the deploy" now={NOW} onShow={noop} />);
    expect(document.querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    expect(document.querySelector("[data-status-age]")).toBeNull();
    expect(document.querySelector("[data-strip-needs]")?.textContent).toContain("Approve the deploy");
  });

  // The folded board's one way back: drawn with nothing to say, or the board could never be shown again.
  it("is drawn with neither a status nor a need, and still brings the board back", () => {
    const onShow = vi.fn();
    draw(<StatusStrip status={null} needs="" now={NOW} onShow={onShow} />);
    expect(document.querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    fireEvent.click(screen.getByRole("button", { name: /^Show the board\./ }));
    expect(onShow).toHaveBeenCalledTimes(1);
    cleanup();
    draw(<StatusStrip status={{ ...fresh(), line: "" }} needs="" now={NOW} onShow={noop} />);
    expect(document.querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    expect(document.querySelector("[data-status-age]")).toBeNull();
  });

  it("reads the status in medium weight while he has not seen it", () => {
    const { rerender } = draw(<StatusStrip status={fresh()} needs="" now={NOW} onShow={noop} unseen />);
    expect(words()?.getAttribute("data-unseen")).toBe("true");
    expect(classes(words())).toContain("font-medium");
    rerender(
      <TooltipProvider>
        <StatusStrip status={fresh()} needs="" now={NOW} onShow={noop} />
      </TooltipProvider>,
    );
    expect(words()?.hasAttribute("data-unseen")).toBe(false);
    expect(classes(words())).not.toContain("font-medium");
  });

  it("brings the board back from a press on the strip or on its glyph", () => {
    const onShow = vi.fn();
    draw(<StatusStrip status={fresh()} needs="" now={NOW} onShow={onShow} />);
    fireEvent.click(document.querySelector("[data-strip-press]")!);
    const glyph = document.querySelector<HTMLButtonElement>("[data-status-strip] button[aria-hidden]")!;
    fireEvent.click(glyph);
    expect(onShow).toHaveBeenCalledTimes(2);
  });

  it("is one keyboard stop that says it shows the board: the glyph is the pointer's alone", () => {
    draw(<StatusStrip status={fresh()} needs="Approve the deploy" now={NOW} onShow={noop} unseen />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toBe(document.querySelector("[data-strip-press]"));
    // The press's name opens with what it does, then says the update is new.
    const lead = buttons[0].querySelector(".sr-only")!;
    expect(buttons[0].firstElementChild).toBe(lead);
    expect(lead.textContent).toBe("Show the board. Not seen yet: ");
    const glyph = document.querySelector<HTMLButtonElement>("[data-status-strip] button[aria-hidden]")!;
    expect(glyph.getAttribute("aria-hidden")).toBe("true");
    expect(glyph.tabIndex).toBe(-1);
  });
});

describe("a group's heading and a fold's line", () => {
  it("a heading is the state's word once: 28px when it leads the list, 56px after a section, the air that parts them", () => {
    const { rerender } = draw(<GroupHeading label="Working" id="working" first />);
    const heading = screen.getByRole("heading", { name: "Working" });
    expect(heading.getAttribute("data-group-header")).toBe("working");
    expect(classes(heading)).toContain("h-7");
    expect(classes(heading)).not.toContain("h-14");
    rerender(
      <TooltipProvider>
        <GroupHeading label="Working" id="working" />
      </TooltipProvider>,
    );
    const later = screen.getByRole("heading", { name: "Working" });
    expect(classes(later)).toContain("h-14");
    expect(classes(later)).not.toContain("h-7");
    // Its words stand on the box's foot, so the 36px of air is above them.
    expect(classes(later)).toEqual(expect.arrayContaining(["items-end", "pb-1"]));
  });

  it("a heading with a press of its own keeps its name and its box, and shows the press on its hover or the keyboard's focus", () => {
    draw(<GroupHeading label="Working" id="working" action={<button type="button">End reviews and land</button>} />);
    // Named by its word alone: the press is its own control.
    const heading = screen.getByRole("heading", { name: "Working" });
    expect(heading.getAttribute("data-group-header")).toBe("working");
    expect(classes(heading)).toEqual(expect.arrayContaining(["h-14", "group"]));
    const action = heading.querySelector("[data-group-action]")!;
    expect(action.contains(screen.getByRole("button", { name: "End reviews and land" }))).toBe(true);
    // Hidden at rest, shown by the heading's hover and by focus-visible inside it: never by a click's focus.
    expect(classes(action)).toEqual(expect.arrayContaining(["opacity-0", "group-hover:opacity-100", "has-focus-visible:opacity-100"]));
    expect(classes(action).some((c) => c.includes("focus-within"))).toBe(false);
    // It takes no pointer until it shows: a click on the heading's bare end presses nothing.
    expect(classes(action)).toEqual(expect.arrayContaining(["pointer-events-none", "group-hover:pointer-events-auto"]));
  });

  it("a heading's press at rest shows without the heading's hover", () => {
    draw(<GroupHeading label="Updates" id="updates" atRest action={<button type="button">Show thread lines</button>} />);
    const action = screen.getByRole("heading", { name: "Updates" }).querySelector("[data-group-action]")!;
    expect(action.contains(screen.getByRole("button", { name: "Show thread lines" }))).toBe(true);
    expect(classes(action)).not.toContain("opacity-0");
    expect(classes(action)).not.toContain("pointer-events-none");
  });

  it("a heading's times word sits at its end, the heading still named by its label alone", () => {
    const { rerender } = draw(<GroupHeading label="Working" id="working" times="Done by" />);
    const heading = screen.getByRole("heading", { name: "Working" });
    const times = heading.querySelector("[data-group-times]")!;
    expect(times.textContent).toBe("Done by");
    // The word closes the line in the columns' group, on the clock column's right edge (its 96px, the rows' w-24).
    const columns = heading.querySelector("[data-group-columns]")!;
    expect(heading.lastElementChild).toBe(columns);
    expect(columns.lastElementChild!.contains(times)).toBe(true);
    expect(classes(columns.lastElementChild)).toEqual(expect.arrayContaining(["w-24", "shrink-0", "justify-end"]));
    // With a press too, the columns still close the line, after the press; the press then keeps the board's edge off.
    rerender(
      <TooltipProvider>
        <GroupHeading label="Working" id="working" times="Done by" action={<button type="button">End reviews and land</button>} />
      </TooltipProvider>,
    );
    const withAction = screen.getByRole("heading", { name: "Working" });
    expect(withAction.lastElementChild?.hasAttribute("data-group-columns")).toBe(true);
    expect(withAction.lastElementChild?.querySelector("[data-group-times]")).not.toBeNull();
    expect(withAction.querySelector("[data-group-action]")?.nextElementSibling).toBe(withAction.lastElementChild);
    expect(classes(withAction.querySelector("[data-group-action]"))).not.toContain("-me-2");
    cleanup();
    draw(<GroupHeading label="Working" id="working" />);
    expect(document.querySelector("[data-group-times]")).toBeNull();
    expect(document.querySelector("[data-group-columns]")).toBeNull();
    cleanup();
    // A press with no columns after it ends on the board's right edge.
    draw(<GroupHeading label="Working" id="working" action={<button type="button">End reviews and land</button>} />);
    expect(classes(document.querySelector("[data-group-action]"))).toContain("-me-2");
  });

  it("with heads, names the Model and Done columns on their own edges before Done by, with times or without; none without the prop", () => {
    draw(<GroupHeading label="Working" id="working" times="Done by" heads />);
    const heading = screen.getByRole("heading", { name: "Working" });
    const columns = heading.querySelector("[data-group-columns]")!;
    const model = columns.querySelector("[data-group-head='model']")!;
    const done = columns.querySelector("[data-group-head='done']")!;
    // In the rows' order: Model, Done, then Done by on the right edge.
    expect([...columns.children]).toEqual([model, done, columns.lastElementChild]);
    expect(columns.lastElementChild!.querySelector("[data-group-times]")?.textContent).toBe("Done by");
    expect(model.textContent).toBe("Model");
    expect(done.textContent).toBe("Done");
    // Each word stands in its column's own box, the rows' widths and gap, so it sits on the edge the rows keep.
    expect(classes(model)).toEqual(expect.arrayContaining(MODEL_COLUMN_CLASS.split(" ")));
    expect(classes(done)).toEqual(expect.arrayContaining(DONE_COLUMN_CLASS.split(" ")));
    expect(classes(columns)).toEqual(expect.arrayContaining(COLUMN_GAP_CLASS.split(" ")));
    // Under 38rem the Model column is the mark's 16px: its word gives way, its column stays; under 28rem Done goes.
    expect(classes(model.firstElementChild)).toContain("@max-[38rem]:hidden");
    expect(classes(done)).toContain("@max-[28rem]:hidden");
    // The words are the columns' names to the eye; the heading is still named by its label alone.
    expect(heading.getAttribute("aria-label")).toBe("Working");
    cleanup();
    draw(<GroupHeading label="Working" id="working" times="Done by" />);
    expect(document.querySelector("[data-group-head]")).toBeNull();
    expect(document.querySelector("[data-group-columns]")!.children).toHaveLength(1);
    cleanup();
    // With no times (a host that keeps none) the Model and Done words still stand over their columns; the Done by
    // column's place is kept, empty, with no sort press.
    draw(<GroupHeading label="Working" id="working" heads sort={{ value: "board", onChange: vi.fn() }} />);
    const bare = document.querySelector("[data-group-columns]")!;
    expect([...bare.querySelectorAll("[data-group-head]")].map((h) => h.getAttribute("data-group-head"))).toEqual(["model", "done"]);
    expect(bare.children).toHaveLength(3);
    expect(classes(bare.lastElementChild)).toEqual(expect.arrayContaining(["w-24", "shrink-0"]));
    expect(bare.lastElementChild!.childNodes).toHaveLength(0);
    expect(document.querySelector("[data-group-times]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("heading", { name: "Working" }).getAttribute("aria-label")).toBe("Working");
    cleanup();
    // Neither heads nor times: no columns at all.
    draw(<GroupHeading label="Working" id="working" />);
    expect(document.querySelector("[data-group-columns]")).toBeNull();
  });

  it("with heads and the sort, Done by is still the press, after the two words", () => {
    const onChange = vi.fn();
    draw(<GroupHeading label="Working" id="working" times="Done by" heads sort={{ value: "board", onChange }} />);
    const columns = document.querySelector("[data-group-columns]")!;
    const press = screen.getByRole("button", { name: "Done by: in the board's order" });
    expect(press.hasAttribute("data-group-times")).toBe(true);
    expect(columns.lastElementChild!.contains(press)).toBe(true);
    expect(columns.querySelector("[data-group-head='done']")!.nextElementSibling).toBe(columns.lastElementChild);
    // Done is the other press, by percent; Model is a word. The last is the narrow pane's one press (hidden from 28rem).
    expect([...columns.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Done", "Done by", "Done by"]);
    expect(columns.querySelector("[data-group-head='model'] button")).toBeNull();
    fireEvent.click(press);
    expect(onChange).toHaveBeenCalledWith("soonest");
  });

  it("a fold says what it holds, says whether it is open, and turns its chevron when it is", () => {
    const onToggle = vi.fn();
    const { rerender } = draw(<FoldLine label="64 earlier" open={false} onToggle={onToggle} name="done" />);
    const fold = screen.getByRole("button", { name: "64 earlier" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(fold.getAttribute("data-fold")).toBe("done");
    expect(classes(fold.querySelector("svg"))).not.toContain("rotate-90");
    fireEvent.click(fold);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(
      <TooltipProvider>
        <FoldLine label="64 earlier" open onToggle={onToggle} name="done" />
      </TooltipProvider>,
    );
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(classes(fold.querySelector("svg"))).toContain("rotate-90");
  });
});

describe("a fold's ref", () => {
  it("is the fold's own button, for a list that brings the keyboard to it", () => {
    let el: HTMLButtonElement | null = null;
    draw(<FoldLine label="3 more" open={false} onToggle={noop} name="unseen" ref={(b) => void (el = b)} />);
    expect(el).toBe(document.querySelector("[data-fold='unseen']"));
  });
});

describe("a fold's lead column", () => {
  it("stands its chevron in the rows' 72px lead column on the glyph's 16px, with lead time too", () => {
    const { rerender } = draw(<FoldLine label="3 more" open={false} onToggle={noop} name="unseen" />);
    const fold = () => document.querySelector("[data-fold='unseen']")!;
    // The rows' lead column (LEAD_GRID_CLASS): 72px, the glyph's 16px alone in a pane under 28rem.
    expect(classes(fold())).toEqual(expect.arrayContaining(["grid-cols-[72px_1fr]", "@max-[28rem]:grid-cols-[16px_1fr]"]));
    // The chevron stands where a row's type glyph does: the column's first 16px, centred there.
    expect(classes(fold().firstElementChild)).toEqual(expect.arrayContaining(["w-4", "justify-center"]));
    rerender(
      <TooltipProvider>
        <FoldLine label="3 more" open={false} onToggle={noop} name="unseen" lead="time" />
      </TooltipProvider>,
    );
    expect(classes(fold())).toContain("grid-cols-[72px_1fr]");
    expect(classes(fold())).not.toContain("@max-[28rem]:grid-cols-[16px_1fr]");
    // On the glyphs' edge there too, as the queue's fold: the time column's end is no edge anything shares.
    expect(classes(fold().firstElementChild)).toEqual(expect.arrayContaining(["w-4", "justify-center"]));
    expect(classes(fold().firstElementChild)).not.toContain("justify-end");
  });
});

describe("the one sort press under 28rem", () => {
  const narrow = () => document.querySelector<HTMLButtonElement>("[data-group-sort]")!;

  it("stands on the Done by edge in place of the two words, and goes through every order in turn", () => {
    const onChange = vi.fn();
    const { rerender } = draw(<GroupHeading label="Working" id="working" times="Done by" heads sort={{ value: "board", onChange }} />);
    // The two words sort from 28rem; under it they give way to this one press, which is hidden from 28rem.
    expect(classes(narrow().parentElement)).toEqual(expect.arrayContaining(["hidden", "@max-[28rem]:flex"]));
    expect(classes(document.querySelector("[data-group-times]")!.parentElement)).toContain("@max-[28rem]:hidden");
    expect(narrow().closest("[data-group-columns]")!.lastElementChild!.contains(narrow())).toBe(true);
    const seen: string[] = [];
    for (const value of ["board", "soonest", "latest", "most", "least"] as const) {
      rerender(
        <TooltipProvider>
          <GroupHeading label="Working" id="working" times="Done by" heads sort={{ value, onChange }} />
        </TooltipProvider>,
      );
      seen.push(`${narrow().textContent}|${narrow().getAttribute("aria-label")}`);
      onChange.mockClear();
      fireEvent.click(narrow());
      expect(onChange).toHaveBeenCalledTimes(1);
      seen.push(String(onChange.mock.calls[0]![0]));
    }
    // It says the order in force: "Done by" for the board's and the finish's (with the arrow), the order's own words
    // for a percent sort, never "Done" over the finish column.
    expect(seen).toEqual([
      "Done by|Sort: in the board's order", "soonest",
      "Done by|Sort: soonest first", "latest",
      "Done by|Sort: latest first", "most",
      "Most done|Sort: most done first", "least",
      "Least done|Sort: least done first", "board",
    ]);
  });

  it("draws its arrow only while the rows go by their finish", () => {
    for (const [value, arrow] of [["board", false], ["soonest", true], ["latest", true], ["most", false], ["least", false]] as const) {
      draw(<GroupHeading label="Working" id="working" times="Done by" heads sort={{ value, onChange: vi.fn() }} />);
      expect(!!narrow().querySelector("svg")).toBe(arrow);
      cleanup();
    }
  });
});

describe("Done by as the sort's press", () => {
  const press = () => document.querySelector<HTMLButtonElement>("[data-group-times]")!;
  const heading = (value: "board" | "soonest" | "latest", onChange = vi.fn()) => {
    draw(<GroupHeading label="Working" id="working" times="Done by" sort={{ value, onChange }} />);
    return onChange;
  };

  it("is a real button named by the order that is on, its word Done by", () => {
    for (const [value, name] of [
      ["board", "Done by: in the board's order"],
      ["soonest", "Done by: soonest first"],
      ["latest", "Done by: latest first"],
    ] as const) {
      heading(value);
      expect(press().tagName).toBe("BUTTON");
      expect(press().getAttribute("data-sort")).toBe(value);
      expect(press().textContent).toBe("Done by");
      expect(screen.getByRole("button", { name })).toBe(press());
      // The heading is still named by its word alone.
      expect(screen.getByRole("heading", { name: "Working" }).getAttribute("data-group-header")).toBe("working");
      cleanup();
    }
  });

  it("shows an arrow before the word only while a sort is on, one way for soonest and the other for latest", () => {
    heading("board");
    expect(press().querySelector("svg")).toBeNull();
    cleanup();
    heading("soonest");
    const up = press().querySelector("svg")!;
    expect(press().firstElementChild).toBe(up);
    expect(up.getAttribute("aria-hidden")).toBe("true");
    const upShape = up.innerHTML;
    cleanup();
    heading("latest");
    const down = press().querySelector("svg")!;
    expect(down.innerHTML).not.toBe(upShape);
  });

  it("a press asks for the next order: soonest, then latest, then the board's", () => {
    for (const [value, next] of [
      ["board", "soonest"],
      ["soonest", "latest"],
      ["latest", "board"],
    ] as const) {
      const onChange = heading(value);
      fireEvent.click(press());
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(next);
      cleanup();
    }
  });

  describe("Done as the press that sorts by percent done", () => {
    const done = () => document.querySelector<HTMLButtonElement>("[data-group-done]")!;
    const both = (value: "board" | "soonest" | "latest" | "most" | "least", onChange = vi.fn()) => {
      draw(<GroupHeading label="Working" id="working" times="Done by" heads sort={{ value, onChange }} />);
      return onChange;
    };

    it("is a button in the Done column, named by the order that is on, its word on the column's left edge", () => {
      for (const [value, name] of [
        ["board", "Done: in the board's order"],
        ["most", "Done: most done first"],
        ["least", "Done: least done first"],
        ["soonest", "Done: sorted by finish instead"],
      ] as const) {
        both(value);
        expect(done().tagName).toBe("BUTTON");
        expect(done().textContent).toBe("Done");
        expect(done().closest("[data-group-head='done']")).not.toBeNull();
        expect(screen.getByRole("button", { name })).toBe(done());
        // The press's padding hangs off the column's left edge, so the word stands on it.
        expect(classes(done())).toEqual(expect.arrayContaining(["-ms-2", "px-2", "h-6"]));
        // It keeps the Done column's width. Under 28rem, where the rows have no Done column, it goes with its column
        // whatever the sort (over the model marks it would name what is not under it): the one narrow press sorts by
        // percent there.
        const head = done().closest("[data-group-head='done']")!;
        expect(classes(head)).toEqual(expect.arrayContaining(["w-[112px]", "shrink-0", "@max-[28rem]:hidden"]));
        expect(classes(head)).not.toContain("@max-[28rem]:w-auto");
        cleanup();
      }
    });

    it("shows its arrow after the word, and only while its own sort is on: down for most done, up for least", () => {
      both("most");
      const down = done().querySelector("svg")!;
      expect(done().lastElementChild).toBe(down);
      expect(done().getAttribute("data-sort")).toBe("most");
      // Done by has none while the sort is Done's, and says so to a reader.
      expect(press().querySelector("svg")).toBeNull();
      expect(press().getAttribute("aria-label")).toBe("Done by: sorted by percent done instead");
      expect(press().hasAttribute("data-sort")).toBe(false);
      const downShape = down.innerHTML;
      cleanup();
      both("least");
      expect(done().querySelector("svg")!.innerHTML).not.toBe(downShape);
      cleanup();
      for (const value of ["board", "soonest", "latest"] as const) {
        both(value);
        expect(done().querySelector("svg")).toBeNull();
        cleanup();
      }
      // Up is the small end first on both words: soonest, and least done.
      both("soonest");
      const up = press().querySelector("svg")!.innerHTML;
      cleanup();
      both("least");
      expect(done().querySelector("svg")!.innerHTML).toBe(up);
    });

    it("a press asks for the next order by percent: most done, then least, then the board's; from a sort by finish, most done", () => {
      for (const [value, next] of [
        ["board", "most"],
        ["most", "least"],
        ["least", "board"],
        ["soonest", "most"],
        ["latest", "most"],
      ] as const) {
        const onChange = both(value);
        fireEvent.click(done());
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(next);
        cleanup();
      }
      // And Done by, from a sort by percent, starts its own.
      const onChange = both("least");
      fireEvent.click(press());
      expect(onChange).toHaveBeenCalledWith("soonest");
    });

    it("is the plain word with no sort to offer: no times from the host, or no sort handed", () => {
      draw(<GroupHeading label="Working" id="working" heads />);
      expect(document.querySelector("[data-group-done]")).toBeNull();
      expect(document.querySelector("[data-group-head='done']")!.textContent).toBe("Done");
      expect(classes(document.querySelector("[data-group-head='done']"))).toContain("@max-[28rem]:hidden");
      cleanup();
      draw(<GroupHeading label="Working" id="working" times="Done by" heads />);
      expect(document.querySelector("[data-group-done]")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    });
  });

  it("without a sort, Done by is the plain word, no press", () => {
    draw(<GroupHeading label="Waiting" id="waiting" times="Done by" />);
    const word = document.querySelector("[data-group-times]")!;
    expect(word.tagName).toBe("SPAN");
    expect(word.textContent).toBe("Done by");
    expect(screen.queryByRole("button")).toBeNull();
  });

  describe("its tooltip", () => {
    beforeEach(async () => {
      await tooltipChunk.load();
      warmTooltips();
    });
    afterEach(() => resetTooltips());
    const tip = () => document.querySelector('[data-slot="tooltip-content"]');
    const hover = (el: Element) => {
      fireEvent.pointerEnter(el, { pointerType: "mouse" });
      fireEvent.mouseEnter(el);
      fireEvent.mouseMove(el);
    };

    it("says what the next press gives", async () => {
      for (const [value, words] of [
        ["board", "Sort by finish: soonest first"],
        ["soonest", "Sort by finish: latest first"],
        ["latest", "Back to the board's order"],
      ] as const) {
        heading(value);
        hover(press());
        await waitFor(() => expect(tip()?.textContent).toBe(words), { timeout: 2000 });
        cleanup();
        resetTooltips();
        warmTooltips();
      }
    });
  });
});

describe("a thing the master raised for him", () => {
  const need = { id: "n1", title: "Approve the deploy", detail: "The gate passed on the merged tree" };
  const row = () => document.querySelector('[data-need="n1"]') as HTMLElement;

  it("is its title, its detail under it and how long ago it was raised", () => {
    draw(<NeedRow need={need} clock="14m" onReply={noop} onDismiss={noop} />);
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Approve the deploy");
    expect(row().querySelector("[data-need-detail]")?.textContent).toBe("The gate passed on the merged tree");
    expect(row().querySelector("[data-clock]")?.textContent).toBe("14m");
  });

  it("takes a second line for its title and what it asks in a pane under 32rem", () => {
    draw(<NeedRow need={need} clock="14m" onReply={noop} />);
    for (const part of ["[data-row-title]", "[data-need-detail]"]) expect(classes(row().querySelector(part))).toEqual(expect.arrayContaining(["@max-[32rem]:line-clamp-2", "@max-[32rem]:whitespace-normal"]));
  });

  it("is its title's line alone when it has no detail", () => {
    draw(<NeedRow need={{ ...need, detail: undefined }} clock="14m" onReply={noop} />);
    expect(row().querySelector("[data-need-detail]")).toBeNull();
  });

  it("answers the master from a press on the row or Enter on it, each once, with no Reply button", () => {
    const onReply = vi.fn();
    draw(<NeedRow need={need} clock="14m" onReply={onReply} />);
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    fireEvent.click(row());
    expect(onReply).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(row(), { key: "Enter" });
    expect(onReply).toHaveBeenCalledTimes(2);
    // A key on something inside the row is not the row's.
    fireEvent.keyDown(row().querySelector("[data-row-title]")!, { key: "Enter" });
    expect(onReply).toHaveBeenCalledTimes(2);
  });

  it("clears the item by its id from Dismiss without answering it, and offers no Dismiss to a key that may not", () => {
    const onReply = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = draw(<NeedRow need={need} clock="14m" onReply={onReply} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("n1");
    expect(onReply).not.toHaveBeenCalled();
    rerender(
      <TooltipProvider>
        <NeedRow need={need} clock="14m" onReply={onReply} />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });
});

describe("a model's limit", () => {
  const limit = { key: "opus", title: "Opus", detail: "3 threads wait until 11:40 PM" };
  const row = () => document.querySelector('[data-limit="opus"]') as HTMLElement;
  const fixButton = () => row().querySelector("[data-fix]") as HTMLButtonElement | null;

  it("is the model, what waits on it and until when, and how long it has held them", () => {
    draw(<LimitRowView limit={limit} clock="2h 5m" />);
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Opus");
    expect(row().textContent).toContain("3 threads wait until 11:40 PM");
    expect(row().querySelector("[data-clock]")?.textContent).toBe("2h 5m");
    // No press for a key that may not clear it.
    expect(fixButton()).toBeNull();
  });

  it("spins its one press until the request settles, and takes no second press meanwhile", async () => {
    let done: () => void = noop;
    const run = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    draw(<LimitRowView limit={limit} clock="2h 5m" fix={{ label: "Resume all", run }} />);
    const button = fixButton()!;
    expect(button.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Resume all");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.disabled).toBe(true);
    expect(button.querySelector('[data-slot="busy-label"]')?.hasAttribute("data-busy")).toBe(true);
    await act(async () => done());
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(button.disabled).toBe(false);
  });

  it("holds the press while the master's host is away", () => {
    const run = vi.fn(async () => {});
    draw(<LimitRowView limit={limit} clock="2h 5m" fix={{ label: "Resume all", run }} held="This Mac is not connected" />);
    expect(fixButton()!.disabled).toBe(true);
    expect(fixButton()!.closest("[data-held]")).not.toBeNull();
    fireEvent.click(fixButton()!);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("the head when a new update arrives", () => {
  type Played = { el: Element; keyframes: Keyframe[] };
  let played: Played[] = [];
  beforeEach(() => {
    played = [];
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = function (this: Element, keyframes: Keyframe[]) {
      played.push({ el: this, keyframes });
      const fake = { onfinish: null, oncancel: null as (() => void) | null, cancel: () => fake.oncancel?.() };
      return fake;
    };
  });
  afterEach(() => {
    settleBoardMotionForTest(false);
    delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  });
  const later = (line: string): MasterStatus => ({ line, at: NOW - MIN, movedAt: null, stale: false });

  it("brings the new sentence in and wears the arrival mark, on a board he is watching", () => {
    settleBoardMotionForTest(true);
    const view = draw(<StatusHead status={fresh()} now={NOW} />);
    // Nothing at the head's first paint.
    expect(played).toEqual([]);
    expect(document.querySelector("[data-status-head] [data-arrival]")).toBeNull();
    view.rerender(
      <TooltipProvider>
        <StatusHead status={later("Search is done; the tests run.")} now={NOW} />
      </TooltipProvider>,
    );
    expect(played[0].el).toBe(words());
    expect(played[0].keyframes[0]).toMatchObject({ opacity: 0 });
    const mark = document.querySelector<HTMLElement>("[data-status-head] > [data-arrival]")!;
    expect(mark).not.toBeNull();
    // A band edge to edge in the row's own hover fill: no glow, no colour, no bar.
    expect(mark.className).toContain("bg-foreground/5");
    expect(mark.className).not.toMatch(/rounded|shadow|ring|border/);
    // The same update drawn again (a tick of its age) moves nothing more.
    view.rerender(
      <TooltipProvider>
        <StatusHead status={later("Search is done; the tests run.")} now={NOW + MIN} />
      </TooltipProvider>,
    );
    expect(played).toHaveLength(2);
  });

  it("starts from the status as it is first read, however late the host answered", () => {
    settleBoardMotionForTest(true);
    const view = draw(<StatusHead status={null} now={NOW} loaded={false} />);
    view.rerender(
      <TooltipProvider>
        <StatusHead status={fresh()} now={NOW} />
      </TooltipProvider>,
    );
    expect(played).toEqual([]);
    expect(document.querySelector("[data-arrival]")).toBeNull();
    // The next one is an arrival.
    view.rerender(
      <TooltipProvider>
        <StatusHead status={later("Search is done; the tests run.")} now={NOW} />
      </TooltipProvider>,
    );
    expect(played[0].el).toBe(words());
  });

  it("changes at once, with no mark, when the change is not live (his own press, a board just opened, a window that was hidden)", () => {
    settleBoardMotionForTest(false);
    const view = draw(<StatusHead status={fresh()} now={NOW} />);
    view.rerender(
      <TooltipProvider>
        <StatusHead status={later("Search is done; the tests run.")} now={NOW} />
      </TooltipProvider>,
    );
    expect(played).toEqual([]);
    expect(document.querySelector("[data-arrival]")).toBeNull();
    expect(words()?.textContent).toBe("Search is done; the tests run.");
  });
});

describe("the head's live line", () => {
  const live = () => document.querySelector("[data-live-line]") as HTMLElement | null;

  it("stands under the age that dates the sentence, quieter: the age's size and tone, one line", () => {
    draw(<StatusHead status={fresh()} now={NOW} live="Waiting on a thread" />);
    expect(live()?.textContent).toBe("Waiting on a thread");
    const age = document.querySelector("[data-head-line]")!;
    expect(words()!.compareDocumentPosition(age) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(age.compareDocumentPosition(live()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(classes(live())).toContain("mt-1");
    expect(classes(live())).toEqual(expect.arrayContaining(["text-xs", "text-muted-foreground", "h-5"]));
    expect(classes(live()!.firstElementChild)).toContain("truncate");
  });

  it("keeps its height with nothing to say, and is not drawn where there is no master to watch", () => {
    draw(<StatusHead status={fresh()} now={NOW} live={null} />);
    expect(live()?.textContent).toBe("");
    expect(classes(live())).toContain("h-5");
    cleanup();
    draw(<StatusHead status={fresh()} now={NOW} />);
    expect(live()).toBeNull();
  });

  it("holds a line LIVE_HOLD_MS before the next replaces it in place", async () => {
    vi.useFakeTimers({ now: NOW });
    // jsdom paints no frames: Motion finishes the old words' exit at once.
    MotionGlobalConfig.skipAnimations = true;
    try {
      const { rerender } = draw(<StatusHead status={fresh()} now={NOW} live="Reading a report" />);
      const box = live();
      rerender(<TooltipProvider><StatusHead status={fresh()} now={NOW} live="Starting a thread" /></TooltipProvider>);
      await act(() => vi.advanceTimersByTimeAsync(LIVE_HOLD_MS - 100));
      expect(live()?.textContent).toBe("Reading a report");
      // The hold ends: the old words leave and the new rise in the same box.
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(live()?.textContent).toBe("Starting a thread");
      expect(live()).toBe(box);
    } finally {
      MotionGlobalConfig.skipAnimations = false;
      vi.useRealTimers();
    }
  });

  it("holds its room in the bones with a sample line, so nothing under it moves when the answer lands", () => {
    draw(<StatusHead status={null} now={NOW} loaded={false} live={null} />);
    expect(live()?.textContent).not.toBe("");
  });
});
