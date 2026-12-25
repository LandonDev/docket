import { describe, expect, it } from "vitest";
import { foldStep, threadCramped } from "./railFold";

describe("threadCramped", () => {
  it("is false once the thread keeps 360, or with the column hidden", () => {
    expect(threadCramped({ window: 820, rail: 200, column: 260 })).toBe(false);
    expect(threadCramped({ window: 800, rail: 200, column: 0 })).toBe(false);
  });
});

describe("foldStep", () => {
  it("does nothing while the room holds, so his own press while cramped stands", () => {
    expect(foldStep(true, true)).toBeNull();
    expect(foldStep(false, false)).toBeNull();
    expect(foldStep(null, false)).toBeNull();
  });
});
