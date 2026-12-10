import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RETIRED_HOST_WORDS } from "@shared/hostState";

/**
 * One wording for a computer's state (src/shared/hostState.ts `hostWords`; docs/DESIGN.md "A computer's state"): seven
 * wordings for "offline" once stood side by side ("Out of reach", "Not connected to…", "No link to…", "unreachable
 * since", "no longer accepts this key"). A surface that reads the one state may not say them again. Plan two's lane H1a
 * moved the files below; H1b widens the list to the whole renderer, H2 to ios/.
 */
const RENDERER = resolve(__dirname, "..");

/** The surfaces moved onto the one state so far. */
const MOVED = [
  "chrome/ConnectionLine.tsx",
  "chrome/DraftHostPicker.tsx",
  "chrome/HostGlyph.tsx",
  "chrome/hostOffline.ts",
  "chrome/RailWorking.tsx",
  "chrome/ThreadHeaderStrip.tsx",
  "chrome/ThreadHostChip.tsx",
  "chrome/WorkspaceSessions.tsx",
  "lib/connection/degraded.ts",
  "lib/hostConnection.ts",
  "lib/hostState.ts",
  "lib/hostWords.ts",
  "lib/threadMove.ts",
];

describe("the one wording of a computer's state", () => {
  it.each(MOVED)("%s says none of the retired wordings", (file) => {
    const text = readFileSync(resolve(RENDERER, file), "utf8");
    const found = RETIRED_HOST_WORDS.filter((word) => word.test(text)).map(String);
    expect(found, `${file} says a retired wording; use hostWords (src/shared/hostState.ts)`).toEqual([]);
  });

  it("knows each retired wording when it meets one", () => {
    const met = ["Out of reach", "Not connected to the box", "No link to the box", "unreachable since 9:14 AM", "The box no longer accepts this key"];
    expect(met.map((line) => RETIRED_HOST_WORDS.some((word) => word.test(line)))).toEqual(met.map(() => true));
  });
});
