import { describe, expect, it } from "vitest";
import { terminalScrollbarWidth } from "./terminalLayout";

describe("terminalScrollbarWidth", () => {
  it("honors an explicit overview ruler width", () => {
    expect(terminalScrollbarWidth({ width: 1 })).toBe(1);
    expect(terminalScrollbarWidth({ width: 0 })).toBe(0);
  });
});
