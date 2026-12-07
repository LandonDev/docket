// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PaneVisibilityContext } from "../../../hooks/paneVisibility";
import { readLooked, resetBoardViews, useBoardView, useLookedAt, writeLooked } from "./boardView";

const T0 = new Date(2026, 11, 6, 9, 0).getTime();
const key = (masterId: string) => `docket.board.looked.${masterId}`;

/** A hook inside a pane whose visibility the test flips, as PaneTree does for a parked tab. */
function inPane<P, R>(hook: (props: P) => R, initialProps: P) {
  let visible = true;
  const wrapper = ({ children }: { children: ReactNode }) => createElement(PaneVisibilityContext.Provider, { value: visible }, children);
  const view = renderHook(hook, { wrapper, initialProps });
  return {
    ...view,
    show: (next: boolean) => {
      visible = next;
      view.rerender(initialProps);
    },
  };
}

beforeEach(() => {
  resetBoardViews();
  localStorage.clear();
});
afterEach(cleanup);

describe("useBoardView", () => {
  it("a board never touched starts on Threads, shown, with both folds closed", () => {
    const { result } = renderHook(() => useBoardView("m1"));
    expect(result.current[0]).toEqual({ mode: "threads", board: true, queue: false, landed: false });
  });

  it("keeps the mode, the fold and the open folds across an unmount, as a tab switch does", () => {
    const first = renderHook(() => useBoardView("m1"));
    act(() => first.result.current[1]({ mode: "timeline" }));
    act(() => first.result.current[1]({ board: false, queue: true }));
    // A patch lays over what is held: the mode set first stays.
    expect(first.result.current[0]).toEqual({ mode: "timeline", board: false, queue: true, landed: false });
    first.unmount();
    const again = renderHook(() => useBoardView("m1"));
    expect(again.result.current[0]).toEqual({ mode: "timeline", board: false, queue: true, landed: false });
  });

  it("keeps each master's board apart", () => {
    const one = renderHook(() => useBoardView("m1"));
    const two = renderHook(() => useBoardView("m2"));
    act(() => one.result.current[1]({ mode: "timeline", landed: true }));
    expect(two.result.current[0]).toEqual({ mode: "threads", board: true, queue: false, landed: false });
    act(() => two.result.current[1]({ board: false }));
    expect(one.result.current[0]).toEqual({ mode: "timeline", board: true, queue: false, landed: true });
  });

  it("one view moved to another master shows that master's board at once, and its setter writes there", () => {
    const view = renderHook(({ id }) => useBoardView(id), { initialProps: { id: "m1" } });
    act(() => view.result.current[1]({ mode: "timeline" }));
    view.rerender({ id: "m2" });
    expect(view.result.current[0].mode).toBe("threads");
    act(() => view.result.current[1]({ queue: true }));
    view.rerender({ id: "m1" });
    expect(view.result.current[0]).toEqual({ mode: "timeline", board: true, queue: false, landed: false });
    view.rerender({ id: "m2" });
    expect(view.result.current[0]).toEqual({ mode: "threads", board: true, queue: true, landed: false });
  });

  it("resetBoardViews forgets every board", () => {
    const first = renderHook(() => useBoardView("m1"));
    act(() => first.result.current[1]({ mode: "timeline" }));
    first.unmount();
    resetBoardViews();
    expect(renderHook(() => useBoardView("m1")).result.current[0].mode).toBe("threads");
  });
});

describe("readLooked and writeLooked", () => {
  it("a time written is read back, under the master's own key", () => {
    writeLooked("m1", T0);
    expect(localStorage.getItem(key("m1"))).toBe(String(T0));
    expect(readLooked("m1")).toBe(T0);
    expect(readLooked("m2")).toBeNull();
  });

  it("nothing stored, or anything that is not a time past zero, reads as never looked", () => {
    expect(readLooked("m1")).toBeNull();
    for (const bad of ["", "0", "-5", "soon", "Infinity"]) {
      localStorage.setItem(key("m1"), bad);
      expect(readLooked("m1")).toBeNull();
    }
  });
});

describe("useLookedAt", () => {
  it("a board never looked at starts at now, so nothing is new on a first open", () => {
    const view = inPane(() => useLookedAt("m1", true, () => T0), undefined);
    expect(view.result.current).toBe(T0);
  });

  it("a later look starts from the time stored, not now", () => {
    writeLooked("m1", T0);
    const view = inPane(() => useLookedAt("m1", true, () => T0 + 60_000), undefined);
    expect(view.result.current).toBe(T0);
  });

  it("writes the time when the pane leaves, and holds the old look while he watches", () => {
    let now = T0;
    writeLooked("m1", T0 - 3_600_000);
    const view = inPane(() => useLookedAt("m1", true, () => now), undefined);
    expect(view.result.current).toBe(T0 - 3_600_000);
    now = T0 + 5 * 60_000;
    // Still on screen: nothing written yet, so what landed while he watches stays new.
    view.rerender(undefined);
    expect(readLooked("m1")).toBe(T0 - 3_600_000);
    expect(view.result.current).toBe(T0 - 3_600_000);
    act(() => view.show(false));
    expect(readLooked("m1")).toBe(T0 + 5 * 60_000);
    // Parked, the hook keeps the look it had.
    expect(view.result.current).toBe(T0 - 3_600_000);
    now = T0 + 60 * 60_000;
    act(() => view.show(true));
    // Back: what is new is what came after he left.
    expect(view.result.current).toBe(T0 + 5 * 60_000);
  });

  it("writes the time when the board unmounts", () => {
    let now = T0;
    const view = inPane(() => useLookedAt("m1", true, () => now), undefined);
    expect(readLooked("m1")).toBeNull();
    now = T0 + 90_000;
    view.unmount();
    expect(readLooked("m1")).toBe(T0 + 90_000);
  });

  it("a board mounted in a parked pane writes nothing when it goes, since he never looked", () => {
    let now = T0;
    writeLooked("m1", T0 - 1000);
    const visible = false;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(PaneVisibilityContext.Provider, { value: visible }, children);
    const view = renderHook(() => useLookedAt("m1", true, () => now), { wrapper });
    // The first render still reads storage for its starting value.
    expect(view.result.current).toBe(T0 - 1000);
    now = T0 + 1000;
    view.unmount();
    expect(readLooked("m1")).toBe(T0 - 1000);
  });

  it("writes nothing while the rows are not what he sees (the timeline, an opened thread, a folded board), and writes once they were", () => {
    let now = T0;
    writeLooked("m1", T0 - 1000);
    const wrapper = ({ children }: { children: ReactNode }) => createElement(PaneVisibilityContext.Provider, { value: true }, children);
    const view = renderHook(({ shown }) => useLookedAt("m1", shown, () => now), { wrapper, initialProps: { shown: false } });
    now = T0 + 1000;
    view.rerender({ shown: false });
    expect(readLooked("m1")).toBe(T0 - 1000);
    // The rows show, then leave: that stretch was a look.
    view.rerender({ shown: true });
    now = T0 + 5000;
    view.rerender({ shown: false });
    expect(readLooked("m1")).toBe(T0 + 5000);
    now = T0 + 9000;
    view.unmount();
    expect(readLooked("m1")).toBe(T0 + 5000);
  });

  it("moved to another master, it writes the look on the one it left and reads the new one's", () => {
    let now = T0;
    writeLooked("m2", T0 - 7_000);
    const wrapper = ({ children }: { children: ReactNode }) => createElement(PaneVisibilityContext.Provider, { value: true }, children);
    const view = renderHook(({ id }) => useLookedAt(id, true, () => now), { wrapper, initialProps: { id: "m1" } });
    expect(view.result.current).toBe(T0);
    now = T0 + 2_000;
    view.rerender({ id: "m2" });
    expect(readLooked("m1")).toBe(T0 + 2_000);
    expect(view.result.current).toBe(T0 - 7_000);
  });
});
