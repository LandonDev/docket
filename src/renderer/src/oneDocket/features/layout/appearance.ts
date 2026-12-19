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

type Project = { key: string; copies: readonly { id: string }[] };
type Looks = { look?(key: string): Look | undefined };

// A logo is a file on this computer, saved under the key or under one of its copies.
function legacyOf(group: Project) {
  const saved = [loadTabGroupLogos(), loadTabGroupMascots(), loadTabGroupCustomColors(), loadTabGroupColors()];
  const ids = [group.key, ...group.copies.map(copy => copy.id)];
  return saved.flatMap(record => ids.filter(id => id in record))[0] ?? group.key;
}

/**
 * A group's look under its own key. Only a tab has a colour: a project
 * inside a tab is marked by its logo, mascot or repo image alone
 * (ProjectMark), and a colour an older release stored for it stays in the
 * layout record, neither drawn nor written.
 */
export const projectAppearance = (group: Project, layout?: Looks) =>
  tabAppearance(group.key, legacyOf(group), layout?.look?.(group.key));
