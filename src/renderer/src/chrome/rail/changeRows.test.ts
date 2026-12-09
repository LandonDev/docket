import { describe, expect, it } from "vitest";
import { folderHints } from "./changeRows";

describe("folderHints (R1-O2)", () => {
  it("gives no hint to a name no other row shares", () => {
    expect(folderHints(["src/a.ts", "lib/b.ts"]).size).toBe(0);
  });

  it("gives twins the shortest end of the folder that parts them", () => {
    const hints = folderHints(["src/main/index.ts", "src/renderer/index.ts", "a/rail/x.ts", "b/rail/x.ts"]);
    expect(hints.get("src/main/index.ts")).toBe("main");
    expect(hints.get("src/renderer/index.ts")).toBe("renderer");
    expect(hints.get("a/rail/x.ts")).toBe("a/rail");
    expect(hints.get("b/rail/x.ts")).toBe("b/rail");
  });

  it("gives a twin at the checkout's top none, and its twin its folder", () => {
    const hints = folderHints(["index.ts", "src/index.ts", "src/index.ts"]);
    expect(hints.has("index.ts")).toBe(false);
    expect(hints.get("src/index.ts")).toBe("src");
  });

  it("gives a folder that ends another's the whole of itself", () => {
    const hints = folderHints(["a/x.ts", "b/a/x.ts"]);
    expect(hints.get("a/x.ts")).toBe("a");
    expect(hints.get("b/a/x.ts")).toBe("b/a");
  });
});
