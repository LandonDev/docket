import { describe, expect, it } from "vitest";
import { computerNamer } from "./MasterPlan";

describe("computerNamer", () => {
  const name = computerNamer("env_box", [
    { id: "env_box", name: "tempcode-box", platform: "linux" },
    { id: "env_mini", name: "Mac mini", platform: "darwin" },
  ]);

  it("names `here` as the master's own computer, as naming none does", () => {
    expect(name("here")).toEqual(name(undefined));
    expect(name("here").name).toBe("tempcode-box");
  });

  it("keeps its other words", () => {
    expect(name("any").name).toBe("Docket picks");
    expect(name("mac").name).toBe("A Mac");
    expect(name("env_mini").name).toBe("Mac mini");
    expect(name("env_gone").name).toBe("Another computer");
  });
});
