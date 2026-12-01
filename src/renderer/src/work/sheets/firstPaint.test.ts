import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The sheet canvas is a lazy chunk behind its kind: work-kit's grid is
 * about 12 MB and its formula worker 7.4 MB, and none of it may enter the
 * first paint or the canvas chunk. canvas.ts rides the canvas chunk, so it
 * names the body only through `import()`; the body takes no value from a
 * module with zod schemas (the contract), whose zod code would land in the
 * first paint's chunk (pdf/firstPaint.test.ts); the worker is fetched only
 * when a sheet opens.
 */
const DIR = import.meta.dirname;
const VALUE_IMPORT = /^import\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']/gm;
const shipped = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && !/\.(test|dom\.test|preview|preview\.fixtures)\.tsx?$/.test(f) && f !== "testkit.tsx");
const read = (file: string): string => readFileSync(join(DIR, file), "utf8");
/** The shared modules the canvas takes values from: plain words, no zod, no imports (held below). */
const WORDS = "@shared/work/sheets";
const PLAIN = [WORDS, "@shared/work/sheetFormats", "@shared/work/cellInput", "@shared/work/exportFormats"];

describe("the sheet canvas and the first paint", () => {
  it("imports no value from a module with zod schemas", () => {
    expect(shipped).toContain("SheetBody.tsx");
    for (const file of shipped) for (const [, from] of read(file).matchAll(VALUE_IMPORT)) expect((from.startsWith("@shared") && !PLAIN.includes(from)) || from === "zod", `${file} imports a value from ${from}`).toBe(false);
  });

  it("takes the words the host says too from shared files that import nothing but each other", () => {
    for (const from of PLAIN) {
      const words = readFileSync(join(DIR, "../../../../shared", `${from.slice("@shared/".length)}.ts`), "utf8");
      const imports = [...words.matchAll(/^\s*import\b[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
      for (const at of imports) expect(at.startsWith("./") && PLAIN.includes(`@shared/work/${at.slice(2)}`), `${from} imports ${at}`).toBe(true);
      expect((words.match(/^\s*import\b/gm) ?? []).length, from).toBe(imports.length);
    }
    expect(read("sync.ts")).toContain(`from "${WORDS}"`);
  });

  it("keeps the kind's file free of the grid: a type, the chunk's import() and the sheet's bones, which import nothing of the grid", () => {
    const text = read("canvas.ts");
    expect([...text.matchAll(VALUE_IMPORT)].map((m) => m[1]).filter((from) => from.startsWith("./") || from.startsWith("work-kit"))).toEqual(["./bones"]);
    expect([...read("bones.tsx").matchAll(VALUE_IMPORT)].map((m) => m[1])).toEqual(["../../components/bones"]);
    expect(text).toContain('import("./SheetBody")');
  });

  it("loads the formula worker only when a sheet opens", () => {
    // The xlsx decode's own modules (perf M9) are the decode worker and what it runs: reached only by `import()`.
    const decode = new Set(["xlsxDecode.ts", "xlsxDecode.worker.ts"]);
    for (const file of shipped) {
      if (decode.has(file)) continue;
      const text = read(file);
      expect(/^import[^;]*from\s+["']work-kit\/sheet\/(worker|xlsx)/m.test(text), `${file} imports the worker or the importer statically`).toBe(false);
      expect(/^import(?!\s+type\b)[^;]*from\s+["']\.\/xlsxDecode(\.worker)?["']/m.test(text), `${file} imports the xlsx decode statically`).toBe(false);
    }
    expect(read("grid.ts")).toContain('import("work-kit/sheet/worker?worker")');
    expect(read("grid.ts")).toContain('import("./xlsxDecode.worker?worker")');
  });
});
