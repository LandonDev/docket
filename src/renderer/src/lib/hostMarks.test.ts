import { describe, expect, it } from "vitest";
import { defaultColors, hashedColorIndex, hostMarkLook, rosterOf } from "./hostMarks";
import { hisMarks } from "./hostFacts";
import { TAB_GROUP_COLORS } from "./tabGroups";

describe("defaultColors", () => {
  it("gives up to eight computers eight colours, never the grey, each keeping its hashed one where it is free", () => {
    const ids = ["env_box", "env_mbp14", "env_mbp16", "env_mini", "env_gaming", "env_purdue", "env_vm", "env_x"];
    const colors = defaultColors(ids);
    expect(new Set(colors.values()).size).toBe(8);
    expect([...colors.values()].every((i) => i >= 1 && i < TAB_GROUP_COLORS.length)).toBe(true);
    expect(colors.get("env_box")).toBe(hashedColorIndex("env_box"));
  });

  it("moves only a computer that meets another when one joins", () => {
    const before = defaultColors(["env_a", "env_b", "env_c"]);
    const after = defaultColors(["env_a", "env_b", "env_c", "env_d"]);
    for (const id of ["env_a", "env_b", "env_c"]) expect(after.get(id)).toBe(before.get(id));
  });
});

describe("rosterOf", () => {
  it("lists his whole order, a computer away included, then every other computer the window knows by id", () => {
    const s = {
      orders: { env_box: ["env_mini", "env_away", "env_box"] },
      ids: { local: "env_mbp", env_box: "env_box" },
      rows: { env_box: { env_mini: {}, env_pc: {} } },
    } as unknown as Parameters<typeof rosterOf>[0];
    expect(rosterOf(s)).toEqual(["env_mini", "env_away", "env_box", "env_mbp", "env_pc"]);
  });
});

describe("hostMarkLook", () => {
  it("takes his colour and symbol, and the default for a part he did not pick or a newer Docket's", () => {
    expect(hostMarkLook("env_a", { color: 2, symbol: "ghost" }, 5)).toEqual({ color: TAB_GROUP_COLORS[2], colorIndex: 2, customColor: null, symbol: "ghost" });
    expect(hostMarkLook("env_a", { color: "#12ab9f" }, 5).customColor).toBe("#12ab9f");
    // An index past the palette, or a mascot this Docket does not draw: the default.
    expect(hostMarkLook("env_a", { color: 40, symbol: "dragon" }, 5)).toEqual({ color: TAB_GROUP_COLORS[5], colorIndex: 5, customColor: null, symbol: null });
  });

  it("draws no colour while the computer's own id is not known", () => {
    expect(hostMarkLook(null, undefined).color).toBeNull();
  });
});

describe("hisMarks", () => {
  it("reads a linked computer's marks (the box's) before this one's own", () => {
    expect(hisMarks({ local: { a: { color: 1 } }, env_box: { a: { color: 2 } } })).toEqual({ a: { color: 2 } });
    expect(hisMarks({ local: { a: { color: 1 } } })).toEqual({ a: { color: 1 } });
    expect(hisMarks({})).toEqual({});
  });
});
