// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SheetHandle } from "work-kit/sheet";
import { canvasItem } from "../canvas/testkit";
import { resetCanvasStore, setWatch, watchOf } from "../canvas/store";
import { startWatch } from "../watch/watchSeat";
import { useAgentMarks } from "./agentMarks";
import type { SheetSync } from "./sync";

/** A write the following view owes before its grid is up: laid once the grid comes, dropped if he took over meanwhile. */

const ITEM = canvasItem("s1", { kind: "sheet" });
/** A grid's handle as far as a scroll goes: Univer's Facade, each scroll a call of `scrolled`; its own reveal, which selects, a spy that must stay unused. */
function fakeHandle() {
  const scrolled = vi.fn();
  const reveal = vi.fn();
  const sheet = { activate: vi.fn(), getVisibleRange: () => null, scrollToCell: scrolled };
  const handle = { reveal, api: { getActiveWorkbook: () => ({ getActiveSheet: () => ({ getSheetId: () => "a" }), getSheetBySheetId: () => sheet }) } } as unknown as SheetHandle;
  return { handle, scrolled, reveal };
}
function fakeSync() {
  const listeners = new Set<(op: { by: string; mutations: unknown[] }) => void>();
  return {
    sync: { agentLast: new Map(), onApplied: (l: (op: { by: string; mutations: unknown[] }) => void) => (listeners.add(l), () => listeners.delete(l)) } as unknown as SheetSync,
    land: (by: string) => {
      for (const l of listeners) l({ by, mutations: [{ id: "sheet.mutation.set-range-values", params: { subUnitId: "a", cellValue: { 2: { 1: { v: 1 } } } } }] });
    },
  };
}

afterEach(() => {
  cleanup();
  resetCanvasStore();
});

describe("a reveal owed before the grid is up", () => {
  it("is laid once the grid comes", () => {
    setWatch("t1", startWatch("kid", false, true));
    const { sync, land } = fakeSync();
    const { handle, scrolled, reveal } = fakeHandle();
    const view = renderHook((props: { handle: SheetHandle | null }) => useAgentMarks({ sync, item: ITEM, env: "local", handle: props.handle, people: [] }), { initialProps: { handle: null } });
    act(() => land("agent:local:kid"));
    expect(scrolled).not.toHaveBeenCalled();
    view.rerender({ handle });
    expect(scrolled).toHaveBeenCalledWith(0, 0, expect.any(Number));
    expect(reveal).not.toHaveBeenCalled();
  });

  it("is dropped when he takes over before the grid comes", () => {
    setWatch("t1", startWatch("kid", false, true));
    const { sync, land } = fakeSync();
    const { handle, scrolled } = fakeHandle();
    const view = renderHook((props: { handle: SheetHandle | null }) => useAgentMarks({ sync, item: ITEM, env: "local", handle: props.handle, people: [] }), { initialProps: { handle: null } });
    act(() => land("agent:local:kid"));
    act(() => setWatch("t1", { ...watchOf("t1")!, following: false }));
    view.rerender({ handle });
    expect(scrolled).not.toHaveBeenCalled();
  });
});

describe("a write that lands while following", () => {
  it("jumps at once, and not at all once he took over, read at the moment it lands", () => {
    setWatch("t1", startWatch("kid", false, true));
    const { sync, land } = fakeSync();
    const { handle, scrolled } = fakeHandle();
    renderHook(() => useAgentMarks({ sync, item: ITEM, env: "local", handle, people: [] }));
    act(() => land("agent:local:kid"));
    expect(scrolled).toHaveBeenCalledWith(0, 0, 0);
    // The takeover reaches the store, and the write lands before anything renders again.
    act(() => {
      setWatch("t1", { ...watchOf("t1")!, following: false });
      land("agent:local:kid");
    });
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
});

describe("a rejoin", () => {
  it("reaches a sheet whose body mounts after it was told, with the last range its agent wrote there before the body left", async () => {
    const { rejoined } = await import("../watch/follow");
    setWatch("t1", startWatch("kid", false, true));
    const { sync, land } = fakeSync();
    const { handle } = fakeHandle();
    const first = renderHook(() => useAgentMarks({ sync, item: ITEM, env: "local", handle, people: [] }));
    act(() => land("agent:local:kid"));
    // He took over and moved to another file: this body goes.
    act(() => setWatch("t1", { ...watchOf("t1")!, following: false }));
    first.unmount();
    // Follow: the rejoin is for this sheet, told before its body is back.
    act(() => {
      setWatch("t1", { ...watchOf("t1")!, following: true });
      rejoined("t1", ITEM.id);
    });
    const again = fakeHandle();
    renderHook(() => useAgentMarks({ sync, item: ITEM, env: "local", handle: again.handle, people: [] }));
    expect(again.scrolled).toHaveBeenCalledWith(0, 0, expect.any(Number));
  });
});
