import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attachLine } from "./attachmentUpload";

// Council 5, for the owner: a preview fixture says the product's own words, so a seat that scores the picture scores the app.
const RENDERER = join(__dirname, "..");
const read = (file: string) => readFileSync(join(RENDERER, file), "utf8");

describe("preview fixtures speak the product's words", () => {
  it("the composer's failed upload says what the composer says", () => {
    expect(read("chrome/Composer.preview.fixtures.tsx")).toContain(`note: "${attachLine(new Error("boom"))}"`);
  });

  it("the picker's notes are the pickers' own", () => {
    const fixture = read("chrome/PickerDialog.fixtures.tsx");
    const notes = /\{\[(.*?)\]\.map\(\(note\)/.exec(fixture)![1].match(/"([^"]+)"/g)!.map((n) => n.slice(1, -1));
    const pickers = read("chrome/FilePicker.tsx") + read("chrome/SymbolPicker.tsx");
    for (const note of notes) expect(pickers, note).toContain(`"${note}"`);
  });

});
