import { TAB_GROUP_COLORS } from "../../../lib/tabGroups";

export type Choice = number | string;

/**
 * The colours a tab hands its projects, in order: six hues far apart, then
 * a second of each family, then grey. A number is the palette's index; the
 * rest are the wider set, held as the custom colours the picker saves. A
 * family's second colour differs from its first in lightness as well as
 * hue (a pale orange and lime, a deep indigo and brown), so the two stay
 * apart at a mark's size.
 */
export const PROJECT_DEFAULTS: readonly Choice[] = [1, 2, 3, 4, 5, 6, 7, "#f8ad81", "#c5f04c", "#4a40cc", "#966840", 0];

export const choiceColor = (choice: Choice) => typeof choice === "number" ? TAB_GROUP_COLORS[choice] : choice;

function hueOf(color: string): [number, number, number] {
  const named = /(\d+) (\d+)% (\d+)%/.exec(color);
  if (named) return [+named[1], +named[2], +named[3]];
  const [r, g, b] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), spread = max - min, light = (max + min) / 2;
  if (!spread) return [0, 0, light * 100];
  const hue = max === r ? (g - b) / spread % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return [(hue * 60 + 360) % 360, spread / (1 - Math.abs(2 * light - 1)) * 100, light * 100];
}

/** Near hues read as one colour at a mark's size: red with orange, blue with teal. */
export function colourFamily(color: string) {
  const [hue, saturation] = hueOf(color);
  if (saturation < 20) return "grey";
  if (hue < 35 || hue >= 345) return "red";
  if (hue < 70) return "yellow";
  if (hue < 160) return "green";
  if (hue < 235) return "blue";
  return hue < 300 ? "purple" : "pink";
}

export type ProjectChoice = {
  /** The colour he chose in One Docket: always kept, even when it repeats. */
  own?: Choice;
  /** The colour it had in Classic: kept while no earlier project looks like it. */
  classic?: Choice;
  /** The tab's own project: its colour is the tab's, and the rest keep clear of it. */
  home?: boolean;
};

/**
 * One colour per project of a tab, in the tab's own order, which is the
 * order the repos were linked in: the same on every computer, and no thread
 * or new repo moves an earlier project's colour. The tab's own colour is
 * held first, wherever its project sits. A project with no choice takes the
 * first default whose family no earlier project holds; when every
 * family is held, the first default not yet used; then the one used least.
 * His own choice moves no other project, save one whose colour it takes:
 * that one takes the colour the chosen project would have had.
 */
export function projectColours(projects: readonly ProjectChoice[]): Choice[] {
  const held: string[] = [];
  const home = projects.find(each => each.home)?.own;
  const families = new Set<string>(home == null ? [] : [colourFamily(choiceColor(home))]);
  const uses = (choice: Choice) => held.filter(color => color === choiceColor(choice)).length;
  const given = projects.map(({ own, classic, home }) => {
    const kept = home ? own : classic != null && !families.has(colourFamily(choiceColor(classic))) ? classic : undefined;
    const choice = kept
      ?? PROJECT_DEFAULTS.find(each => !families.has(colourFamily(choiceColor(each))))
      ?? PROJECT_DEFAULTS.reduce((best, each) => uses(each) < uses(best) ? each : best);
    held.push(choiceColor(choice));
    families.add(colourFamily(choiceColor(choice)));
    return choice;
  });
  const chooser = new Map<string, number>();
  projects.forEach(({ own, home }, at) => {
    if (own != null && !home && !chooser.has(choiceColor(own))) chooser.set(choiceColor(own), at);
  });
  return projects.map(({ own }, at) => {
    if (own != null) return own;
    let choice = given[at];
    for (const seen = new Set<number>(); ;) {
      const from = chooser.get(choiceColor(choice));
      if (from == null) return choice;
      if (seen.has(from)) return given[at];
      seen.add(from);
      choice = given[from];
    }
  });
}

/** Which glyph tone a tile takes: the dark one from the luminance where it reads better than the light. */
export function lightTile(color: string) {
  const [hue, saturation, light] = hueOf(color);
  const chroma = (1 - Math.abs(2 * light / 100 - 1)) * saturation / 100;
  const x = chroma * (1 - Math.abs(hue / 60 % 2 - 1)), floor = light / 100 - chroma / 2;
  const [r, g, b] = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][Math.floor(hue / 60) % 6]
    .map(each => each + floor)
    .map(each => each <= 0.04045 ? each / 12.92 : ((each + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18;
}
