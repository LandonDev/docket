import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("separates limit details with space alone", () => {
  const css = readFileSync(new URL("./doors.css", import.meta.url), "utf8");
  expect(css).not.toMatch(/content:\s*["']·["']/);
});

it("shows one close on a row that has a dismissal of its own, and ends every limit line with its close", () => {
  const css = readFileSync(new URL("./doors.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.one-closable\[data-own-close\] :is\(\[data-rail-reveal\], \[data-rail-trailing\]\) \{\s*display: none;/);
  expect(css).toMatch(/\.one-limit \[data-limit\] > \.one-notice-close \{\s*margin-inline-start: auto;/);
});
