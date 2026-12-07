// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestLookStage, resetLookStageRequests, takeLookStage, useLookStageRequests } from "./stageRequest";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetLookStageRequests();
});

describe("a look asked for on its thread's stage", () => {
  it("is taken once, the newest for a thread, and only by its own thread", () => {
    requestLookStage("p1", "a");
    requestLookStage("p1", "b");
    requestLookStage("p2", "c");
    expect(takeLookStage("p1")).toBe("b");
    expect(takeLookStage("p1")).toBeNull();
    expect(takeLookStage("p2")).toBe("c");
  });

  it("is dropped past 10 seconds", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    requestLookStage("p1", "a");
    vi.setSystemTime(1_000_000 + 10_000);
    expect(takeLookStage("p1")).toBe("a");
    requestLookStage("p1", "a");
    vi.setSystemTime(1_000_000 + 20_001);
    expect(takeLookStage("p1")).toBeNull();
    // Dropped, not kept for later.
    expect(takeLookStage("p1")).toBeNull();
  });

  it("reaches a view already mounted at once, which takes it", () => {
    const onTake = vi.fn();
    const other = vi.fn();
    renderHook(() => useLookStageRequests("p1", onTake));
    renderHook(() => useLookStageRequests("p2", other));
    act(() => requestLookStage("p1", "b"));
    expect(onTake).toHaveBeenCalledWith("b");
    expect(other).not.toHaveBeenCalled();
    // Taken: nothing is left for a later mount.
    expect(takeLookStage("p1")).toBeNull();
  });

  it("the test seam forgets every request", () => {
    requestLookStage("p1", "a");
    resetLookStageRequests();
    expect(takeLookStage("p1")).toBeNull();
  });
});
