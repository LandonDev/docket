import { bundledLanguages, createHighlighter, hastToHtml, type Highlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { beforeAll, describe, expect, it } from "vitest";
import { createGrownHighlight } from "./grownHighlight";
import { TRANSCRIPT_CODE_THEME_NAME as theme, transcriptCodeTheme } from "./transcriptCodeTheme";

/** Texts whose state runs over lines: comments, template strings, nested tags, fences, quotes, a here-doc. */
const CODE: Record<string, string> = {
  typescript: 'const a = `one ${b\n  + "two"} three\nfour`;\n/* a\n * b */ let c: Map<string, number>;\n\n\tif (a < 1 && c) {\n  return /x\\/y/g;\n}\n',
  tsx: "export const A = () => (\n  <div className={`x ${y}\n z`}>\n    {/* no\n yes */}\n    <b>&amp; text</b>\n  </div>\n);\n",
  python: 'def f(a):\n    """doc\n    more"""\n    return f"{a!r}" if a else None  # end\n',
  bash: "cat <<'EOF' > a\nif $x\nEOF\nfor i in 1 2; do\n  echo \"$i\n two\"\ndone\n",
  html: "<script>\n  let a = '<p>';\n</script>\n<!-- a\n b -->\n<p class=\"x\">y</p>\n",
  css: "/* a\n b */\n.a > b {\n  color: red;\n}\n",
  json: '{\n  "a": [1, true,\n    "b"]\n}\n',
  markdown: "# a\n\n```ts\nconst a = 1;\n```\n\n- **b\n  c** `d`\n",
  text: "no <b> grammar\n\n  here & there\n",
};

let shiki: Highlighter;
beforeAll(async () => {
  shiki = await createHighlighter({
    themes: [transcriptCodeTheme],
    langs: Object.keys(CODE).filter((lang) => lang in bundledLanguages),
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
});

const whole = (code: string, lang: string) => shiki.codeToHtml(code, { lang, theme }).replace(/\n(?=<span class="line")/g, "");
const html = (open: string, lines: string[]) => `${open}${lines.map((line) => `<span class="line">${line}</span>`).join("")}</code></pre>`;
const grower = () => createGrownHighlight(shiki as never, hastToHtml, theme);

describe("a fence coloured as it grows", () => {
  it.each(Object.keys(CODE))("%s: the lines of a whole run at every character", (lang) => {
    const grow = grower();
    let lines: string[] = [];
    for (let end = 0; end <= CODE[lang].length; end++) {
      const code = CODE[lang].slice(0, end);
      const answer = grow("a", code, lang);
      lines = lines.slice(0, answer.from).concat(answer.lines);
      expect(html(answer.open, lines), JSON.stringify(code)).toBe(whole(code, lang));
    }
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
