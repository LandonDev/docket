import { describe, expect, it } from "vitest";
import { splitMore } from "./lineMore";

describe("splitMore", () => {
  it("leaves a line with no count whole", () => {
    expect(splitMore("Running the whole suite")).toEqual({ head: "Running the whole suite", more: null });
    expect(splitMore("Waiting on 3 subagents")).toEqual({ head: "Waiting on 3 subagents", more: null });
    expect(splitMore("Run this and more")).toEqual({ head: "Run this and more", more: null });
    expect(splitMore("and 2 more")).toEqual({ head: "and 2 more", more: null });
  });
});
