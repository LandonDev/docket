import { describe, expect, it } from "vitest";
import type { Look } from "@shared/looks";
import { COMPARE_MAX, boardLine, compareShown, compareStart, compareToggle } from "./prototypeBoard";

const look = (id: string, round = 1): Look => ({ id, round, title: `Look ${id}`, note: "n", at: 1 });
const ONE = [look("a"), look("b"), look("c")];
const TWO = [...ONE, look("d", 2), look("e", 2)];

describe("the board's state line", () => {
  it("says nothing before the first look", () => {
    expect(boardLine("running", { looks: [], pick: null })).toBeNull();
  });

  it("counts the looks while the thread still builds the round, naming the round past the first", () => {
    expect(boardLine("running", { looks: ONE.slice(0, 1), pick: null })).toBe("1 look so far");
    expect(boardLine("running", { looks: ONE, pick: null })).toBe("3 looks so far");
    expect(boardLine("starting", { looks: TWO, pick: null })).toBe("Round 2, 2 looks so far");
  });

  it('reads "Showing you N looks" once the thread has stopped: the newest round alone', () => {
    expect(boardLine("idle", { looks: ONE, pick: null })).toBe("Showing you 3 looks");
    expect(boardLine("idle", { looks: TWO, pick: null })).toBe("Showing you 2 looks");
    expect(boardLine("waiting", { looks: ONE.slice(0, 1), pick: null })).toBe("Showing you 1 look");
  });

  it("names the picked look once he has picked from the newest round, and shows again when a new round follows a pick", () => {
    expect(boardLine("idle", { looks: ONE, pick: { lookId: "b", threadId: "t", at: 1 } })).toBe("Look b picked");
    expect(boardLine("idle", { looks: TWO, pick: { lookId: "b", threadId: "t", at: 1 } })).toBe("Showing you 2 looks");
  });
});

describe("compare", () => {
  it("opens on the first two looks of the newest round, or on the one asked for", () => {
    expect(compareStart(ONE)).toEqual(["a", "b"]);
    expect(compareStart(TWO)).toEqual(["d", "e"]);
    expect(compareStart(TWO, "c")).toEqual(["c"]);
    expect(compareStart(TWO, "gone")).toEqual(["d", "e"]);
    expect(compareStart([look("a")])).toEqual(["a"]);
  });

  it("a press adds a look or takes it out; one always stays; past the most, the one chosen longest ago gives way", () => {
    expect(compareToggle(["a"], "b")).toEqual(["a", "b"]);
    expect(compareToggle(["a", "b"], "a")).toEqual(["b"]);
    expect(compareToggle(["a"], "a")).toEqual(["a"]);
    expect(COMPARE_MAX).toBe(3);
    expect(compareToggle(["a", "b", "c"], "d")).toEqual(["b", "c", "d"]);
  });

  it("shows the chosen looks in the order pinned, and starts over when none of them is left", () => {
    expect(compareShown(TWO, ["e", "a"]).map((l) => l.id)).toEqual(["a", "e"]);
    expect(compareShown(TWO, ["gone"]).map((l) => l.id)).toEqual(["d", "e"]);
  });
});
