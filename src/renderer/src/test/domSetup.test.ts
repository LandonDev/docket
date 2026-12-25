import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** An import the setup file leaves under way registers a test's `vi.mock`s twice, and the test's spies are not the ones called (domSetup.ts). */
it("the dom setup imports nothing of the app at its top, so a test's own mocks are read once", () => {
  const text = readFileSync(join(__dirname, "domSetup.ts"), "utf8");
  const top = [...text.matchAll(/^import\s(?!type\b)[^;'"]*?["']([^"']+)["']/gm)].map((m) => m[1]);
  expect(top.sort()).toEqual(["@testing-library/react", "vitest"]);
});
