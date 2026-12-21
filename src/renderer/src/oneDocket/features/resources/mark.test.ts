/**
 * What a master's Resources hold unseen (mark.tsx), as rules: how the hosts' answer moves the record and the seen
 * mark, what counts as unseen, and what makes the tab ask again.
 */
import { describe, expect, it } from "vitest";
import { batchKey, hostsOf, newestMade, takeNewest, unseenResource } from "./mark";

const NONE = { newest: null, seenTo: null, newer: 0 };

describe("a master's unseen resources", () => {
  it("starts seen: the first answer with no mark kept raises nothing, and keeps how far he is", () => {
    const { news, keep } = takeNewest(NONE, null, 100, false);
    expect(news).toEqual({ newest: 100, seenTo: 100, newer: 0 });
    expect(keep).toBe(100);
    expect(unseenResource(news)).toBe(false);
  });

  it("is unseen once a resource is made after his mark, and seen again when he has the face before him", () => {
    const first = takeNewest(NONE, null, 100, false).news;
    const made = takeNewest(first, 100, 200, false);
    expect(made.keep).toBeNull();
    expect(unseenResource(made.news)).toBe(true);
    const opened = takeNewest(made.news, 100, 200, true);
    expect(opened.keep).toBe(200);
    expect(unseenResource(opened.news)).toBe(false);
  });

  it("calls a resource made while he looks seen, and counts it once for the face's re-read", () => {
    const first = takeNewest(NONE, null, 100, true).news;
    const made = takeNewest(first, 100, 300, true);
    expect(made.news).toEqual({ newest: 300, seenTo: 300, newer: 1 });
    expect(made.keep).toBe(300);
    // The same answer again counts nothing more.
    expect(takeNewest(made.news, 300, 300, true).news.newer).toBe(1);
  });

  it("holds across a restart: the kept mark stands in for what the window forgot", () => {
    const after = takeNewest(NONE, 300, 400, false);
    expect(after.keep).toBeNull();
    expect(unseenResource(after.news)).toBe(true);
    expect(unseenResource(takeNewest(NONE, 300, 300, false).news)).toBe(false);
  });

  it("says nothing before the hosts answered, and nothing for a master that holds nothing", () => {
    expect(unseenResource(NONE)).toBe(false);
    const empty = takeNewest(NONE, null, 0, false).news;
    expect(unseenResource(empty)).toBe(false);
    // Its first resource, later, is new.
    expect(unseenResource(takeNewest(empty, 0, 50, false).news)).toBe(true);
  });

  it("never moves the mark back: an answer that names less (a resource moved to the trash) leaves him where he was", () => {
    const seen = takeNewest(NONE, null, 200, true).news;
    const less = takeNewest(seen, 200, 100, false);
    expect(less.news).toEqual({ newest: 200, seenTo: 200, newer: 0 });
    expect(less.keep).toBeNull();
  });

  it("reads the newest by when it was made, not when it last changed, and passes over one he has opened", () => {
    expect(newestMade([{ madeAt: 5 }, { madeAt: 9 }, { madeAt: 2 }])).toBe(9);
    expect(newestMade([])).toBe(0);
    expect(newestMade([{ madeAt: 5, seen: false }, { madeAt: 9, seen: true }])).toBe(5);
  });

  it("asks again when a thread of the batch starts or ends a turn, and names each computer once", () => {
    const metas = [
      { id: "m1", environmentId: "box", status: "watching" },
      { id: "t1", masterId: "m1", environmentId: "box", status: "running" },
      { id: "t2", masterId: "m1", environmentId: "mac", status: "idle" },
      { id: "other", masterId: "m2", environmentId: "pc", status: "running" },
    ];
    const key = batchKey(metas, "m1");
    expect(hostsOf(key).sort()).toEqual(["box", "mac"]);
    expect(batchKey(metas.map((m) => (m.id === "t1" ? { ...m, status: "idle" } : m)), "m1")).not.toBe(key);
    // Another master's thread changes nothing here.
    expect(batchKey(metas.map((m) => (m.id === "other" ? { ...m, status: "idle" } : m)), "m1")).toBe(key);
    expect(hostsOf("")).toEqual([]);
  });
});
