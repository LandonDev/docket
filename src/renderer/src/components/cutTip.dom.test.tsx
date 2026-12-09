// @vitest-environment jsdom
/** Text that may be cut, whole on hover only while it is cut: `isCut` reads the boxes, `CutTip` turns its tooltip on and off by it. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { resetTooltips, tooltipChunk, TooltipProvider, warmTooltips } from "./ui/tooltip";
import { CutTip, isCut } from "./cutTip";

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

/**
 * jsdom lays nothing out, so each box says its own size: `data-sw`, `data-cw`, `data-sh`, `data-ch` in pixels, or
 * `data-chars`, a one-line box 200px wide whose words take 10px a letter (so more than 20 letters are cut).
 */
const px = (el: HTMLElement, name: string) => Number(el.getAttribute(name) ?? 0);
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-chars") ? (this.textContent?.length ?? 0) * 10 : px(this, "data-sw");
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-chars") ? 200 : px(this, "data-cw");
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return px(this, "data-sh");
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return px(this, "data-ch");
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A detached box of the given sizes, with what it holds. */
function box(sizes: Record<string, number>, className = "", ...inner: HTMLElement[]): HTMLElement {
  const el = document.createElement("span");
  if (className) el.className = className;
  for (const [name, value] of Object.entries(sizes)) el.setAttribute(`data-${name}`, String(value));
  el.append(...inner);
  return el;
}

describe("isCut", () => {
  it("is off when the box shows all it holds", () => {
    expect(isCut(box({ sw: 120, cw: 120, sh: 20, ch: 20 }))).toBe(false);
  });

  it("is on when one line holds more than its width", () => {
    expect(isCut(box({ sw: 340, cw: 200, sh: 20, ch: 20 }))).toBe(true);
  });

  it("is on when a clamp holds more lines than it shows", () => {
    expect(isCut(box({ sw: 200, cw: 200, sh: 66, ch: 44 }))).toBe(true);
  });

  it("forgives a single pixel of height, the rounding of a line box, but not of width", () => {
    expect(isCut(box({ sh: 45, ch: 44 }))).toBe(false);
    expect(isCut(box({ sw: 201, cw: 200 }))).toBe(true);
  });

  it("reads a truncating or clamped element inside the one it is given", () => {
    expect(isCut(box({}, "", box({ sw: 340, cw: 200 }, "truncate")))).toBe(true);
    expect(isCut(box({}, "", box({ sh: 66, ch: 44 }, "min-w-0 line-clamp-2")))).toBe(true);
    // A container query's clamp counts too: the selector reads any class with line-clamp in it.
    expect(isCut(box({}, "", box({ sh: 44, ch: 22 }, "@max-[32rem]/head:line-clamp-1")))).toBe(true);
  });

  it("ignores an inner element that overflows without cutting, since nothing of it is hidden by a clamp", () => {
    expect(isCut(box({}, "", box({ sw: 340, cw: 200 }, "flex")))).toBe(false);
  });
});

describe("CutTip", () => {
  beforeAll(async () => {
    // The real tooltip, not the cold stand-in that renders its trigger alone, so an open tooltip shows in the DOM.
    await tooltipChunk.load();
  });
  beforeEach(() => warmTooltips());
  afterEach(() => resetTooltips());

  const draw = (text: string) => (
    <TooltipProvider>
      <CutTip text={text}>
        <span className="truncate" data-chars data-line>
          {text}
        </span>
      </CutTip>
    </TooltipProvider>
  );
  const line = () => document.querySelector("[data-line]") as HTMLElement;
  const hover = (el: Element) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
  };
  const leave = (el: Element) => {
    fireEvent.pointerLeave(el, { pointerType: "mouse" });
    fireEvent.mouseLeave(el);
  };
  const tip = () => document.querySelector('[data-slot="tooltip-content"]');
  /** Past the tooltip's 300 ms delay: a tooltip that was going to open has opened. */
  const pastDelay = () => act(() => new Promise((resolve) => setTimeout(resolve, 600)));

  it("keeps the element it is given, its classes and data, with the measure's ref on it", () => {
    render(draw("Design tokens"));
    expect(line().className).toBe("truncate");
    expect(line().textContent).toBe("Design tokens");
    // The ref reached the element: the shared observer watches it.
    expect(watched.get(line())?.size).toBe(1);
  });

  it("is off when the text fits: a tooltip would say it twice", async () => {
    render(draw("Design tokens"));
    resize(line());
    hover(line());
    await pastDelay();
    expect(tip()).toBeNull();
  });

  it("is on when the text is cut, and shows it whole", async () => {
    const long = "Inbox swipe, then the usage cap, then the rail";
    render(draw(long));
    resize(line());
    hover(line());
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
  });

  it("measures new words in the same box again, with no resize to tell it", async () => {
    const long = "Inbox swipe, then the usage cap, then the rail";
    const { rerender } = render(draw("Design tokens"));
    resize(line());
    rerender(draw(long));
    hover(line());
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
  });

  it("turns off again when new words fit", async () => {
    const long = "Inbox swipe, then the usage cap, then the rail";
    const { rerender } = render(draw(long));
    resize(line());
    rerender(draw("Design tokens"));
    hover(line());
    await pastDelay();
    expect(tip()).toBeNull();
  });

  it("turns on when a resize cuts words that used to fit", async () => {
    const text = "Design tokens and the rail";
    const { container } = render(
      <TooltipProvider>
        <CutTip text={text}>
          <span className="truncate" data-sw={260} data-cw={300} data-line>
            {text}
          </span>
        </CutTip>
      </TooltipProvider>,
    );
    resize(line());
    hover(line());
    await pastDelay();
    expect(tip()).toBeNull();
    leave(line());
    // The pane narrowed: the same words no longer fit.
    line().setAttribute("data-cw", "180");
    resize(line());
    hover(line());
    await waitFor(() => expect(tip()?.textContent).toBe(text), { timeout: 2000 });
    expect(container.contains(line())).toBe(true);
  });

  it("reads whole on a keyboard's first focus when focusable, before any pointer has woken the tooltips (the board's failed step)", async () => {
    resetTooltips();
    const long = "Inbox swipe, then the usage cap, then the rail";
    render(
      <TooltipProvider>
        <CutTip text={long} focusable>
          <span className="truncate" data-chars data-line>
            {long}
          </span>
        </CutTip>
      </TooltipProvider>,
    );
    resize(line());
    const cold = line();
    expect(cold.tabIndex).toBe(0);
    expect(cold.getAttribute("data-slot")).toBeNull();
    await act(async () => {
      cold.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
    expect(document.activeElement).toBe(line());
  });

  it("stops watching the element once it unmounts", () => {
    const { unmount } = render(draw("Design tokens"));
    const el = line();
    expect(watched.get(el)?.size).toBe(1);
    unmount();
    expect(watched.get(el)?.size ?? 0).toBe(0);
  });
});

describe("CutTip in a DOM with no ResizeObserver", () => {
  it("measures once at mount", async () => {
    // A fresh copy of the module, so it makes its observer, or does without one, under this test's globals.
    vi.resetModules();
    vi.stubGlobal("ResizeObserver", undefined);
    try {
      const fresh = await import("./cutTip");
      const tooltips = await import("./ui/tooltip");
      await tooltips.tooltipChunk.load();
      tooltips.warmTooltips();
      const long = "Inbox swipe, then the usage cap, then the rail";
      render(
        <tooltips.TooltipProvider>
          <fresh.CutTip text={long}>
            <span className="truncate" data-chars data-line>
              {long}
            </span>
          </fresh.CutTip>
        </tooltips.TooltipProvider>,
      );
      hover(line());
      await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
      tooltips.resetTooltips();
    } finally {
      vi.stubGlobal("ResizeObserver", FakeObserver);
    }
  });

  const line = () => document.querySelector("[data-line]") as HTMLElement;
  const hover = (el: Element) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
  };
  const tip = () => document.querySelector('[data-slot="tooltip-content"]');
});
