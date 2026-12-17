import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("separates limit details with space alone", () => {
  const css = readFileSync(new URL("./doors.css", import.meta.url), "utf8");
  expect(css).not.toMatch(/content:\s*["']·["']/);
});
