import { describe, expect, it } from "vitest";
import { FIFTEEN_CLAUDE, madeShape, TWO_CODEX, type Made } from "./usageShape.fixtures";
import { foldRows, leftOutWords, outWords, rowSaid, sumWords, usageRows, whenWords } from "./usageWords";

const NOW = Date.UTC(2026, 11, 19, 18, 0);
const HOUR = 60 * 60_000;
const one: Made[] = [{ name: "a", used: { Weekly: 40 }, hours: 72 }];
const five = { claude: FIFTEEN_CLAUDE, codex: TWO_CODEX };

describe("usageRows", () => {
  it("adds every account up per provider, used of the whole, in one order", () => {
    const words = (...at: number[]) => usageRows(at.map(time => madeShape(time, { codex: TWO_CODEX, claude: FIFTEEN_CLAUDE })), NOW).map(row => [row.provider, sumWords(row.week!)]);
    expect(words(NOW)).toEqual([["claude", "896% of 1450%"], ["codex", "21% of 120%"]]);
    // Two computers that hold the same accounts, whichever is newer.
    expect(words(NOW, NOW - HOUR)).toEqual(words(NOW));
    expect(words(NOW - HOUR, NOW)).toEqual(words(NOW));
  });
});

describe("foldRows", () => {
  it("draws up to three, else the first two and the rest behind a count, and none with no week", () => {
    const rows = usageRows([madeShape(NOW, { ...five, muse: one, antigravity: one })], NOW);
    expect(foldRows(rows.slice(0, 3))).toEqual({ shown: rows.slice(0, 3), folded: [] });
    expect(foldRows(rows)).toEqual({ shown: rows.slice(0, 2), folded: rows.slice(2) });
    expect(foldRows(usageRows([madeShape(NOW, { claude: [{ name: "a", unread: true }] })], NOW))).toEqual({ shown: [], folded: [] });
  });
});

describe("the words", () => {
  it("name a time within a day by the clock and a later one by how far off it is", () => {
    expect(whenWords(NOW + 2 * HOUR, NOW)).toMatch(/^\d{1,2}:\d{2} [AP]M$/);
    expect(whenWords(NOW + 72 * HOUR, NOW)).toBe("in 3d");
    expect([whenWords(null, NOW), whenWords(NOW, NOW)]).toEqual([null, null]);
  });

  it("say a provider whole: what is used, then the next refill, or that it is out", () => {
    const said = (rows: Made[]) => foldRows(usageRows([madeShape(NOW, { claude: rows })], NOW)).shown.map(row => rowSaid(row, NOW));
    expect(said(one)).toEqual(["Claude, 40% of 100% used, next refill in 3d"]);
    expect(said([{ ...one[0]!, used: { Weekly: 100 } }])).toEqual(["Claude, 100% of 100% used, out, next refill in 3d"]);
    expect(outWords({ resetsAt: null }, NOW)).toBe("Out");
  });

  it("say how many accounts the sums leave out, and why", () => {
    expect(leftOutWords({ signedOut: 0, unread: 0 })).toBeNull();
    expect(leftOutWords({ signedOut: 1, unread: 0 })).toBe("1 account left out, signed out");
    expect(leftOutWords({ signedOut: 2, unread: 1 })).toBe("3 accounts left out, 2 signed out and 1 not read");
  });
});
