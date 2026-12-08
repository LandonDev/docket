// @vitest-environment jsdom
/** The board's rows that are not threads: what the master raised for him, and a model's limit. (A step's row: StepRow.dom.test.tsx.) */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { LimitRowView, NeedRow } from "./BoardRows";
import { CLOCK_COLUMN_CLASS, LEAD_GRID_CLASS } from "./columns";

afterEach(cleanup);

const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
/** The row stands on the board's lead column (72px, the glyph's 16px under 28rem); its mark sits at the column's
 *  start, where a thread's type glyph does, and its clock ends its first line on the Done by column's right edge. */
function onColumns(row: HTMLElement) {
  expect(classes(row)).toEqual(expect.arrayContaining(LEAD_GRID_CLASS.split(" ")));
  expect(classes(row)).not.toContain("grid-cols-[16px_1fr]");
  // No border of its own: its glyph stands on the pane's 8px with the headings' words and the thread rows' glyphs.
  expect(classes(row)).toEqual(expect.arrayContaining(["border-0", "px-2"]));
  const lead = row.firstElementChild!;
  expect(lead.querySelector("svg, [data-slot='status-mark']")).not.toBeNull();
  expect(classes(lead)).not.toContain("justify-center");
  const clock = row.querySelector("[data-clock]")!;
  expect(clock.parentElement!.lastElementChild).toBe(clock);
  expect(clock.parentElement).toBe(row.children[1]);
  expect(classes(clock)).toEqual(expect.arrayContaining(["w-24", "shrink-0", "text-right", "tabular-nums"]));
  expect(classes(clock)).toEqual(expect.arrayContaining(CLOCK_COLUMN_CLASS.split(" ")));
}
const NEED = { id: "n1", title: "Enter the code Apple sent to your phone", detail: "Push notifications, on the Mac" };

describe("a needs-you item", () => {
  it("is its title under the amber mark, its detail on the line under it, and how long ago it was raised", () => {
    const { container } = draw(<NeedRow need={NEED} clock="3m" onReply={() => {}} onDismiss={() => {}} />);
    const row = container.querySelector('[data-need="n1"]') as HTMLElement;
    expect(row.querySelector("[data-row-title]")?.textContent).toBe(NEED.title);
    expect(row.querySelector("[data-need-detail]")?.textContent).toBe(NEED.detail);
    expect(row.querySelector("[data-clock]")?.textContent).toBe("3m");
    expect(row.querySelector('[data-slot="status-mark"]')?.getAttribute("data-state")).toBe("waiting");
    // One line each, cut with an ellipsis: nothing here wraps.
    for (const part of ["[data-row-title]", "[data-need-detail]"]) expect(row.querySelector(part)!.className.split(/\s+/)).toContain("truncate");
  });

  it("stands on the board's columns: its amber mark in the lead column, its clock on the Done by edge, its detail under the title", () => {
    const { container } = draw(<NeedRow need={NEED} clock="3m" onReply={() => {}} onDismiss={() => {}} />);
    const row = container.querySelector('[data-need="n1"]') as HTMLElement;
    onColumns(row);
    // The mark stands in the state glyph's slot, under a thread's amber mark: a type glyph's 16px and its 6px gap in; a narrow pane's lead is one glyph wide.
    expect(row.querySelector('[data-slot="status-mark"]')!.parentElement!.className.split(/\s+/)).toEqual(expect.arrayContaining(["ps-[22px]", "@max-[28rem]:ps-0"]));
    // The detail's line keeps the lead column empty, so it starts on the title's edge.
    const detail = row.querySelector("[data-need-detail]")!;
    expect(detail.previousElementSibling?.tagName).toBe("SPAN");
    expect(detail.previousElementSibling?.textContent).toBe("");
  });

  it("with no detail is its title's line alone", () => {
    const { container } = draw(<NeedRow need={{ id: "n2", title: "Press Publish" }} clock="1m" onReply={() => {}} onDismiss={() => {}} />);
    expect(container.querySelector("[data-need-detail]")).toBeNull();
  });

  it("answers the master on a press of the row or Enter on it, holds Dismiss alone on hover, and Dismiss clears it without answering", () => {
    const onReply = vi.fn();
    const onDismiss = vi.fn();
    const { container } = draw(<NeedRow need={NEED} clock="3m" onReply={onReply} onDismiss={onDismiss} />);
    const row = container.querySelector('[data-need="n1"]') as HTMLElement;
    // The row is the reply: no Reply button beside Dismiss.
    expect([...row.querySelectorAll("[data-actions] button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Dismiss"]);
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onReply).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("n1");
    expect(onReply).toHaveBeenCalledTimes(2);
  });

  // D5: Dismiss goes to the master's host (batch.clearNeed, operate).
  it("draws no Dismiss for a key that may not clear one", () => {
    const onReply = vi.fn();
    const { container } = draw(<NeedRow need={NEED} clock="3m" onReply={onReply} />);
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    // Nothing on hover at all; the row still answers the master on a press.
    expect(container.querySelectorAll("[data-actions] button")).toHaveLength(0);
    fireEvent.click(container.querySelector('[data-need="n1"]')!);
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it("holds Dismiss while the master's host is away", () => {
    const onDismiss = vi.fn();
    draw(<NeedRow need={NEED} clock="3m" onReply={() => {}} onDismiss={onDismiss} held="The box is offline" />);
    const dismiss = screen.getByRole("button", { name: "Dismiss" }) as HTMLButtonElement;
    expect(dismiss.disabled).toBe(true);
    expect(dismiss.closest("[data-held]")).not.toBeNull();
    fireEvent.click(dismiss);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe("a model's limit", () => {
  const LIMIT = { key: "limit:Fable 5.2", title: "Fable 5.2 limit", detail: "3 threads wait until 10:00 PM" };

  it("is one row: the model, what waits on it in amber, since when, and its one press at rest", async () => {
    let finish: () => void = () => {};
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { container } = draw(<LimitRowView limit={LIMIT} clock="18m" fix={{ label: "Resume all", run }} />);
    const row = container.querySelector('[data-kind="limit"]') as HTMLElement;
    expect(row.querySelector("[data-row-title]")?.textContent).toBe("Fable 5.2 limit");
    expect(row.querySelector('[data-slot="status-detail"]')?.textContent).toBe(LIMIT.detail);
    expect(row.querySelector("[data-clock]")?.textContent).toBe("18m");
    const fix = screen.getByRole("button", { name: "Resume all" }) as HTMLButtonElement;
    expect(fix.hasAttribute("data-fix")).toBe(true);
    // 20px in the 16px line: the row keeps its 48px.
    expect(fix.className.split(/\s+/)).toEqual(expect.arrayContaining(["h-5", "-my-0.5"]));
    fireEvent.click(fix);
    fireEvent.click(fix);
    // One press at a time: it spins in place until its request settles.
    expect(run).toHaveBeenCalledTimes(1);
    expect(fix.getAttribute("aria-busy")).toBe("true");
    expect(fix.disabled).toBe(true);
    await act(async () => finish());
    expect(fix.disabled).toBe(false);
  });

  it("stands on the board's columns: its clock glyph and its state's mark in the lead column, its clock on the Done by edge", () => {
    draw(<LimitRowView limit={LIMIT} clock="18m" />);
    const row = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    onColumns(row);
    // Line two's mark hangs under the glyph, at the column's start too.
    const mark = row.children[2];
    expect(mark.querySelector("[data-slot='status-mark']")).not.toBeNull();
    expect(classes(mark)).not.toContain("justify-center");
  });

  it("sets a second way on beside the first when the threads split: both held while either runs", async () => {
    let finish: () => void = () => {};
    const resume = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const opus = vi.fn(async () => {});
    draw(<LimitRowView limit={LIMIT} clock="18m" fix={{ label: "Resume 1", run: resume }} also={{ label: "Resume 2 as Opus", run: opus }} />);
    const first = screen.getByRole("button", { name: "Resume 1" }) as HTMLButtonElement;
    const second = screen.getByRole("button", { name: "Resume 2 as Opus" }) as HTMLButtonElement;
    expect([first.dataset.variant, second.dataset.variant]).toEqual(["secondary", "ghost"]);
    expect(second.hasAttribute("data-fix-also")).toBe(true);
    fireEvent.click(first);
    expect([first.disabled, second.disabled]).toEqual([true, true]);
    fireEvent.click(second);
    expect(opus).not.toHaveBeenCalled();
    await act(async () => finish());
    fireEvent.click(second);
    expect(opus).toHaveBeenCalledTimes(1);
  });

  it("in a pane under 32rem the title takes a second line and the fact keeps its line, the presses under it; with no press the fact stays beside nothing (R1-S15)", () => {
    draw(<LimitRowView limit={LIMIT} clock="18m" fix={{ label: "Resume 1", run: vi.fn(async () => {}) }} also={{ label: "Resume 2 as Opus", run: vi.fn(async () => {}) }} />);
    const row = () => document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(row().querySelector("[data-row-title]")!.className.split(/\s+/)).toEqual(expect.arrayContaining(["@max-[32rem]:line-clamp-2", "@max-[32rem]:whitespace-normal"]));
    const fact = row().querySelector<HTMLElement>('[data-slot="status-detail"]')!.closest("[class*='basis-full']");
    expect(fact).not.toBeNull();
    expect(fact!.parentElement!.className.split(/\s+/)).toContain("flex-wrap");
    cleanup();
    draw(<LimitRowView limit={LIMIT} clock="18m" />);
    expect(row().querySelector("[class*='basis-full']")).toBeNull();
  });

  it("holds one press for its own hosts and leaves the other free", () => {
    const resume = vi.fn(async () => {});
    const opus = vi.fn(async () => {});
    draw(<LimitRowView limit={LIMIT} clock="18m" fix={{ label: "Resume 1", run: resume, held: "The box is offline" }} also={{ label: "Resume 2 as Opus", run: opus, held: null }} />);
    const first = screen.getByRole("button", { name: "Resume 1" }) as HTMLButtonElement;
    const second = screen.getByRole("button", { name: "Resume 2 as Opus" }) as HTMLButtonElement;
    expect([first.disabled, second.disabled]).toEqual([true, false]);
    expect([!!first.closest("[data-held]"), !!second.closest("[data-held]")]).toEqual([true, false]);
    fireEvent.click(second);
    expect(opus).toHaveBeenCalledTimes(1);
  });

  it("wears amber only while it asks him: a limit its host clears by itself has the queue's muted mark", () => {
    draw(<LimitRowView limit={LIMIT} clock="18m" />);
    const row = () => document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(row().hasAttribute("data-quiet")).toBe(false);
    expect(row().innerHTML).toContain("text-warning");
    cleanup();
    draw(<LimitRowView limit={{ ...LIMIT, detail: "2 threads resume then", quiet: true }} clock="18m" />);
    expect(row().hasAttribute("data-quiet")).toBe(true);
    expect(row().innerHTML).not.toContain("text-warning");
    expect(row().textContent).toContain("2 threads resume then");
  });

  it("has no press for a key that may not resume, and holds it while the master's host is away", () => {
    draw(<LimitRowView limit={LIMIT} clock="18m" />);
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    draw(<LimitRowView limit={LIMIT} clock="18m" fix={{ label: "Resume all", run: async () => {} }} held="The box is offline" />);
    const fix = screen.getByRole("button", { name: "Resume all" }) as HTMLButtonElement;
    expect(fix.disabled).toBe(true);
    expect(fix.closest("[data-held]")).not.toBeNull();
  });
});
