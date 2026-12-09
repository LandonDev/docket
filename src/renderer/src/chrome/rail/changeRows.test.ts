import { describe, expect, it } from "vitest";
import { folderHints } from "./changeRows";

describe("folderHints (R1-O2, R3)", () => {
  it("gives no hint to a name no other row shares", () => {
    expect(folderHints(["src/a.ts", "lib/b.ts"]).size).toBe(0);
  });

  it("gives twins the shortest end of the folder that parts them", () => {
    const hints = folderHints(["src/main/index.ts", "src/renderer/index.ts", "a/rail/x.ts", "b/rail/x.ts"]);
    expect(hints.get("src/main/index.ts")).toBe("main");
    expect(hints.get("src/renderer/index.ts")).toBe("renderer");
    // R3: folders that differ at the start say that part alone, not the whole folder.
    expect(hints.get("a/rail/x.ts")).toBe("a");
    expect(hints.get("b/rail/x.ts")).toBe("b");
  });

  it("gives a twin at the checkout's top none, and its twin its folder", () => {
    const hints = folderHints(["index.ts", "src/index.ts", "src/index.ts"]);
    expect(hints.has("index.ts")).toBe(false);
    expect(hints.get("src/index.ts")).toBe("src");
  });

  it("reads from either end, the shortest part that parts them (R3)", () => {
    const outputs = folderHints(["server/build/libs/plugin.jar", "proxy/build/libs/plugin.jar"]);
    expect(outputs.get("server/build/libs/plugin.jar")).toBe("server");
    expect(outputs.get("proxy/build/libs/plugin.jar")).toBe("proxy");
    // A folder that ends another's: its start tells them apart.
    const nested = folderHints(["a/x.ts", "b/a/x.ts"]);
    expect(nested.get("a/x.ts")).toBe("a");
    expect(nested.get("b/a/x.ts")).toBe("b");
    // Only the middle differs: two parts from one end.
    const middle = folderHints(["a/x/c/f.ts", "a/y/c/f.ts"]);
    expect(middle.get("a/x/c/f.ts")).toBe("x/c");
    expect(middle.get("a/y/c/f.ts")).toBe("y/c");
  });
});
