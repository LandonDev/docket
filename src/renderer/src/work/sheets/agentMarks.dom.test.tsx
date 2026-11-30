// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SheetHandle } from "work-kit/sheet";
import { canvasItem } from "../canvas/testkit";
import { resetCanvasStore, setWatch, watchOf } from "../canvas/store";
import { startWatch } from "../watch/watchSeat";
import { useAgentMarks } from "./agentMarks";
import type { SheetSync } from "./sync";

/** A write the following view owes before its grid is up: laid once the grid comes, dropped if he took over meanwhile. */

const ITEM = canvasItem("s1", { kind: "sheet" });
function fakeSync() {
  const listeners = new Set<(op: { by: string; mutations: unknown[] }) => void>();
  return {
    sync: { onApplied: (l: (op: { by: string; mutations: unknown[] }) => void) => (listeners.add(l), () => listeners.delete(l)) } as unknown as SheetSync,
    land: (by: string) => {
      for (const l of listeners) l({ by, mutations: [{ id: "sheet.mutation.set-range-values", params: { subUnitId: "a", cellValue: { 2: { 1: { v: 1 } } } } }] });
    },
  };
}

afterEach(resetCanvasStore);

describe("a reveal owed before the grid is up", () => {
  it("is laid once the grid comes", () => {
    setWatch("t1", startWatch("kid", false, true));
    const { sync, land } = fakeSync();
    const handle = { reveal: vi.fn() } as unknown as SheetHandle;
    const view = renderHook((props: { handle: SheetHandle | null }) => useAgentMarks({ sync, item: ITEM, env: "local", handle: props.handle, people: [] }), { initialProps: { handle: null } });
    act(() => land("agent:local:kid"));
    expect(handle.reveal).not.toHaveBeenCalled();
    view.rerender({ handle });
    expect(handle.reveal).toHaveBeenCalledWith({ sheet: "a", startRow: 2, endRow: 2, startColumn: 1, endColumn: 1 });
  });

  it("is dropped when he takes over before the grid comes", () => {
    setWatch("t1", startWatch("kid", false, true));
    const { sync, land } = fakeSync();
    const handle = { reveal: vi.fn() } as unknown as SheetHandle;
    const view = renderHook((props: { handle: SheetHandle | null }) => useAgentMarks({ sync, item: ITEM, env: "local", handle: props.handle, people: [] }), { initialProps: { handle: null } });
    act(() => land("agent:local:kid"));
    act(() => setWatch("t1", { ...watchOf("t1")!, following: false }));
    view.rerender({ handle });
    expect(handle.reveal).not.toHaveBeenCalled();
  });
});
