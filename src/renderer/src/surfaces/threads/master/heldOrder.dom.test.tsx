// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ORDER_MAX_WAIT_MS, ORDER_OPEN_MS, ORDER_PRESS_MAX_MS, ORDER_SETTLE_MS, pressing, useHeldOrder } from "./heldOrder";

type Props = { want: readonly string[] | null; choice: string };

const A = ["a", "b", "c"];
const B = ["b", "a", "c"];
const C = ["c", "b", "a"];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  window.dispatchEvent(new Event("blur"));
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The hook, with every order it handed back in turn (one entry per re-order). */
function held(want: readonly string[] | null, choice = "soonest") {
  const shown: (readonly string[] | null)[] = [];
  const view = renderHook(
    ({ want, choice }: Props) => {
      const out = useHeldOrder(want, choice);
      if (shown.at(-1) !== out) shown.push(out);
      return out;
    },
    { initialProps: { want, choice } },
  );
  return { ...view, shown };
}

const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));
const fire = (event: Event): void => act(() => void window.dispatchEvent(event));

describe("useHeldOrder", () => {
  it("his own press on the sort takes the wanted order in the same render", () => {
    const view = held(A);
    view.rerender({ want: B, choice: "latest" });
    expect(view.result.current).toBe(B);
  });

  it("a moved time is taken ORDER_SETTLE_MS after the last change, as one re-order", () => {
    const view = held(A);
    // Past the opening window: the board has settled into its order.
    wait(ORDER_OPEN_MS);
    view.rerender({ want: B, choice: "soonest" });
    wait(200);
    view.rerender({ want: C, choice: "soonest" });
    wait(ORDER_SETTLE_MS - 1);
    expect(view.result.current).toBe(A);
    wait(1);
    expect(view.result.current).toBe(C);
    // B was never drawn: one re-order, straight to the last order.
    expect(view.shown).toEqual([A, C]);
  });

  it("times that keep moving are taken ORDER_MAX_WAIT_MS after the first change", () => {
    const view = held(A);
    // Past the opening window: the board has settled into its order.
    wait(ORDER_OPEN_MS);
    const orders = Array.from({ length: 7 }, (_, i) => [...A, `x${i}`]);
    // A change every 300 ms, inside the settle each time: 0, 300, … 1800.
    orders.forEach((want, i) => {
      if (i) wait(300);
      view.rerender({ want, choice: "soonest" });
      expect(view.result.current).toBe(A);
    });
    // 1800 ms in: the cap at 2000 comes before this change's settle at 2200.
    wait(ORDER_MAX_WAIT_MS - 1_800 - 1);
    expect(view.result.current).toBe(A);
    wait(1);
    expect(view.result.current).toBe(orders[6]);
    expect(view.shown).toEqual([A, orders[6]]);
  });

  it("holds the order while a pointer is down and takes it soon after it lifts", () => {
    const view = held(A);
    // Past the opening window: the board has settled into its order.
    wait(ORDER_OPEN_MS);
    view.rerender({ want: B, choice: "soonest" });
    fire(new Event("pointerdown"));
    expect(pressing()).toBe(true);
    wait(ORDER_MAX_WAIT_MS + 1_000);
    expect(view.result.current).toBe(A);
    fire(new Event("pointerup"));
    expect(pressing()).toBe(false);
    wait(120);
    expect(view.result.current).toBe(B);
  });

  it("holds the order while a key is down and takes it soon after it lifts", () => {
    const view = held(A);
    // Past the opening window: the board has settled into its order.
    wait(ORDER_OPEN_MS);
    view.rerender({ want: B, choice: "soonest" });
    fire(new KeyboardEvent("keydown", { code: "ArrowDown" }));
    expect(pressing()).toBe(true);
    wait(ORDER_SETTLE_MS * 3);
    expect(view.result.current).toBe(A);
    fire(new KeyboardEvent("keyup", { code: "ArrowDown" }));
    wait(120);
    expect(view.result.current).toBe(B);
  });

  it("a press that never lifts holds the order ORDER_PRESS_MAX_MS at most", () => {
    const view = held(A);
    // Past the opening window: the board has settled into its order.
    wait(ORDER_OPEN_MS);
    view.rerender({ want: B, choice: "soonest" });
    fire(new KeyboardEvent("keydown", { code: "Space" }));
    wait(ORDER_PRESS_MAX_MS - 1);
    expect(view.result.current).toBe(A);
    wait(120);
    expect(pressing()).toBe(true);
    expect(view.result.current).toBe(B);
  });

  it("the same order in a new array re-orders nothing", () => {
    const view = held(A);
    // Past the opening window: the board has settled into its order.
    wait(ORDER_OPEN_MS);
    view.rerender({ want: [...A], choice: "soonest" });
    expect(view.result.current).toBe(A);
    wait(ORDER_MAX_WAIT_MS * 2);
    expect(view.result.current).toBe(A);
    expect(view.shown).toEqual([A]);
  });

  it("inside the opening window, an order that changes is taken at once, in the same render", () => {
    const view = held(A);
    wait(ORDER_OPEN_MS - 1);
    view.rerender({ want: B, choice: "soonest" });
    expect(view.result.current).toBe(B);
    view.rerender({ want: C, choice: "soonest" });
    expect(view.result.current).toBe(C);
    // Taken, and nothing more comes after the settle.
    wait(ORDER_SETTLE_MS);
    expect(view.result.current).toBe(C);
  });

  it("inside the opening window, an order that changes while a pointer is down follows the press rule", () => {
    const view = held(A);
    wait(100);
    fire(new Event("pointerdown"));
    view.rerender({ want: B, choice: "soonest" });
    expect(view.result.current).toBe(A);
    // Held while the pointer stays down, past the settle and past the window itself.
    wait(ORDER_OPEN_MS + ORDER_SETTLE_MS);
    expect(view.result.current).toBe(A);
    fire(new Event("pointerup"));
    wait(ORDER_SETTLE_MS);
    expect(view.result.current).toBe(B);
  });

  it("an order that changes just after the opening window waits the settle", () => {
    const view = held(A);
    wait(ORDER_OPEN_MS);
    view.rerender({ want: B, choice: "soonest" });
    expect(view.result.current).toBe(A);
    wait(ORDER_SETTLE_MS - 1);
    expect(view.result.current).toBe(A);
    wait(1);
    expect(view.result.current).toBe(B);
  });

  it("his press is no opening: an order that changes just after it waits the settle, as any moved time does", () => {
    const view = held(A);
    wait(5_000);
    view.rerender({ want: B, choice: "latest" });
    expect(view.result.current).toBe(B);
    wait(100);
    view.rerender({ want: C, choice: "latest" });
    expect(view.result.current).toBe(B);
    wait(ORDER_SETTLE_MS);
    expect(view.result.current).toBe(C);
  });

  it("a board that holds no row yet takes its first order as it arrives, however late the answer", () => {
    const view = held([]);
    wait(ORDER_OPEN_MS * 5);
    view.rerender({ want: A, choice: "soonest" });
    expect(view.result.current).toBe(A);
  });

  it("an open menu holds a re-order as a press does", () => {
    const view = held(A);
    wait(ORDER_OPEN_MS);
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(menu);
    view.rerender({ want: B, choice: "soonest" });
    wait(ORDER_SETTLE_MS * 2);
    expect(view.result.current).toBe(A);
    menu.remove();
    wait(ORDER_SETTLE_MS);
    expect(view.result.current).toBe(B);
  });

  it("a blur lets go of every press", () => {
    held(A);
    fire(new Event("pointerdown"));
    fire(new KeyboardEvent("keydown", { code: "ShiftLeft" }));
    expect(pressing()).toBe(true);
    fire(new Event("blur"));
    expect(pressing()).toBe(false);
  });

  it("watches presses from the board's first paint, whatever its order, and leaves no listener behind", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const watched = (spy: typeof add): string[] => spy.mock.calls.map(([type]) => type).filter((type) => ["pointerdown", "pointerup", "pointercancel", "keydown", "keyup", "blur"].includes(type));
    // In the board's own order too: a key held before he turns a sort on still holds a re-order.
    const view = held(null, "board");
    expect(watched(add)).toHaveLength(6);
    fire(new KeyboardEvent("keydown", { code: "ShiftLeft" }));
    expect(pressing()).toBe(true);
    fire(new KeyboardEvent("keyup", { code: "ShiftLeft" }));
    view.unmount();
    expect(watched(remove).sort()).toEqual(watched(add).sort());
    fire(new Event("pointerdown"));
    expect(pressing()).toBe(false);
  });
});
