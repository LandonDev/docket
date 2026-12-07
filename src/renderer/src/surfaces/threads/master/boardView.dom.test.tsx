// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetBoardViews, useBoardView } from "./boardView";

beforeEach(() => {
  resetBoardViews();
  localStorage.clear();
});
afterEach(cleanup);

const START = { board: true, queue: false, landed: false, lines: false, more: false, earlier: false };

describe("useBoardView", () => {
  it("a board never touched starts shown, with every fold closed and the threads' lines hidden", () => {
    const { result } = renderHook(() => useBoardView("m1"));
    expect(result.current[0]).toEqual(START);
  });

  it("keeps the fold, the open folds and the Updates section's state across an unmount, as a tab switch does", () => {
    const first = renderHook(() => useBoardView("m1"));
    act(() => first.result.current[1]({ lines: true, earlier: true }));
    act(() => first.result.current[1]({ board: false, queue: true }));
    // A patch lays over what is held: what was set first stays.
    expect(first.result.current[0]).toEqual({ ...START, lines: true, earlier: true, board: false, queue: true });
    first.unmount();
    const again = renderHook(() => useBoardView("m1"));
    expect(again.result.current[0]).toEqual({ ...START, lines: true, earlier: true, board: false, queue: true });
  });

  it("keeps each master's board apart", () => {
    const one = renderHook(() => useBoardView("m1"));
    const two = renderHook(() => useBoardView("m2"));
    act(() => one.result.current[1]({ more: true, landed: true }));
    expect(two.result.current[0]).toEqual(START);
    act(() => two.result.current[1]({ board: false }));
    expect(one.result.current[0]).toEqual({ ...START, more: true, landed: true });
  });

  it("one view moved to another master shows that master's board at once, and its setter writes there", () => {
    const view = renderHook(({ id }) => useBoardView(id), { initialProps: { id: "m1" } });
    act(() => view.result.current[1]({ lines: true }));
    view.rerender({ id: "m2" });
    expect(view.result.current[0].lines).toBe(false);
    act(() => view.result.current[1]({ queue: true }));
    view.rerender({ id: "m1" });
    expect(view.result.current[0]).toEqual({ ...START, lines: true });
    view.rerender({ id: "m2" });
    expect(view.result.current[0]).toEqual({ ...START, queue: true });
  });

  it("resetBoardViews forgets every board", () => {
    const first = renderHook(() => useBoardView("m1"));
    act(() => first.result.current[1]({ lines: true }));
    first.unmount();
    resetBoardViews();
    expect(renderHook(() => useBoardView("m1")).result.current[0]).toEqual(START);
  });
});
