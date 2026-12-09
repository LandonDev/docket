// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { STATUS_AT_END, STATUS_ON_TIP, STATUS_OWN_WIDTH, StatusMark, type ThreadState } from "./status";

// jsdom has no Web Animations; each turn is a cancellable handle.
const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);

const STATES: ThreadState[] = ["working", "waiting", "paused", "failed", "queued", "stopped", "watching", "plan-ready", "done", "idle"];

describe("StatusMark", () => {
  beforeEach(() => {
    Object.defineProperty(Element.prototype, "animate", { configurable: true, value: animate });
    vi.stubGlobal("matchMedia", () => ({ matches: false }) as MediaQueryList);
  });
  afterEach(() => {
    cleanup();
    delete (Element.prototype as { animate?: unknown }).animate;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("takes its word's baseline: the root aligns its items on the baseline and the glyph's box centres itself", () => {
    const { container } = render(<StatusMark state="plan-ready" detail="3 tasks" />);
    const root = container.querySelector<HTMLElement>("[data-slot=status-mark]")!.className.split(/\s+/);
    expect(root).toContain("items-baseline");
    expect(root).not.toContain("items-center");
    expect(container.querySelector("[data-slot=status-glyph]")!.className.split(/\s+/)).toContain("self-center");
  });

  it("draws working as a turning spinner", () => {
    const { container } = render(<StatusMark state="working" />);
    expect(container.querySelector("[data-slot=spinner][data-turning]")).not.toBeNull();
    expect(container.querySelector("[data-slot=working-dot]")).toBeNull();
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("draws working as a still dot under a row that already moves, never an arc", () => {
    const { container } = render(<StatusMark state="working" still />);
    const dot = container.querySelector("[data-slot=working-dot]");
    expect(dot).not.toBeNull();
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("[data-slot=spinner]")).toBeNull();
    expect(container.querySelector("[role=status]")).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector("[data-slot=status-word]")?.textContent).toBe("Working");
  });

  it("still says Working when the dot stands alone", () => {
    const { container } = render(<StatusMark state="working" still word={false} />);
    expect(container.querySelector("[data-slot=status-mark]")?.getAttribute("aria-label")).toBe("Working");
  });

  it("draws the dot for working alone", () => {
    for (const state of STATES.filter((s) => s !== "working")) {
      const { container } = render(<StatusMark state={state} still />);
      expect(container.querySelector("[data-slot=working-dot]"), state).toBeNull();
      cleanup();
    }
  });

  it("sets the word in a 76px column before a detail, so every detail down a list starts on one edge", () => {
    const detail = (el: HTMLElement) => el.querySelector("[data-slot=status-detail]")!.className;
    const word = (el: HTMLElement) => el.querySelector("[data-slot=status-word]")!.className.split(/\s+/);
    const both = render(<StatusMark state="waiting" detail="Approve Bash" />);
    // The column is a floor, never a cut: a word longer than it keeps its own width.
    expect(word(both.container)).toEqual(expect.arrayContaining(["min-w-[var(--status-word,4.75rem)]", "shrink-0"]));
    expect(word(both.container)).not.toContain("truncate");
    expect(detail(both.container)).not.toContain("-ms-1");
    // The word stands on its column's left edge even inside a button, whose text centres (the transcript's busy line).
    expect(word(both.container)).toContain("text-start");
    cleanup();
    // A mark with no list edge to keep (one sentence said alone, a tooltip, a row's end, a lone worded line in a list
    // of unworded ones): the column is 0 and the detail 4px after the word, as two words of any line stand; a detail
    // with no word before it is not pulled.
    for (const own of [STATUS_OWN_WIDTH, STATUS_ON_TIP, STATUS_AT_END]) {
      expect(own.split(/\s+/)).toEqual(expect.arrayContaining(["[--status-word:0px]", "[&>[data-slot=status-word]+[data-slot=status-detail]]:-ms-1"]));
    }
    // A word with no detail has no column to keep: it takes its own width and cuts with its row.
    const alone = render(<StatusMark state="waiting" />);
    expect(word(alone.container)).not.toContain("min-w-[var(--status-word,4.75rem)]");
    cleanup();
    // Glyph then detail: the glyph's own 8px, as before a word.
    const glyphOnly = render(<StatusMark state="waiting" word={false} detail="Approve Bash" />);
    expect(detail(glyphOnly.container)).not.toContain("-ms-1");
    cleanup();
    // A board row's line: the detail alone starts at the row's edge.
    const bare = render(<StatusMark state="waiting" glyph={false} word={false} detail="Approve Bash" />);
    expect(detail(bare.container)).not.toContain("-ms-1");
  });
});

/** Council round 5: a state line's word that is the whole fact wraps; every other mark draws its word as before. */
describe("StatusMark's wrap", () => {
  it("leaves the word cut or kept whole as before by default, and wraps it only when asked", () => {
    const wordOf = (el: ReturnType<typeof render>) => el.container.querySelector('[data-slot="status-word"]')!.className;
    const cut = render(<StatusMark state="failed" word="The box did not answer" />);
    expect(wordOf(cut)).toBe("font-medium min-w-0 truncate");
    cut.unmount();
    const kept = render(<StatusMark state="failed" word="LifeOS did not answer" detail="As of 3:04 PM" />);
    expect(wordOf(kept)).toBe("font-medium min-w-[var(--status-word,4.75rem)] shrink-0 text-start");
    kept.unmount();
    const wrapped = render(<StatusMark state="failed" wrap word="Purdue Esports Office MacBook Pro did not answer" />);
    expect(wordOf(wrapped)).toBe("font-medium min-w-0 text-pretty");
    wrapped.unmount();
  });
});
