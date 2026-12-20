// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOARD_MESSAGES_KEY, BOARD_SORT_KEY, resetBoardViews, useBoardView } from "./boardView";

beforeEach(() => {
  resetBoardViews();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const START = { board: true, queue: false, landed: false, lines: false, more: false, earlier: false, stretches: [], sort: "board", updates: true, messages: true };

describe("useBoardView", () => {
  it("a board never touched starts shown, with every fold closed and the threads' lines hidden", () => {
    const { result } = renderHook(() => useBoardView("m1"));
    expect(result.current[0]).toEqual(START);
  });

  it("hides Updates on just that board without changing its filters", () => {
    const view = renderHook(() => useBoardView("m1"));
    act(() => view.result.current[1]({ messages: false, updates: false }));
    resetBoardViews();
    expect(renderHook(() => useBoardView("m2")).result.current[0]).toEqual(START);
    const again = renderHook(() => useBoardView("m1"));
    expect(again.result.current[0]).toEqual({ ...START, messages: false, updates: false });
    act(() => again.result.current[1]({ updates: true }));
    expect(again.result.current[0]).toEqual({ ...START, messages: false });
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

  describe("his messages in Updates", () => {
    it("keeps them hidden per master across a relaunch, and shown again leaves nothing kept", () => {
      const one = renderHook(() => useBoardView("m1"));
      act(() => one.result.current[1]({ messages: false }));
      expect(one.result.current[0].messages).toBe(false);
      expect(JSON.parse(localStorage.getItem(BOARD_MESSAGES_KEY)!)).toEqual(["m1"]);
      // A relaunch: the app's memory is gone, the store is not.
      one.unmount();
      resetBoardViews();
      expect(renderHook(() => useBoardView("m1")).result.current[0]).toEqual({ ...START, messages: false });
      expect(renderHook(() => useBoardView("m2")).result.current[0].messages).toBe(true);
      const again = renderHook(() => useBoardView("m1"));
      act(() => again.result.current[1]({ messages: true }));
      expect(localStorage.getItem(BOARD_MESSAGES_KEY)).toBeNull();
      // The sort's own store is untouched by it.
      expect(localStorage.getItem(BOARD_SORT_KEY)).toBeNull();
    });

    it("reads a store that is not a list of ids as nothing hidden, and writes no entry for a patch that leaves it alone", () => {
      localStorage.setItem(BOARD_MESSAGES_KEY, '{"m1":true}');
      expect(renderHook(() => useBoardView("m1")).result.current[0].messages).toBe(true);
      localStorage.setItem(BOARD_MESSAGES_KEY, "not json");
      resetBoardViews();
      const view = renderHook(() => useBoardView("m1"));
      expect(view.result.current[0].messages).toBe(true);
      localStorage.clear();
      act(() => view.result.current[1]({ lines: true }));
      expect(localStorage.getItem(BOARD_MESSAGES_KEY)).toBeNull();
    });
  });

  describe("sort", () => {
    const stored = (): unknown => JSON.parse(localStorage.getItem(BOARD_SORT_KEY) ?? "null");

    it("keeps his sort per master across a relaunch, and leaves another master's board on its own order", () => {
      const one = renderHook(() => useBoardView("m1"));
      act(() => one.result.current[1]({ sort: "latest" }));
      expect(one.result.current[0]).toEqual({ ...START, sort: "latest" });
      expect(stored()).toEqual({ m1: "latest" });
      one.unmount();
      // A relaunch: the views held in memory are gone, the stored choice is not.
      resetBoardViews();
      expect(renderHook(() => useBoardView("m1")).result.current[0]).toEqual({ ...START, sort: "latest" });
      expect(renderHook(() => useBoardView("m2")).result.current[0]).toEqual(START);
    });

    it("choosing the board's own order again removes its entry", () => {
      const one = renderHook(() => useBoardView("m1"));
      const two = renderHook(() => useBoardView("m2"));
      act(() => one.result.current[1]({ sort: "soonest" }));
      act(() => two.result.current[1]({ sort: "latest" }));
      act(() => one.result.current[1]({ sort: "board" }));
      expect(stored()).toEqual({ m2: "latest" });
      act(() => two.result.current[1]({ sort: "board" }));
      expect(localStorage.getItem(BOARD_SORT_KEY)).toBeNull();
      resetBoardViews();
      expect(renderHook(() => useBoardView("m1")).result.current[0].sort).toBe("board");
    });

    it.each([
      ["not JSON", "{m1: latest"],
      ["an array", '["latest"]'],
      ["a number", "5"],
      ["null", "null"],
    ])("ignores a stored value that is %s", (_, raw) => {
      localStorage.setItem(BOARD_SORT_KEY, raw);
      const one = renderHook(() => useBoardView("m1"));
      expect(one.result.current[0]).toEqual(START);
      // A choice made over it still keeps.
      act(() => one.result.current[1]({ sort: "soonest" }));
      expect(stored()).toEqual({ m1: "soonest" });
    });

    it("ignores an unknown sort word and keeps the good entries beside it", () => {
      localStorage.setItem(BOARD_SORT_KEY, JSON.stringify({ m1: "sideways", m2: "latest", m3: 7, m4: "most", m5: "least" }));
      expect(renderHook(() => useBoardView("m4")).result.current[0].sort).toBe("most");
      expect(renderHook(() => useBoardView("m5")).result.current[0].sort).toBe("least");
      expect(renderHook(() => useBoardView("m1")).result.current[0].sort).toBe("board");
      expect(renderHook(() => useBoardView("m2")).result.current[0].sort).toBe("latest");
      expect(renderHook(() => useBoardView("m3")).result.current[0].sort).toBe("board");
    });

    it("a patch of another field writes nothing to storage", () => {
      localStorage.setItem(BOARD_SORT_KEY, JSON.stringify({ m1: "latest" }));
      const before = localStorage.getItem(BOARD_SORT_KEY);
      const set = vi.spyOn(Storage.prototype, "setItem");
      const remove = vi.spyOn(Storage.prototype, "removeItem");
      const one = renderHook(() => useBoardView("m1"));
      act(() => one.result.current[1]({ lines: true }));
      act(() => one.result.current[1]({ board: false, sort: "latest" }));
      const two = renderHook(() => useBoardView("m2"));
      act(() => two.result.current[1]({ queue: true }));
      expect(set).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(localStorage.getItem(BOARD_SORT_KEY)).toBe(before);
    });

    it("keeps at most 200 boards' sorts, the oldest choice dropped first", () => {
      const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`m${i}`, "soonest"]));
      localStorage.setItem(BOARD_SORT_KEY, JSON.stringify(many));
      // Choosing again makes m0 the newest; m1 is now the oldest.
      const again = renderHook(() => useBoardView("m0"));
      act(() => again.result.current[1]({ sort: "latest" }));
      expect(Object.keys(stored() as object)).toHaveLength(200);
      const fresh = renderHook(() => useBoardView("new"));
      act(() => fresh.result.current[1]({ sort: "latest" }));
      const kept = stored() as Record<string, string>;
      expect(Object.keys(kept)).toHaveLength(200);
      expect(kept.m1).toBeUndefined();
      expect(kept.m0).toBe("latest");
      expect(kept.m2).toBe("soonest");
      expect(kept.new).toBe("latest");
      expect(Object.keys(kept).at(-1)).toBe("new");
    });
  });

  it("reads only a board's own kept sort, whatever its id is called, and takes a choice made in another window at its next sight", () => {
    // A master's id is any string: one that names a member of every object has no sort of its own.
    const odd = renderHook(() => useBoardView("constructor"));
    expect(odd.result.current[0].sort).toBe("board");
    odd.unmount();
    const first = renderHook(() => useBoardView("m1"));
    expect(first.result.current[0].sort).toBe("board");
    first.unmount();
    // Another window chose a sort for this board: the store holds it, this window's memory does not.
    localStorage.setItem("docket.boardSort", JSON.stringify({ m1: "latest" }));
    const again = renderHook(() => useBoardView("m1"));
    expect(again.result.current[0].sort).toBe("latest");
  });
});
