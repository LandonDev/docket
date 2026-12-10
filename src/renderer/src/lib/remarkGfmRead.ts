import type { Root } from "mdast";
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import type { Options } from "micromark-extension-gfm";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { combineExtensions } from "micromark-util-combine-extensions";
import type { Extension as MicromarkExtension } from "micromark-util-types";
import type { Processor } from "unified";

/**
 * A text can hold a bare link only with one of these in it: the reader looks for `www.`, `http://`,
 * `https://` and `name@host` in the source and again in the decoded text, where a character
 * reference (`&#64;`) can spell any of them.
 */
const MAY_AUTOLINK = /@|&|www|http/i;

/**
 * A text can hold a table only with a delimiter row: a line of nothing but `|`, `:`, `-` and
 * spaces (after a quote's or a list's indent), with a dash and at least one `|` or `:`.
 */
const MAY_TABLE = /(?:^|[\n\r])[ \t>]*(?=[|:\- \t]*-)(?=[|:\- \t]*[|:])[|:\- \t]+(?=[\n\r]|$)/;

type Reader = { syntax: MicromarkExtension; tree: FromMarkdownExtension[] };

/** GFM's reading extensions in the package's order, less the two a text can be shown not to need. */
function reader(options: Options, autolink: boolean, table: boolean): Reader {
  return {
    syntax: combineExtensions([
      ...(autolink ? [gfmAutolinkLiteral()] : []),
      gfmFootnote(),
      gfmStrikethrough(options),
      ...(table ? [gfmTable()] : []),
      gfmTaskListItem(),
    ]),
    tree: [
      ...(autolink ? [gfmAutolinkLiteralFromMarkdown()] : []),
      gfmFootnoteFromMarkdown(),
      gfmStrikethroughFromMarkdown(),
      ...(table ? [gfmTableFromMarkdown()] : []),
      gfmTaskListItemFromMarkdown(),
    ],
  };
}

/**
 * remark-gfm's reading half: electron.vite.config.ts aliases the package `remark-gfm` to this file.
 *
 * The package adds GFM (tables, task lists, strikethrough, footnotes, bare links) to reading markdown and to
 * writing it again. Nothing in the window writes markdown: streamdown and our pipeline only parse it to a tree.
 * The writing half pulled `mdast-util-to-markdown` (37 kB) into the first paint. This file registers the same
 * reading extensions in the same order and nothing else.
 *
 * Bare links and tables are half the cost of reading plain prose (each is tried at every word or line), so a
 * text that can hold neither is read without them: `MAY_AUTOLINK` and `MAY_TABLE` choose, per parse, which of
 * four readers the parser sees. remarkGfmRead.test.ts holds the trees equal to the package's over every GFM
 * construct and over texts built to slip past the two tests.
 */
export default function remarkGfmRead(this: Processor<Root>, options?: Options | null): undefined {
  const data = this.data() as { micromarkExtensions?: MicromarkExtension[]; fromMarkdownExtensions?: FromMarkdownExtension[][] };
  const syntax = (data.micromarkExtensions ??= []);
  const tree = (data.fromMarkdownExtensions ??= []);
  const settings = options ?? {};
  const full = reader(settings, true, true);
  const at = syntax.push(full.syntax) - 1;
  const treeAt = tree.push(full.tree) - 1;
  const inner = this.parser;
  if (!inner) return;
  // [no bare links][no tables], built at first need.
  const readers: (Reader | undefined)[] = [full];
  this.parser = (doc, file) => {
    const autolink = MAY_AUTOLINK.test(doc);
    const table = MAY_TABLE.test(doc);
    const chosen = (readers[(autolink ? 0 : 1) + (table ? 0 : 2)] ??= reader(settings, autolink, table));
    syntax[at] = chosen.syntax;
    tree[treeAt] = chosen.tree;
    return inner(doc, file);
  };
}
