import { afterEach, describe, expect, it, vi } from "vitest";
import { perfMark, whenDrawn } from "./perfMarks";

afterEach(() => {
  vi.useRealTimers();
  performance.clearMarks("tc:transcript-blocks");
});

describe("the boot warm's wait for the shown rows", () => {
  it("waits for each thread's first rows, and counts a mark placed before it asked", async () => {
    perfMark("transcript-blocks", "a");
    let settled = false;
    const waited = whenDrawn(["a", "b"], 60_000).then(() => (settled = true));
    perfMark("transcript-blocks", "c");
    await Promise.resolve();
    expect(settled).toBe(false);
    perfMark("transcript-blocks", "b");
    await waited;
    expect(settled).toBe(true);
  });

  it("gives up after its cap: an empty thread draws no rows", async () => {
    vi.useFakeTimers();
    let settled = false;
    void whenDrawn(["empty"], 2_000).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
  });
});
