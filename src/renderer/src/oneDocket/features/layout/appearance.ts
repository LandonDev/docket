import { loadTabGroupColors, loadTabGroupCustomColors, loadTabGroupLogos, loadTabGroupMascots, resolveTabGroupColor } from "../../../lib/tabGroups";
import { projectColours, type Choice } from "./projectColours";
import type { Look } from "./snapshot";

// Keep local logos. A synced reset takes precedence over the old native
// colour, and an unmodified mascot still allows the repo's own icon.
export function tabAppearance(key: string, legacy: string, look?: Look) {
  const choice = look?.color === undefined
    ? loadTabGroupCustomColors()[legacy] ?? loadTabGroupColors()[legacy]
    : look.color;
  return appearance(key, legacy, look, choice);
}

function appearance(key: string, legacy: string, look: Look | undefined, choice: Choice | null | undefined) {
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
/** The tab a project sits in: its job, then its repos in the order they were linked. */
export type ProjectTab = { key: string; job: Project | null; code: readonly Project[] };
type Looks = { confirmed?: boolean; look?(key: string): Look | undefined };

// A logo is a file on this computer, saved under the key or under one of its copies.
function legacyOf(group: Project) {
  const saved = [loadTabGroupLogos(), loadTabGroupMascots(), loadTabGroupCustomColors(), loadTabGroupColors()];
  const ids = [group.key, ...group.copies.map(copy => copy.id)];
  return saved.flatMap(record => ids.filter(id => id in record))[0] ?? group.key;
}

/**
 * A project inside a tab keeps its own look under its own key. Its colour is
 * the one he chose; with none, the tab gives each project a colour no earlier
 * one holds (projectColours), worked out in the tab being shown: a repo two
 * jobs share may differ between them until he chooses. The tab's own project
 * keeps the tab's colour. Once the layout record is confirmed only what it
 * holds counts, so every computer hands out the same colours; before that
 * this computer's Classic colours stand in.
 */
export function projectAppearance(group: Project, layout?: Looks, tab?: ProjectTab) {
  const lookOf = (key: string) => layout?.look?.(key);
  const look = lookOf(group.key);
  const legacy = legacyOf(group);
  const projects = tab ? [...(tab.job ? [tab.job] : []), ...tab.code] : [];
  const at = projects.findIndex(each => each.key === group.key);
  if (!tab || at < 0 || group.key === tab.key) return tabAppearance(group.key, legacy, look);
  const choices = projectColours(projects.map((each) => {
    const saved = lookOf(each.key);
    const old = legacyOf(each);
    if (each.key === tab.key) return { own: tabAppearance(each.key, old, saved).glyph.color, home: true };
    if (saved?.color == null) {
      return { classic: saved?.color === undefined && !layout?.confirmed ? loadTabGroupCustomColors()[old] ?? loadTabGroupColors()[old] : undefined };
    }
    return saved.classic ? { classic: saved.color } : { own: saved.color };
  }));
  return appearance(group.key, legacy, look, choices[at]);
}
