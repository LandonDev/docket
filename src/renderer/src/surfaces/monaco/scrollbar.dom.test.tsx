import { describe, expect, it } from "vitest";
import { scrollbarSliderColors } from "./theme";

/* Monaco draws its own scrollbar; it takes the app's (docs/DESIGN.md
 * "Scrolling"): a 6px slider in a 10px strip, coloured from the tokens. */
describe("Monaco's scrollbar", () => {
  it("falls back only for a token it cannot resolve", () => {
    const colors = scrollbarSliderColors((token) => (token === "--scrollbar-thumb" ? "#00000033" : undefined), "#ffffff33");
    expect(colors["scrollbarSlider.background"]).toBe("#00000033");
    expect(colors["scrollbarSlider.hoverBackground"]).toBe("#ffffff33");
  });
});
