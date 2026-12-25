import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Depth only where it belongs (docs/DESIGN.md "Shadow"): docked chrome casts
 * no shadow, every floating layer takes shadow-overlay, and the editors'
 * floating widgets are drawn like the app's own popovers.
 */

const ROOT = resolve(__dirname, "..");
const css = readFileSync(join(ROOT, "index.css"), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx$/.test(name) && !/\.(test|fixtures)\.tsx$/.test(name)) out.push(path);
  }
  return out;
}

/** The colour picker's thumbs float over the colours being picked: their shadow is the one allowed. */
const SHADOW_ALLOWED = new Set(["chrome/ColorPicker.tsx"]);

describe("depth", () => {
  it("draws no Tailwind step shadow on anything but the colour picker's thumbs", () => {
    const hits: string[] = [];
    for (const path of walk(ROOT)) {
      const file = relative(ROOT, path);
      if (SHADOW_ALLOWED.has(file)) continue;
      for (const m of readFileSync(path, "utf8").matchAll(/(?<![\w-])shadow-(?:xs|sm|md|lg|xl|2xl)(?![\w-])/g)) hits.push(`${file}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
  });

});
