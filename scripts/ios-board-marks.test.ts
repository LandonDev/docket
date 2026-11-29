import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The thread's boards and sheets draw the desktop's marks (docs/IOS-DESIGN.md
 * "Visual system", rules 1 and 8): a step's state from the status table,
 * where only needs you and failed are loud; a todo's mark in the desktop's
 * neutral inks; the diff on the `add-bg` and `del-bg` washes with its signs in
 * the readable inks; and no needs-you wash behind a row. The app has no unit
 * test target on the box, so this reads the Swift. Each glyph named must
 * exist in the generated Icon enum. */
const SOURCES = resolve(__dirname, "../ios/TempCode/Sources");
const read = (file: string) => readFileSync(resolve(SOURCES, file), "utf8");
const icons = new Set([...read("Design/Icon.swift").matchAll(/^\s+case (\w+) = "/gm)].map((match) => match[1]));

function block(text: string, start: string): string {
  const from = text.indexOf(start);
  expect(from, `${start} is in the file`).toBeGreaterThanOrEqual(0);
  return text.slice(from, text.indexOf("\n}\n", from));
}

describe("a step's still mark", () => {
  const mark = block(read("Thread/AgentSteps.swift"), "struct StepStateMark");
  const rows = Object.fromEntries(
    [...mark.matchAll(/case \.(\w+): mark\(\.(\w+), ([\w.]+)\)/g)].map(([, state, icon, tint]) => [state, { icon, tint }]),
  );

  it("is the desktop's status table: needs you and failed loud, the rest muted", () => {
    expect(rows).toEqual({
      waiting: { icon: "tcStatusNeedsYou", tint: "Tint.warning" },
      failed: { icon: "exclamationmarkCircle", tint: "Tint.destructive" },
      watching: { icon: "circle", tint: "Ink.muted" },
      paused: { icon: "pause", tint: "Ink.muted" },
      queued: { icon: "circleDashed", tint: "Ink.muted" },
      stopped: { icon: "square", tint: "Ink.muted" },
      done: { icon: "checkmark", tint: "Ink.muted" },
    });
    expect(mark).toMatch(/case \.working: dot\(Ink\.foreground\)/);
  });

  it("names only drawings the Icon enum has", () => {
    expect(Object.values(rows).map((row) => row.icon).filter((icon) => !icons.has(icon))).toEqual([]);
  });
});

describe("the notice line", () => {
  const steps = read("Thread/AgentSteps.swift");

  it("takes an icon, and keeps the symbol form as a shim until the Hold", () => {
    expect(steps).toMatch(/init\(icon: Icon\?, lead: String, details: \[String\] = \[\], tone: Tone = \.muted, wrap: Bool = false, inTable: Bool = false\)/);
    expect(steps).toMatch(/\/\/ shim: goes at the Hold\n\s+init\(symbol: String\?/);
  });
});

describe("a todo's mark on the board", () => {
  const glyph = block(read("Thread/BoardStyles.swift"), "struct TodoStatusGlyph");

  it("is the desktop's task mark in neutral inks, never the success tint", () => {
    expect(glyph).toMatch(/case \.pending:\s+Glyph\(\.circleDashed\)\s+\.foregroundStyle\(Ink\.muted\)/);
    expect(glyph).toMatch(/case \.completed:\s+Glyph\(\.checkmarkCircle\)\s+\.foregroundStyle\(Ink\.faint\)/);
    expect(glyph).not.toMatch(/Tint\.success/);
  });
});

describe("the diff's palette", () => {
  const palette = block(read("Thread/DiffStyles.swift"), "enum DiffPalette");

  it("washes a line in add-bg or del-bg and draws its sign in the readable ink", () => {
    expect(palette).toMatch(/case \.add: Wash\.add/);
    expect(palette).toMatch(/case \.del: Wash\.del/);
    expect(palette).toMatch(/case \.add: Tint\.successText/);
    expect(palette).toMatch(/case \.del: Tint\.destructiveText/);
    expect(palette).not.toMatch(/opacity/);
  });
});

describe("the boards and sheets", () => {
  const files = [
    "Thread/ImplementationBoardView.swift",
    "Thread/BoardOutcomes.swift",
    "Thread/FleetStyles.swift",
    "Thread/Master/MasterView.swift",
    "Thread/Master/MasterRows.swift",
  ];

  it("put no needs-you wash behind a row: the mark is the one loud thing", () => {
    expect(files.filter((file) => /Surface\.needsYou|Tint\.warning\.opacity/.test(read(file)))).toEqual([]);
  });

  it("draw no pass colour on the board", () => {
    expect(read("Thread/BoardStyles.swift")).not.toMatch(/enum PassTint/);
    expect(read("Thread/ImplementationBoardView.swift")).not.toMatch(/PassTint/);
  });
});
