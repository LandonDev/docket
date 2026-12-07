import { describe, expect, it } from "vitest";
import type { Look, ThreadLooks } from "@shared/looks";
import { looksIn, placeRows, roundsWords, type PlaceThread } from "./placeModel";

const look = (id: string, round: number, at: number): Look => ({ id, round, title: `Look ${id}`, note: "n", at });
const thread = (id: string, over: Partial<PlaceThread> = {}): PlaceThread => ({ id, environmentId: "box", title: `Thread ${id}`, threadType: "prototype", projectId: "p1", status: "idle", ...over });

const DOCS: Record<string, ThreadLooks> = {
  old: { sessionId: "old", looks: [look("a", 1, 10), look("b", 1, 20)], picks: [{ lookId: "b", threadId: "build-b", at: 30 }] },
  new: { sessionId: "new", looks: [look("c", 1, 15), look("d", 2, 50), look("e", 2, 40)], picks: [] },
  none: { sessionId: "none", looks: [], picks: [] },
};
const docOf = (t: PlaceThread) => DOCS[t.id] ?? DOCS[t.id.replace(/-.*/, "")];

describe("the Prototypes place's rows (placeRows)", () => {
  it("lists only root prototype threads of the given projects that have looks, the one with the newest look first", () => {
    const threads = [
      thread("old"),
      thread("new", { projectId: "p2" }),
      thread("none"),
      thread("old-chat", { threadType: "chat" }),
      thread("old-sub", { parentId: "root" }),
      thread("old-elsewhere", { projectId: "p9" }),
      thread("old-loose", { projectId: null }),
      thread("unread"),
    ];
    const rows = placeRows(threads, docOf, new Set(["p1", "p2"]));
    expect(rows.map((row) => row.thread.id)).toEqual(["new", "old"]);
    expect(rows.map((row) => row.at)).toEqual([50, 20]);
  });

  it("says each row's state, its rounds, its builds and who it is from", () => {
    const titles: Record<string, string> = { m1: "Menu master", u1: "Landon's chat" };
    const rows = placeRows([thread("old", { masterId: "m1", startedBy: "u1" }), thread("new", { status: "running", startedBy: "u1" })], docOf, new Set(["p1"]), (id) => titles[id] ?? null);
    const [newest, older] = rows;
    expect(newest).toMatchObject({ line: "Round 2, 2 looks so far", rounds: 2, builds: [], from: "Landon's chat" });
    expect(older).toMatchObject({ line: "Picked B", rounds: 1, builds: [{ lookId: "b", threadId: "build-b" }], from: "Menu master" });
    expect(newest.doc).toBe(DOCS.new);
  });

  it("from is null when no title is known", () => {
    expect(placeRows([thread("old", { startedBy: "x" })], docOf, new Set(["p1"]))[0].from).toBeNull();
    expect(placeRows([thread("old")], docOf, new Set(["p1"]), () => "never asked")[0].from).toBe("never asked");
  });

  it("two rows whose newest looks are at once keep one order", () => {
    const same: Record<string, ThreadLooks> = { x: { sessionId: "x", looks: [look("a", 1, 5)], picks: [] }, y: { sessionId: "y", looks: [look("b", 1, 5)], picks: [] } };
    expect(placeRows([thread("y"), thread("x")], (t) => same[t.id], new Set(["p1"])).map((row) => row.thread.id)).toEqual(["x", "y"]);
  });
});

describe("a row's words", () => {
  it("names the rounds only past the first", () => {
    expect(roundsWords(1)).toBe("");
    expect(roundsWords(0)).toBe("");
    expect(roundsWords(3)).toBe("3 rounds");
  });

  it("counts the looks across the rounds", () => {
    expect(looksIn(DOCS.new)).toBe(3);
    expect(looksIn(DOCS.none)).toBe(0);
  });
});
