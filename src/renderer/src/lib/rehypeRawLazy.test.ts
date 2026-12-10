/**
 * The lazy rehype-raw against the package it stands in for: the markup a row draws is the same
 * with the HTML parser handed in, a text with no HTML never asks for it, and a text that has
 * some while the parser is still loading is marked, drawn without its tags and never kept.
 */
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { Root } from "hast";
import { raw } from "hast-util-raw";
import { renderToStaticMarkup } from "react-dom/server";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remend from "remend";
import { defaultRemarkPlugins } from "streamdown";
import { unified } from "unified";
import { VFile } from "vfile";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasHast, restoreHast } from "./markdownCache";
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from "./markdownPipeline";
import rehypeRawLazy, { loadRaw, onRawLoaded, provideRaw, rawLoaded } from "./rehypeRawLazy";
import { transcriptRenderCache } from "./renderCache";

const SAFETY = MARKDOWN_REHYPE_PLUGINS.slice(1);

/** The pipeline as it was: the packages themselves, every block through parse5. */
const before = unified()
  .use(remarkParse)
  .use([[remarkGfm, {}], defaultRemarkPlugins.codeMeta])
  .use(remarkRehype, { allowDangerousHtml: true })
  .use([rehypeRaw, ...SAFETY]);

/** The pipeline the build makes: our GFM reader, and this file where streamdown imports rehype-raw. */
const after = unified()
  .use(remarkParse)
  .use(MARKDOWN_REMARK_PLUGINS)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use([rehypeRawLazy, ...SAFETY]);

type Chain = { parse: (text: string) => unknown; runSync: (tree: never, file: VFile) => unknown };

function run(chain: Chain, text: string): { tree: Root; file: VFile } {
  const file = new VFile(text);
  return { tree: chain.runSync(chain.parse(text) as never, file) as Root, file };
}

/**
 * What React draws from a tree, the way streamdown turns its hast into elements. One thing is
 * levelled: parse5 lifts the line breaks between a table's rows out in front of the table, where
 * they are blank space between two blocks; a tree that skipped parse5 has none there.
 */
const markup = (tree: Root): string =>
  renderToStaticMarkup(toJsxRuntime(tree, { Fragment, jsx, jsxs, passKeys: true, passNode: false })).replace(/\n+(?=<table)/g, "");

const drawn = (chain: Chain, text: string): string => markup(run(chain, text).tree);

/** No HTML in the tree: these must never ask for the parser. */
const PLAIN = [
  "",
  "A paragraph with **bold**, *emphasis*, `code` and a [link](https://example.com \"Title\").",
  "# Heading\n\n## Second\n\nSetext\n======",
  "- one\n- two\n  - nested\n\n1. first\n2. second",
  "- [ ] open\n- [x] done",
  "> a quote\n> on two lines\n>\n> - with a list",
  "```ts\nconst a: Array<string> = [];\nif (a < b) {}\n```",
  "    indented <div> code",
  "| a | b |\n| :- | -: |\n| 1 | ~~2~~ |\n| `x<y` | www.example.com |",
  "A note[^1] and another[^long].\n\n[^1]: The note.\n\n[^long]: A second, with **bold**.",
  "See www.example.com, https://example.com/x?y=1 and someone@example.com.",
  "a < b and 1 <2, x<y, 3 > 2, << and <- and <=",
  "An autolink <https://example.com> and <mail@example.com>.",
  "Entities: &lt;b&gt; &amp; &copy; &#60;i&#62; and an escape \\<b>.",
  "Code spans hold it: `<b>bold</b>` and ``<script>``.",
  "![an image](https://example.com/a.png) and ![data](data:image/png;base64,AAAA)",
  "[ref]: https://example.com\n\nA [ref] and a [missing] one.",
  "Hard  \nbreak and a trailing \\\nslash\n\n---\n\n* * *",
  "$$\nx < y\n$$ and inline $a<b$",
  "[a link](javascript:alert(1)) and [another](vbscript:x) and [ok](/path#frag)",
];

/** HTML in the tree: parse5 has work here. */
const HTML = [
  "Inline <b>bold</b>, <i>it</i>, <kbd>⌘K</kbd>, <sub>2</sub> and a<br>break.",
  "<div>\n\n**markdown inside html**\n\n</div>",
  "<div align=\"center\">\n  <img src=\"https://example.com/a.png\" width=\"40\" alt=\"logo\">\n</div>",
  "<details>\n<summary>More</summary>\n\nbody with `code`\n\n- a list\n\n</details>",
  "<!-- a comment -->\n\nText after.",
  "Text <!-- inline comment --> goes on.",
  "<script>alert(1)</script>\n\nafter the script",
  "<img src=x onerror=\"alert(1)\"> and <a href=\"javascript:alert(1)\" onclick=\"x()\">a link</a>",
  "<a href=\"https://example.com\" target=\"_blank\" rel=\"noopener\">ok</a> <a name=\"anchor\"></a>",
  "An unclosed <b>bold that runs on\n\nand a next paragraph",
  "Crossed <b><i>tags</b></i> here",
  "<span>**bold in a span**</span> and <em>*both*</em>",
  "| a | b |\n| - | - |\n| <b>1</b> | <br> two |\n| `<x>` | <code>y</code> |",
  "- <b>item</b> one\n- item <i>two</i>\n\n  <p>a paragraph</p>",
  "> <b>quoted</b> html\n>\n> <div>block</div>",
  "<table>\n<tr><th>a</th><th>b</th></tr>\n<tr><td>1</td><td>2</td></tr>\n</table>",
  "<table><tbody><tr><td>\n\n**cell**\n\n</td></tr></tbody></table>",
  "<p>one<p>two\n\n<ul><li>a<li>b</ul>",
  "<svg width=\"10\" height=\"10\"><circle cx=\"5\" cy=\"5\" r=\"4\"/></svg>",
  "<custom-tag attr=\"1\">text</custom-tag> and <UPPER>case</UPPER>",
  "<h1 id=\"x\" class=\"y\" style=\"color:red\">Styled</h1>",
  "<input type=\"checkbox\" checked disabled> <button onclick=\"x\">press</button> <form action=\"/x\">f</form>",
  "<iframe src=\"https://example.com\"></iframe>\n\n<style>p{color:red}</style>\n\n<object data=\"x\"></object>",
  "A note[^1] with <b>html</b>.\n\n[^1]: The <i>note</i>.",
  "<pre><code>plain &lt;pre&gt;\n  kept</code></pre>",
  "Entities in html: <b>&amp; &lt; &copy; &#x41;</b>",
  "<p>\nline one\nline two\n</p>\n\n<hr>\n\n<blockquote>q</blockquote>",
  "<details open><summary>Open</summary>shown</details>",
  "text <br/> self-closed <hr /> and <img src=\"https://example.com/b.png\"/>",
  "</b> a stray close and <b",
  "<ruby>漢<rt>kan</rt></ruby> <del>gone</del> <ins>new</ins> <mark>m</mark>",
];

describe("rehype-raw, run only where a text has HTML", () => {
  beforeEach(() => {
    provideRaw(null);
    transcriptRenderCache.clear();
  });
  afterEach(() => provideRaw(null));

  it("draws the markup the package draws, the parser handed in", () => {
    provideRaw(raw);
    for (const text of [...PLAIN, ...HTML]) expect(drawn(after, text), JSON.stringify(text)).toBe(drawn(before, text));
    // The corpus does reach parse5, so equality is not over plain prose alone.
    expect(HTML.filter((text) => drawn(before, text).includes("<b>")).length).toBeGreaterThan(5);
  });

  it("draws the package's markup at every step of a text as it streams", () => {
    provideRaw(raw);
    const all = [...PLAIN, ...HTML];
    for (let i = 0; i < all.length; i++) {
      const text = all[i];
      for (let end = 1 + (i % 3); end < text.length; end += 3) {
        const shown = remend(text.slice(0, end));
        expect(drawn(after, shown), JSON.stringify(shown)).toBe(drawn(before, shown));
      }
    }
  });

  it("draws the package's markup for a text with no HTML and never asks for the parser", () => {
    for (const text of PLAIN) {
      const { tree, file } = run(after, text);
      expect(markup(tree), JSON.stringify(text)).toBe(drawn(before, text));
      expect(file.data.rawPending, JSON.stringify(text)).toBeUndefined();
    }
    expect(rawLoaded()).toBe(false);
  });

  it("marks a text with HTML while the parser loads, draws it with no tag of its own, then in full", async () => {
    const heard = vi.fn();
    const stop = onRawLoaded(heard);
    const text = "Some <b>bold</b> text.\n\n<div onclick=\"x()\">a block</div>";
    const { tree, file } = run(after, text);
    expect(file.data.rawPending).toBe(true);
    // The tags wait for the parser; nothing unsafe is drawn in the meantime.
    expect(markup(tree)).toBe("<p>Some bold text.</p>\n");
    expect(heard).not.toHaveBeenCalled();
    await loadRaw();
    expect(rawLoaded()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    const again = run(after, text);
    expect(again.file.data.rawPending).toBeUndefined();
    expect(markup(again.tree)).toBe(drawn(before, text));
    expect(markup(again.tree)).toContain("<b>bold</b>");
    stop();
  });

  it("drops every raw node of a waiting text: no script, handler or frame reaches the page", async () => {
    for (const text of HTML) {
      const { tree } = run(after, text);
      const html = markup(tree);
      expect(html, JSON.stringify(text)).not.toMatch(/<script|onerror|onclick|javascript:|<iframe|<style|<object|<form/i);
    }
    await loadRaw();
  });

  it("stops telling a listener that left, and tells one that comes after the parser nothing", async () => {
    const left = vi.fn();
    onRawLoaded(left)();
    provideRaw(raw);
    expect(left).not.toHaveBeenCalled();
    const late = vi.fn();
    onRawLoaded(late)();
    expect(late).not.toHaveBeenCalled();
  });

  it("keeps no tree made while the parser loads, and keeps the whole one after", async () => {
    const cached = unified()
      .use(remarkParse)
      .use(MARKDOWN_REMARK_PLUGINS)
      .use(remarkRehype, { allowDangerousHtml: true })
      .use([rehypeRawLazy, ...SAFETY, restoreHast]);
    const text = "Kept only <b>whole</b>.";
    run(cached, text);
    expect(hasHast(text)).toBe(false);
    await loadRaw();
    const { tree } = run(cached, text);
    expect(hasHast(text)).toBe(true);
    expect(markup(tree)).toContain("<b>whole</b>");
    // A text with no HTML is kept at once, parser or not.
    provideRaw(null);
    run(cached, "Plain text.");
    expect(hasHast("Plain text.")).toBe(true);
  });
});
