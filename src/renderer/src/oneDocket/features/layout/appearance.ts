import { loadTabGroupColors, loadTabGroupCustomColors, loadTabGroupLogos, loadTabGroupMascots, resolveTabGroupColor } from "../../../lib/tabGroups";
import type { Look } from "./snapshot";

// Keep local logos. A synced reset takes precedence over the old native
// colour, and an unmodified mascot still allows the repo's own icon.
export function tabAppearance(key: string, legacy: string, look?: Look) {
  const choice = look?.color === undefined
    ? loadTabGroupCustomColors()[legacy] ?? loadTabGroupColors()[legacy]
    : look.color;
  const colorIndex = typeof choice === "number" ? choice : null;
  const customColor = typeof choice === "string" ? choice : null;
  return {
    colorIndex, customColor,
    glyph: {
      logoPath: loadTabGroupLogos()[legacy] ?? null,
      mascotName: look?.mascot === undefined ? loadTabGroupMascots()[legacy] ?? null : look.mascot,
      color: resolveTabGroupColor(key, colorIndex === null ? {} : { [key]: colorIndex }, customColor ? { [key]: customColor } : {}),
    },
  };
}
