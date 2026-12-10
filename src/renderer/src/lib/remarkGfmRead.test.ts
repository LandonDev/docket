import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import remarkGfmRead from "./remarkGfmRead";

const SAMPLE = [
  "| a | b |", "| :- | -: |", "| 1 | ~~2~~ |", "",
  "- [ ] open", "- [x] done", "",
  "See www.example.com, https://example.com/x?y=1 and someone@example.com.", "",
  "A note[^1] and ~one~ ~~two~~ strikes.", "", "[^1]: The footnote, *with* emphasis.", "",
  "```ts", "const x = 1", "```", "",
  "<b>raw</b> and a \\| pipe",
].join("\n");

const tree = (plugin: typeof remarkGfm, options?: Parameters<typeof remarkGfm>[0]) =>
  unified().use(remarkParse).use(plugin, options).parse(SAMPLE);

describe("remark-gfm's reading half", () => {
  it("reads every GFM construct to the tree the package reads", () => {
    const read = unified().use(remarkParse).use(remarkGfmRead).parse(SAMPLE);
    expect(read).toEqual(tree(remarkGfm));
    // The tree has the constructs it should, so equality is not two empty trees.
    const kinds = new Set<string>();
    const walk = (n: { type: string; children?: unknown[] }): void => {
      kinds.add(n.type);
      for (const c of (n.children ?? []) as { type: string }[]) walk(c);
    };
    walk(read as never);
    for (const kind of ["table", "delete", "footnoteReference", "footnoteDefinition", "link", "listItem"]) expect(kinds, kind).toContain(kind);
  });

  it("takes the same options: single tildes off", () => {
    const read = unified().use(remarkParse).use(remarkGfmRead, { singleTilde: false }).parse(SAMPLE);
    expect(read).toEqual(tree(remarkGfm, { singleTilde: false }));
  });

  // A text with no sign of a bare link or a table is read without those two readers. Each of these
  // is built to carry one past a careless test: a character reference or an escape that spells the
  // sign, a delimiter row with no pipe, one inside a quote or a list, old Mac line endings.
  const SLY = [
    "plain prose, nothing to find",
    "mail me&#64;example.com today",
    "see &#119;ww.example.com and h&#116;tp://example.com",
    "www\\.example.com and http\\://example.com and a\\@b.co",
    "WWW.EXAMPLE.COM HTTPS://EXAMPLE.COM/X",
    "a\n:-\n1",
    "a\n-:\n1",
    "a | b\n- | -\n1 | 2",
    "> a | b\n> -|-\n> 1 | 2",
    "- item\n\n  a | b\n  :-: | -\n  1 | 2",
    "1. a|b\n   -|-\n   1|2",
    "a | b\r\n--|--\r\n1 | 2",
    "a | b\r-|-\r1 | 2",
    "a | b\n\t-|-\n1|2",
    "a | b\n-|- x\n1 | 2",
    "a\n---\nb",
    "a\n- - -\nb",
    "| only a header |",
    "~one~ and [^n] and - [ ] not a task\n\n[^n]: note",
  ];

  it("reads a text built to slip past the link and table tests as the package does", () => {
    const ours = unified().use(remarkParse).use(remarkGfmRead);
    const theirs = unified().use(remarkParse).use(remarkGfm);
    for (const text of SLY) expect(ours.parse(text), JSON.stringify(text)).toEqual(theirs.parse(text));
  });

  it("reads random texts over the signs' own letters as the package does", () => {
    const ours = unified().use(remarkParse).use(remarkGfmRead);
    const theirs = unified().use(remarkParse).use(remarkGfm);
    let seed = 0x5eed;
    const next = (n: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    const ALPHABETS = ["|:- \t>a\n", "|:-\n\r ab", "wh tp:/.@&#;\\64s\n", "- >|:\n1.a ", "wW.hHtTpPsS:/a@b.co &\n"];
    let tables = 0;
    let links = 0;
    for (let round = 0; round < 3000; round++) {
      const letters = ALPHABETS[next(ALPHABETS.length)];
      let text = "";
      for (let i = next(28) + 1; i > 0; i--) text += letters[next(letters.length)];
      const want = theirs.parse(text);
      expect(ours.parse(text), JSON.stringify(text)).toEqual(want);
      const drawn = JSON.stringify(want);
      if (drawn.includes('"type":"table"')) tables++;
      if (drawn.includes('"type":"link"')) links++;
    }
    // The texts do hold what the two tests guard, so equality is not over plain prose alone.
    expect(tables).toBeGreaterThan(20);
    expect(links).toBeGreaterThan(20);
  });

  it("reads one text after another with the readers each needs", () => {
    const ours = unified().use(remarkParse).use(remarkGfmRead);
    const theirs = unified().use(remarkParse).use(remarkGfm);
    const texts = ["plain", "a | b\n-|-\n1 | 2", "plain again", "www.example.com", "a | b\n-|-\nwww.example.com | x", "plain"];
    for (const text of texts) expect(ours.parse(text), text).toEqual(theirs.parse(text));
  });

  it("registers no writer", () => {
    const processor = unified().use(remarkParse).use(remarkGfmRead);
    processor.freeze();
    expect((processor.data() as { toMarkdownExtensions?: unknown[] }).toMarkdownExtensions).toBeUndefined();
  });
});
