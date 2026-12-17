import remend from "remend";
import { parseMarkdownIntoBlocks } from "streamdown";
import { describe, expect, it } from "vitest";
import { createBlockSplitter, FILE_FRAGMENT, parseMarkdownBlocks } from "./markdownPipeline";

/** Every kind of block the split knows, and the ones that reach across a blank line. */
const PIECES = [
  "# A heading",
  "Setext\n======",
  "A paragraph with **bold**, `code` and a [link](https://example.com).\nIts second line.",
  "Another paragraph, ending in a colon:",
  "- one\n- two\n\n  still two\n- three",
  "1. first\n2. second\n   - nested\n\n     deep\n3. third",
  "1986. A year, not a list",
  "> a quote\n> on two lines\n\n> and a second",
  "```ts\nconst a = `<b>`; // $$ in a fence\n\nconst b = 2;\n```",
  "~~~\nopen ``` inside\n~~~",
  "````md\n```\nnested\n```\n````",
  "    indented code\n\n    still code",
  "<div>\n\n**inside html**\n\n</div>",
  "<details>\n<summary>More</summary>\n\nbody\n\n</details>",
  "<!-- a comment\n\nover a blank line -->",
  "| a | b |\n| - | - |\n| 1 | 2 |",
  "$$\nx^2 + y^2\n\n= z^2\n$$",
  "Inline $$a$$ and $$b$$ math.",
  "An odd $$ left open",
  "---",
  "* * *",
  "[ref]: https://example.com 'Title'",
  "Text with a hard  \nbreak and a trailing \\\nslash",
  "*emphasis first* then text",
  "\tcode by a tab",
  "   three spaces, still a paragraph",
  "a\n\t\nb",
  "end with spaces   ",
];

const JOINS = ["\n\n", "\n", "\n\n\n", "\n \n", "\n\n  \n\n"];

function rng(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

function document(next: (n: number) => number, pieces = 2 + next(7)): string {
  let text = "";
  for (let i = 0; i < pieces; i++) text += PIECES[next(PIECES.length)] + JOINS[next(JOINS.length)];
  return text;
}

/** Stream `text` in the given steps; each step's blocks must be what a whole split gives. */
function streams(text: string, step: (at: number) => number, close: (t: string) => string = (t) => t): void {
  const split = createBlockSplitter();
  for (let end = 1; ; end += step(end)) {
    const shown = close(text.slice(0, Math.min(end, text.length)));
    expect(split(shown), JSON.stringify(shown)).toEqual(parseMarkdownIntoBlocks(shown));
    if (end >= text.length) break;
  }
}

describe("the block split that remembers", () => {
  it("gives a whole split's blocks at every character of every kind of block", () => {
    const text = PIECES.join("\n\n") + "\n";
    streams(text, () => 1);
    streams(text, () => 1, remend);
  });

  it("gives a whole split's blocks over random documents and chunk sizes", () => {
    const next = rng(0xd0c);
    for (let round = 0; round < 150; round++) {
      const text = document(next);
      const most = 1 + next(40);
      streams(text, () => 1 + next(most), round % 2 ? remend : undefined);
    }
  });

  it("gives a whole split's blocks with a footnote or a carriage return in the text", () => {
    const base = PIECES.slice(0, 6).join("\n\n");
    streams(`${base}\n\nA note[^1] here.\n\n[^1]: The note.\n\nAfter.`, () => 1);
    streams(`${base}\r\n\r\nWindows lines\r\n\r\nand more\r\n`, () => 1);
    streams(`${base}\n\nold Mac\r\rlines\n\nand more`, () => 1);
  });

  it("holds where the lexer reaches back: a line of one tab, a link definition given twice", () => {
    // A tab alone is a blank line to the lexer's space rule, and a line of the paragraph above it
    // unless the next line interrupts: no cut there.
    streams("  cont\n*em*\n\t\n  - n and more\n\nlast", () => 1);
    streams("a\ntext here\n\t\n-->\n<\n\nlast", () => 1);
    // The lexer drops a second definition of a name from its blocks.
    streams("[a]: /u\n**b\n\nx\n\n- item\n*em*\n \n[a]: /u\n# h\n\nlast", () => 1);
    streams("> [a]: /u\n\npara\n\nmore\n\n> [a]: /v\n\n> more\n\n[a]: /w\n\nlast", () => 1);
  });

  it("starts over when the text is not the last one grown", () => {
    const split = createBlockSplitter();
    const a = "One.\n\nTwo.\n\nThree.\n\nFour";
    split(a.slice(0, 12));
    split(a);
    const b = "One!\n\nOther.\n\n- list\n\nEnd";
    expect(split(b)).toEqual(parseMarkdownIntoBlocks(b));
    expect(split(a.slice(0, 9))).toEqual(parseMarkdownIntoBlocks(a.slice(0, 9)));
    expect(split("")).toEqual(parseMarkdownIntoBlocks(""));
  });

  it("splits only the text after the last sealed block once a row streams", () => {
    const seen: string[] = [];
    const split = createBlockSplitter((text) => {
      seen.push(text);
      return parseMarkdownIntoBlocks(text);
    });
    const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} of the answer.`);
    const settled = paragraphs.join("\n\n");
    split(settled + "\n\nThe la");
    split(settled + "\n\nThe last on");
    seen.length = 0;
    const text = settled + "\n\nThe last one, still stream";
    expect(split(text)).toEqual(parseMarkdownIntoBlocks(text));
    expect(seen).toEqual(["The last one, still stream"]);
  });

  it("pays one plain split for a text given once", () => {
    const seen: string[] = [];
    const split = createBlockSplitter((text) => {
      seen.push(text);
      return parseMarkdownIntoBlocks(text);
    });
    const text = "One.\n\nTwo.\n\nThree.";
    split(text);
    expect(seen).toEqual([text]);
  });

  it("never cuts after a block that can take in what follows a blank line", () => {
    for (const open of ["- a list", "> a quote", "    indented", "<div>", "[ref]: /url", "1. numbered", "```\nopen fence"]) {
      const seen: string[] = [];
      const split = createBlockSplitter((text) => {
        seen.push(text);
        return parseMarkdownIntoBlocks(text);
      });
      const text = `${open}\n\nnext\n\n${open}\n\nlast`;
      split(text.slice(0, -1));
      seen.length = 0;
      split(text);
      // No split starts at "next": that would be a cut just after the open block.
      for (const part of seen) expect(part === text || text.endsWith(part) && !part.startsWith("next"), part).toBe(true);
      expect(split(text)).toEqual(parseMarkdownIntoBlocks(text));
    }
  });
});

describe("transcript links", () => {
  it.each([
    "https://example.com/x", "/srv/agents/work/temp-code/docs/box.md", "./docs/box.md",
    "docs/box.md", ".temp-code/plan-x.md", "src/main/update.ts:12",
    "file:///srv/agents/work/temp-code/docs/box.md", "sandbox:/srv/agents/work/temp-code/.temp-code/plan-x.md",
    "sandbox:docs/box.md", "~/Desktop/report.pdf", "C:/Users/x/file.txt",
    "#thread:abc", "#lifeos:people:abc", "#guest:abcdefgh",
  ])("keeps %s", (href) => {
    const tree = parseMarkdownBlocks(`[open](${href})`)[0].hast;
    const target = /^(https:|#)/.test(href) ? href : FILE_FRAGMENT + href;
    expect(JSON.stringify(tree)).toContain(`"href":"${target}"`);
  });

  it.each(["javascript:alert(1)", "data:text/html,test", "vbscript:evil.js", "unknown:abc"])("drops %s but keeps its words", (href) => {
    const tree = JSON.stringify(parseMarkdownBlocks(`[open](${href})`)[0].hast);
    expect(tree).toContain('"value":"open"');
    expect(tree).not.toContain('"tagName":"a"');
    expect(tree).not.toContain("[blocked]");
  });
});
