import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subagentPort } from "../../lib/subagentPort";
import { placeChild, rootIn, type ChildRow } from "./route";

/** Where a desktop open of a child goes, over a hand-made store: a Work thread with a child and a grandchild, a code thread with its child. */
const ROWS: ChildRow[] = [
  { id: "root", parentId: null, environmentId: "local", scope: "work" },
  { id: "child", parentId: "root", environmentId: "local", scope: "work" },
  { id: "grand", parentId: "child", environmentId: "local", scope: "work" },
  { id: "code", parentId: null, environmentId: "local" },
  { id: "codeChild", parentId: "code", environmentId: "local" },
  { id: "orphan", parentId: "missing", environmentId: "local", scope: "work" },
  { id: "away", parentId: "root", environmentId: "box", scope: "work" },
];
const rowOf = (id: string) => ROWS.find((row) => row.id === id);
const offs: (() => void)[] = [];

beforeEach(() => {
  subagentPort.route((id) => placeChild(id, rowOf));
  offs.push(subagentPort.seat("root"), subagentPort.seat("code"));
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  subagentPort.closeSubagent("root");
  subagentPort.closeSubagent("code");
});

describe("a child's open", () => {
  it("shows a Work child in its root's pane, not by today's path", () => {
    const otherwise = vi.fn();
    subagentPort.openChild("child", otherwise);
    expect(subagentPort.shownOf("root")).toMatchObject({ id: "child", environmentId: "local" });
    expect(otherwise).not.toHaveBeenCalled();
  });

  it("shows a grandchild in the root's pane, so Back returns to the thread", () => {
    expect(rootIn("grand", rowOf)).toBe("root");
    subagentPort.openChild("grand", vi.fn());
    expect(subagentPort.shownOf("root")?.id).toBe("grand");
    expect(subagentPort.shownOf("child")).toBeNull();
  });

  it("sends a code child, a child whose parent is missing or on another host, and a root whose seat is not mounted by today's path", () => {
    const otherwise = vi.fn();
    subagentPort.openChild("codeChild", otherwise);
    subagentPort.openChild("orphan", otherwise);
    subagentPort.openChild("away", otherwise);
    expect(otherwise.mock.calls.map(([id]) => id)).toEqual(["codeChild", "orphan", "away"]);
    expect(subagentPort.shownOf("code")).toBeNull();
    for (const off of offs.splice(0)) off();
    subagentPort.openChild("child", otherwise);
    expect(otherwise).toHaveBeenLastCalledWith("child");
    expect(subagentPort.shownOf("root")).toBeNull();
  });

  it("a repeated open changes nothing", () => {
    const listener = vi.fn();
    const off = subagentPort.subscribe(listener);
    subagentPort.openChild("child");
    subagentPort.openChild("child");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("tells a key's open from a pointer's", () => {
    const at = (event: Event) => {
      (globalThis as { event?: Event }).event = event;
      subagentPort.openChild("child");
      delete (globalThis as { event?: Event }).event;
      const shown = subagentPort.shownOf("root");
      subagentPort.closeSubagent("root");
      return shown?.byKey;
    };
    expect(at(new Event("keydown"))).toBe(true);
    expect(at(Object.assign(new Event("click"), { detail: 0 }))).toBe(true);
    expect(at(Object.assign(new Event("click"), { detail: 1 }))).toBe(false);
  });
});
