import { describe, expect, it } from "vitest";
import type { Look } from "@shared/looks";
import { COMPARE_MAX, boardLine, compareShown, compareStart, compareToggle } from "./prototypeBoard";

const look = (id: string, round = 1): Look => ({ id, round, title: `Look ${id}`, note: "n", at: 1 });
const ONE = [look("a"), look("b"), look("c")];
const TWO = [...ONE, look("d", 2), look("e", 2)];

describe("the board's state line", () => {
  it("says nothing before the first look", () => {
    expect(boardLine({ status: "running" }, { looks: [], picks: [] })).toBeNull();
  });

  it("counts the looks while the thread still builds the round, naming the round past the first", () => {
    expect(boardLine({ status: "running" }, { looks: ONE.slice(0, 1), picks: [] })).toBe("1 look so far");
    expect(boardLine({ status: "running" }, { looks: ONE, picks: [] })).toBe("3 looks so far");
    expect(boardLine({ status: "starting" }, { looks: TWO, picks: [] })).toBe("Round 2, 2 looks so far");
  });

  it('reads "Showing you N looks" once the thread has stopped: the newest round alone', () => {
    expect(boardLine({ status: "idle" }, { looks: ONE, picks: [] })).toBe("Showing you 3 looks");
    expect(boardLine({ status: "idle" }, { looks: TWO, picks: [] })).toBe("Showing you 2 looks");
    expect(boardLine({ status: "waiting" }, { looks: ONE.slice(0, 1), picks: [] })).toBe("Showing you 1 look");
  });

  it("names the picked look once he has picked from the newest round, and shows again when a new round follows a pick", () => {
    expect(boardLine({ status: "idle" }, { looks: ONE, picks: [{ lookId: "b", threadId: "t", at: 1 }] })).toBe("Picked B");
    expect(
      boardLine(
        { status: "idle" },
        {
          looks: ONE,
          picks: [
            { lookId: "c", threadId: "t2", at: 2 },
            { lookId: "a", threadId: "t1", at: 1 },
          ],
        },
      ),
    ).toBe("Picked A and C");
    // A pick from an earlier round: the newest round is still being shown.
    expect(boardLine({ status: "idle" }, { looks: TWO, picks: [{ lookId: "b", threadId: "t", at: 1 }] })).toBe("Showing you 2 looks");
    // Watching the dev server it left running, with no subagent out: it is showing them.
    expect(boardLine({ status: "watching", background: { agents: [] } }, { looks: ONE, picks: [] })).toBe("Showing you 3 looks");
    expect(boardLine({ status: "watching", background: { agents: ["s1"] } }, { looks: ONE, picks: [] })).toBe("3 looks so far");
  });
});

describe("compare", () => {
  it("opens on the first two looks in the strip's order, across rounds", () => {
    expect(compareStart(ONE)).toEqual(["a", "b"]);
    expect(compareStart(TWO)).toEqual(["d", "e"]);
    expect(compareStart([look("a")])).toEqual(["a"]);
    // A newest round of one look pairs with the first of the round before.
    expect(compareStart([...ONE, look("d", 2)])).toEqual(["d", "a"]);
  });

  it("a press adds a look or takes it out; one always stays; past the most, the one chosen longest ago gives way", () => {
    expect(compareToggle(["a"], "b")).toEqual(["a", "b"]);
    expect(compareToggle(["a", "b"], "a")).toEqual(["b"]);
    expect(compareToggle(["a"], "a")).toEqual(["a"]);
    expect(COMPARE_MAX).toBe(4);
    expect(compareToggle(["a", "b", "c"], "d")).toEqual(["a", "b", "c", "d"]);
    expect(compareToggle(["a", "b", "c", "d"], "e")).toEqual(["b", "c", "d", "e"]);
  });

  it("shows the chosen looks in the order pinned, and starts over when none of them is left", () => {
    expect(compareShown(TWO, ["e", "a"]).map((l) => l.id)).toEqual(["a", "e"]);
    expect(compareShown(TWO, ["gone"]).map((l) => l.id)).toEqual(["d", "e"]);
  });
});
