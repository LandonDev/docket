import { describe, expect, it } from "vitest";
import { dropReason, dropStale, hostStamp, KEPT_HIDDEN_MS, nextExpiry, showPlace, type KeptPlace, type KeptWorld } from "./keptPlaces";

const place = (key: string, over: Partial<KeptPlace> = {}): Omit<KeptPlace, "hiddenAt"> => ({ key, workspaceId: key.split(":")[0]!, environmentId: "box", sector: "cosmic", stamp: "k|a,b", ...over });
const world = (over: Partial<KeptWorld> = {}): KeptWorld => ({
  now: 1_000,
  workspaces: new Map([
    ["w1", { environmentId: "box", sector: "cosmic" }],
    ["w2", { environmentId: "box", sector: "cosmic" }],
  ]),
  workHosts: new Set(["box"]),
  stamps: new Map([["box", "k|a,b"]]),
  ...over,
});

describe("showPlace", () => {
  it("puts the shown place first and hides the one before from now", () => {
    let list = showPlace([], place("w1:mail"), 10);
    list = showPlace(list, place("w1:tasks"), 20);
    expect(list.map((p) => [p.key, p.hiddenAt])).toEqual([
      ["w1:tasks", null],
      ["w1:mail", 20],
    ]);
  });

  it("keeps the shown place and two more, the least recently shown out first", () => {
    let list: KeptPlace[] = [];
    for (const [i, key] of ["w1:mail", "w1:tasks", "w1:agenda", "w2:mail"].entries()) list = showPlace(list, place(key), i);
    expect(list.map((p) => p.key)).toEqual(["w2:mail", "w1:agenda", "w1:tasks"]);
    // A return moves it to the front again, and keeps the time each other place was left.
    list = showPlace(list, place("w1:tasks"), 9);
    expect(list.map((p) => [p.key, p.hiddenAt])).toEqual([
      ["w1:tasks", null],
      ["w2:mail", 9],
      ["w1:agenda", 3],
    ]);
  });

  it("hides the shown place when nothing is shown, and keeps it", () => {
    const list = showPlace(showPlace([], place("w1:mail"), 1), null, 5);
    expect(list).toEqual([{ ...place("w1:mail"), hiddenAt: 5 }]);
  });

  it("a bound of two keeps one more than the shown", () => {
    let list: KeptPlace[] = [];
    for (const key of ["a:1", "a:2", "a:3"]) list = showPlace(list, place(key), 0, 2);
    expect(list.map((p) => p.key)).toEqual(["a:3", "a:2"]);
  });
});

describe("dropReason", () => {
  const hidden = (at: number, over: Partial<KeptPlace> = {}): KeptPlace => ({ ...place("w1:mail"), hiddenAt: at, ...over });

  it("drops a place hidden 15 minutes, never the shown one for time", () => {
    expect(dropReason(hidden(0), world({ now: KEPT_HIDDEN_MS - 1 }))).toBeNull();
    expect(dropReason(hidden(0), world({ now: KEPT_HIDDEN_MS }))).toBe("hidden");
    expect(dropReason({ ...hidden(0), hiddenAt: null }, world({ now: KEPT_HIDDEN_MS * 4 }))).toBeNull();
  });

  it("drops a place whose workspace is removed or linked again", () => {
    expect(dropReason(hidden(900), world({ workspaces: new Map() }))).toBe("removed");
    expect(dropReason(hidden(900), world({ workspaces: new Map([["w1", { environmentId: "box", sector: "hypixel" }]]) }))).toBe("relinked");
    expect(dropReason(hidden(900), world({ workspaces: new Map([["w1", { environmentId: "mac", sector: "cosmic" }]]) }))).toBe("relinked");
    // A catalog not loaded yet drops nothing.
    expect(dropReason(hidden(900), world({ workspaces: null }))).toBeNull();
  });

  it("drops a place on a host whose Work is off", () => {
    expect(dropReason(hidden(900), world({ workHosts: new Set() }))).toBe("work-off");
    // A column of the home has no Work host to judge.
    expect(dropReason(hidden(900), world({ workHosts: null }))).toBeNull();
  });

  it("drops a place when its host's key or capabilities change, or it refuses the key", () => {
    expect(dropReason(hidden(900), world({ stamps: new Map([["box", "k|a"]]) }))).toBe("host-changed");
    expect(dropReason(hidden(900), world({ stamps: new Map([["box", "refused"]]) }))).toBe("host-changed");
    // A host between hellos (reconnecting) is not known to have changed.
    expect(dropReason(hidden(900), world({ stamps: new Map([["box", null]]) }))).toBeNull();
    expect(dropReason(hidden(900, { stamp: null }), world({ stamps: new Map([["box", "k|a"]]) }))).toBeNull();
  });
});

describe("dropStale", () => {
  it("returns the same list when nothing goes", () => {
    const list = showPlace([], place("w1:mail"), 0);
    expect(dropStale(list, world())).toBe(list);
  });

  it("drops only the places that must go", () => {
    const list = showPlace(showPlace([], place("w2:mail"), 0), place("w1:mail"), 1);
    expect(dropStale(list, world({ workspaces: new Map([["w1", { environmentId: "box", sector: "cosmic" }]]) })).map((p) => p.key)).toEqual(["w1:mail"]);
  });
});

describe("hostStamp and nextExpiry", () => {
  it("stamps a host by its key and sorted capabilities", () => {
    expect(hostStamp({ transport: "open", lastHello: { key: { id: "k" }, caps: ["b", "a"] } })).toBe("k|a,b");
    expect(hostStamp({ transport: "unauthorized", lastHello: null })).toBe("refused");
    expect(hostStamp({ transport: "reconnecting", lastHello: null })).toBeNull();
    expect(hostStamp(null)).toBeNull();
  });

  it("names the first hidden place's end", () => {
    expect(nextExpiry(showPlace([], place("a:1"), 0))).toBeNull();
    const list = showPlace(showPlace(showPlace([], place("a:1"), 0), place("a:2"), 10), place("a:3"), 20);
    expect(nextExpiry(list)).toBe(10 + KEPT_HIDDEN_MS);
  });
});
