import { describe, expect, it } from "vitest";
import { cellAt, consoleText, findCount, findHits, stepHit, type ConsoleLine } from "./runConsole";

const lines = (...texts: string[]): ConsoleLine[] => texts.map((text) => ({ text, wrapped: false }));

describe("findHits", () => {
  it("finds every place, top to bottom, letter case aside", () => {
    expect(findHits(lines(" ✓ a.test.ts", " ❯ gateway.test.ts (2 FAILED)", "   × failed to route, failed twice"), "failed")).toEqual([
      { row: 1, col: 22, endRow: 1, endCol: 28 },
      { row: 2, col: 5, endRow: 2, endCol: 11 },
      { row: 2, col: 22, endRow: 2, endCol: 28 },
    ]);
  });

  it("finds a word a wrap broke across two rows, and never one across two printed lines", () => {
    const wrapped: ConsoleLine[] = [
      { text: " ✓ src/surfaces/threads/Activity", wrapped: false },
      { text: "Section.dom.test.tsx (17 tests)", wrapped: true },
      { text: "Activity", wrapped: false },
      { text: "Section", wrapped: false },
    ];
    expect(findHits(wrapped, "ActivitySection")).toEqual([{ row: 0, col: 24, endRow: 1, endCol: 7 }]);
    // A match that ends at a row's last character ends on that row, not at the next one's start.
    expect(findHits(wrapped, "Activity")).toEqual([
      { row: 0, col: 24, endRow: 0, endCol: 32 },
      { row: 2, col: 0, endRow: 2, endCol: 8 },
    ]);
  });

  it("keeps its offsets true where lowering the case would change a line's length, letter case still aside", () => {
    // "İ" lowers to two units: it stays as printed, so the word after it is found where it stands, in any case.
    expect(findHits(lines("İ FAIL here"), "FAIL")).toEqual([{ row: 0, col: 2, endRow: 0, endCol: 6 }]);
    expect(findHits(lines("İ FAIL here"), "fail")).toEqual([{ row: 0, col: 2, endRow: 0, endCol: 6 }]);
    expect(findHits(lines("plain fail"), "FAIL")).toEqual([{ row: 0, col: 6, endRow: 0, endCol: 10 }]);
  });

  it("finds many matches in one long wrapped line, each on its own row", () => {
    const long: ConsoleLine[] = Array.from({ length: 300 }, (_, i) => ({ text: `{"ok":true,"n":${String(i).padStart(3, "0")}}`, wrapped: i > 0 }));
    const hits = findHits(long, "ok");
    expect(hits).toHaveLength(300);
    expect(hits[299]).toEqual({ row: 299, col: 2, endRow: 299, endCol: 4 });
  });

  it("finds none for no query or no match", () => {
    expect(findHits(lines("abc"), "")).toEqual([]);
    expect(findHits(lines("abc"), "x")).toEqual([]);
  });
});

describe("stepHit", () => {
  it("goes on and back round the ends", () => {
    expect(stepHit(3, 0, false)).toBe(1);
    expect(stepHit(3, 2, false)).toBe(0);
    expect(stepHit(3, 0, true)).toBe(2);
  });

  it("starts at the newest going back and the oldest going on, and nowhere with none", () => {
    expect(stepHit(3, -1, true)).toBe(2);
    expect(stepHit(3, -1, false)).toBe(0);
    expect(stepHit(0, -1, false)).toBe(-1);
  });
});

it("findCount says where the reader stands", () => {
  expect(findCount(17, 2, "x")).toBe("3 of 17");
  expect(findCount(0, -1, "x")).toBe("No matches");
  expect(findCount(4, -1, "x")).toBe("4 found");
  expect(findCount(0, -1, "")).toBe("");
});

it("consoleText joins a wrapped row to its line and drops the blank end", () => {
  expect(
    consoleText([
      { text: " ✓ src/renderer/src/surfaces/threads/Activity", wrapped: false },
      { text: "Section.dom.test.tsx (17 tests)", wrapped: true },
      { text: "done", wrapped: false },
      { text: "", wrapped: false },
      { text: "  ", wrapped: false },
    ]),
  ).toBe(" ✓ src/renderer/src/surfaces/threads/ActivitySection.dom.test.tsx (17 tests)\ndone");
});

it("cellAt turns a text offset into the cell it is drawn in, past wide characters", () => {
  const cell = (chars: string, width = 1) => ({ chars, width });
  // "日本 FAIL": each wide character is one piece of text and two cells.
  const cells = [cell("日", 2), cell("", 0), cell("本", 2), cell("", 0), cell(""), cell("F"), cell("A"), cell("I"), cell("L"), cell("")];
  expect(cellAt(cells, 0)).toBe(0);
  expect(cellAt(cells, 1)).toBe(2);
  expect(cellAt(cells, 3)).toBe(5);
  expect(cellAt(cells, 7)).toBe(9);
  expect(cellAt(cells, 99)).toBe(10);
});
