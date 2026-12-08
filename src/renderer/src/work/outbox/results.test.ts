import { describe, expect, it } from "vitest";
import { NOT_UNDONE } from "@shared/work";
import { partlyUndone } from "./results";

/** A Result's Undo that left some things as they were says so: the row and the toast read "Partly undone". */
describe("partlyUndone", () => {
  it("is an undone row whose words end with what was left", () => {
    expect(partlyUndone({ undoneAt: 5, summary: `Moved 2 things in General${NOT_UNDONE}B.txt changed since, so it was left as it is.` })).toBe(true);
    expect(partlyUndone({ undoneAt: 5, summary: "Moved 2 things in General" })).toBe(false);
    // Not undone at all: the words alone say nothing of an Undo.
    expect(partlyUndone({ undoneAt: null, summary: `x${NOT_UNDONE}y` })).toBe(false);
    // Put back in part, its Undo kept for what a name taken since refused.
    expect(partlyUndone({ undoneAt: null, summary: `Moved 2 things${NOT_UNDONE}B.txt: A file named "B.txt" is already there.`, ref: { batch: ["a"], partly: true } })).toBe(true);
  });

  it("reads the host's mark when the row's words do not carry what was left (Sol R3-S7)", () => {
    expect(partlyUndone({ undoneAt: 5, summary: "Moved 12 things in General", ref: { notUndone: true } })).toBe(true);
    expect(partlyUndone({ undoneAt: 5, summary: "Moved 12 things in General", ref: { notUndone: false } })).toBe(false);
  });
});
