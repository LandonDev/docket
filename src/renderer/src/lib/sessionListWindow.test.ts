import { describe, expect, it } from "vitest";
import { sessionListWindow } from "./sessionListWindow";

describe("sessionListWindow", () => {
  it("cannot grow past the list", () => {
    expect(sessionListWindow(40, 200, -1)).toBe(40);
  });

});
