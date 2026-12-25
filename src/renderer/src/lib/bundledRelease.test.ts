import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("the bundled release", () => {
  it("stays out of the first paint: the tab title module and App never import release.json", () => {
    // The notes are every commit subject since the last release; in the index
    // chunk they grew the first paint by each release's length.
    for (const file of ["releaseNotes.ts", "../shell/AppShell.tsx"]) {
      const source = readFileSync(resolve(__dirname, file), "utf8");
      expect(source, file).not.toMatch(/from ["'][./]*release\.json["']/);
      expect(source, file).not.toMatch(/^import [^;]*from ["']\.\.\/lib\/bundledRelease["']/m);
    }
  });
});
