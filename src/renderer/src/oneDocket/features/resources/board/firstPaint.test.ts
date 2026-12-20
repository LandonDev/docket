import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { entryGraph } from "../../../../../../../scripts/entry-graph";

/** xyflow rides the board's own chunk (board/Cover.tsx): nothing of it, nor the board, is in the first paint. */
describe("the board and the first paint", () => {
  it("keeps xyflow and the board out of the renderer entry", () => {
    const graph = entryGraph(resolve(__dirname, "../../../../../../.."));
    expect([...graph.keys()].filter((id) => id.includes("@xyflow") || id.includes("features/resources/board/"))).toEqual([]);
  });
});
