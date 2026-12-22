import { describe, expect, it } from "vitest";
import { computerNamer } from "./MasterPlan";
import { placedByLoad, planView } from "./planModel";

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

  it("names the computer a started build runs on, and Docket picks only before it starts", () => {
    const facts = {
      recipe: {},
      review: null,
      steps: [],
      computerOf: computerNamer("env_box", [{ id: "env_box", name: "tempcode-box", platform: "linux" }, { id: "env_mini", name: "Mac mini", platform: "darwin" }], true),
      stateOf: () => null,
    };
    const thread = { id: "t", title: "Build", threadType: "implementation", runs: [] };
    const plan = (runs: { sessionId: string; host: string; at: number; by: "host" }[]) =>
      planView({ plan: { rev: 1, rounds: [{ id: "r1", title: "Round" }], threads: [{ ...thread, round: "r1", runs }] }, host: null } as never, facts as never);
    const computerOf = (view: ReturnType<typeof plan>) => view?.rounds[0]?.rows.flatMap((row) => ("thread" in row ? [row.thread.computer.name] : []))[0];
    expect(computerOf(plan([]))).toBe("Docket picks");
    expect(computerOf(plan([{ sessionId: "s1", host: "env_mini", at: 1, by: "host" }]))).toBe("Mac mini");
    expect(computerOf(plan([{ sessionId: "s1", host: "here", at: 1, by: "host" }]))).toBe("tempcode-box");
  });

  it("keeps its other words", () => {
    expect(name("any").name).toBe("Docket picks");
    expect(name("mac").name).toBe("A Mac");
    expect(name("env_mini").name).toBe("Mac mini");
    expect(name("env_gone").name).toBe("Another computer");
  });
});
