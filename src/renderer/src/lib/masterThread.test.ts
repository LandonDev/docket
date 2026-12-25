import { describe, expect, it } from "vitest";
import { masterIdsOf } from "./masterThread";

describe("masterIdsOf", () => {
  it("names every master, many per project, sorted", () => {
    expect(
      masterIdsOf([
        { id: "b", isMaster: true },
        { id: "x", isMaster: false },
        { id: "a", isMaster: true },
        { id: "y" },
      ]),
    ).toEqual(["a", "b"]);
  });
});
