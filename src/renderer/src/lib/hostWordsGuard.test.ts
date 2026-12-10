import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RETIRED_HOST_WORDS } from "@shared/hostState";

/**
 * One wording for a computer's state (src/shared/hostState.ts `hostWords`; docs/DESIGN.md "A computer's state"): seven
 * wordings for "offline" once stood side by side ("Out of reach", "Not connected to…", "No link to…", "unreachable
 * since", "no longer accepts this key"). Plan two's lane H1a moved the first surfaces and H1b the rest of the desktop,
 * so no file of the renderer, code or comment, may say them again; H2 widens the guard to ios/. A test may name them
 * to prove they are gone.
 */
const RENDERER = resolve(__dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("the one wording of a computer's state", () => {
  const files = sources(RENDERER);

  it("reads the whole renderer", () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it("finds none of the retired wordings in any renderer file", () => {
    const found = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return RETIRED_HOST_WORDS.filter((word) => word.test(text)).map((word) => `${relative(RENDERER, file)}: ${String(word)}`);
    });
    expect(found, "a renderer file says a retired wording; use hostWords (src/shared/hostState.ts)").toEqual([]);
  });

  it("knows each retired wording when it meets one", () => {
    const met = ["Out of reach", "Not connected to the box", "No link to the box", "unreachable since 9:14 AM", "The box no longer accepts this key"];
    expect(met.map((line) => RETIRED_HOST_WORDS.some((word) => word.test(line)))).toEqual(met.map(() => true));
  });
});
