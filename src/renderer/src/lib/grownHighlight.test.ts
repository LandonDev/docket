import { bundledLanguages, createHighlighter, hastToHtml, type Highlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { beforeAll, describe, expect, it } from "vitest";
import { createGrownHighlight } from "./grownHighlight";
import { SAMPLES } from "./grownHighlight.test-support";
import { LANGS } from "./highlightLanguages";
import { TRANSCRIPT_CODE_THEME_NAME as theme, transcriptCodeTheme } from "./transcriptCodeTheme";

type Lang = keyof typeof SAMPLES;
const ALL = Object.keys(SAMPLES) as Lang[];

let shiki: Highlighter;
beforeAll(async () => {
  shiki = await createHighlighter({
    themes: [transcriptCodeTheme],
    langs: ALL.filter((lang) => lang in bundledLanguages),
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
});

const whole = (code: string, lang: string) => shiki.codeToHtml(code, { lang, theme }).replace(/\n(?=<span class="line")/g, "");
const html = (open: string, lines: string[]) => `${open}${lines.map((line) => `<span class="line">${line}</span>`).join("")}</code></pre>`;
const grower = () => createGrownHighlight(shiki as never, hastToHtml, theme);

/** `code` grown to each of `cuts`, every answer held to a whole run's. */
function grows(code: string, lang: Lang, cuts: Iterable<number>): void {
  const grow = grower();
  let lines: string[] = [];
  for (const end of cuts) {
    const text = code.slice(0, end);
    const answer = grow("a", text, lang);
    lines = lines.slice(0, answer.from).concat(answer.lines);
    if (html(answer.open, lines) !== whole(text, lang)) expect(html(answer.open, lines), JSON.stringify(text)).toBe(whole(text, lang));
  }
}

function* randomCuts(length: number, most: number, seed: number): Generator<number> {
  let s = seed;
  for (let at = 0; at < length; ) {
    s = (s * 1664525 + 1013904223) >>> 0;
    at = Math.min(length, at + 1 + (s % most));
    yield at;
  }
}

describe("a fence coloured as it grows gives a whole run's lines", () => {
  it("has a sample for every language the transcript colours", () => {
    expect(ALL.filter((lang) => lang !== "text").sort()).toEqual([...LANGS].sort());
  });

  it.each(ALL)("%s: cut at random places, with either line ending", (lang) => {
    const code = SAMPLES[lang];
    grows(code, lang, randomCuts(code.length, 40, 7));
    grows(code, lang, randomCuts(code.length, 120, 11));
    const windows = code.replace(/\n/g, "\r\n");
    grows(windows, lang, randomCuts(windows.length, 60, 13));
  });

  it.each(["typescript", "bash", "markdown"] as const)("%s: at every character of its first lines", (lang) => {
    grows(SAMPLES[lang], lang, Array.from({ length: 261 }, (_, end) => end));
  });

  it("holds over a line of 10,000 characters, tabs, and lines of nothing", () => {
    const wide = `const a = [${"1, ".repeat(3_300)}];`;
    expect(wide.length).toBeGreaterThan(9_900);
    grows(`/* a\n${wide}\n\n\n\t\t*/ let b = \`\n\t${wide}\n\`;\n\t \n`, "typescript", randomCuts(20_100, 5_000, 3));
  });

  it("starts again when the text it had is not the start of the new one, and when many stream at once", () => {
    const grow = grower();
    grow("a", "const a = 1;\nconst b = 2;\nlet", "typescript");
    const other = "/* c\n d */\nlet e";
    const answer = grow("a", other, "typescript");
    expect(answer.from).toBe(0);
    expect(html(answer.open, answer.lines)).toBe(whole(other, "typescript"));
    for (let i = 0; i < 8; i++) grow(`b${i}`, other, "typescript");
    expect(grow("a", `${other}\nf`, "typescript").from).toBe(0);
    expect(grow("b7", `${other}\nf`, "typescript").from).toBe(2);
  });
});
