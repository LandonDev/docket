import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A pop-up opened from inside a dialog or a sheet stands above it and takes a
 * click. Every dialog and sheet sits on `--layer-dialog` and every popover,
 * menu, select and combobox on `--layer-popover`, the higher of the two. The
 * calendar of a project's Target, work-kit's, sat on z-50 and opened under
 * Project settings' sheet (90), where no day could be pressed: work-kit's
 * positioners now take `--layer-popover` too, with 95 for a host that has none.
 */

const RENDERER = join(__dirname, "..");
const WORK_KIT = join(__dirname, "../../../../node_modules/work-kit/src");

function sources(root: string): string[] {
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    if (name === "node_modules") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.(test|fixtures|preview)\.tsx$/.test(name) ? [path] : [];
  });
}

/** Each `<X.Positioner …>` tag's class, a `{NAME}` class read from the file's `const NAME = '…'`. */
function positioners(path: string) {
  const source = readFileSync(path, "utf8");
  return [...source.matchAll(/<(\w+)\.Positioner\b[^>]*?className=(\{[^}\n]*\}|"[^"]*")/gs)].map(([, kind, cls]) => {
    const named = /^\{(?:cn\()?['"]?(\w+)/.exec(cls!)?.[1];
    const constant = named ? new RegExp(`const ${named} = ['"]([^'"]*)['"]`).exec(source)?.[1] : undefined;
    return { file: relative(RENDERER, path), kind: kind!, cls: constant ?? cls! };
  });
}

const POPOVER_LAYER = /z-\(--layer-popover\)|z-\[var\(--layer-popover,\d+\)\]/;
const TOOLTIP_LAYER = /z-\(--layer-tooltip\)|z-\[(1[0-9]{2})\]/;

function layers() {
  const css = readFileSync(join(RENDERER, "index.css"), "utf8");
  const of = (name: string) => Number(new RegExp(`--layer-${name}:\\s*(\\d+)`).exec(css)?.[1]);
  return { dialog: of("dialog"), popover: of("popover"), tooltip: of("tooltip") };
}

describe("a pop-up opened inside a dialog stands above it", () => {
  it("puts the popover layer above the dialog layer, the tooltip above both", () => {
    const { dialog, popover, tooltip } = layers();
    expect(dialog).toBeGreaterThan(0);
    expect(popover).toBeGreaterThan(dialog);
    expect(tooltip).toBeGreaterThan(popover);
  });

  for (const [name, root] of [
    ["the renderer's", RENDERER],
    ["work-kit's", WORK_KIT],
  ] as const) {
    it(`sets every positioner of ${name} on the popover layer`, () => {
      const found = sources(root).flatMap(positioners);
      expect(found.length).toBeGreaterThan(4);
      const wrong = found.filter((p) => !(p.kind.startsWith("Tooltip") ? TOOLTIP_LAYER : POPOVER_LAYER).test(p.cls));
      expect(wrong).toEqual([]);
    });
  }

  it("gives work-kit's fallback a value above the dialog layer, so a host without the token still draws it on top", () => {
    const { dialog } = layers();
    const fallbacks = sources(WORK_KIT)
      .flatMap(positioners)
      .flatMap((p) => [...p.cls.matchAll(/--layer-popover,(\d+)/g)].map((m) => Number(m[1])));
    expect(fallbacks.length).toBeGreaterThan(0);
    for (const value of fallbacks) expect(value).toBeGreaterThan(dialog);
  });
});
