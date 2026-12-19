import { describe, expect, it } from "vitest";
import { judgmentComplete } from "@shared/modelTests";
import { EMPTY_JUDGMENT, clear, keyMove, markOf, ordinal, rank, step, tied, unusable } from "./judgeKeys";

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => keyMove({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra }, 4);

describe("judging a test", () => {
  it("ranks a letter, and the same rank again takes it off", () => {
    const once = rank(EMPTY_JUDGMENT, "B", 1);
    expect(markOf(once, "B")).toEqual({ rank: 1 });
    expect(markOf(rank(once, "B", 1), "B")).toBeNull();
    expect(markOf(rank(once, "B", 2), "B")).toEqual({ rank: 2 });
  });

  it("allows ties: two letters on one rank", () => {
    const j = rank(rank(EMPTY_JUDGMENT, "A", 1), "C", 1);
    expect(tied(j, "A")).toBe(true);
    expect(tied(j, "C")).toBe(true);
    expect(tied(rank(j, "C", 2), "A")).toBe(false);
  });

  it("marks a letter unusable in place of a rank, and back", () => {
    const ranked = rank(EMPTY_JUDGMENT, "D", 3);
    const marked = unusable(ranked, "D");
    expect(markOf(marked, "D")).toBe("unusable");
    expect(marked.ranks.D).toBeUndefined();
    expect(markOf(unusable(marked, "D"), "D")).toBeNull();
    expect(markOf(rank(marked, "D", 2), "D")).toEqual({ rank: 2 });
    expect(markOf(clear(marked, "D"), "D")).toBeNull();
  });

  it("keeps a part-done judgement whole: other letters and the reason stay", () => {
    const j = { ...rank(EMPTY_JUDGMENT, "A", 2), reason: "A explains too much." };
    const next = rank(j, "C", 1);
    expect(next).toMatchObject({ ranks: { A: 2, C: 1 }, reason: "A explains too much." });
    expect(judgmentComplete(next, ["A", "B", "C"])).toBe(false);
    expect(judgmentComplete(unusable(next, "B"), ["A", "B", "C"])).toBe(true);
  });

  it("maps the table's keys", () => {
    expect(key("ArrowRight")).toEqual({ move: "letter", by: 1 });
    expect(key("ArrowUp")).toEqual({ move: "test", by: -1 });
    expect(key("3")).toEqual({ rank: 3 });
    expect(key("5")).toBeNull();
    expect(key("x")).toEqual({ unusable: true });
    expect(key("Backspace")).toEqual({ clear: true });
    expect(key("r")).toEqual({ reason: true });
    expect(key("Enter")).toEqual({ reveal: true });
    expect(key("2", { metaKey: true })).toBeNull();
  });

  it("steps through a list and stops at its ends", () => {
    expect(step(0, -1, 4)).toBe(0);
    expect(step(3, 1, 4)).toBe(3);
    expect(step(1, 1, 4)).toBe(2);
    expect(ordinal(1)).toBe("1st");
    expect(ordinal(4)).toBe("4th");
  });
});
