import { describe, expect, it } from "vitest";
import { itMayLines, othersMayLines, watchWords, type Party } from "./permissions";

/** A computer's Permissions, said from `mayAct` (src/shared/computerKind.ts) and nothing else. */

const OTHERS: Party[] = [
  { name: "MacBook Pro", kind: "giver" },
  { name: "Gaming PC", kind: "own" },
  { name: "Studio PC", kind: "given" },
  { name: "PURDUE-LT", kind: "managed" },
  { name: "the box", kind: "box" },
];

describe("what a computer may do to the others", () => {
  it("an own computer: its own kind, and the box; nothing that waits for a switch not built", () => {
    expect(itMayLines("own", OTHERS)).toEqual([
      { who: "MacBook Pro", what: "sync it and read its threads" },
      {
        who: "Gaming PC",
        what: "rename it, update Docket, restart Docket, change its settings, set the version it runs, change its sync options, sync it, move threads to it, run threads or commands, open its dev sites, read its threads and answer its asks",
      },
      { who: "the box", what: "sync it, move threads to it, run threads or commands, open its dev sites and read its threads" },
    ]);
  });

  it("a given or managed computer, or an old full key: nothing", () => {
    expect(itMayLines("given", OTHERS)).toEqual([]);
    expect(itMayLines("managed", OTHERS)).toEqual([]);
    expect(itMayLines("admin", OTHERS)).toEqual([]);
  });

  it("groups the computers it may do the same to", () => {
    const lines = itMayLines("giver", [{ name: "Gaming PC", kind: "own" }, { name: "Mac mini", kind: "own" }]);
    expect(lines.map((l) => l.who)).toEqual(["Gaming PC and Mac mini"]);
  });
});

describe("what the others may do to it", () => {
  it("a managed computer: the giver's window and his phone only, and no own computer", () => {
    expect(othersMayLines("managed", OTHERS)).toEqual([{ who: "MacBook Pro and your phone", what: "rename it, update Docket, restart Docket, set the version it runs, change its sync options, answer its asks and answer its sudo and keychain asks" }]);
  });

  it("a given computer: an own computer may do nothing to it", () => {
    expect(othersMayLines("given", OTHERS).map((l) => l.who)).toEqual(["MacBook Pro and your phone"]);
  });

  it("an own computer: the giver, his phone and his other own computers", () => {
    expect(othersMayLines("own", OTHERS).map((l) => l.who)).toEqual(["MacBook Pro and your phone", "Gaming PC"]);
  });
});

it("says whether it may be watched: its own switch where its kind may be, else never", () => {
  expect(watchWords("own", "Mac mini")).toBe("Set on Mac mini itself, in Computer use");
  expect(watchWords("managed", "PURDUE-LT")).toBe("Never");
  expect(watchWords("giver", "MacBook Pro")).toBe("Set on MacBook Pro itself, in Computer use. Your own computers only once you turn them on there");
});
