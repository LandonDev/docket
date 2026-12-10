// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isGliding, useHeightGlide } from "./heightGlide";

/**
 * The hook with an observer that reports, as the browser's does: the height
 * it glides from is the last one reported, and the box is read once a glide,
 * for the height it ends at.
 */
type Callback = (entries: ResizeObserverEntry[]) => void;
const observers = new Map<Element, Callback>();
class ReportingObserver {
  constructor(private readonly callback: Callback) {}
  observe(target: Element): void {
    observers.set(target, this.callback);
  }
  disconnect(): void {
    for (const [target, callback] of observers) if (callback === this.callback) observers.delete(target);
  }
}

/** The observer's report of a layout that drew the box `height` tall. */
const report = (box: HTMLElement, height: number): void =>
  observers.get(box)?.([{ target: box, contentRect: { height } as DOMRectReadOnly, borderBoxSize: [{ blockSize: height, inlineSize: 400 }] } as unknown as ResizeObserverEntry]);

function makeBox(natural: number): { box: HTMLElement; set: (h: number) => void; reads: { offsetHeight: number; rect: number } } {
  const box = document.createElement("div");
  document.body.append(box);
  let height = natural;
  const reads = { offsetHeight: 0, rect: 0 };
  Object.defineProperty(box, "offsetHeight", {
    configurable: true,
    get: () => {
      reads.offsetHeight++;
      return height;
    },
  });
  Object.defineProperty(box, "offsetParent", { configurable: true, get: () => document.body });
  box.getBoundingClientRect = () => {
    reads.rect++;
    return { height } as DOMRect;
  };
  return { box, set: (h) => void (height = h), reads };
}

const realMatchMedia = window.matchMedia;
beforeEach(() => {
  observers.clear();
  vi.stubGlobal("ResizeObserver", ReportingObserver);
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.matchMedia = realMatchMedia;
  document.body.replaceChildren();
});

describe("useHeightGlide with an observer that reports", () => {
  it("glides from the reported height and reads the box once, for where it ends", () => {
    // The first box of a page is read at mount: no observer has reported yet.
    const first = makeBox(40);
    renderHook(() => useHeightGlide({ current: first.box }, "a", { enabled: true, curve: "layout" }));
    expect(first.reads.offsetHeight).toBe(1);
    report(first.box, 40);

    const { box, set, reads } = makeBox(96);
    const ref = { current: box };
    const { rerender } = renderHook(({ k, on }) => useHeightGlide(ref, k, { enabled: on, curve: "layout" }), {
      initialProps: { k: "a", on: true },
    });
    expect(reads).toEqual({ offsetHeight: 0, rect: 0 });
    report(box, 96.4);

    set(128);
    rerender({ k: "a,b", on: true });
    expect(isGliding(box)).toBe(true);
    expect(box.style.height).toBe("128px");
    expect(reads).toEqual({ offsetHeight: 1, rect: 0 });

    // Mid-glide the observer reports each frame's height: a retarget starts from the last one, with no read of it.
    report(box, 110);
    set(160);
    rerender({ k: "a,b,c", on: true });
    expect(box.style.height).toBe("160px");
    expect(reads).toEqual({ offsetHeight: 2, rect: 0 });

    // A change while disabled reads nothing: the next report says what was drawn.
    report(box, 160);
    set(180);
    rerender({ k: "a,b,c,d", on: false });
    expect(isGliding(box)).toBe(false);
    expect(reads).toEqual({ offsetHeight: 2, rect: 0 });
    report(box, 180);
    set(200);
    rerender({ k: "a,b,c,d,e", on: true });
    expect(isGliding(box)).toBe(true);
    expect(reads).toEqual({ offsetHeight: 3, rect: 0 });
  });

  it("starts a retarget from the height last reported, and a second change in one frame from the height on screen", () => {
    const { box, set } = makeBox(96);
    const ref = { current: box };
    const { rerender } = renderHook(({ k }) => useHeightGlide(ref, k, { enabled: true, curve: "base" }), { initialProps: { k: 1 } });
    report(box, 96);
    const writes: string[] = [];
    let proto: object | null = Object.getPrototypeOf(box.style);
    let found: PropertyDescriptor | undefined;
    while (proto && !found) {
      found = Object.getOwnPropertyDescriptor(proto, "height");
      proto = Object.getPrototypeOf(proto);
    }
    const desc = found!;
    Object.defineProperty(box.style, "height", {
      configurable: true,
      get: () => desc.get?.call(box.style),
      set: (v: string) => {
        writes.push(v);
        desc.set?.call(box.style, v);
      },
    });
    set(128);
    rerender({ k: 2 });
    // Before any frame: the box is still 96 tall on screen, whatever it glides to.
    set(150);
    rerender({ k: 3 });
    report(box, 120);
    set(170);
    rerender({ k: 4 });
    expect(writes).toEqual(["96px", "128px", "", "96px", "150px", "", "120px", "170px"]);
  });

  it("a box no report has come for yet is read for its height on screen", () => {
    const { box, set, reads } = makeBox(96);
    const ref = { current: box };
    const { rerender } = renderHook(({ k }) => useHeightGlide(ref, k, { enabled: true, curve: "base" }), { initialProps: { k: 1 } });
    set(96);
    rerender({ k: 2 });
    expect(reads.rect).toBe(1);
    expect(isGliding(box)).toBe(false);
  });
});
