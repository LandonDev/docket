import { describe, expect, it } from "vitest";
import { connectingWords } from "./lifeosWords";

describe("connectingWords", () => {
  it("says a session on its way one way, its computer named", () => {
    expect(connectingWords("The box")).toBe("LifeOS is still connecting on the box");
    expect(connectingWords("This Mac")).toBe("LifeOS is still connecting on this Mac");
    expect(connectingWords(null)).toBe("LifeOS is still connecting");
  });

});
