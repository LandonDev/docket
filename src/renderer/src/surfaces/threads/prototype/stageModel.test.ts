import { describe, expect, it } from "vitest";
import type { Look, LookNote, LooksDoc } from "@shared/looks";
import { GRID, chosenOf, liveMode, lookFacts, noteFacts, numberedNotes, pinsFor, roundFacts, scaleWords, sendNotesWords, stepLook, stripOrder, themedAddress } from "./stageModel";

const look = (id: string, round = 1): Look => ({ id, round, title: `Look ${id}`, note: "n", at: 1 });
const ONE = [look("a"), look("b"), look("c")];
const TWO = [...ONE, look("d", 2), look("e", 2)];
const note = (id: string, lookId: string, over: Partial<LookNote> = {}): LookNote => ({ id, lookId, text: `${id} text`, at: 1, ...over });

describe("the strip's order", () => {
  it("lists the rounds newest first, each in the order pinned", () => {
    expect(stripOrder(TWO).map((l) => l.id)).toEqual(["d", "e", "a", "b", "c"]);
    expect(stripOrder([])).toEqual([]);
  });

  it("a step moves along that order and stops at the ends", () => {
    expect(stepLook(TWO, "e", 1)).toBe("a");
    expect(stepLook(TWO, "a", -1)).toBe("e");
    expect(stepLook(TWO, "d", -1)).toBe("d");
    expect(stepLook(TWO, "c", 1)).toBe("c");
    // A look that is gone steps to the first.
    expect(stepLook(TWO, "gone", 1)).toBe("d");
    expect(stepLook([], "gone", 1)).toBe("gone");
  });
});

describe("the mode with only looks that still exist (liveMode)", () => {
  it("keeps the grid, and a look that is there", () => {
    expect(liveMode(GRID, ONE)).toBe(GRID);
    const one = { kind: "one" as const, id: "b" };
    expect(liveMode(one, ONE)).toBe(one);
  });

  it("drops to the grid when the one look is gone", () => {
    expect(liveMode({ kind: "one", id: "gone" }, ONE)).toBe(GRID);
  });

  it("keeps compare's looks that are left, and the grid when none is", () => {
    const all = { kind: "compare" as const, ids: ["a", "b"] };
    expect(liveMode(all, ONE)).toBe(all);
    expect(liveMode({ kind: "compare", ids: ["a", "gone"] }, ONE)).toEqual({ kind: "compare", ids: ["a"] });
    expect(liveMode({ kind: "compare", ids: ["gone"] }, ONE)).toBe(GRID);
  });

  it("keeps the look compare was opened from", () => {
    expect(liveMode({ kind: "compare", ids: ["a", "gone"], from: "a" }, ONE)).toEqual({ kind: "compare", ids: ["a"], from: "a" });
    const kept = { kind: "compare" as const, ids: ["a", "b"], from: "b" };
    expect(liveMode(kept, ONE)).toBe(kept);
  });
});

describe("the scale's words", () => {
  it("says its scale as a whole percent", () => {
    expect(scaleWords(0.624)).toBe("62%");
    expect(scaleWords(1)).toBe("100%");
  });
});

describe("a theme's address (themedAddress)", () => {
  it("is the look's own with no query", () => {
    expect(themedAddress("http://localhost:5199/a?x=1", { query: undefined })).toBe("http://localhost:5199/a?x=1");
    expect(themedAddress("http://localhost:5199/a", undefined)).toBe("http://localhost:5199/a");
  });

  it("lays the query over the address's own, keeping the rest and its hash", () => {
    expect(themedAddress("http://localhost:5199/a", { query: "theme=dark" })).toBe("http://localhost:5199/a?theme=dark");
    expect(themedAddress("http://localhost:5199/a?x=1&theme=light#top", { query: "theme=dark&mode=y" })).toBe("http://localhost:5199/a?x=1&theme=dark&mode=y#top");
  });

  it("returns an address it cannot read as it is", () => {
    expect(themedAddress("not a url", { query: "theme=dark" })).toBe("not a url");
  });
});

describe("the size or theme chosen (chosenOf)", () => {
  const all = [{ name: "Desktop" }, { name: "Phone" }];
  it("finds it by name, else the first", () => {
    expect(chosenOf(all, "Phone")).toBe(all[1]);
    expect(chosenOf(all, null)).toBe(all[0]);
    expect(chosenOf(all, "Tablet")).toBe(all[0]);
  });
});

describe("what a look and a round say of themselves", () => {
  it("a look: its round past the first, and nothing else", () => {
    expect(lookFacts({ looks: ONE, picks: [] }, ONE[1])).toBe("");
    const two: LooksDoc = { looks: TWO, picks: [{ lookId: "e", threadId: "t", at: 1 }] };
    expect(lookFacts(two, TWO[1])).toBe("round 1");
    // Picked is the edge's to say, not the line's.
    expect(lookFacts(two, TWO[4])).toBe("round 2");
  });

  it("a round: its count, and the letters he picked from it", () => {
    expect(roundFacts({ looks: TWO, picks: [] }, 1)).toBe("3 looks");
    expect(roundFacts({ looks: [look("a")], picks: [] }, 1)).toBe("1 look");
    expect(roundFacts({ looks: TWO, picks: [{ lookId: "b", threadId: "t", at: 1 }] }, 1)).toBe("3 looks, picked B");
    const picks = [
      { lookId: "c", threadId: "t", at: 1 },
      { lookId: "a", threadId: "u", at: 2 },
      { lookId: "b", threadId: "v", at: 3 },
    ];
    expect(roundFacts({ looks: TWO, picks }, 1)).toBe("3 looks, picked A, B and C");
    // A pick in another round is not this round's.
    expect(roundFacts({ looks: TWO, picks }, 2)).toBe("2 looks");
  });

  it("the newest round says only its count, whatever was picked from it", () => {
    const picks = [{ lookId: "d", threadId: "t", at: 1 }];
    expect(roundFacts({ looks: TWO, picks }, 2)).toBe("2 looks, picked A");
    expect(roundFacts({ looks: TWO, picks }, 2, true)).toBe("2 looks");
    expect(roundFacts({ looks: TWO, picks: [{ lookId: "b", threadId: "t", at: 1 }] }, 1, false)).toBe("3 looks, picked B");
  });
});

describe("his notes", () => {
  const notes = [note("n1", "a"), note("n2", "b", { point: { x: 0.1, y: 0.2 }, rev: "r1" }), note("n3", "a", { point: { x: 0.5, y: 0.5 }, size: "Phone", theme: "Dark", rev: "r1" }), note("n4", "a", { point: { x: 0.3, y: 0.3 }, rev: "r1" })];

  it("numbers each look's notes in the order written, from 1", () => {
    expect(numberedNotes({ notes }, "a").map(({ note: n, number }) => [n.id, number])).toEqual([
      ["n1", 1],
      ["n3", 2],
      ["n4", 3],
    ]);
    expect(numberedNotes({ notes }, "c")).toEqual([]);
    expect(numberedNotes(undefined, "a")).toEqual([]);
    expect(numberedNotes({}, "a")).toEqual([]);
  });

  it("draws a pointed note as a pin only in the view it was made in: size and theme live, no size on the picture", () => {
    const on = numberedNotes({ notes }, "a");
    // On the picture: the pointed notes made with no size.
    expect(pinsFor(on, { size: "Desktop", theme: "Light", live: false, rev: "r1" }).map(({ note: n }) => n.id)).toEqual(["n4"]);
    // Live: the notes made at that size and in that theme.
    expect(pinsFor(on, { size: "Phone", theme: "Dark", live: true, rev: "r1" }).map(({ note: n }) => n.id)).toEqual(["n3"]);
    expect(pinsFor(on, { size: "Phone", theme: "Light", live: true, rev: "r1" })).toEqual([]);
    expect(pinsFor(on, { size: "Desktop", theme: "Dark", live: true, rev: "r1" })).toEqual([]);
    // The pin keeps the number its note wears in the list.
    expect(pinsFor(on, { size: "Phone", theme: "Dark", live: true, rev: "r1" })[0].number).toBe(2);
  });

  it("draws no pin for a point placed on a picture the look has since replaced, nor for one kept before points had a revision (I R4-S5)", () => {
    const on = numberedNotes({ notes: [note("old", "a", { point: { x: 0.3, y: 0.3 }, rev: "r1" }), note("now", "a", { point: { x: 0.6, y: 0.6 }, rev: "r2" }), note("legacy", "a", { point: { x: 0.2, y: 0.2 } })] }, "a");
    expect(pinsFor(on, { size: "Desktop", theme: "Light", live: false, rev: "r2" }).map(({ note: n }) => n.id)).toEqual(["now"]);
    expect(pinsFor(on, { size: "Desktop", theme: "Light", live: false, rev: "r1" }).map(({ note: n }) => n.id)).toEqual(["old"]);
  });

  it("names Send by its count", () => {
    expect(sendNotesWords(1)).toBe("Send note");
    expect(sendNotesWords(3)).toBe("Send 3 notes");
  });

  it("says where a note was made: what is there, the view, and that it was sent, from a capital", () => {
    expect(noteFacts(note("n", "a"))).toBe("");
    expect(noteFacts(note("n", "a", { point: { x: 0.1, y: 0.1, what: 'the button "Save"' }, size: "Phone", theme: "Dark", sentAt: 5 }))).toBe('The button "Save", Phone, Dark, sent');
    expect(noteFacts(note("n", "a", { size: "Desktop" }))).toBe("Desktop");
    expect(noteFacts(note("n", "a", { sentAt: 0 }))).toBe("Sent");
    // A point placed on the picture before the look was pinned again says so; one on this picture, or no point, does not.
    const pointed = note("n", "a", { point: { x: 0.1, y: 0.1, what: 'the button "Save"' }, rev: "r1" });
    expect(noteFacts(pointed, { rev: "r2" })).toBe('Earlier picture, the button "Save"');
    expect(noteFacts(pointed, { rev: "r1" })).toBe('The button "Save"');
    expect(noteFacts(note("n", "a", { rev: "r1" }), { rev: "r2" })).toBe("");
  });
});
