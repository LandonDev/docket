import { describe, expect, it } from "vitest";
import { agentOf, writtenRanges } from "./agentMarks";

/** Who made an op, and the cells it wrote, as a sheet's grid marks an agent's work. */

const set = (sheet: string, cells: Record<number, Record<number, unknown>>) => ({ id: "sheet.mutation.set-range-values", params: { unitId: "book", subUnitId: sheet, cellValue: cells } });

describe("an op's maker", () => {
  it("is an agent's thread only for an agent's principal", () => {
    expect(agentOf("agent:env_box:kid-1")).toBe("kid-1");
    expect(agentOf("owner")).toBeNull();
    expect(agentOf("person:dana")).toBeNull();
    expect(agentOf("lifeos:bot")).toBeNull();
  });
});

describe("the cells an op wrote", () => {
  it("are one box a mutation, on its tab", () => {
    expect(writtenRanges([set("budget", { 4: { 3: { v: 50 } }, 6: { 1: { v: 2 }, 5: { v: 3 } } }), set("quotes", { 0: { 0: { v: "x" } } })])).toEqual([
      { sheet: "budget", startRow: 4, endRow: 6, startColumn: 1, endColumn: 5 },
      { sheet: "quotes", startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
    ]);
  });

  it("are none for a change with no cells of its own: a row put in, a rule, an empty write", () => {
    expect(writtenRanges([{ id: "sheet.mutation.insert-row", params: { subUnitId: "budget" } }, { id: "tempcode.sheet.rules", params: { subUnitId: "budget" } }, set("budget", {})])).toEqual([]);
  });
});
