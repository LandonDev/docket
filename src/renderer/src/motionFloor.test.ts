import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "index.css"), "utf8") + readFileSync(resolve(__dirname, "surfaces/transcript/transcript.css"), "utf8");

describe("the motion floor", () => {
  it("keeps a --dur-fast fade on overlays under reduced motion", () => {
    // Overlays move on transitions, so reduced motion narrows them to opacity.
    const overlays = css.split(':where([data-motion="reduced"])').slice(1).find((block) => block.includes('[data-slot="dialog-content"]')) ?? "";
    for (const slot of ["dialog-content", "sheet-content", "popover-content", "dropdown-menu-content", "select-content", "tooltip-content"]) {
      expect(overlays, slot).toContain(`[data-slot="${slot}"]`);
    }
    const body = overlays.match(/\) \{([^}]*)\}/)?.[1] ?? "";
    expect(body).toContain("transition-property: opacity;");
    expect(body).toContain("transition-duration: var(--dur-fast);");
  });
});
