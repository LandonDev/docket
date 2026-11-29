import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The shell's lists draw the desktop's marks (docs/IOS-DESIGN.md "Visual
 * system", rule 8): the status table, where only needs you and failed are
 * loud. The app has no unit test target on the box, so this reads the Swift: CardMark in Shell/ and
 * RailMark's marks. A thread type's glyph is the kit's (`ThreadType.icon`,
 * Design/Glyphs.swift). Each glyph named must exist in the generated Icon enum. */
const SOURCES = resolve(__dirname, "../ios/TempCode/Sources");
const read = (file: string) => readFileSync(resolve(SOURCES, file), "utf8");
const icons = new Set([...read("Design/Icon.swift").matchAll(/^\s+case (\w+) = "/gm)].map((match) => match[1]));

function block(text: string, start: string): string {
  const from = text.indexOf(start);
  expect(from, `${start} is in the file`).toBeGreaterThanOrEqual(0);
  return text.slice(from, text.indexOf("\n}\n", from));
}

describe("the project card's status marks", () => {
  const mark = block(read("Shell/ProjectCardView.swift"), "struct CardMark");
  const rows = Object.fromEntries(
    [...mark.matchAll(/case \.(\w+)\?: glyph\(\.(\w+), ([\w.]+)\)/g)].map(([, state, icon, tint]) => [state, { icon, tint }]),
  );

  it("is the desktop's status table: needs you and failed loud, the rest muted", () => {
    expect(rows).toEqual({
      watching: { icon: "circle", tint: "Ink.muted" },
      waiting: { icon: "tcStatusNeedsYou", tint: "Tint.warning" },
      failed: { icon: "exclamationmarkCircle", tint: "Tint.destructive" },
      queued: { icon: "circleDashed", tint: "Ink.muted" },
      planReady: { icon: "tcStatusPlanReady", tint: "Ink.muted" },
      paused: { icon: "pause", tint: "Ink.muted" },
      stopped: { icon: "square", tint: "Ink.muted" },
    });
  });

  it("names only drawings the Icon enum has", () => {
    expect(Object.values(rows).map((row) => row.icon).filter((icon) => !icons.has(icon))).toEqual([]);
  });
});

describe("the rail's workspace mark", () => {
  const rail = block(read("Shell/ShellRows.swift"), "struct RailMark");

  it("draws unread as the desktop's 6 pt foreground dot and paused quiet", () => {
    expect(rail).toMatch(/static let unreadDot: CGFloat = 6\b/);
    expect(rail).toMatch(/case \.unread:\s+Circle\(\)\.fill\(Ink\.foreground\)/);
    expect(rail).toMatch(/case \.paused:\s+Glyph\(\.pause, size: \.small\)\s+\.foregroundStyle\(Ink\.muted\)/);
    expect(rail).toMatch(/case \.needsYou:\s+Glyph\(\.tcStatusNeedsYou, size: \.small\)\s+\.foregroundStyle\(Tint\.warning\)/);
  });
});

describe("a failure on the shell's lists", () => {
  it("gives a failed card line's reason in the destructive ink, a needs-you line's muted", () => {
    const card = read("Shell/ProjectCardView.swift");
    expect(card).toMatch(/reason\(t, kind: \.error\) \{ CardSubline\(text: subline, tint: Tint\.destructiveText/);
    expect(card).toMatch(/reason\(t, kind: \.waiting\) \{ CardSubline\(text: subline, host:/);
  });

  it("puts an Inbox row's failing check under the title, never at the end of the source line", () => {
    const inbox = read("Shell/InboxView.swift");
    expect(inbox).toMatch(/if let failing \{ failure\(failing\) \}\s+InboxRowMeta\(entry: entry, weight: weight, status: failing == nil \? status : nil\)/);
    expect(block(inbox, "private struct InboxRowMeta")).not.toMatch(/exclamationmarkCircle/);
  });

  it("leads its words with the failure mark", () => {
    const words = block(read("Shell/ShellRows.swift"), "struct FailureWords");
    expect(words).toMatch(/Glyph\(\.exclamationmarkCircle, size: \.small\)\s+\.foregroundStyle\(Tint\.destructive\)/);
    expect(words).toMatch(/\.foregroundStyle\(Tint\.destructiveText\)/);
  });
});
