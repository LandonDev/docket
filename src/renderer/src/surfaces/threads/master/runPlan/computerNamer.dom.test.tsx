import { describe, expect, it } from "vitest";
import { computerNamer, placesBuilds } from "./MasterPlan";
import { changedWords, placedByLoad, planView } from "./planModel";
import { inSentence } from "./planWords";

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

  it("knows which plan threads the app places: a build or research with nothing named and nothing only this computer has", () => {
    const build = { id: "t", title: "Build", threadType: "implementation", runs: [] } as unknown as Parameters<typeof placedByLoad>[0];
    expect(placedByLoad(build)).toBe(true);
    expect(placedByLoad({ ...build, threadType: "research" } as typeof build)).toBe(true);
    for (const over of [{ computer: "here" }, { computer: "mac" }, { needs: ["xcode"] }, { master: true }, { role: "computer" }, { workspaceId: "w" }, { linkedTask: {} }, { planPath: "p.md" }, { seedThreadIds: ["a"] }, { threadType: "planning" }, { threadType: "prototype" }])
      expect(placedByLoad({ ...build, ...over } as typeof build), JSON.stringify(over)).toBe(false);
  });

  it("names the computer a started build runs on, and Docket picks only before it starts", () => {
    const facts = {
      recipe: {},
      computerOf: computerNamer("env_box", [{ id: "env_box", name: "tempcode-box", platform: "linux" }, { id: "env_mini", name: "Mac mini", platform: "darwin" }], true),
      stateOf: () => null,
    };
    const thread = { id: "t", title: "Build", threadType: "implementation", runs: [] };
    const plan = (runs: { sessionId: string; host: string; at: number; by: "host" }[]) =>
      planView({ plan: { rev: 1, rounds: [{ id: "r1", title: "Round" }], threads: [{ ...thread, round: "r1", runs }] }, host: null } as never, facts as never);
    const computerOf = (view: ReturnType<typeof plan>) => [...(view?.now ?? []), ...(view?.next ?? []), ...(view?.past ?? [])][0]?.rows.flatMap((row) => ("thread" in row ? [row.thread.computer.name] : []))[0];
    expect(computerOf(plan([]))).toBe("Docket picks");
    expect(computerOf(plan([{ sessionId: "s1", host: "env_mini", at: 1, by: "host" }]))).toBe("Mac mini");
    expect(computerOf(plan([{ sessionId: "s1", host: "here", at: 1, by: "host" }]))).toBe("tempcode-box");
  });

  it("names this window's own computer for a build placed on it, though the window lists it as local", () => {
    // The master is on the box; the window is on the mini, which it lists as `local` and which a run records by its real id.
    const environments = [{ id: "local", name: "Mac mini", platform: "darwin" }, { id: "env_box", name: "tempcode-box", platform: "linux" }];
    const mapped = computerNamer("env_box", environments, true, (id) => (id === "env_mini_real" ? "local" : undefined));
    expect(mapped("env_mini_real")).toEqual({ key: "env_mini_real", name: "Mac mini", glyph: "mac" });
    expect(computerNamer("env_box", environments, true)("env_mini_real").name).toBe("Another computer");
  });

  it("a start under way keeps Docket picks, and a changed computer is named as he approved it", () => {
    const facts = {
      recipe: {},
      computerOf: computerNamer("env_box", [{ id: "env_box", name: "tempcode-box", platform: "linux" }, { id: "env_mini", name: "Mac mini", platform: "darwin" }], true),
      stateOf: () => null,
    };
    const base = { id: "t", title: "Build", threadType: "implementation", round: "r1", runs: [] };
    const rowOf = (thread: object) => {
      const view = planView({ plan: { rev: 2, rounds: [{ id: "r1", title: "Round" }], threads: [thread] }, host: null } as never, facts as never);
      return [...(view?.now ?? []), ...(view?.next ?? []), ...(view?.past ?? [])][0]?.rows.flatMap((row) => ("thread" in row ? [row.thread] : []))[0];
    };
    // Starting, not yet run: which computer is still Docket's to pick.
    expect(rowOf({ ...base, starting: { sessionId: "s1", host: "here", at: 1 } })?.computer.name).toBe("Docket picks");
    // He approved it with no computer named (Docket's pick); the master then set it to the mini.
    const moved = { ...base, computer: "env_mini", changed: { by: "master", at: 1, fields: ["computer"], was: { computer: null } } };
    expect(rowOf(moved)?.computer.name).toBe("Mac mini");
    expect(changedWords(moved as never, facts as never)).toEqual([`computer was ${inSentence("Docket picks")}`]);
    // One he approved on a named computer is named as that computer.
    expect(changedWords({ ...moved, changed: { ...moved.changed, was: { computer: "env_box" } } } as never, facts as never)).toEqual([`computer was ${inSentence("tempcode-box")}`]);
  });

  it("counts a master's builds as placed only with the switch on, two computers, and a master whose builds are placed at all", () => {
    const two = [{ id: "a", name: "A", platform: "linux", online: true }, { id: "b", name: "B", platform: "darwin", online: true }];
    const set = (balance?: boolean) => ({ settings: { order: [], releaseMac: null, ...(balance === undefined ? {} : { balance }) }, overridden: false, computers: two });
    const master = { id: "m", isMaster: true } as never;
    expect(placesBuilds(master, set())).toBe(true);
    expect(placesBuilds(master, set(false))).toBe(false);
    expect(placesBuilds(master, undefined)).toBe(false);
    expect(placesBuilds(null, set())).toBe(false);
    expect(placesBuilds(master, { ...set(), computers: two.slice(0, 1) })).toBe(false);
    // A job's master in one of its repos: placed. One that carries a plan, one in the job's folder and a plain protected one: their builds stay, so the card names their computer.
    expect(placesBuilds({ id: "m", planPath: "plan.md" } as never, set())).toBe(false);
    expect(placesBuilds({ id: "m", scope: "work" } as never, set())).toBe(false);
    expect(placesBuilds({ id: "m", linkFrom: { host: "h", workspaceId: "w", by: "thread" } } as never, set())).toBe(true);
    expect(placesBuilds({ id: "m", projectPress: true } as never, set())).toBe(false);
  });

  it("keeps its other words", () => {
    expect(name("any").name).toBe("Docket picks");
    expect(name("mac").name).toBe("A Mac");
    expect(name("env_mini").name).toBe("Mac mini");
    expect(name("env_gone").name).toBe("Another computer");
  });
});
