import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every `::highlight()` rule names the element that paints it. An unscoped one is matched by every element on every
 * restyle, so a scroll's start and stop (`data-scroll-quiet`) restyled the whole transcript for the composer's sake.
 */
describe("::highlight rules", () => {
  it("are scoped to an element in index.css", () => {
    const css = readFileSync(join(__dirname, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]*)\{/g)].flatMap((match) => match[1]!.split(",").map((part) => part.trim()));
    const highlights = selectors.filter((selector) => selector.includes("::highlight("));
    expect(highlights.length).toBeGreaterThan(0);
    expect(highlights.filter((selector) => selector.startsWith("::highlight("))).toEqual([]);
  });
});
