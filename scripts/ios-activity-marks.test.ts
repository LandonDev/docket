import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The Live Activity draws the desktop's status table (docs/IOS-DESIGN.md
 * "Push, the Live Activity and the Dynamic Island"; the plan's rule 11): the
 * same drawings as the app's StatusDot, needs you in warning, failed in
 * destructive, the quiet marks in the secondary ink; the island on the dark
 * tokens outright. The extension has no unit test target on the box, so this
 * reads the Swift. */
const APP = resolve(__dirname, "../ios/TempCode");
const read = (file: string) => readFileSync(resolve(APP, file), "utf8");
const views = read("Activity/Shared/ThreadActivityViews.swift");
const widget = read("Activity/TempCodeActivity.swift");
const icons = new Set([...read("Sources/Design/Icon.swift").matchAll(/^\s+case (\w+) = "/gm)].map((match) => match[1]));

function block(text: string, start: string): string {
  const from = text.indexOf(start);
  expect(from, `${start} is in the file`).toBeGreaterThanOrEqual(0);
  return text.slice(from, text.indexOf("\n    }\n", from));
}

function cases(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, names, value] of text.matchAll(/case ([.\w, ]+): ([^\n]+)/g)) {
    for (const name of names.split(",")) out[name.trim().replace(/^\./, "")] = value.trim();
  }
  return out;
}

describe("the Live Activity's marks", () => {
  const marks = cases(block(views, "var icon: Icon?"));

  it("are the desktop's drawings, done the check, working the spinner", () => {
    expect(marks).toEqual({
      working: "nil",
      paused: ".pause",
      waiting: ".tcStatusNeedsYou",
      finished: ".checkmarkCircle",
      failed: ".exclamationmarkCircle",
      stopped: ".square",
    });
  });

  it("match the app's StatusDot and name only drawings the Icon enum has", () => {
    const dot = cases(block(read("Sources/Design/StatusDot.swift"), "static func icon(of mark"));
    expect([marks.paused, marks.waiting, marks.failed, marks.stopped]).toEqual([dot.paused, dot.needsYou, dot.failed, dot.stopped]);
    const named = Object.values(marks).filter((m) => m !== "nil").map((m) => m.slice(1));
    expect(named.filter((icon) => !icons.has(icon))).toEqual([]);
  });

  it("take warning for needs you alone, and the secondary ink for the quiet phases", () => {
    expect(cases(block(views, "func ink(_ phase"))).toEqual({
      "working": "secondary",
      "paused": "secondary",
      "stopped": "secondary",
      waiting: "AnyShapeStyle(warning)",
      finished: "AnyShapeStyle(success)",
      failed: "AnyShapeStyle(destructive)",
    });
  });
});

describe("the island", () => {
  it("takes every ink from the dark tokens", () => {
    const ink = views.slice(views.indexOf("enum IslandInk"));
    const reads = [...ink.matchAll(/TokenValues\.(\w+)/g)].length;
    expect(reads).toBeGreaterThan(0);
    expect(ink).toContain("UIColor(token.dark)");
    expect(ink).not.toMatch(/\.light\b|Tint\.|Ink\.(?:foreground|muted|faint)\b/);
  });

  it("sets the island's place on every region and names no hierarchical ink", () => {
    const regions = [...widget.matchAll(/(?:compactLeading|compactTrailing|minimal): \{\n\s+\w+\([^\n]*\)\n\s+\.islandLook\(\)/g)].length;
    expect(regions).toBe(6);
    expect(widget).not.toMatch(/foregroundStyle\(\.(?:primary|secondary|tertiary)\)/);
  });

  it("draws every glyph at an explicit size", () => {
    for (const [, chain] of views.matchAll(/Image\(icon: [^)]+\)([\s\S]{0,120})/g)) {
      expect(chain).toContain(".resizable()");
    }
    expect(views).not.toMatch(/Image\(systemName:/);
  });
});
