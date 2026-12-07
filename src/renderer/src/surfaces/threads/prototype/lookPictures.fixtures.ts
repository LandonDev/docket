/**
 * Pictures for the prototype view's preview and tests: one menu drawn in
 * four arrangements, the kind of thing a prototype thread shows, and one
 * tall page. They are pictures, never interface, so their colours are their
 * own (the colour guard reads no fixture).
 */

const INK = { ground: "#17181b", panel: "#1f2125", line: "#2c2f35", text: "#d7d9de", soft: "#7d828c", accent: "#5b9dff" };
const rect = (x: number, y: number, w: number, h: number, fill: string, r = 6): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const rows = (x: number, y: number, w: number, count: number, gap = 44): string =>
  Array.from({ length: count }, (_, i) => rect(x, y + i * gap, w - (i % 3) * 60, 14, i === 1 ? INK.text : INK.soft, 4)).join("");

const screens: Record<string, string> = {
  head: `${rect(0, 0, 1280, 800, INK.ground, 0)}${rect(0, 0, 1280, 64, INK.panel, 0)}${rect(32, 22, 180, 20, INK.text, 5)}${rect(1040, 18, 208, 28, INK.accent, 8)}${rect(32, 104, 1216, 120, INK.panel, 12)}${rows(64, 136, 520, 2, 36)}${rows(32, 280, 760, 9)}`,
  feed: `${rect(0, 0, 1280, 800, INK.ground, 0)}${rect(340, 0, 600, 800, INK.panel, 0)}${rect(372, 40, 220, 22, INK.text, 5)}${Array.from({ length: 7 }, (_, i) => `${rect(372, 104 + i * 92, 536, 72, INK.ground, 10)}${rect(392, 124 + i * 92, 300 - (i % 2) * 80, 12, INK.text, 4)}${rect(392, 146 + i * 92, 420, 10, INK.soft, 4)}`).join("")}`,
  modes: `${rect(0, 0, 1280, 800, INK.ground, 0)}${rect(0, 0, 280, 800, INK.panel, 0)}${rows(28, 40, 220, 12, 40)}${rect(312, 32, 200, 32, INK.line, 16)}${rect(316, 36, 96, 24, INK.accent, 12)}${rect(312, 96, 456, 300, INK.panel, 12)}${rect(792, 96, 456, 300, INK.panel, 12)}${rect(312, 420, 936, 340, INK.panel, 12)}${rows(344, 452, 600, 6)}`,
  rail: `${rect(0, 0, 1280, 800, INK.ground, 0)}${rect(0, 0, 72, 800, INK.panel, 0)}${Array.from({ length: 6 }, (_, i) => rect(20, 28 + i * 56, 32, 32, i === 0 ? INK.accent : INK.line, 8)).join("")}${rect(104, 32, 260, 22, INK.text, 5)}${rows(104, 96, 880, 14, 46)}`,
  // A tall page: a look is shown whole, never cropped.
  tall: `${rect(0, 0, 800, 1400, INK.ground, 0)}${rect(40, 40, 720, 180, INK.panel, 12)}${rows(72, 80, 420, 3, 36)}${rows(40, 280, 700, 22, 48)}`,
};
export const lookPictureSize = (key: string): [number, number] => (key === "tall" ? [800, 1400] : [1280, 800]);
export const lookPicture = (key: string): string => {
  const [w, h] = lookPictureSize(key);
  return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${screens[key]}</svg>`)}`;
};

export const hasLookPicture = (key: string): boolean => key in screens;
