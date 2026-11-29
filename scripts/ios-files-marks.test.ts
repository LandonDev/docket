import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* Files on the phone draws the desktop's kind marks (docs/IOS-DESIGN.md "Files", docs/DESIGN.md "File kind
 * tints"): each kind's tint on its glyph alone, as `KIND_TINT` in the desktop's KindGlyph.tsx gives it, archive,
 * a form and any other file muted; and the stage under a page, a slide, a picture and a video is the desktop's
 * `--stage`, the sidebar's ground, never the old chrome step. The app has no unit test target on the box, so this
 * reads the Swift. Each glyph named must exist in the generated Icon enum. */
const ROOT = resolve(__dirname, "..");
const SOURCES = resolve(ROOT, "ios/TempCode/Sources");
const read = (file: string) => readFileSync(resolve(SOURCES, file), "utf8");
const icons = new Set([...read("Design/Icon.swift").matchAll(/^\s+case (\w+) = "/gm)].map((match) => match[1]));

function block(text: string, start: string): string {
  const from = text.indexOf(start);
  expect(from, `${start} is in the file`).toBeGreaterThanOrEqual(0);
  return text.slice(from, text.indexOf("\n    }\n", from));
}

/** `case .a, .b: X.y` rows of a Swift switch, as kind → value. */
function cases(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, kinds, value] of body.matchAll(/case ((?:\.\w+(?:, )?)+): ([\w.]+)/g)) {
    for (const kind of kinds.split(", ")) out[kind.slice(1)] = value;
  }
  return out;
}

describe("a file's kind mark", () => {
  const screen = read("Work/Files/FilesScreen.swift");
  const tints = cases(block(screen, "static func tint(_ kind: FileEntry.Kind)"));
  const glyphs = cases(block(screen, "static func of(_ kind: FileEntry.Kind)"));

  it("wears the desktop's KIND_TINT, archive, a form and other muted", () => {
    const desktop = readFileSync(resolve(ROOT, "src/renderer/src/work/files/KindGlyph.tsx"), "utf8");
    const table = desktop.slice(desktop.indexOf("KIND_TINT"), desktop.indexOf("};", desktop.indexOf("KIND_TINT")));
    const swiftOf: Record<string, string> = {
      "text-kind-doc": "KindTint.doc",
      "text-kind-sheet": "KindTint.sheet",
      "text-kind-slides": "KindTint.slides",
      "text-kind-pdf": "KindTint.pdf",
      "text-kind-image": "KindTint.image",
      "text-kind-video": "KindTint.video",
      "text-kind-audio": "KindTint.audio",
      "text-kind-text": "KindTint.text",
      "text-kind-folder": "KindTint.folder",
      "text-muted-foreground": "Ink.muted",
    };
    const rows = [...table.matchAll(/(\w+): "([\w-]+)"/g)];
    expect(rows.length).toBeGreaterThan(10);
    for (const [, kind, tint] of rows) expect(tints[kind], kind).toBe(swiftOf[tint]);
    expect(tints.unknown).toBe("Ink.muted");
  });

  it("names a glyph for every kind the tint names, each in the Icon enum", () => {
    expect(Object.keys(glyphs).sort()).toEqual(Object.keys(tints).sort());
    for (const icon of Object.values(glyphs)) expect(icons.has(icon.slice(1)), icon).toBe(true);
  });

  it("colours the glyph alone: no file row's words take a kind tint", () => {
    for (const file of ["Work/Files/FilesScreen.swift", "Work/Files/FolderScreen.swift", "Work/Share/ShareSheetView.swift"]) {
      expect(read(file), file).not.toMatch(/textStep\([^)]*KindTint/);
    }
  });
});

describe("the stage under a picture", () => {
  it("is one token, the sidebar's ground (the desktop's --stage), never the chrome step or a system grey", () => {
    for (const file of [
      "Work/Reader/FileReaderPage.swift",
      "Work/Reader/ReaderBar.swift",
      "Work/Files/FilesOpen.swift",
      "Work/Items/MeetingPlayer.swift",
      "Work/Items/MediaItemView.swift",
      "Work/Items/PdfItemView.swift",
    ]) {
      const text = read(file);
      expect(text, file).toMatch(/Surface\.sidebar|TokenValues\.sidebar/);
      expect(text, file).not.toMatch(/Surface\.(chrome|raised|fill|hairline)\b|SystemBackground|systemGray/);
    }
  });

  it("leaves the band under the bar on the page's ground", () => {
    const page = read("Work/Reader/FileReaderPage.swift");
    expect(page).toMatch(/\.background\(Surface\.background\)/);
    expect(page).toMatch(/ignoresSafeAreaEdges: \.bottom/);
  });
});
