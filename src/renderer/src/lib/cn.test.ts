import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("knows the overlay shadow token, so a later shadow replaces it", () => {
    expect(cn("shadow-overlay", "shadow-none")).toBe("shadow-none");
    expect(cn("shadow-none", "shadow-overlay")).toBe("shadow-overlay");
  });

});
