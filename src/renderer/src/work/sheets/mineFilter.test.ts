import { describe, expect, it } from "vitest";
import type { SheetHandle } from "work-kit/sheet";
import { keepMineFilter, type MineFilters } from "./mineFilter";

/** A handle's Filter for me as the kit keeps it, by sheet, with the listeners it tells. */
function handleOf(sheets: string[]) {
  const shown = new Map<string, unknown>();
  const mine = new Set<string>();
  const listeners = new Set<(kind: string) => void>();
  const told = () => listeners.forEach((l) => l("filter"));
  const handle = {
    store: { get: () => ({ sheets: sheets.map((id) => ({ id, name: id })) }) },
    rules: {
      onChange: (l: (kind: string) => void) => (listeners.add(l), () => listeners.delete(l)),
      filter: {
        get: (id: string) => shown.get(id) ?? null,
        mine: {
          on: (id: string) => mine.has(id),
          start: (id: string, view?: unknown) => {
            mine.add(id);
            if (view !== undefined) shown.set(id, view);
            told();
            return true;
          },
          stop: (id: string) => (mine.delete(id), told(), true),
        },
      },
    },
  };
  return { handle: handle as unknown as SheetHandle, shown, mine, told };
}

describe("a window's Filter for me", () => {
  it("is kept as it changes and laid again on a grid made afresh; one stopped is not", () => {
    const kept: MineFilters = new Map();
    const first = handleOf(["s1", "s2"]);
    const stop = keepMineFilter(first.handle, kept);
    first.handle.rules.filter.mine.start("s1");
    first.shown.set("s1", { ref: { startRow: 0, endRow: 9, startColumn: 0, endColumn: 2 }, filterColumns: [{ colId: 1, filters: { filters: ["Yes"] } }] });
    first.told();
    first.handle.rules.filter.mine.start("s2");
    first.handle.rules.filter.mine.stop("s2");
    stop();
    expect([...kept.keys()]).toEqual(["s1"]);
    const again = handleOf(["s1", "s2"]);
    keepMineFilter(again.handle, kept);
    expect(again.mine.has("s1")).toBe(true);
    expect(again.mine.has("s2")).toBe(false);
    expect(again.shown.get("s1")).toMatchObject({ filterColumns: [{ colId: 1, filters: { filters: ["Yes"] } }] });
  });

  it("asks nothing of a stand-in handle with no rules", () => {
    expect(() => keepMineFilter({} as SheetHandle, new Map())()).not.toThrow();
  });
});
