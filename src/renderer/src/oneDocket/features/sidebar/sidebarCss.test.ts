import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// What the column's look rests on and jsdom cannot draw: the rules are read from the sheets themselves.
const sheet = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\s+/g, " ");
const side = sheet("./sidebar.css");
const frame = sheet("../../frame/frame.css");

it("keeps the +'s slot on every project's heading, so nothing in the heading moves when it comes or goes", () => {
  expect(side).toContain(".local-activity .local-starts > .local-section { padding-right: 32px; }");
  expect(side).toMatch(/\.local-activity \.local-start \{ position: absolute;/);
  // A long name is cut before the chevron, which keeps its width.
  expect(side).toMatch(/\.local-section > svg:last-child \{[^}]*flex: none;/);
});
