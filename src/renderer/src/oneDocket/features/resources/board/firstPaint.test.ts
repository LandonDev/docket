import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { entryGraph } from "../../../../../../../scripts/entry-graph";

/**
 * xyflow rides the board's own chunk (board/Cover.tsx). One Docket's root (oneDocket/root/OneApp.tsx) is what the
 * launch switch loads; it reaches each feature's entry through `import.meta.glob` (ports/useFeatures.ts), so the
 * Resources entry is the other half of the first paint. The cover is in it; nothing of xyflow or the board is in either.
 */
const root = resolve(__dirname, "../../../../../../..");
const ids = (entry: string) => [...entryGraph(root, entry).keys()];
const heavy = (list: string[]) => list.filter((id) => id.includes("@xyflow") || id.endsWith("features/resources/board/Board.tsx"));

describe("the board and One Docket's first paint", () => {
  const app = ids("src/renderer/src/oneDocket/root/OneApp.tsx");
  const feature = ids("src/renderer/src/oneDocket/features/resources/entry.ts");

  it("holds the shell's hook in the root and the cover in the Resources entry", () => {
    expect(app).toContain("src/renderer/src/oneDocket/features/resources/board/store.ts");
    expect(feature).toContain("src/renderer/src/oneDocket/features/resources/board/Cover.tsx");
  });

  it("keeps xyflow and the board out of both", () => {
    expect(heavy(app)).toEqual([]);
    expect(heavy(feature)).toEqual([]);
  });
});
