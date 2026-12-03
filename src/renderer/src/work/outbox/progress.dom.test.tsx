import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { dropProgress, noteProgress, progressWords, useCarryProgress } from "./progress";

/** How far a running press has got, as a row says it (docs/agents/work-outbox.md "How far a press has got"). */
describe("a row's progress", () => {
  it("says a file's bytes and a folder's files in its own words", () => {
    expect(progressWords({ done: 4 * 1024 * 1024, total: 9 * 1024 * 1024, unit: "bytes" })).toBe("4.0 of 9.0 MB");
    expect(progressWords({ done: 300 * 1024 * 1024, total: 900 * 1024 * 1024, unit: "bytes" })).toBe("300 of 900 MB");
    expect(progressWords({ done: 38, total: 212, unit: "files" })).toBe("38 of 212");
  });

  it("follows its host's pushes for that row alone, and goes when the row ends", () => {
    const { result } = renderHook(() => useCarryProgress("env_box", { at: "host", id: "r1" }));
    expect(result.current).toBeNull();
    act(() => noteProgress("env_box", "r1", { done: 1, total: 2, unit: "files" }));
    expect(result.current).toEqual({ done: 1, total: 2, unit: "files" });
    // Another host's row of the same id is another row.
    act(() => noteProgress("env_mac", "r1", { done: 2, total: 2, unit: "files" }));
    expect(result.current).toEqual({ done: 1, total: 2, unit: "files" });
    act(() => dropProgress("env_box", "r1"));
    expect(result.current).toBeNull();
  });
});
