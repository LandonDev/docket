import { describe, expect, it } from "vitest";
import { editorDocChanges } from "./editorDoc";

describe("editorDocChanges", () => {
  it("rewrites only the edited span so later matches keep their offsets", () => {
    const from = "const hello = 1;\nconst hello = 2;\n";
    const to = "const hello = 1;\nconst hallo = 2;\n";
    expect(editorDocChanges(from, to)).toEqual([
      { from: 24, to: 25, insert: "a" },
    ]);
  });

});
