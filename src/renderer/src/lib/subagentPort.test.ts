import { afterEach, describe, expect, it, vi } from "vitest";
import { subagentPort } from "./subagentPort";

/** The first paint's half: which subagent each pane shows, and the door that asks the canvas chunk's rule first. */

afterEach(() => {
  subagentPort.closeSubagent("root");
  subagentPort.route(() => false);
});

describe("the shown subagent", () => {
  it("changes nothing on a repeated open, and keeps the first opener when another child takes the place", () => {
    const listener = vi.fn();
    const off = subagentPort.subscribe(listener);
    const first = { id: "row-a" } as unknown as Element;
    subagentPort.openSubagent("root", { id: "child", environmentId: "local" }, { from: first });
    subagentPort.openSubagent("root", { id: "child", environmentId: "local" }, { from: null });
    expect(listener).toHaveBeenCalledTimes(1);
    subagentPort.openSubagent("root", { id: "grand", environmentId: "local" }, { from: null, byKey: true });
    expect(subagentPort.shownOf("root")).toMatchObject({ id: "grand", byKey: true, from: first });
    subagentPort.closeSubagent("root");
    subagentPort.closeSubagent("root");
    expect(listener).toHaveBeenCalledTimes(3);
    expect(subagentPort.shownOf("root")).toBeNull();
    off();
  });

  it("counts a root's mounted seats", () => {
    const one = subagentPort.seat("root");
    const two = subagentPort.seat("root");
    one();
    expect(subagentPort.seated("root")).toBe(true);
    two();
    expect(subagentPort.seated("root")).toBe(false);
  });
});

describe("the door", () => {
  it("takes today's path until the canvas chunk installs its rule, and whenever the rule does not place the child", () => {
    const otherwise = vi.fn();
    subagentPort.openChild("child", otherwise);
    expect(otherwise).toHaveBeenCalledWith("child");
    subagentPort.route((id) => id === "work-child");
    subagentPort.openChild("work-child", otherwise);
    subagentPort.openChild("code-child", otherwise);
    expect(otherwise.mock.calls.map(([id]) => id)).toEqual(["child", "code-child"]);
  });
});
