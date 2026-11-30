import { describe, expect, it } from "vitest";
import { hasRecord, type RecordRow } from "./record";

const ROWS: (RecordRow & { parentId: string | null })[] = [
  { id: "root", parentId: null },
  { id: "child", parentId: "root" },
  { id: "grand", parentId: "child" },
  { id: "code", parentId: null },
  { id: "codeChild", parentId: "code" },
];
const childrenOf = (rows: typeof ROWS) => (id: string) => rows.filter((row) => row.parentId === id);

describe("hasRecord", () => {
  it("holds when a child at any depth has things on its record, and not for an empty one", () => {
    expect(hasRecord("root", childrenOf(ROWS))).toBe(false);
    const empty = ROWS.map((row) => (row.id === "child" ? { ...row, working: { things: [] } } : row));
    expect(hasRecord("root", childrenOf(empty))).toBe(false);
    const deep = ROWS.map((row) => (row.id === "grand" ? { ...row, working: { things: [{}] } } : row));
    expect(hasRecord("root", childrenOf(deep))).toBe(true);
    expect(hasRecord("code", childrenOf(deep))).toBe(false);
  });
});
