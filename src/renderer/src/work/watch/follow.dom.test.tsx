// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DWELL_MS, type WorkingThing } from "@shared/work/working";
import { DUR } from "../../lib/ease";
import { glideScroll, onRejoin, rejoined, rejoinGlide, setWriteClock, useWatchShown } from "./follow";
import { startWatch, type WatchState } from "./watchSeat";

/** Follow's clock, its one timer and the glide a rejoin takes. */

afterEach(() => {
  setWriteClock(null);
  vi.useRealTimers();
  delete document.documentElement.dataset.motion;
});

const things = (...refs: string[]): WorkingThing[] => refs.map((ref) => ({ ref, kind: "sheet", item: ref, effect: "write" }));

describe("useWatchShown", () => {
  it("with no clock shows the newest thing at once", () => {
    const { result } = renderHook(() => useWatchShown(startWatch("k", false, true), things("b", "a")));
    expect(result.current).toBe("b");
  });

  it("holds the shown file while the clock says it was just written, and moves when its five seconds end, by one timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const writes = new Map<string, number>([["k a", 99_000]]);
    const listeners = new Set<() => void>();
    setWriteClock({ lastWriteAt: (by, ref) => writes.get(`${by} ${ref}`) ?? null, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) });
    const state: WatchState = { ...startWatch("k", false, true), followed: "a" };
    const { result } = renderHook(() => useWatchShown(state, things("b", "a")));
    expect(result.current).toBe("a");
    act(() => vi.advanceTimersByTime(DWELL_MS - 1000 - 1));
    expect(result.current).toBe("a");
    act(() => vi.advanceTimersByTime(2));
    expect(result.current).toBe("b");
  });

  it("reads another subagent's writes as none of this one's", () => {
    setWriteClock({ lastWriteAt: (by) => (by === "other" ? Date.now() : null), subscribe: () => () => undefined });
    const { result } = renderHook(() => useWatchShown({ ...startWatch("k", false, true), followed: "a" }, things("b", "a")));
    expect(result.current).toBe("b");
  });
});

describe("the rejoin", () => {
  it("glides on the drawer's time, and at once under reduced motion", () => {
    expect(rejoinGlide().duration).toBe(DUR.drawer);
    document.documentElement.dataset.motion = "reduced";
    expect(rejoinGlide().duration).toBe(0);
  });

  it("is heard by the body of the item it shows alone, until it lets go", () => {
    const heard = vi.fn();
    const off = onRejoin("t1", "a", heard);
    rejoined("t2", "a");
    rejoined("t1", "b");
    rejoined("t1", "a");
    off();
    rejoined("t1", "a");
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("reaches a body that mounts after it was told, once, and never one of another item", () => {
    const early = vi.fn();
    rejoined("t1", "b");
    const offA = onRejoin("t1", "a", early);
    expect(early).not.toHaveBeenCalled();
    const late = vi.fn();
    const offB = onRejoin("t1", "b", late);
    expect(late).toHaveBeenCalledTimes(1);
    offB();
    onRejoin("t1", "b", late)();
    expect(late).toHaveBeenCalledTimes(1);
    offA();
  });
});

describe("glideScroll", () => {
  /** Frames run by hand, at the times given. */
  function frames() {
    let queue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (queue.push(cb), queue.length));
    vi.spyOn(performance, "now").mockReturnValue(0);
    return (at: number) => {
      const run = queue;
      queue = [];
      run.forEach((cb) => cb(at));
    };
  }
  const ms = DUR.drawer * 1000;
  afterEach(() => vi.restoreAllMocks());

  it("glides on the transcript's curve for the drawer's time, and lands at once under reduced motion", () => {
    const frame = frames();
    const el = document.createElement("div");
    glideScroll("p1", el, 400, () => true);
    frame(ms / 2);
    expect(el.scrollTop).toBeGreaterThan(200);
    expect(el.scrollTop).toBeLessThan(400);
    frame(ms);
    expect(el.scrollTop).toBe(400);
    document.documentElement.dataset.motion = "reduced";
    glideScroll("p1", el, 0, () => true);
    expect(el.scrollTop).toBe(0);
  });

  it("stops the frame he takes over, and a second glide waits for the first to end", () => {
    const frame = frames();
    const el = document.createElement("div");
    let still = true;
    glideScroll("p1", el, 400, () => still);
    frame(ms / 4);
    const at = el.scrollTop;
    glideScroll("p1", el, 800, () => true);
    frame(ms / 2);
    expect(el.scrollTop).toBeLessThan(400);
    still = false;
    frame((ms * 3) / 4);
    expect(el.scrollTop).toBeGreaterThanOrEqual(at);
    expect(el.scrollTop).toBeLessThan(400);
    // The waiting glide starts from where the stopped one left it.
    const left = el.scrollTop;
    frame(ms);
    expect(el.scrollTop).toBeGreaterThan(left);
    frame(ms * 2);
    expect(el.scrollTop).toBe(800);
  });

  it("starts no glide the view no longer wants", () => {
    frames();
    const el = document.createElement("div");
    glideScroll("p2", el, 400, () => false);
    expect(el.scrollTop).toBe(0);
  });
});
