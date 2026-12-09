import { describe, expect, it } from "vitest";
import { NOT_UNDONE } from "@shared/work";
import { resultLines, undoneWord, undoToastWords } from "./results";

/** A Result's Undo in one word: what it left as it was says so, on the row and in the toast. */
describe("undoneWord", () => {
  it("is Partly undone for an undone row whose words end with what was left", () => {
    expect(undoneWord({ undoneAt: 5, summary: `Moved 2 things in General${NOT_UNDONE}B.txt changed since, so it was left as it is.` })).toBe("Partly undone");
    expect(undoneWord({ undoneAt: 5, summary: "Moved 2 things in General" })).toBe("Undone");
    // Not undone at all: the words alone say nothing of an Undo.
    expect(undoneWord({ undoneAt: null, summary: `x${NOT_UNDONE}y` })).toBeNull();
    // Put back in part, its Undo kept for what a name taken since refused.
    expect(undoneWord({ undoneAt: null, summary: `Moved 2 things${NOT_UNDONE}B.txt: A file named "B.txt" is already there.`, ref: { batch: ["a"], partly: true } })).toBe("Partly undone");
  });

  it("reads the host's mark when the row's words do not carry what was left (Sol R3-S7)", () => {
    expect(undoneWord({ undoneAt: 5, summary: "Moved 12 things in General", ref: { notUndone: true } })).toBe("Partly undone");
    expect(undoneWord({ undoneAt: 5, summary: "Moved 12 things in General", ref: { notUndone: false } })).toBe("Undone");
  });

  it("is Not undone when the host says nothing went back, kept for a retry or undone (Sol R6-S7)", () => {
    const left = `Moved A.txt${NOT_UNDONE}A.txt: A file named "A.txt" is already there.`;
    expect(undoneWord({ undoneAt: null, summary: left, ref: { notUndone: true, partly: true, went: false } })).toBe("Not undone");
    expect(undoneWord({ undoneAt: 5, summary: left, ref: { notUndone: true, went: false } })).toBe("Not undone");
    expect(undoneWord({ undoneAt: null, summary: left, ref: { notUndone: true, partly: true, went: true } })).toBe("Partly undone");
  });

  it("the thread row and its toast carry the word with the row's own reason, never the whole old summary (Sol R10-S2)", () => {
    const reason = "It is not known whether A.txt went back, so nothing more was done to it.";
    const row = { undoneAt: null, summary: `Moved A.txt${NOT_UNDONE}${reason}`, ref: { notUndone: true, partly: true, went: false, unresolved: true } };
    expect(resultLines(row)).toEqual({ title: "Moved A.txt", line: `Undo unconfirmed: ${reason}` });
    expect(undoToastWords(row)).toBe(`Undo unconfirmed: ${reason}`);
    // An undone row's line is the bare reason (the stamp carries the word); a clean one has no line.
    expect(resultLines({ undoneAt: 5, summary: `Moved A.txt${NOT_UNDONE}B.txt stayed.`, ref: { notUndone: true } })).toEqual({ title: "Moved A.txt", line: "B.txt stayed." });
    expect(resultLines({ undoneAt: 5, summary: "Moved A.txt" })).toEqual({ title: "Moved A.txt", line: null });
    expect(undoToastWords({ undoneAt: 5, summary: "Moved A.txt" })).toBe("Undone: Moved A.txt");
  });

  it("is Undo unconfirmed while no writer has confirmed anything and the outcome is unknown, never a claim either way (Sol R9-S5)", () => {
    const left = `Moved A.txt${NOT_UNDONE}It is not known whether A.txt went back, so nothing more was done to it.`;
    expect(undoneWord({ undoneAt: null, summary: left, ref: { notUndone: true, partly: true, went: false, unresolved: true } })).toBe("Undo unconfirmed");
    // Something did go back beside the unknown part: confirmed progress keeps its word.
    expect(undoneWord({ undoneAt: null, summary: left, ref: { notUndone: true, partly: true, went: true, unresolved: true } })).toBe("Partly undone");
    // A resolved row is untouched by the mark's absence.
    expect(undoneWord({ undoneAt: null, summary: left, ref: { notUndone: true, partly: true, went: false } })).toBe("Not undone");
  });
});
