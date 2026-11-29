import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The iPad's words (docs/IOS-DESIGN.md "Words"): no string the app says to a person names the phone itself.
 * "this phone", "this iPhone", "the phone" and "iPhone's" read `ThisDevice` (the client package's
 * Support/ThisDevice.swift), so an iPad says "this iPad" and a phone says what it always said. Comments
 * describe the phone and are skipped; so is ThisDevice.swift, which holds the words. A Duo's or a Mac's
 * simulators are another subject (`DeviceWords`) and name no device he holds. */
const IOS = resolve(__dirname, "../ios");
const ROOTS = ["TempCode/Sources", "TempCodeClient/Sources/TempCodeClient", "TempCode/ShareExtension"];
// ThisDevice.swift holds the words; the kit's look gallery is DEBUG's own sample rows, shot and never said to him.
const ALLOWED = new Set(["TempCodeClient/Sources/TempCodeClient/Support/ThisDevice.swift", "TempCode/Sources/Design/LookGallery.swift"]);

export const DEVICE = /\b(?:this phone|this iPhone|the phone|iPhone[’']s)\b/i;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (name.endsWith(".swift")) out.push(path);
  }
  return out;
}

/** Each string literal that names the phone, read line by line with the comments outside strings left out. */
export function spoken(text: string): string[] {
  const out: string[] = [];
  for (const line of text.replace(/\/\*[\s\S]*?\*\//g, "").split("\n")) {
    let i = 0;
    while (i < line.length) {
      if (line.startsWith("//", i)) break;
      if (line[i] !== '"') {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j += line[j] === "\\" ? 2 : 1;
      const literal = line.slice(i, j + 1);
      if (DEVICE.test(literal)) out.push(literal);
      i = j + 1;
    }
  }
  return out;
}

function found(): string[] {
  const out: string[] = [];
  for (const root of ROOTS) {
    let files: string[] = [];
    try {
      files = walk(join(IOS, root));
    } catch {
      continue;
    }
    for (const path of files) {
      const file = relative(IOS, path);
      if (ALLOWED.has(file)) continue;
      for (const s of spoken(readFileSync(path, "utf8"))) out.push(`${file}: ${s}`);
    }
  }
  return out;
}

describe("the device's words", () => {
  it("leaves no string naming the phone outside ThisDevice", () => {
    expect(found()).toEqual([]);
  });

  it("finds the shapes it exists for and leaves comments and the helper alone", () => {
    expect(spoken('Text("Sign this phone in to a computer.")')).toHaveLength(1);
    expect(spoken('"This iPhone’s key can’t read LifeOS."')).toHaveLength(1);
    expect(spoken('"System follows the phone\'s setting."')).toHaveLength(1);
    expect(spoken('"Sign \\(ThisDevice.thisPhone) in to a computer."')).toHaveLength(0);
    expect(spoken('/// What this phone drops, "this phone"')).toHaveLength(0);
    expect(spoken('let x = 1 // the phone says "this phone"')).toHaveLength(0);
    expect(spoken('case .phone: "iPhone"')).toHaveLength(0);
  });
});
