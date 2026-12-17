/**
 * The markdown pipeline, in one place so the parse worker (markdown.worker.ts)
 * and the main thread (surfaces/AgentMarkdown.tsx) build the same tree from
 * the same text: streamdown's own block split and remark → rehype chain
 * with the plugin lists the transcript renders with. A worker parse lands
 * in the hast cache keyed by block text, which is the key streamdown's
 * pipeline reads back through `restoreHast` (lib/markdownCache.ts), so the
 * markup is byte for byte what a main-thread parse would give.
 */
import type { Root as HastRoot } from "hast";
import { harden } from "rehype-harden";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remend from "remend";
import { defaultRehypePlugins, defaultRemarkPlugins, parseMarkdownIntoBlocks } from "streamdown";
import { unified, type PluggableList } from "unified";
import { visit } from "unist-util-visit";
import { parseFileHref } from "./paths";
import remarkGfmRead from "./remarkGfmRead";

/** Keep file targets inert through sanitizing and hardening. The cache belongs
 *  to the text alone, so only MarkdownLink resolves against the real cwd. */
export const FILE_FRAGMENT = "#docket-file:";
function fileLinks() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      if (node.tagName !== "a") return;
      const href = node.properties.href;
      if (typeof href === "string" && parseFileHref(href, "/")) node.properties.href = FILE_FRAGMENT + href;
    });
  };
}

/**
 * `raw` is streamdown's own import of rehype-raw, which the build aliases to
 * lib/rehypeRawLazy.ts: a block with no HTML in its tree skips the second
 * parse, and parse5 stays out of the window's first paint. Streamdown looks
 * for this very function in the list, so it must be the one it imported.
 */
export const MARKDOWN_REHYPE_PLUGINS: PluggableList = [
  defaultRehypePlugins.raw,
  fileLinks,
  defaultRehypePlugins.sanitize,
  [
    harden,
    {
      allowedImagePrefixes: [] as string[],
      allowedLinkPrefixes: ["*"],
      linkBlockPolicy: "text-only" as const,
      allowDataImages: true,
      imageBlockPolicy: "remove" as const,
    },
  ],
];

/**
 * Streamdown's two, with GFM as our reading half (lib/remarkGfmRead.ts): it
 * reads a text that can hold no bare link or table without those readers.
 */
export const MARKDOWN_REMARK_PLUGINS: PluggableList = [[remarkGfmRead, {}], defaultRemarkPlugins.codeMeta];

/**
 * The blocks streamdown renders a text as: it closes what streaming left
 * open (remend) and splits on top-level markdown blocks. Each block is
 * parsed, memoised and cached on its own.
 */
export function splitMarkdown(text: string): string[] {
  return parseMarkdownIntoBlocks(remend(text));
}

const BLANK_FIRST_LINE = /^[ \t]*(?:\n|$)/;
/**
 * Blank lines that end a paragraph whatever follows: the first is empty or
 * spaces alone. A line of one tab is blank to the lexer's space rule and yet
 * a line of the paragraph when the next line does not interrupt it.
 */
const BLANK_LINES = /^\n *\n(?:[ \t]*\n)*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** A first line that may open a block able to run on past a blank line: indented code, a quote, a list, HTML, a definition. */
const OPEN_ENDED = /^(?: {4}|\t| {1,3}\t| {0,3}(?:>|[-+*](?:[ \t]|\n|$)|\d{1,9}[.)]|<|\[))/;

/** A block nothing after its blank line can reach back into: a closed fence, or one that opens as plain text. */
function sealed(block: string): boolean {
  const open = FENCE_OPEN.exec(block);
  if (!open) return !OPEN_ENDED.test(block) && !block.includes("$$");
  const lastLine = block.lastIndexOf("\n");
  const close = lastLine < 0 ? null : FENCE_CLOSE.exec(block.slice(lastLine + 1));
  return close !== null && close[1][0] === open[1][0] && close[1].length >= open[1].length;
}

/** No sign the split treats the text as one piece (a footnote) or changes its length (a carriage return). */
const plain = (text: string): boolean => !text.includes("\r") && !text.includes("[^");

function sameBlocks(a: readonly string[], b: readonly string[], from: number): boolean {
  if (a.length !== b.length - from) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[from + i]) return false;
  return true;
}

/**
 * A block split that remembers: one per streaming row, given to streamdown
 * as its split. Streamdown splits the whole text again at every delta, so a
 * long answer paid for its full length each frame. This keeps the blocks up
 * to a cut and splits only what follows it, as long as the next text still
 * starts with the text up to the cut.
 *
 * The cut sits after a run of blank lines that follows a sealed block, with
 * a block after it. There the split has nothing open (no HTML it is inside,
 * no `$$` waiting for its pair) and the lexer starts as it does at the top
 * of a text. A quote, a list, indented code, HTML and a definition can take
 * in what comes after a blank line, so none of them is cut after. The lexer
 * keeps one thing across blocks, the link definitions it has read (a second
 * one of a name is dropped from the blocks), so a text with `]:` on both
 * sides of the cut is split whole. So is a text with a footnote (one block)
 * or a carriage return (lengths change), and any text the rule does not
 * cover. Before a cut moves, the blocks after it are split alone and must be
 * the same. The first call is one plain split: a row that settles in one
 * text pays nothing.
 */
export function createBlockSplitter(split: (text: string) => string[] = parseMarkdownIntoBlocks): (text: string) => string[] {
  let prefix = "";
  let head: string[] = [];
  let defined = false;
  let calls = 0;
  return (text) => {
    calls++;
    let tail = prefix !== "" && text.startsWith(prefix) ? text.slice(prefix.length) : null;
    if (tail !== null && (BLANK_FIRST_LINE.test(tail) || !plain(tail) || (defined && tail.includes("]:")))) tail = null;
    const kept = tail !== null;
    if (tail === null) {
      tail = text;
      prefix = "";
      head = [];
      defined = false;
    }
    const blocks = split(tail);
    const all = head.length > 0 ? head.concat(blocks) : blocks;
    if (calls === 1 || blocks.length < 3 || !(kept || plain(tail))) return all;
    let cut = blocks.length - 2;
    while (cut >= 1 && !(BLANK_LINES.test(blocks[cut]) && sealed(blocks[cut - 1]))) cut--;
    if (cut < 1) return all;
    let through = 0;
    let length = 0;
    for (let i = 0; i < blocks.length; i++) {
      length += blocks[i].length;
      if (i === cut) through = length;
    }
    if (length !== tail.length || !sameBlocks(split(tail.slice(through)), blocks, cut + 1)) return all;
    defined ||= tail.slice(0, through).includes("]:");
    prefix = text.slice(0, text.length - tail.length + through);
    head = head.concat(blocks.slice(0, cut + 1));
    return all;
  };
}

type Processor = { parse: (doc: string) => unknown; runSync: (tree: unknown, file: string) => unknown };

let processor: Processor | null = null;

/** Streamdown's processor for these plugin lists: rehype-raw is in the
 *  chain, so no html-to-text step is added before remark-rehype. */
function parser(): Processor {
  if (!processor) {
    processor = unified()
      .use(remarkParse)
      .use(MARKDOWN_REMARK_PLUGINS)
      .use(remarkRehype, { allowDangerousHtml: true })
      .use(MARKDOWN_REHYPE_PLUGINS) as unknown as Processor;
  }
  return processor;
}

export type ParsedBlock = { text: string; hast: HastRoot };

/** Every block of `text` with its hast, ready for the cache. */
export function parseMarkdownBlocks(text: string): ParsedBlock[] {
  const p = parser();
  return splitMarkdown(text).map((block) => ({
    text: block,
    hast: p.runSync(p.parse(block), block) as HastRoot,
  }));
}

export { digestOf } from "./markdownDigest";
