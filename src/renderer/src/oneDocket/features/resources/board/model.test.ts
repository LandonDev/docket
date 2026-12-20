import { describe, expect, it } from "vitest";
import { emptyBoard, type Board } from "@shared/board";
import { arrowPath, exit, NOTE_WIDTH, toEdges, toNodes, type ArrowEdge, type BoardNode } from "./model";

const board: Board = {
  ...emptyBoard("Launch plan"),
  rev: 3,
  boxes: [
    { id: "a", x: 0, y: 0, w: 160, h: 48, name: "Design", by: "", at: 1 },
    { id: "b", x: 400, y: 0, w: 160, h: 48, name: "Build", by: "t1", at: 2 },
  ],
  arrows: [{ id: "r", from: "a", to: "b", by: "", at: 3 }],
  notes: [{ id: "n", x: 0, y: 200, text: "Ask about dates", by: "t1", at: 2 }],
};

describe("the board as nodes and edges", () => {
  it("draws notes under boxes, boxes at their size and notes at theirs", () => {
    const nodes = toNodes(board, []);
    expect(nodes.map((n) => [n.id, n.type, n.width, n.height])).toEqual([
      ["n", "note", NOTE_WIDTH, undefined],
      ["a", "box", 160, 48],
      ["b", "box", 160, 48],
    ]);
  });

  it("keeps his selection, and a node he is dragging stays under his pointer", () => {
    const prev = toNodes(board, []).map((n): BoardNode => (n.id === "a" ? { ...n, selected: true, dragging: true, position: { x: 33, y: 44 } } : n));
    const moved = { ...board, rev: 4, boxes: board.boxes.map((b) => ({ ...b, x: b.x + 10 })) };
    const next = toNodes(moved, prev);
    expect(next.find((n) => n.id === "a")).toMatchObject({ selected: true, position: { x: 33, y: 44 } });
    expect(next.find((n) => n.id === "b")).toMatchObject({ selected: false, position: { x: 410, y: 0 } });
  });

  it("draws arrows as edges, keeping which he selected", () => {
    const prev: ArrowEdge[] = toEdges(board, []).map((e) => ({ ...e, selected: true }));
    expect(toEdges(board, prev)).toEqual([{ id: "r", type: "arrow", source: "a", target: "b", data: { item: board.arrows[0] }, selected: true }]);
  });
});

describe("where an arrow meets its ends", () => {
  const r = { x: 0, y: 0, w: 100, h: 40 };
  it("leaves a rect on the side it faces", () => {
    expect(exit(r, { x: 500, y: 20 })).toEqual({ x: 100, y: 20 });
    expect(exit(r, { x: 50, y: -300 })).toEqual({ x: 50, y: 0 });
    expect(exit(r, { x: 50, y: 20 })).toEqual({ x: 50, y: 20 });
  });

  it("runs border to border and stops its line where the head begins", () => {
    const { line, head, mid } = arrowPath(r, { x: 300, y: 0, w: 100, h: 40 });
    // From the right side of the first to 3 short of the left side of the second, the head 9 long.
    expect(line).toBe("M 100 20 L 288 20");
    expect(head).toBe("M 297 20 L 288 24.5 L 288 15.5 Z");
    expect(mid).toEqual({ x: 198.5, y: 20 });
  });

  it("runs straight across the band two facing sides share, though their centres differ", () => {
    expect(arrowPath(r, { x: 300, y: 10, w: 100, h: 60 }).line).toBe("M 100 25 L 288 25");
    expect(arrowPath(r, { x: 40, y: 200, w: 100, h: 40 }).line).toBe("M 70 40 L 70 188");
    // Boxes that face neither way run centre to centre.
    expect(arrowPath(r, { x: 300, y: 300, w: 100, h: 40 }).line).toMatch(/^M 70 40 L /);
  });
});
