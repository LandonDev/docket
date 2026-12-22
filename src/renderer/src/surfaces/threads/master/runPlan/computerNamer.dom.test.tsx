import { describe, expect, it } from "vitest";
import { computerNamer } from "./MasterPlan";
import { placedByLoad } from "./planModel";

describe("computerNamer", () => {
  const name = computerNamer("env_box", [
    { id: "env_box", name: "tempcode-box", platform: "linux" },
    { id: "env_mini", name: "Mac mini", platform: "darwin" },
  ]);

  it("names `here` as the master's own computer, as naming none does", () => {
    expect(name("here")).toEqual(name(undefined));
    expect(name("here").name).toBe("tempcode-box");
  });

  it("names a build the app places by load as Docket's pick, only while his Balance setting is on", () => {
    const on = computerNamer("env_box", [{ id: "env_box", name: "tempcode-box", platform: "linux" }], true);
    expect(on(undefined, true)).toEqual({ key: "any", name: "Docket picks", glyph: null });
    // A thread that is not placed (a plan, a pinned build), or one that names a computer, keeps its own name.
    expect(on(undefined, false).name).toBe("tempcode-box");
    expect(on("here", true).name).toBe("tempcode-box");
    expect(on("env_box", true).name).toBe("tempcode-box");
    // Balance off, or not read yet: the master's computer, as before.
    expect(name(undefined, true).name).toBe("tempcode-box");
  });

  it("knows which plan threads the app places: a build with nothing named and nothing only this computer has", () => {
    const build = { id: "t", title: "Build", threadType: "implementation", runs: [] } as unknown as Parameters<typeof placedByLoad>[0];
    expect(placedByLoad(build)).toBe(true);
    for (const over of [{ computer: "here" }, { computer: "mac" }, { needs: ["xcode"] }, { master: true }, { role: "computer" }, { workspaceId: "w" }, { linkedTask: {} }, { planPath: "p.md" }, { seedThreadIds: ["a"] }, { threadType: "planning" }, { threadType: "research" }])
      expect(placedByLoad({ ...build, ...over } as typeof build), JSON.stringify(over)).toBe(false);
  });

  it("keeps its other words", () => {
    expect(name("any").name).toBe("Docket picks");
    expect(name("mac").name).toBe("A Mac");
    expect(name("env_mini").name).toBe("Mac mini");
    expect(name("env_gone").name).toBe("Another computer");
  });
});
