import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./markdown.css", import.meta.url), "utf8");

/** Every rule as its selectors and its declarations, comments dropped. */
const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
const rules = code
  .split("}")
  .map((chunk) => chunk.split("{"))
  .filter((parts) => parts.length === 2)
  .map(([selectors, body]) => ({
    selectors: selectors.split(/,(?![^(]*\))/).map((s) => s.trim().replace(/\s+/g, " ")),
    body: body.trim(),
  }));

/** The declarations of every rule naming this selector, in file order. */
const decl = (selector: string) =>
  rules
    .filter((r) => r.selectors.includes(selector))
    .map((r) => r.body)
    .join("\n");

describe("transcript/markdown.css", () => {
  it("zeroes every block's margins first, under streamdown's space-y-4 and its blocks' own margins", () => {
    expect(decl(".agent-markdown > *")).toContain("margin-block: 0");
    expect(decl('.agent-markdown :where(li, [data-streamdown="blockquote"]) > *')).toContain("margin-block: 0");
    // No gap is a margin-bottom: the last block ends flush, nothing collapses.
    expect(code).not.toMatch(/margin-bottom|margin-block-end/);
    // The reset comes before every gap, which wins it at equal specificity.
    const at = (selector: string) => rules.findIndex((r) => r.selectors.includes(selector));
    expect(at(".agent-markdown > *")).toBeGreaterThanOrEqual(0);
    expect(at(".agent-markdown > *")).toBeLessThan(at(".agent-markdown > * + *"));
  });

});
