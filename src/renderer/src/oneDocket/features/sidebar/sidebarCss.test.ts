import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// What the column's look rests on and jsdom cannot draw: the rules are read from the sheets themselves.
const sheet = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\s+/g, " ");
const side = sheet("./sidebar.css");
const frame = sheet("../../frame/frame.css");

it("shows a model's mark alone in the desktop column, so a title wraps only when it does not fit", () => {
  expect(side).toContain("@media (min-width: 761px) { .local-heading [data-model] :is([data-model-name], [data-model-effort]) { display: none; } }");
});

it("keeps a slot for Clear at the right of every row in the group of what needs him", () => {
  expect(side).toContain(".local-entry[data-lifted] .local-heading { padding-right: 28px; }");
});

it("keeps the +'s slot on every project's heading, so nothing in the heading moves when it comes or goes", () => {
  expect(side).toContain(".local-activity .local-starts > .local-section { padding-right: 32px; }");
  expect(side).toMatch(/\.local-activity \.local-start \{ position: absolute;/);
  // A long name is cut before the chevron, which keeps its width.
  expect(side).toMatch(/\.local-section > svg:last-child \{[^}]*flex: none;/);
});

it("holds a resting row to one line: the name gives way to a floor, then the place, never the count or the time", () => {
  expect(side).toMatch(/\.local-entry\[data-dormant\] \.local-heading \.local-title \{[^}]*flex: 1 1 0; min-width: 96px; white-space: nowrap;/);
  expect(side).toMatch(/\.local-entry\[data-dormant\] \.local-heading > :is\(\.local-fact, \.tabular-nums\) \{ flex: none; \}/);
  expect(side).toMatch(/\.local-place \{[^}]*flex: 0 1 auto; max-width: 30%; \}/);
});

it("draws the top row's New thread only while the column's own is off screen", () => {
  expect(frame).toContain("@media (min-width: 761px) { .one-window:has(> .one-side:not([data-folded]) .local-new) .one-new { display: none; } }");
  expect(frame).toContain("@media (max-width: 760px) { .one-window:has(> .one-side[data-open] .local-new) .one-new { display: none; } }");
});
